import test from 'node:test';
import assert from 'node:assert/strict';
import { worker, site, key, vtt } from './worker-fixture.mjs';
import { parseSyllabus, sectionId } from '../extension/lib/echo-parser.js';
import { scan } from '../extension/lib/frame.js';
import { selectCourses } from '../extension/lib/sync-engine.js';
import { safeTrace } from '../extension/lib/diagnostics.js';

const canvas = 'https://canvas.anu.edu.au', echo = 'https://' + site;
const other = 'https://echo360.org.au';
const minute = 60000;
const sections = ['a','b','c'].map((sectionId,i) => ({sectionId,courseCode:'TEST100'+i}));
const media = i => '0000000' + i + '-aaaa-bbbb-cccc-000000000000';
const lesson = i => ({ lesson: { lesson: { id:'L'+i }, medias:[{ id:media(i), mediaType:'Video' }] } });
const json = Response.json.bind(Response);
const status = code => new Response('',{status:code});
const list = (rows = sections) => json({data:[{userSections:rows}]});
const tabs = label => json([{type:'external',label,id:'context_external_tool_7'}]);
const form = (domain = echo) => new Response('<form method="post" action="'+domain+'/lti/tool">'+
  '<input type="hidden" name="oauth_signature" value="SECRET"><input type="hidden" name="student" value="PRIVATE"></form>');
const landing = path => Object.defineProperty(new Response('ok'),'url',{value:echo+path});

async function setup(t, override = ()=>{}) {
  let time = Date.now();
  t.mock.method(Date,'now',()=>time);
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    const u = new URL(url), p = u.pathname;
    calls.push(url);
    const custom = await override(p,u,opts);
    if (custom) return custom;
    if (p === '/user/enrollments') return list();
    if (p === '/api/v1/courses') return json(sections.map((s,i)=>({id:i+1,course_code:s.courseCode})));
    if (p.endsWith('/tabs')) return tabs('Class Recordings');
    if (p.endsWith('/sessionless_launch')) {
      if (u.searchParams.has('verifier')) return form();
      return json({url:canvas+p.slice(7)+'?verifier=SECRET'});
    }
    if (p.endsWith('/syllabus')) {
      const i = ('abc'.indexOf(p.split('/')[2])+1)*2;
      return json({data:[lesson(i),lesson(i+1)]});
    }
    if (p.endsWith('/transcript-file')) return new Response(vtt);
    return status(404);
  });
  const w = await worker(t);
  return Object.assign(w,{
    count: part=>calls.filter(url=>url.includes(part)).length,
    advance: minutes=>{ time+=minutes*minute; },
    alarm: async minutes=>{ time+=minutes*minute; w.api.alarms.onAlarm.fire({name:'resume'}); return w.idle(); },
    visit: async (origin=canvas, path='/')=>{
      const type = origin.includes('echo360') ? 'echo-visit' : 'canvas-visit';
      await w.send({type,origin},{tab:{id:4},frameId:0,url:origin+path});
      return w.idle();
    },
    sync: async ()=>{ await w.send({type:'sync-all'}); return w.idle(); }
  });
}

for (const code of [401,302]) test('one syllabus '+code+' pauses only A while B and C download',async t=>{
  const w = await setup(t,p=>p==='/section/a/syllabus' && status(code));
  const courses = await w.visit();
  assert.deepEqual(courses.map(c=>c.done),[0,2,2]);
  assert.equal(w.files.length,4);
  assert.equal(w.local.sync.blocked,false);
  assert.equal(w.count('/user/enrollments'),2);
  assert.equal(w.count('/tabs'),0);
  assert.ok(courses[0].paused && courses[0].accessAfter>Date.now());
  await w.restart();
  w.advance(11);
  await w.visit();
  await w.sync();
  await w.hello();
  await w.idle();
  assert.equal(w.count('/section/a/syllabus'),1);
  await w.alarm(5);
  assert.equal(w.count('/section/a/syllabus'),2);
  assert.equal(w.files.length,4);
});

test('expired session during a scan renews only after enrollment also returns 401',async t=>{
  let expired = false, renewed = false;
  const w = await setup(t,p=>{
    if (p==='/section/a/syllabus' && !renewed) { expired=true; return status(401); }
    if (p==='/user/enrollments' && expired) return status(401);
    if (p==='/lti/tool') { expired=false; renewed=true; return landing('/section/a/home'); }
  });
  await w.visit();
  assert.equal(w.count('/user/enrollments'),3);
  assert.equal(w.count('/lti/tool'),1);
  assert.equal(w.files.length,6);
});

test('foreign and empty origins cannot steal the ANU selection; authenticated nonempty origin can switch',async t=>{
  let response = ()=>status(401);
  const w = await setup(t,(_,u)=>u.origin===other && response());
  await w.visit();
  await w.send({type:'course-enabled',key,value:false});
  await w.visit('https://canvas.instructure.com');
  for (const next of [()=>status(401),()=>list([]),()=>json({wrong:true})]) {
    response=next;
    const courses=await w.visit(other);
    assert.equal(w.local.sync.echo,echo);
    assert.equal(w.local.sync.canvas,canvas);
    assert.deepEqual(courses.map(c=>c.enabled),[false,true,true]);
    assert.equal(courses.filter(c=>c.online && c.currentTerm).length,3);
  }
  await w.hello('player/unmapped',2,'echo360.org.au');
  await w.hello('foreign',3,'echo360.org.au');
  assert.equal((await w.idle()).length,3);
  assert.equal(w.calls.length,0);
  assert.equal(w.count('instructure.com'),0);
  assert.equal(w.count('/tabs'),0);
  response=()=>list();
  await w.visit(other);
  assert.equal(w.local.sync.echo,other);
});

test('empty enrollment preserves course preferences and successful requests reset host strikes',async t=>{
  let mode = '';
  const w = await setup(t,p=>{
    if (p==='/user/enrollments' && mode==='empty') return list([]);
    if (p==='/api/v1/courses' && mode==='emptyCanvas') return json([]);
    if (p===mode) return status(503);
  });
  await w.visit();
  await w.send({type:'course-enabled',key,value:false});
  mode='empty';
  assert.deepEqual((await w.sync()).map(c=>c.enabled),[false,true,true]);
  mode='emptyCanvas';
  assert.deepEqual((await w.sync()).map(c=>c.enabled),[false,true,true]);
  for (const [path,host] of [['/user/enrollments',site],['/api/v1/courses','canvas.anu.edu.au']]) {
    mode=path;
    await w.sync();
    assert.equal(w.local.limits[host].strikes,1);
    mode='';
    w.advance(16);
    await w.sync();
    assert.equal(w.local.limits[host],undefined);
  }
});

test('discovery network failures keep known courses live and retry after 1, 5, 15 minutes',async t=>{
  let offline=false;
  const w = await setup(t,p=>{
    if (offline && p==='/user/enrollments') throw Error('offline');
  });
  await w.visit();
  offline=true;
  await w.alarm(240);
  assert.equal(w.count('/syllabus'),6);
  for (const minutes of [1,5,15]) {
    const before=w.count('/user/enrollments');
    assert.equal(w.local.sync.blocked,false);
    assert.equal(w.local.sync.retryAt-Date.now(),minutes*minute);
    await w.alarm(minutes-1);
    assert.equal(w.count('/user/enrollments'),before);
    if (minutes===15) offline=false;
    await w.alarm(1);
    assert.equal(w.count('/user/enrollments'),before+1);
  }
  assert.equal(w.local.sync.retryAt,undefined);
  assert.equal(w.local.sync.error,'');
});

test('single 500 cools just one lesson; a different consecutive 500 cools host',async t=>{
  let wide=false;
  const w = await setup(t,p=>p.endsWith('/transcript-file') && (wide || p.includes(media(2))) && status(500));
  await w.visit();
  assert.equal(w.files.length,5);
  assert.equal(w.local.limits[site],undefined);
  await w.sync();
  assert.equal(w.count(media(2)),1);
  wide=true;
  w.advance(16);
  await w.send({type:'redownload',key});
  await w.idle();
  assert.ok(w.local.limits[site].retryAfter>Date.now());
});

test('player without a section cannot bypass enrollment preferences; scheduled lessons inherit their section',async t=>{
  const w=await setup(t);
  await w.visit();
  await w.send({type:'course-enabled',key,value:false});
  const id='G_schedule_a_2024-01-08T09:00:00_end';
  assert.equal(sectionId(echo+'/lesson/'+id+'/classroom'), 'a');
  await w.hello('player/unseen',1);
  await w.hello('player/'+id,2);
  await w.idle();
  assert.equal(w.calls.length,0);
  assert.equal(w.count('/section/a/syllabus'),1);
  assert.equal(w.files.length,6);
  assert.deepEqual(Object.keys(w.local.courses),sections.map(s=>site+'/'+s.sectionId));
  const current=(await w.send({type:'state',tabId:2})).courses.find(c=>c.current);
  assert.equal(current.key,key);
  assert.equal(current.enabled,false);
});

test('empty and processing courses do not consult DOM, dispatch jobs or show a warning badge',async t=>{
  const pending=lesson(1);
  pending.lesson.medias[0].isProcessing=true;
  const doc={querySelectorAll(){assert.fail('DOM fallback should not run');},querySelector:()=>null};
  for (const data of [[],[pending]]) {
    const result=await scan(async()=>({data:{data}}),{section:'a'},doc);
    assert.equal(result.recognizedCount,data.length);
    assert.equal(result.lessons.length,0);
  }
  const w=await setup(t,p=>p.endsWith('/syllabus') && json({data:[pending]}));
  await w.visit();
  assert.notEqual(w.api.action.text,'!');
  assert.equal(w.count('classroom'),0);
  assert.equal(w.files.length,0);
});

test('inner lessonHasName wins over the outer field',()=>{
  const item=lesson(1);
  item.lesson.lessonHasName=true;
  Object.assign(item.lesson.lesson,{lessonHasName:false,name:'Automatic'});
  item.lesson.medias[0].title='Recorded title';
  assert.equal(parseSyllabus({data:[item]}).lessons[0].title,'Recorded title');
});

test('joint codes, inherited prefixes, title matches, active retakes and latest inactive retakes',()=>{
  const termsById={old:{startDate:'2025-07-01'},now:{startDate:'2026-07-01'}};
  const userSections=['old','now'].map(termId=>({termId,courseCode:'COMP2200'}));
  const select=(course_code,name='')=>selectCourses({termsById,userSections},[{course_code,name}]).map(s=>s.current);
  for (const code of ['COMP1100_COMP2200_S2','COMP1100 COMP2200','COMP1100/1200/2200']) {
    assert.deepEqual(select(code),[false,true]);
  }
  assert.deepEqual(select('2026-S2-DEMO','COMP2200 Computing'),[false,true]);
  termsById.old.isActive=true;
  assert.deepEqual(select('COMP2200'),[true,false]);
});

test('skip Zoom and a third-party login form, launch the next named Echo tool',async t=>{
  let ready=false;
  const w=await setup(t,(p,u)=>{
    if (!ready && p==='/user/enrollments') return status(401);
    if (p.endsWith('/1/tabs')) return tabs('Zoom');
    if (p.includes('/2/') && u.searchParams.has('verifier')) {
      return new Response('<form action="https://tool.example/lti/login" method="post"><input type="hidden" name="iss"></form>');
    }
    if (p==='/lti/tool') { ready=true; return landing('/section/c/home'); }
  });
  await w.visit();
  assert.equal(w.count('/1/external_tools/'),0);
  assert.equal(w.count('/2/external_tools/'),2);
  assert.equal(w.count('/3/tabs'),1);
  assert.equal(w.count('tool.example'),0);
  assert.equal(w.count('/lti/tool'),1);
  assert.equal(w.files.length,6);
});

test('terms backoff is per origin pair and persists; only deliberate visits or manual sync recheck immediately',async t=>{
  const w=await setup(t,(p,u)=>{
    if (p==='/user/enrollments' && u.origin===echo) return status(401);
    if (p==='/lti/tool') return landing('/lti/tool/terms');
  });
  await w.visit();
  const pair=canvas+'|'+echo;
  const first=w.local.sync.ltiAfter[pair];
  assert.equal(w.local.sync.error,'LTI_NEEDS_INTERACTION');
  await w.restart();
  await w.visit();
  await w.visit(echo);
  assert.equal(w.count(echo+'/user/enrollments'),1);
  await w.sync();
  await w.visit(echo,'/section/a/home');
  assert.equal(w.count(echo+'/user/enrollments'),3);
  assert.equal(w.count('/lti/tool'),1);
  assert.deepEqual(w.local.sync.ltiAfter[pair],first);
  for (const [i,minutes] of [15,60,240,1440].entries()) {
    assert.equal(w.local.sync.ltiAfter[pair].until-Date.now(),minutes*minute);
    w.advance(minutes-1);
    await w.visit();
    assert.equal(w.count('/lti/tool'),i+1);
    w.advance(1);
    await w.visit();
    assert.equal(w.count('/lti/tool'),i+2);
  }
  const last=w.local.sync.ltiAfter[pair];
  await w.visit(other);
  await w.visit(echo);
  assert.equal(w.local.sync.echo,other);
  assert.deepEqual(w.local.sync.ltiAfter[pair],last);
});

test('unconfirmed Canvas login never replaces the stored origin; Canvas visits debounce for ten seconds',async t=>{
  const w=await setup(t,p=>p==='/user/enrollments' || p==='/api/v1/courses' ? status(401) : undefined);
  await w.visit();
  assert.equal(w.local.sync.canvas,undefined);
  assert.equal(w.local.sync.error,'CANVAS_LOGIN');
  w.advance(9/60);
  await w.visit();
  assert.equal(w.count('/user/enrollments'),1);
  w.advance(1/60);
  await w.visit();
  assert.equal(w.count('/user/enrollments'),2);
});

test('Canvas homepage 15 seconds after an expired session resumes sync but keeps the terms debounce',async t=>{
  let phase='ready';
  const w=await setup(t,p=>{
    if (p==='/user/enrollments' && phase!=='ready') return status(401);
    if (p==='/api/v1/courses' && phase==='expired') return status(401);
    if (p==='/lti/tool') {
      if (phase==='terms') return landing('/lti/tool/terms');
      phase='ready';
      return landing('/section/a/home');
    }
  });
  await w.visit();
  phase='expired';
  await w.alarm(240);
  assert.equal(w.local.sync.error,'CANVAS_LOGIN');
  phase='signed-in';
  w.advance(15/60);
  await w.visit(echo);
  assert.equal(w.count('/user/enrollments'),2);
  await w.visit();
  assert.equal(w.local.sync.error,'');
  assert.equal(w.local.sync.blocked,false);
  assert.equal(w.count('/lti/tool'),1);
  assert.equal(w.count('/syllabus'),6);

  phase='terms';
  await w.alarm(240);
  assert.equal(w.local.sync.error,'LTI_NEEDS_INTERACTION');
  // Isolate the visit debounce from the independent 15-minute launch cooldown.
  w.local.sync.ltiAfter={};
  await w.restart();
  const before=w.count('/user/enrollments');
  w.advance(15/60);
  await w.visit();
  assert.equal(w.count('/user/enrollments'),before);
  w.advance(105/60);
  await w.visit();
  assert.equal(w.count('/user/enrollments'),before+1);
});

test('failed POST traces retain only whitelisted steps, statuses and errors',async t=>{
  const w=await setup(t,p=>{
    if (p==='/user/enrollments') return status(401);
    if (p==='/lti/tool') return status(403);
  });
  await w.visit();
  await w.restart();
  const report=await w.send({type:'report'});
  const steps=JSON.parse(report.split('\n\n')[1]).requests.filter(r=>r.step);
  assert.deepEqual(steps.map(r=>r.step),['CANVAS_COURSES','CANVAS_TABS','LTI_LINK','LTI_FORM','LTI_POST']);
  assert.deepEqual(steps.at(-1),{step:'LTI_POST',status:403,error:'FORBIDDEN'});
  assert.doesNotMatch(report+JSON.stringify([w.session,w.local]),/verifier|oauth_|SECRET|PRIVATE|student|\/lti\/tool/i);
  assert.deepEqual(safeTrace({step:'LTI_FORM',status:200,error:'SECRET',url:'private'}),{step:'LTI_FORM',status:200,error:''});
  assert.doesNotMatch(JSON.stringify(safeTrace({step:'SECRET',url:'private'})),/SECRET|private/);
});

test('worker eviction during LTI leaves a durable discovery request, without repeating the form',async t=>{
  let started;
  const pending=new Promise(resolve=>{started=resolve;});
  let online=false;
  const w=await setup(t,p=>{
    if (p==='/user/enrollments' && !online) return status(401);
    if (p.endsWith('/tabs')) { started(); return new Promise(()=>{}); }
  });
  await w.send({type:'canvas-visit',origin:canvas},{tab:{id:9},frameId:0,url:canvas+'/'});
  await pending;
  assert.equal(w.local.sync.requested,'auto');
  online=true;
  await w.restart();
  await w.alarm(1);
  assert.equal(w.local.sync.requested,'');
  assert.equal(w.files.length,6);
  assert.equal(w.count('/tabs'),1);
});

test('a live frame cannot replay the syllabus before the one enrollment check',async t=>{
  let denied=false;
  const w=await setup(t,p=>denied && p==='/section/a/syllabus' && status(401));
  await w.visit();
  denied=true;
  await w.hello();
  const [a]=await w.idle();
  assert.ok(a.accessAfter>Date.now());
  assert.equal(w.count('/user/enrollments'),2);
  assert.equal(w.calls.length,0);
});

test('when the global session expires, a live Echo frame still works without a launch loop',async t=>{
  let expired=false;
  const w=await setup(t,p=>expired && (p==='/section/a/syllabus' || p==='/user/enrollments' ||
    p==='/api/v1/courses') && status(401));
  await w.visit();
  expired=true;
  await w.hello();
  await w.idle();
  assert.equal(w.local.sync.blocked,true);
  assert.equal(w.count('/user/enrollments'),2);
  assert.equal(w.calls.length,2);
  assert.equal(w.files.length,7);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  parseSyllabus, parseEchoEnrollments, parseCanvasCourses, parseCanvasTabs, parseLtiLaunchForm
} from '../extension/lib/echo-parser.js';
import { createSyncEngine, selectCourses } from '../extension/lib/sync-engine.js';
import { scan, requester } from '../extension/lib/frame.js';
import { report } from '../extension/lib/diagnostics.js';
import { enqueue, nextPending, setStatus } from '../extension/lib/state.js';

const echo = 'https://echo360.net.au', canvas = 'https://canvas.anu.edu.au';
const uuid = n => String(n).padStart(8, '0') + '-aaaa-4444-aaaa-eeeeeeeeeeee';
const local = '2024-01-08T09:00:00.000';
const enrollment = { status: 'ok', data: [{
  termsById: { t: { id: 't', name: 'T1', isActive: false, isActiveOrFuture: false } },
  userSections: ['COMP1100','DEMO1001','DEMO1002','DEMO1003','DEMO2001/DEMO2002/DEMO2003'].map((courseCode, i) => ({
    sectionId: 's' + i, courseCode, termId: 't', courseName: 'secret-course-' + i, lessonCount: [10,20,30,40,50][i]
  }))
}] };
const active = enrollment.data[0].userSections.slice(0,4).map((s,i) => ({
  id: i + 1, course_code: s.courseCode + '_S2', name: 'Active ' + i, workflow_state: 'available', student: 'sensitive'
}));
const tabs = [{ type: 'external', id: 'context_external_tool_5', label: 'Library' },
  { type: 'external', id: 'context_external_tool_7', label: 'Class Recordings', full_url: '/courses/1/external_tools/7',
    url: '/api/v1/courses/1/external_tools/sessionless_launch?id=7' }];
const action = echo + '/lti/' + uuid(9);
const form = '<form id="tool_form_1" method="POST" action="' + action + '">' +
  '<input name="oauth_signature" type=hidden value="secret+%&amp;&quot;&#39;&#x4e2d;">' +
  '<input value="private-name" name="name" type="hidden"><input type=text name=ignore></form>';
const verifier = canvas + '/courses/1/external_tools/sessionless_launch?verifier=private-link';
const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nprivate-caption\n';

// Synthetic lessons cover both scheduled and grouped videos.
function lesson(i, scheduled = true) {
  return { type: 'SyllabusLessonType', lesson: {
    isScheduled: scheduled, isPast: scheduled, isFuture: !scheduled, hasVideo: true,
    startTimeUTC: '2024-01-07T23:00:00.000Z',
    lesson: { id: scheduled ? ['G',uuid(900+i),uuid(901+i),local,local].join('_') : uuid(200+i),
      timing: { start: local }, name: 'private-lecture' },
    medias: [{ id: uuid(i), mediaType: 'Video', isAvailable: true, isScheduled: false },
      { id: uuid(400+i), mediaType: 'Presentation' }]
  } };
}

test('retain all scheduled videos, Monday local date beats UTC Sunday', () => {
  const { lessons } = parseSyllabus({ data: Array.from({ length: 11 }, (_,i) => lesson(i)) });
  assert.equal(lessons.length, 11);
  assert.ok(lessons.every(r => r.date === '2024-01-08' && r.lessonId.startsWith('G_')));
});

test('retain future-marked videos across groups and exclude presentations', () => {
  const groups = Array.from({ length: 12 }, () => ({ type: 'SyllabusGroupType', groupInfo: {}, lessons: [] }));
  for (let i = 0; i < 41; i++) groups[i % 12].lessons.push(lesson(i, false).lesson);
  const result = parseSyllabus({ data: groups });
  assert.equal(result.lessons.length, 41);
  assert.deepEqual(new Set(result.lessons.map(r => r.mediaId)), new Set(Array.from({length:41},(_,i) => uuid(i))));
  const rejected = lesson(1);
  rejected.lesson.medias[0].isScheduled = true;
  assert.equal(parseSyllabus({ data: [rejected] }).lessons.length, 0);
});

test('nonempty but unparsable data uses DOM and records raw/parsed counts', async () => {
  const traces = [];
  const get = requester(echo, traces, () => true, Infinity, async () => Response.json({data:[{type:'unknown'}]}));
  const doc = { querySelectorAll: () => [{ getAttribute: () => 'L', querySelector: () => null }], querySelector: () => null };
  const result = await scan(get, { section:'s' }, doc);
  assert.equal(result.source,'dom');
  assert.equal(result.lessons[0].lessonId,'L');
  const out = JSON.parse(report({ version:'2.0.1', ua:'', courses:[], traces, errors:[] }).split('\n\n')[1]);
  assert.equal(out.requests[0].rawCount,1);
  assert.equal(out.requests[0].parsedCount,0);
});

test('ANU enrollment projection, Canvas matching, normalized names and term fallback', () => {
  const parsed = parseEchoEnrollments(enrollment);
  assert.equal(parsed.termsById.t.name,'T1');
  assert.equal(parsed.userSections.reduce((n, s) => n+s.lessonCount, 0),150);
  const canvasCourses = parseCanvasCourses(active);
  assert.deepEqual(Object.keys(canvasCourses[0]), ['id','course_code','name','workflow_state']);
  assert.deepEqual(selectCourses(parsed,canvasCourses).map(c => c.current),[true,true,true,true,false]);
  assert.equal(selectCourses(parsed,[{course_code:'',name:'Secret Course 4'}])[4].current,true);
  assert.ok(selectCourses(parsed,null).every(c => c.current));
  parsed.termsById.t.isActive = true;
  parsed.userSections[4].termId = 'old';
  assert.equal(selectCourses(parsed,null)[4].current,false);
  assert.equal(parseEchoEnrollments({data:[{}]}),null);
  assert.equal(parseCanvasCourses({}),null);
});

test('prefer labelled Class Recordings tab, accept alternate names and tool ID fallback', () => {
  assert.deepEqual(parseCanvasTabs(tabs),{ toolId:'7', fullUrl:tabs[1].full_url, sessionlessLaunchUrl:tabs[1].url });
  for (const label of ['EchoVideo','Lecture Recordings','Echo360']) {
    assert.equal(parseCanvasTabs([{ ...tabs[1], label, id:null }]).toolId,'7');
  }
  assert.equal(parseCanvasTabs([tabs[0]]).toolId,'5');
  assert.equal(parseCanvasTabs([{ ...tabs[1], type:'internal' }]),null);
});

test('safe form parser ignores scripts, decodes attributes, rejects off-site targets and flags consent', () => {
  const parsed = parseLtiLaunchForm('<script>' + form + '</script>' + form, canvas);
  assert.equal(parsed.action, action);
  assert.equal(parsed.body.get('oauth_signature'), "secret+%&\"'中");
  assert.equal(parsed.body.get('name'),'private-name');
  assert.equal(parsed.body.has('ignore'),false);
  for (const host of ['http://echo360.net.au','https://echo360.net.au.fake.test','https://user@echo360.net.au','https://echo360.net.au:8443']) {
    assert.equal(parseLtiLaunchForm(form.replace(echo,host), canvas), null);
  }
  assert.equal(parseLtiLaunchForm('',echo + '/lti/123/terms').needsInteraction,true);
  assert.equal(parseLtiLaunchForm(form,echo + '/lti/123/terms').needsInteraction,true);
  assert.equal(parseLtiLaunchForm('<input type=password>', canvas).needsInteraction,true);
});

function fixture(opts = {}) {
  const storage = { sync: { canvas, echo }, courses:{}, limits:{} };
  const calls = [], downloads = [], posts = [], snapshots = [];
  let connected = !opts.expired, time = Date.now();
  const http = async (url, config) => {
    assert.equal(config.credentials,'include');
    calls.push(url);
    if (url === echo + '/user/enrollments') {
      if (opts.rate) return new Response('',{status:opts.rate,headers:{'retry-after':'300'}});
      return connected ? Response.json(enrollment) : new Response('',{status:401});
    }
    if (url.includes('/api/v1/courses?')) return opts.noCanvas ? new Response('',{status:401}) : Response.json(active);
    if (url.endsWith('/tabs')) return Response.json(tabs);
    if (url.includes('/sessionless_launch?id=')) return opts.fallback ? new Response('',{status:404}) : Response.json({url:opts.verifier || verifier});
    if (url === verifier || url.endsWith('/external_tools/7')) return new Response(opts.form || form);
    if (url === action) {
      posts.push(config);
      connected = !opts.terms;
      if (opts.landing) return opts.landing(config);
      const res = new Response('landing');
      Object.defineProperties(res, { redirected: {value:true}, url:{value:echo + (opts.terms ? '/lti/links/x/terms' : '/section/s0/home')} });
      return res;
    }
    if (url.endsWith('/syllabus')) return Response.json({data:[lesson(1)]});
    if (url.endsWith('transcript-file?format=vtt')) return new Response(vtt);
    throw Error('unexpected');
  };
  const engine = createSyncEngine({ storage, fetch:http, now:()=>time,
    persist: async()=>snapshots.push(JSON.stringify(storage)),
    download:async (c,row,text)=>{ downloads.push(text); setStatus(row,'done'); } });
  return { engine, storage, calls, downloads, posts, snapshots, advance: ms => { time += ms; }, activate: () => { connected = true; } };
}

test('Level 2 discovery and enabled overrides persist, incremental syllabus skips saved media', async () => {
  const { engine, storage, calls, downloads } = fixture();
  const {keys} = await engine.discover();
  assert.equal(calls.length,2);
  assert.equal(keys.length,5);
  const courses = keys.map(k=>storage.courses[k]);
  assert.deepEqual(courses.map(c=>c.enabled),[true,true,true,true,false]);
  courses[4].preference = true;
  courses[1].preference = false;
  await engine.discover();
  assert.deepEqual(courses.map(c=>c.enabled),[true,false,true,true,true]);
  const course = courses[0];
  const result = await engine.run(course,null,true);
  enqueue(course,result.lessons);
  await engine.run(course,nextPending(course),true);
  enqueue(course,result.lessons);
  assert.deepEqual(downloads,[vtt]);
  assert.equal(nextPending(course),undefined);
});

test('expired Echo session triggers exactly one verifier, POST with follow, then enrollment retry; no secrets logged', async () => {
  const { engine, calls, posts, storage, snapshots } = fixture({ expired:true });
  const result = await engine.discover();
  assert.equal(result.keys.length,5);
  assert.equal(calls.filter(url => url === verifier).length,1);
  assert.equal(calls.filter(url => url.endsWith('enrollments')).length,2);
  assert.equal(posts.length,1);
  assert.equal(posts[0].method,'POST');
  assert.equal(posts[0].redirect,'follow');
  assert.equal(posts[0].headers['Content-Type'],'application/x-www-form-urlencoded');
  assert.ok(posts[0].body instanceof URLSearchParams);
  assert.equal(posts[0].body.get('name'),'private-name');
  const out = report({ version:'2.0.1', ua:'', courses: Object.values(storage.courses), traces:result.traces,errors:[] });
  assert.doesNotMatch(out + snapshots.join('') + JSON.stringify(result),/oauth_signature|private-|verifier|Cookie|secret-course|sensitive/i);
});

test('sessionless 404 falls back to canonical tool page once', async () => {
  const {engine,calls,posts} = fixture({expired:true,fallback:true});
  assert.equal((await engine.discover()).keys.length,5);
  assert.ok(calls.includes(canvas+'/courses/1/external_tools/7'));
  assert.equal(posts.length,1);
});

test('native fetch follows the four 303 hops and sends the synthetic form only on POST', async t => {
  const paths = ['/lti/mock','/lti/mock/terms','/provision','/links/mock','/section/s0/home'];
  const hops = [];
  const server = createServer((req,res) => {
    hops.push([req.method,req.url,Number(req.headers['content-length'] || 0) > 0]);
    req.resume();
    if (hops.length < paths.length) res.writeHead(303, {location:paths[hops.length]});
    res.end('ok');
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  // Only loopback receives this synthetic payload. Map the final mock URL back
  // to its expected Echo origin before the engine validates the landing page.
  const {engine} = fixture({ expired:true, landing:async config=>{
    const res = await fetch('http://127.0.0.1:' + server.address().port + paths[0],config);
    Object.defineProperty(res,'url',{value:echo + new URL(res.url).pathname});
    return res;
  } });
  assert.equal((await engine.discover()).keys.length,5);
  assert.deepEqual(hops,paths.map((path,i)=>[i ? 'GET' : 'POST',path,i === 0]));
});

test('terms page pauses LTI, direct enrollment still works after user activation', async () => {
  const {engine,posts,activate} = fixture({expired:true,terms:true});
  assert.equal((await engine.discover()).error,'LTI_NEEDS_INTERACTION');
  assert.equal((await engine.discover()).error,'LTI_NEEDS_INTERACTION');
  assert.equal(posts.length,1);
  activate();
  assert.equal((await engine.discover()).keys.length,5);
  assert.equal(posts.length,1);
});

test('Canvas unavailable does not prevent Level 2 and never triggers unauthenticated POST', async () => {
  assert.equal((await fixture({noCanvas:true}).engine.discover()).keys.length,5);
  const {engine,posts} = fixture({expired:true,noCanvas:true});
  assert.equal((await engine.discover()).error,'CANVAS_LOGIN');
  assert.equal(posts.length,0);
});

test('foreign verifier and cross-tenant form never receive credentials or signed fields', async () => {
  const {engine,calls,posts} = fixture({expired:true,verifier:verifier.replace(canvas,'https://other.instructure.com'),
    form:form.replace(echo,'https://other.echo360.net.au')});
  assert.equal((await engine.discover()).error,'LTI_FAILED');
  assert.ok(calls.every(url => [canvas,echo].includes(new URL(url).origin)));
  assert.equal(posts.length,0);
});

test('restricted SW can fall back to a frame with one shared save, never bypasses host limits', async () => {
  const {engine,storage,downloads} = fixture({expired:true});
  const [key] = (await engine.discover()).keys;
  const c = storage.courses[key];
  const row = parseSyllabus({data:[lesson(0)]}).lessons[0];
  let attempts = 0;
  const fallback = async () => { attempts++; return {vtt}; };
  const restricted = createSyncEngine({storage,fetch:async()=>new Response('',{status:403}),
    download:async (_c,_r,body)=>downloads.push(body)});
  assert.ok((await restricted.run(c,row,true,fallback)).saved);
  storage.limits[c.host] = {retryAfter:Date.now()+60000};
  assert.equal((await restricted.run(c,row,true,fallback)).error,'RATE_LIMIT');
  assert.equal(attempts,1);
  assert.deepEqual(downloads,[vtt]);
});

test('429 and 5xx enrollment cooldown blocks the whole Echo host, including manual retries', async () => {
  for (const rate of [429,503]) {
    const {engine,storage,calls,advance} = fixture({rate});
    await engine.discover();
    assert.ok(storage.limits['echo360.net.au'].retryAfter > Date.now());
    await engine.discover();
    assert.equal(calls.length,1);
    advance(310000);
    await engine.discover();
    assert.equal(calls.length,2);
  }
});

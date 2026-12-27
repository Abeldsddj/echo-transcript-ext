import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

import { site, key, one, two, vtt, worker } from './worker-fixture.mjs';

test('section then player uses same host media or provisional lesson without a second folder', async t => {
  const w = await worker(t, { reply: job => job.row ? { vtt } : { lessons: [
    job.key.endsWith('/first') ? { lessonId: 'first' } : { ...one, lessonId: job.key.endsWith('/alias') ? 'alias' : 'first' }
  ] } });
  await w.hello();
  await w.idle();
  for (const lesson of ['first','alias']) {
    await w.hello('player/' + lesson, 2);
    await w.idle();
    assert.deepEqual(w.local.courses[site + '/player/' + lesson].records, {});
  }
  assert.equal(w.files.length, 1);
  assert.match(w.files[0], /^EchoTranscripts\/MGMT7250\//);
  assert.equal(w.calls.filter(j => j.row).length, 1);
  const state = await w.send({ type: 'state', tabId: 2 });
  assert.equal(state.courses.find(c => c.current)?.key, key);
});

test('player resolves unknown lesson to existing section media before requesting subtitle', async t => {
  const w = await worker(t, { reply: job => {
    if (job.key === key) return job.row ? { vtt } : { lessons: [one] };
    return job.row ? { resolved: [one.mediaId] } : { lessons: [{ lessonId: 'other' }] };
  } });
  await w.hello();
  await w.idle();
  await w.hello('player/other', 2);
  await w.idle();
  assert.equal(w.files.length, 1);
  assert.equal(w.calls.length, 4);
  assert.deepEqual(w.local.courses[site + '/player/other'].records, {});
});

test('429 on first lesson stops host across refresh, manual scan and worker restart; other hosts continue', async t => {
  const until = Date.now() + 3600000;
  const w = await worker(t, { reply: job => !job.row ? { lessons: [one,two] } : job.key === key ?
    { error: 'RATE_LIMIT', retryAfter: until, traces: [{ status: 429, endpointTemplate: site + '/section/private/syllabus', raw: 'secret' }] } :
    { vtt } });
  await w.hello();
  await w.idle();
  assert.equal(w.local.limits[site].retryAfter, until);
  assert.equal(w.local.courses[key].records['m:' + two.mediaId].status, 'pending');
  await w.restart();
  await w.hello();
  await w.hello('b', 2);
  await w.send({ type: 'scan', all: true });
  await w.send({ type: 'redownload', key, tabId: 1 });
  await w.idle();
  assert.equal(w.calls.length, 2);
  const report = await w.send({ type: 'report' });
  assert.doesNotMatch(JSON.stringify(w.session.traces) + report, /private|secret/);
  const details = JSON.parse(report.split('\n\n')[1]);
  assert.equal(details.requests[0].status, 429);
  assert.deepEqual(details.errors, ['RATE_LIMIT']);
  assert.equal(details.errorCounts.RATE_LIMIT, 1);
  await w.hello('c', 3, 'echo360.ca');
  await w.idle();
  assert.equal(w.files.length, 2);
});

test('changed hello cannot bypass ordinary failure cooldown, explicit scan can', async t => {
  const w = await worker(t, { noSession: true, reply: job => job.row ? { error: 'NETWORK' } : { lessons: [one] } });
  await w.hello();
  await w.idle();
  await w.hello();
  await w.idle();
  assert.equal(w.calls.filter(j => j.row).length, 1);
  await w.send({ type: 'scan', tabId: 1 });
  await w.idle();
  assert.equal(w.calls.filter(j => j.row).length, 2);
  await w.restart();
  assert.match(await w.send({ type: 'report' }), /"NETWORK": 1/);
});

test('unresponsive frame retains pending item, another course can proceed', async t => {
  const w = await worker(t, { reply: job => !job.row ? { lessons: [one] } : job.key === key ? new Promise(() => {}) : { vtt } });
  await w.hello();
  await sleep(7);
  await w.hello('b', 2);
  await w.idle();
  assert.equal(w.local.courses[key].records['m:' + one.mediaId].status, 'pending');
  assert.equal(w.files.length, 1);
  assert.ok(w.session.errors.includes('FRAME_TIMEOUT'));
  assert.ok(w.calls.every(j => Number.isFinite(j.deadline)));
});

test('bad filename gets one safe retry and only successful path persists', async t => {
  const w = await worker(t, { download(n) { if (n === 1) throw Error('Invalid filename'); return n; } });
  await w.hello();
  await w.idle();
  assert.equal(w.files.length, 2);
  assert.match(w.files[1], /^EchoTranscripts\/Recovered\/[a-z0-9_]+\.vtt$/i);
  assert.equal(w.local.courses[key].records['m:' + one.mediaId].relativePath, w.files[1]);
  assert.deepEqual(w.session.errors, ['INVALID_FILENAME']);
});

test('failed fallback forgets path and distinguishes save dialog failure', async t => {
  const w = await worker(t, { download() { throw Error('blocked'); } });
  await w.hello();
  await w.idle();
  assert.equal(w.files.length, 2);
  const row = w.local.courses[key].records['m:' + one.mediaId];
  assert.equal(row.relativePath, undefined);
  assert.equal(row.lastError, 'SAVEAS_BLOCKED');
});

test('saving gates new jobs and cancellation only resumes through manual action', async t => {
  let saving = true;
  const w = await worker(t, { rows: [one,two], search: id => [{ id, filename: saving ? 'temp.crdownload' : '', state: saving ? 'in_progress' : 'complete' }] });
  await w.hello();
  await w.idle();
  assert.equal(w.files.length, 1);
  const clock = Date.now;
  t.mock.method(Date, 'now', () => clock() + 5000);
  assert.equal((await w.idle())[0].waitingSave, true);
  w.api.downloads.onChanged.fire({ id: 1, state: { current: 'interrupted' }, error: { current: 'USER_CANCELED' } });
  await sleep(5);
  await w.hello();
  const [course] = await w.idle();
  assert.equal(course.savePaused, true);
  assert.equal(w.files.length, 1);
  saving = false;
  await w.send({ type: 'scan', tabId: 1 });
  await w.idle();
  assert.equal(w.files.length, 3);
});

test('missing history and reused IDs do not undo done; redownload targets just one course', async t => {
  let result = [{ state: 'complete' }];
  const w = await worker(t, { search: () => result });
  await w.hello();
  await w.hello('b', 2);
  await w.hello('c', 3);
  await w.idle();
  assert.equal(w.files.length, 3);
  for (const [tabId, items] of [[1, []], [2, [{ byExtensionId: 'other', exists: false }]], [3, [{ filename: 'unrelated.txt', exists: false }]]]) {
    result = items;
    await w.send({ type: 'scan', tabId });
    assert.ok((await w.idle()).every(c => c.done === 1));
  }
  result = [{ state: 'complete' }];
  await w.send({ type: 'redownload', tabId: 1, key });
  await w.idle();
  assert.equal(w.files.length, 4);
  assert.equal(w.files[0], w.files[3]);
});

function mockCanvas(t) {
  const origin = 'https://canvas.anu.edu.au';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname } = new URL(url);
    requests.push(pathname);
    if (pathname === '/user/enrollments') return Response.json({ data: [{ userSections: [
      { sectionId:'a', courseCode:'MGMT7250' }, { sectionId:'b', courseCode:'COMP1110' }
    ] }] });
    if (pathname === '/api/v1/courses') return Response.json([{ id:1, course_code:'MGMT7250' }]);
    if (pathname.endsWith('/syllabus')) {
      const row = pathname.includes('/a/') ? one : two;
      return Response.json({data:[{ lesson: {lesson: { id:row.lessonId }, medias:[{ id:row.mediaId }]} }]});
    }
    if (pathname.endsWith('transcript-file')) return new Response(vtt);
    return new Response('',{status:404});
  });
  return {
    visits: () => requests.filter(path => path === '/user/enrollments').length,
    syllabuses: () => requests.filter(path => path.endsWith('/syllabus')).length,
    visit: w => w.send({type:'canvas-visit',origin},{tab:{id:55},url:origin + '/',frameId:0})
  };
}

test('Canvas dashboard alone triggers background downloads, debounces and resumes on alarm after 4 hours', async t => {
  const {visit,visits,syllabuses} = mockCanvas(t);
  let time = Date.now();
  t.mock.method(Date,'now',()=>time);
  const w = await worker(t);
  await visit(w);
  const courses = await w.idle();
  assert.deepEqual(courses.map(c=>c.enabled),[true,false]);
  assert.equal(w.files.length,1);
  assert.equal(w.calls.length,0);
  await visit(w);
  await w.idle();
  assert.equal(visits(),1);
  await w.send({type:'course-enabled',key:site+'/b',value:true});
  await w.idle();
  assert.equal(w.files.length,2);
  assert.equal(syllabuses(),2);
  // Simulate a browser exit mid-scan, losing the whole session store. Only
  // pending work, never a manual redownload, should survive in local storage.
  w.local.sync.resume = [key];
  for (const k of Object.keys(w.session)) delete w.session[k];
  await w.restart();
  await visit(w);
  await w.idle();
  assert.equal(visits(),1);
  assert.equal(w.files.length,2);
  assert.equal(syllabuses(),3);
  assert.deepEqual(w.local.sync.resume,[]);
  time += 4 * 3600000;
  w.api.alarms.onAlarm.fire({ name:'resume' });
  await w.idle();
  assert.equal(visits(),2);
  await w.send({type:'auto',value:false});
  time += 4 * 3600000;
  await visit(w);
  w.api.alarms.onAlarm.fire({ name:'resume' });
  await w.idle();
  assert.equal(visits(),2);
  await w.send({type:'sync-all'});
  assert.ok((await w.idle()).every(c=>c.enabled && c.done === 1));
  assert.equal(visits(),3);
  assert.equal(w.files.length,2);
});

test('canceling one save stops dispatch across courses until manual retry', async t => {
  const {visit} = mockCanvas(t);
  const w = await worker(t,{download:n=>{ if (n === 1) throw Error('User canceled'); return n; }});
  await visit(w);
  await w.idle();
  await w.send({type:'course-enabled',key:site+'/b',value:true});
  await w.idle();
  assert.equal(w.files.length,1);
  await w.send({type:'sync-all'});
  assert.ok((await w.idle()).every(c=>c.done === 1));
  assert.equal(w.files.length,3);
});

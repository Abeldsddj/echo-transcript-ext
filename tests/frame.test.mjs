import test from 'node:test';
import assert from 'node:assert/strict';
import { requester, scan, boundedText, retrieve, retryTime } from '../extension/lib/frame.js';
import { MAX_BYTES } from '../extension/lib/echo-parser.js';

const mediaId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const row = { lessonId: 'l:1', mediaId };
const origin = 'https://echo360.net.au';
const vtt = 'WEBVTT\n\nNOTE CONF 1\n\n00:00:00.000 --> 00:00:01.000\n课堂\n';
const empty = { querySelector: () => null, querySelectorAll: () => [] };

test('429 and 5xx defer retries to worker immediately and include credentials', async t => {
  const traces = [];
  const stub = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'include');
    assert.equal(options.redirect, 'manual');
    return new Response('', { status: traces.length ? 503 : 429, headers: { 'Retry-After': '90' } });
  });
  const get = requester(origin, traces, () => true);
  const min = Date.now() + 90000;
  for (const code of ['RATE_LIMIT','SERVER_ERROR']) {
    await assert.rejects(retrieve(get, row, {}), e => e.message === code && e.retryAfter >= min);
  }
  assert.equal(stub.mock.callCount(), 2);
  assert.deepEqual(traces.map(t => t.status), [429,503]);
  assert.equal(retryTime('Wed, 21 Oct 2015 07:28:00 GMT', 1000), Date.UTC(2015, 9, 21, 7, 28));
  assert.equal(retryTime('nonsense'), 0);
  assert.equal(retryTime(null), 0);
});

test('401, 403 and password forms stop all fallback requests', async t => {
  let response;
  const stub = t.mock.method(globalThis, 'fetch', async () => response);
  for (const [status, code] of [[401,'AUTH_401'],[403,'FORBIDDEN'],[200,'LOGIN_REDIRECT']]) {
    response = new Response('<input type="password">', { status });
    await assert.rejects(retrieve(requester(origin, [], () => true), row, {}), new RegExp(code));
  }
  assert.equal(stub.mock.callCount(), 3);
});

test('media redirect checks syllabus once, only confirmed login redirects pause course', async t => {
  const calls = [];
  let auth = false;
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return !auth && url.endsWith('/syllabus') ? Response.json({ data: [] }) : new Response('', { status: 302 });
  });
  const get = requester(origin, [], () => true);
  assert.deepEqual(await retrieve(get, row, { section: 's' }), { error: 'MEDIA_REDIRECT' });
  assert.equal(calls[1], origin + '/section/s/syllabus');
  auth = true;
  await assert.rejects(retrieve(get, row, { section: 's' }), /LOGIN_REDIRECT/);
  assert.equal(calls.length, 4);
  assert.deepEqual(await retrieve(get, row, {}), { error: 'MEDIA_REDIRECT' });
  assert.equal(calls.length, 5);
});

test('expired frame deadline prevents a suspended job starting any more requests', async t => {
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  await assert.rejects(retrieve(requester(origin, [], () => true, Date.now() - 1), row, {}), /FRAME_GONE/);
  assert.equal(stub.mock.callCount(), 0);
});

test('classroom redirect also verifies the session only once', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    if (url.includes('classroom')) return new Response('', { status: 307 });
    return url.endsWith('syllabus') ? Response.json({ data: [] }) : new Response('', { status: 404 });
  });
  const get = requester(origin, [], () => true);
  assert.deepEqual(await retrieve(get, { lessonId: 'first' }, { section: 'sec' }), { error: 'MEDIA_REDIRECT' });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('/classroom?'));
  assert.ok(calls.at(-1).endsWith('/section/sec/syllabus'));
});

test('streaming bound with and without Content-Length and UTF-8 split between chunks', async () => {
  await assert.rejects(boundedText(new Response('a', { headers: { 'content-length': MAX_BYTES + 1 } })), /TOO_LARGE/);
  await assert.rejects(boundedText(new Response(new Uint8Array(MAX_BYTES + 1))), /TOO_LARGE/);
  const bytes = new TextEncoder().encode(vtt);
  const stream = new ReadableStream({ start(controller) {
    for (const b of bytes) controller.enqueue(Uint8Array.of(b));
    controller.close();
  } });
  assert.equal(await boundedText(new Response(stream)), vtt);
});

test('only plain VTT accepted, frame exit prevents another request', async t => {
  let mime;
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response(vtt, { headers: { 'content-type': mime } }));
  const get = requester(origin, [], () => true);
  for (mime of ['application/json','text/html']) assert.equal((await get('/file', 'vtt')).data, undefined);
  mime = 'text/vtt';
  assert.equal((await retrieve(get, row, {})).vtt, vtt);
  await assert.rejects(requester(origin, [], () => false)('/file', 'vtt'), /FRAME_GONE/);
  assert.equal(stub.mock.callCount(), 3);
});

test('HTML shell uses sniffed data or standalone player, not unverified DOM rows', async () => {
  const cached = { data: [{ lesson: { id: 'cached' } }] };
  const ctx = { section: 'sec' };
  const get = async () => ({ error: 'HTML_SHELL' });
  const doc = { ...empty, querySelectorAll: () => [{ getAttribute: () => 'dom', querySelector: () => null }] };
  assert.equal((await scan(get, ctx, doc, cached)).source, 'sniffed');
  assert.equal((await scan(get, ctx, empty, cached)).source, 'sniffed');
  const standalone = await scan(get, row, empty);
  assert.equal(standalone.source, 'player');
  assert.equal(standalone.lessons[0].mediaId, mediaId);
});

test('resolve directly via classroom or passive hint without the ANU 404 lesson probe', async () => {
  const get = async (path, kind) => {
    assert.equal(kind, 'html');
    assert.equal(path, '/lesson/l1/classroom?focus=Video');
    return { data: '/medias/' + mediaId };
  };
  assert.deepEqual(await retrieve(get, { lessonId: 'l1' }, {}), { resolved: [mediaId] });
  assert.deepEqual(await retrieve(assert.fail, { lessonId: 'l1' }, { mediaId }), { resolved: [mediaId] });
});

test('original preferred, then JSON, then captions, finally no transcript', async () => {
  const url = 'https://captions.echo360.net.au/captions.en.vtt';
  for (const via of ['original','json','cdn','missing']) {
    const calls = [];
    const get = async (path, kind) => {
      calls.push(path);
      if (via === 'original') return { data: vtt };
      if (kind === 'json' && via === 'json') return { data: { data: { contentJSON: { cues: [{ start: 0, end: 1, text: 'Hello' }] } } } };
      if (kind === 'html') return { data: '"' + url + '"' };
      if (path === url && via === 'cdn') return { data: vtt };
      return { error: 'NO_TRANSCRIPT_404' };
    };
    const result = await retrieve(get, row, {});
    assert.match(calls[0], /lessons\/l%3A1\/medias\/.+\/transcript-file\?format=vtt$/);
    if (via === 'original') assert.equal(calls.length, 1);
    if (via === 'json') assert.match(result.vtt, /Hello/);
    else if (via === 'missing') assert.equal(result.error, 'NO_TRANSCRIPT_404');
    else assert.equal(result.vtt, vtt);
  }
});

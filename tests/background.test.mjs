import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCourse, enqueue, setStatus } from '../extension/lib/state.js';
import { worker, one, two } from './worker-fixture.mjs';

const key = 'echo360.net.au/a';
const mediaId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const item = { lessonId: 'L1', mediaId, date: '2026-09-28', title: '讲座' };
const text = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n你好 🌏\n';
const popup = { url: 'chrome-extension://extension/popup.html' };
const sender = { url: 'https://echo360.net.au/section/a/home', tab: { id: 1 }, frameId: 1, documentId: 'first' };

function event() {
  return { addListener(fn) { this.fire = fn; } };
}
function store(data = {}) {
  return { get: async () => structuredClone(data), set: async patch => Object.assign(data, structuredClone(patch)) };
}
async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await sleep(20);
  }
  assert.fail('background did not reach expected state');
}

test('worker resumes only pending rows, guards own filename and serializes dispatch', async t => {
  const course = createCourse('MGMT7250');
  enqueue(course, [item, { ...item, mediaId: mediaId.replaceAll('a', 'b'), lessonId: 'L2' }]);
  setStatus(Object.values(course.records)[1], 'done');
  const data = { autoSync: true, courses: { [key]: course } };
  const runtime = { onMessage: event(), id: 'extension', getURL: name => 'chrome-extension://extension/' + name };
  const calls = [], downloads = [], suggested = [];
  const chrome = {
    runtime, storage: { session: store(), local: store(data) },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    alarms: { onAlarm: event(), get: async () => null, create: async (name, opt) => {
      assert.equal(name, 'resume');
      assert.equal(opt.periodInMinutes, 1);
    } },
    tabs: {
      onRemoved: event(),
      async sendMessage(tabId, job, options) {
        calls.push({ tabId, job: structuredClone(job), options, time: performance.now() });
        return job.row ? { vtt: text } : { source: 'api', lessons: [item] };
      }
    },
    downloads: {
      onChanged: event(), onDeterminingFilename: event(),
      async download(opts) {
        downloads.push(opts);
        for (const byExtensionId of ['other', runtime.id]) {
          this.onDeterminingFilename.fire({ byExtensionId, url: opts.url }, result => suggested.push(result));
        }
        // Simulate completion before the download ID has been returned.
        this.onChanged.fire({ id: downloads.length, state: { current: 'complete' } });
        return downloads.length;
      },
      search: async ({ id }) => [{ id, exists: true, state: 'complete' }]
    }
  };
  globalThis.chrome = chrome;
  t.after(() => { delete globalThis.chrome; });
  await import('../extension/background.js');
  const send = (msg, from = popup) => new Promise(resolve => runtime.onMessage.fire(msg, from, resolve));
  const hello = { type: 'hello', ctx: { key, section: 'a', iframe: true }, changed: true };
  await send(hello, sender);
  const status = () => data.courses[key].records['m:' + mediaId].status;
  await until(() => status() === 'done');
  assert.deepEqual(calls.map(c => c.job.row?.lessonId), [undefined, 'L1']);
  assert.ok(calls[1].time - calls[0].time >= 345);
  assert.deepEqual(calls[1].options, { documentId: sender.documentId });
  assert.equal(downloads.length, 1);
  const [opts] = downloads;
  assert.equal(opts.saveAs, false);
  assert.equal(opts.filename, 'EchoTranscripts/MGMT7250/W01_2026-09-28_讲座.vtt');
  assert.match(opts.url, /^data:text\/vtt;charset=utf-8;base64,/);
  assert.equal(Buffer.from(opts.url.split(',')[1], 'base64').toString(), text);
  assert.deepEqual(suggested, [undefined, { filename: opts.filename, conflictAction: 'uniquify' }]);
  assert.doesNotMatch(JSON.stringify(data), /WEBVTT|你好|base64/);
  await send({ type: 'auto', value: false });
  chrome.downloads.onChanged.fire({ id: 1, exists: { current: false } });
  await until(() => status() === 'missing');
  await send(hello, sender);
  assert.equal(status(), 'missing');
  await send({ type: 'scan', tabId: 1 });
  await until(() => status() === 'done' && downloads.length === 2);
  await until(() => calls.length === 4);
  await sleep(400);
  assert.equal((await send({ type: 'state', tabId: 1 })).courses[0].done, 2);
  await send({ type: 'bye' }, sender);
  assert.equal((await send({ type: 'state', tabId: 1 })).courses[0].online, false);
});

// Capture only the two-second grace timer. Other queue delays use the worker
// fixture's fast clock so the assertions do not depend on wall-clock timing.
async function withUi(t, options = {}) {
  const events = [], timers = new Set();
  const clear = globalThis.clearTimeout;
  t.mock.method(globalThis, 'clearTimeout', id => {
    if (!timers.delete(id)) clear(id);
  });
  const w = await worker(t, {
    ...options,
    grace(fn) { timers.add(fn); return fn; },
    download(id) {
      events.push('download');
      return options.download ? options.download(id) : id;
    }
  });
  w.api.downloads.setUiOptions = async ({ enabled }) => {
    await Promise.resolve();
    events.push(enabled ? 'restore' : 'mute');
    await options.setUi?.(enabled);
  };
  async function finishGrace() {
    assert.equal(timers.size, 1);
    const [fn] = timers;
    timers.clear();
    await fn();
  }
  return { ...w, events, timers, finishGrace };
}

test('UI mutes once before a batch, waits for the last saving row and restores after grace', async t => {
  const w = await withUi(t, { rows: [one, two], search: id =>
    [{ id, state: id === 2 ? 'in_progress' : 'complete', exists: true }] });
  await w.hello();
  await w.idle();
  assert.deepEqual(w.events, ['mute', 'download', 'download']);
  assert.equal(w.local.uiMuted, true);
  assert.equal(w.timers.size, 0);
  w.api.downloads.onChanged.fire({ id: 99, state: { current: 'complete' } });
  await w.idle();
  assert.equal(w.timers.size, 0);
  w.api.downloads.onChanged.fire({ id: 2, state: { current: 'complete' } });
  assert.equal((await w.idle())[0].done, 2);
  assert.deepEqual(w.events, ['mute', 'download', 'download']);
  await w.finishGrace();
  assert.deepEqual(w.events, ['mute', 'download', 'download', 'restore']);
  assert.equal(w.local.uiMuted, false);
});

test('a forced scan mutes before searching history and restores after grace without downloading', async t => {
  const w = await withUi(t, { rows: [one, two], search(id) {
    w.events.push('search');
    return [{ id, state: 'complete', exists: true }];
  } });
  await w.hello();
  await w.idle();
  await w.finishGrace();
  w.events.length = 0;
  await w.send({ type: 'scan', tabId: 1 });
  assert.equal((await w.idle())[0].done, 2);
  assert.deepEqual(w.events, ['mute', 'search', 'search']);
  await w.finishGrace();
  assert.deepEqual(w.events, ['mute', 'search', 'search', 'restore']);
  assert.equal(w.local.uiMuted, false);
  assert.equal(w.files.length, 2);
});

test('a second batch cancels a pending restore and does not toggle the UI twice', async t => {
  const w = await withUi(t);
  await w.hello();
  await w.idle();
  const [oldTimer] = w.timers;
  assert.ok(oldTimer);
  await w.hello('b', 2);
  await w.idle();
  assert.equal(w.timers.has(oldTimer), false);
  await w.finishGrace();
  assert.deepEqual(w.events, ['mute', 'download', 'download', 'restore']);
});

for (const reason of ['USER_CANCELED', 'SAVEAS_BLOCKED']) {
  test('restore UI after ' + reason, async t => {
    const w = await withUi(t, { download() { throw Error(reason); } });
    await w.hello();
    const [course] = await w.idle();
    assert.equal(course.failed, 1);
    assert.equal(w.files.length, reason === 'USER_CANCELED' ? 1 : 2);
    await w.finishGrace();
    assert.equal(w.local.uiMuted, false);
    assert.deepEqual(w.events.filter(e => e !== 'download'), ['mute', 'restore']);
  });
}

test('worker eviction during grace restores the persisted mute on next startup', async t => {
  const w = await withUi(t);
  await w.hello();
  await w.idle();
  assert.equal(w.local.uiMuted, true);
  w.timers.clear();
  await w.restart();
  await w.idle();
  assert.deepEqual(w.events, ['mute', 'download', 'restore']);
  assert.equal(w.local.uiMuted, false);
});

test('startup rechecks a stale saving row when completion happened during eviction', async t => {
  let state = 'in_progress';
  const w = await withUi(t, { search: id => [{ id, state }] });
  await w.hello();
  await w.idle();
  assert.deepEqual(w.events, ['mute', 'download']);
  state = 'complete';
  await w.restart();
  assert.equal((await w.idle())[0].done, 1);
  assert.equal(w.local.courses[key].records['m:' + one.mediaId].status, 'done');
  assert.deepEqual(w.events, ['mute', 'download', 'restore']);
  assert.equal(w.local.uiMuted, false);
});

test('restart during a save waits for cancellation and resume retries a rejected restore', async t => {
  let refused = true;
  const w = await withUi(t, {
    search: id => [{ id, state: 'in_progress' }],
    setUi(enabled) { if (enabled && refused) throw Error('busy'); }
  });
  await w.hello();
  await w.idle();
  await w.restart();
  await w.idle();
  assert.deepEqual(w.events, ['mute', 'download']);
  w.api.downloads.onChanged.fire({ id: 1, error: { current: 'USER_CANCELED' } });
  assert.ok((await w.idle())[0].savePaused);
  await w.finishGrace();
  assert.equal(w.local.uiMuted, true);
  refused = false;
  w.api.alarms.onAlarm.fire({ name: 'resume' });
  await w.idle();
  await w.finishGrace();
  assert.deepEqual(w.events, ['mute', 'download', 'restore', 'restore']);
  assert.equal(w.local.uiMuted, false);
});

test('diagnostic export outside the queue also restores only after completion', async t => {
  const w = await withUi(t, { search: id => [{ id, state: 'in_progress' }] });
  const id = await w.send({ type: 'export' });
  assert.deepEqual(w.events, ['mute', 'download']);
  assert.equal(w.timers.size, 0);
  await w.restart();
  await w.idle();
  assert.deepEqual(w.events, ['mute', 'download']);
  w.api.downloads.onChanged.fire({ id, state: { current: 'complete' } });
  await w.idle();
  await w.finishGrace();
  assert.deepEqual(w.events, ['mute', 'download', 'restore']);
  assert.equal(w.local.uiMuted, false);
});

for (const mode of ['absent', 'throws', 'rejects']) {
  test('downloads still succeed when setUiOptions ' + mode, async t => {
    const w = await withUi(t);
    if (mode === 'absent') delete w.api.downloads.setUiOptions;
    else w.api.downloads.setUiOptions = () => {
      if (mode === 'throws') throw Error('unsupported');
      return Promise.reject(Error('unsupported'));
    };
    await w.hello();
    assert.equal((await w.idle())[0].done, 1);
    assert.equal(w.files.length, 1);
    assert.ok(!w.local.uiMuted);
    assert.equal(w.timers.size, 0);
  });
}

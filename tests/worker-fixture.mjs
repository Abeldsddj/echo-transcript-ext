import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const site = 'echo360.net.au';
const key = site + '/a';
const one = { lessonId: 'first', mediaId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', date: '2026-10-12', title: 'Class' };
const two = { ...one, lessonId: 'second', mediaId: one.mediaId.replaceAll('a', 'b') };
const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nprivate lecture\n';
const popup = { url: 'chrome-extension://id/popup.html' };
const event = () => ({ addListener(fn) { this.fire = fn; } });
const storage = data => ({ get: async () => structuredClone(data), set: async patch => Object.assign(data, structuredClone(patch)) });
let instance = 0;

async function worker(t, options = {}) {
  const local = {}, session = {}, calls = [], files = [];
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) =>
    ms === 2000 && options.grace ? options.grace(fn) : timer(fn, ms === 92000 ? 20 : 1));
  const api = globalThis.chrome = {
    storage: { local: storage(local), session: options.noSession ? undefined : storage(session) },
    action: { setBadgeText({text}) { this.text = text; }, setBadgeBackgroundColor() {} },
    runtime: { id: 'id', onMessage: event(), getURL: name => 'chrome-extension://id/' + name,
      getManifest: () => ({ version: '1.0' }) },
    alarms: { get: async () => true, onAlarm: event() },
    tabs: { onRemoved: event(), async sendMessage(tabId, job) {
      calls.push(job);
      if (options.reply) return options.reply(job, tabId);
      return job.row ? { vtt } : { source: 'api', lessons: options.rows || [one] };
    } },
    downloads: {
      onChanged: event(), onDeterminingFilename: event(),
      async download({ filename }) {
        files.push(filename);
        if (options.download) return options.download(files.length);
        return files.length;
      },
      search: async ({ id }) => options.search ? options.search(id) : [{ id, state: 'complete', exists: true }]
    }
  };
  t.after(() => { delete globalThis.chrome; });
  const restart = () => import('../extension/background.js?review=' + ++instance);
  await restart();
  const send = (msg, sender = popup) => new Promise(resolve => api.runtime.onMessage.fire(msg, sender, resolve));
  const hello = (part = 'a', tab = 1, host = site) => {
    const player = part.startsWith('player/');
    return send({ type: 'hello', changed: true, name: 'MGMT7250', ctx: {
      key: host + '/' + part, section: player ? '' : part, lessonId: player ? part.slice(7) : ''
    } }, { tab: { id: tab }, documentId: 'doc' + tab, frameId: 0, url: 'https://' + host + '/' });
  };
  async function idle() {
    for (let i = 0; i < 100; i++) {
      await sleep(5);
      const state = await send({ type: 'state', tabId: 1 });
      assert.equal(state.storageError, false);
      if (!state.syncing && !state.courses.some(c => c.busy)) return state.courses;
    }
    assert.fail('queue still running');
  }
  return { local, session, calls, files, hello, send, idle, api, restart };
}

export { site, key, one, two, vtt, worker };

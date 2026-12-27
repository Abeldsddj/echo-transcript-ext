import {
  backoff, counts, createCourse, downloadChanged, eligible, enqueue, keyOf, knownSectionRow,
  limited, nextPending, pause, RETRY_BASE, setStatus
} from './lib/state.js';
import { createSyncEngine, DEFAULT_ECHO, canvasOrigin, ltiCooldown, VISIT_INTERVAL, POLL_INTERVAL } from './lib/sync-engine.js';
import { echoOrigin, scheduledSection, validVtt } from './lib/echo-parser.js';
import { relativePath } from './lib/naming.js';
import { report, safeCode, safeHost, safeTrace } from './lib/diagnostics.js';

const frames = new Map(), scans = new Map(), manual = new Set(), pendingFilenames = new Map();
const traces = [], errors = [];
let autoSync, courses, limits, running = false, activeKey = '', storageError = false;
let openingSince = 0, engine, sync;
let restoreNeeded = false, uiMuted = false, uiOpening = 0, restoreTimer;
let uiChanges = Promise.resolve();
const reportDownloads = new Set();
const ready = (async () => {
  const data = await chrome.storage.local.get(['autoSync', 'courses', 'limits', 'sync', 'uiMuted', 'uiReports']);
  autoSync = data.autoSync !== false;
  courses = data.courses || {};
  limits = data.limits || {};
  sync = data.sync || { echo: DEFAULT_ECHO };
  sync.echo = echoOrigin(sync.echo) || DEFAULT_ECHO;
  if (!canvasOrigin(sync.canvas)) delete sync.canvas;
  if (typeof sync.ltiAfter === 'number') {
    const until = sync.ltiAfter;
    sync.ltiAfter = until > Date.now() && sync.canvas ?
      { [sync.canvas + '|' + sync.echo]: { attempts: 1, until } } : {};
  }
  engine = createSyncEngine({ fetch: (...args) => fetch(...args), storage: { sync, courses, limits }, persist: save, download });
  const session = await chrome.storage.session?.get(['frames', 'scans', 'manual', 'traces', 'errors']) || {};
  traces.push(...(session.traces || []).slice(-50).map(safeTrace));
  errors.push(...(session.errors || []).filter(safeCode).slice(-10));
  for (const f of session.frames || []) frames.set(f.documentId, f);
  for (const key of sync.resume || []) if (courses[key]?.enrolled) scans.set(key, false);
  for (const [key, value] of session.scans || []) scans.set(key, value);
  for (const key of session.manual || []) manual.add(key);
  if (!await chrome.alarms.get('resume')) await chrome.alarms.create('resume', { periodInMinutes: 1 });
  if (data.uiMuted) {
    restoreNeeded = uiMuted = true;
    for (const id of data.uiReports || []) reportDownloads.add(id);
    await checkReports();
    // The previous worker may have missed the final onChanged event.
    let completed = false;
    for (const course of values()) {
      const row = saving(course);
      if (!row) continue;
      await reconcile(row).catch(() => {}); // The resume alarm also reconciles saves.
      if (row.status !== 'saving') completed = true;
    }
    await changeDownloadUi(false);
    if (completed) await save().catch(fault);
  }
})();

const values = () => Object.values(courses);
const frameFor = key => [...frames.values()].reverse().find(f => f.key === key);
const enabled = key => courses[key]?.enabled !== false && (autoSync || manual.has(key));
const backgroundReady = c => c.enrolled && !sync.blocked && 'https://' + c.host === sync.echo;
const reachable = key => backgroundReady(courses[key]) || !!frameFor(key);
const syncCooling = () => limits[new URL(sync.echo).hostname]?.retryAfter > Date.now() ||
  !!(limited(sync.error) && (sync.pendingCanvas || sync.canvas) && limits[new URL(sync.pendingCanvas || sync.canvas).hostname]?.retryAfter > Date.now());
const retryAt = course => limits[course.host]?.retryAfter || 0;
const cooling = course => retryAt(course) > Date.now();
const saving = course => Object.values(course.records).find(r => r.status === 'saving');
const savePaused = () => values().some(c => c.enabled !== false && c.savePaused);

// setUiOptions affects the entire browser profile. Serialize transitions so a
// new download cannot race a previous batch's asynchronous restore.
const uiBusy = () => running || uiOpening || reportDownloads.size || values().some(saving);
function changeDownloadUi(mute) {
  if (typeof chrome.downloads.setUiOptions !== 'function') return;
  if (mute && restoreTimer) {
    clearTimeout(restoreTimer);
    restoreTimer = undefined;
  }
  uiChanges = uiChanges.then(async () => {
    if (mute && !uiMuted) {
      // Persist intent first: a worker can be evicted immediately after muting.
      await chrome.storage.local.set({ uiMuted: true });
      try {
        await chrome.downloads.setUiOptions({ enabled: false });
        restoreNeeded = uiMuted = true;
      } catch {
        if (!restoreNeeded) await chrome.storage.local.set({ uiMuted: false });
      }
    } else if (!mute && restoreNeeded && !uiBusy()) {
      uiMuted = false;
      await chrome.downloads.setUiOptions({ enabled: true });
      await chrome.storage.local.set({ uiMuted: false, uiReports: [] });
      restoreNeeded = false;
    }
  }).catch(() => {}); // Optional UI control must never fail a save. Resume retries restoration.
  return uiChanges;
}

function restoreWhenIdle() {
  if (!restoreNeeded || restoreTimer || uiBusy()) return;
  restoreTimer = setTimeout(() => {
    restoreTimer = undefined;
    return changeDownloadUi(false);
  }, 2000);
}

// Diagnostic exports bypass the lesson queue and have no "saving" row.
async function checkReports() {
  for (const id of reportDownloads) {
    try {
      const [item] = await chrome.downloads.search({ id });
      if (item?.state === 'in_progress' && (!item.byExtensionId || item.byExtensionId === chrome.runtime.id)) continue;
    } catch {} // If history is unavailable, prefer restoring the user's UI.
    reportDownloads.delete(id);
  }
}

function sessionSave() {
  return chrome.storage.session?.set({ frames: [...frames.values()], scans: [...scans], manual: [...manual], traces, errors });
}

function badge() {
  const totals = values().filter(c => c.enabled !== false).map(counts);
  const sum = key => totals.reduce((n, c) => n + c[key], 0);
  const warning = storageError || sync.error || values().some(c => c.enabled !== false && (c.paused || c.error && c.error !== 'NO_LESSONS')) || sum('failed') || sum('missing');
  const text = warning ? '!' : !autoSync && !manual.size ? '关' : sum('pending') ?
    (sum('total') - sum('pending')) + '/' + sum('total') : activeKey ? '…' : sum('total') ? '✓' : '';
  chrome.action.setBadgeBackgroundColor({ color: warning ? '#B54C16' : '#087960' });
  chrome.action.setBadgeText({ text });
}

async function save() {
  try {
    // Session storage disappears when the browser exits. Resume unfinished
    // syllabus scans without persisting manual redownload instructions.
    sync.resume = autoSync ? [...scans.keys()].filter(k => courses[k]?.enrolled && enabled(k)) : [];
    await chrome.storage.local.set({ courses, autoSync, limits, sync });
    storageError = false;
  } catch {
    storageError = true;
    throw Error('STORAGE_ERROR');
  } finally { badge(); }
}

function rememberError(code) {
  if (!safeCode(code)) return;
  errors.push(code);
  if (errors.length > 10) errors.shift();
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const filename = item.byExtensionId === chrome.runtime.id && pendingFilenames.get(item.url);
  if (filename) {
    pendingFilenames.delete(item.url);
    suggest({ filename, conflictAction: 'uniquify' });
  } else suggest();
});

async function saveFile(url, filename, isReport = false) {
  uiOpening++;
  await changeDownloadUi(true);
  pendingFilenames.set(url, filename);
  try {
    const id = await chrome.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' });
    if (isReport && uiMuted) {
      reportDownloads.add(id);
      await chrome.storage.local.set({ uiReports: [...reportDownloads] }).catch(() => {});
      await checkReports();
    }
    // Bound the lifetime of the map entry if a browser skips filename determination.
    if (pendingFilenames.has(url)) setTimeout(() => pendingFilenames.delete(url), 30000);
    return id;
  } catch (e) {
    pendingFilenames.delete(url);
    throw e;
  } finally {
    uiOpening--;
    restoreWhenIdle();
  }
}

function changed(delta) {
  const row = downloadChanged(courses, delta);
  if (row?.lastError) rememberError(row.lastError);
  return !!row;
}

chrome.downloads.onChanged.addListener(delta => {
  if (delta.state || delta.error || delta.exists?.current === false) ready.then(async () => {
    if ((delta.error || ['complete', 'interrupted'].includes(delta.state?.current)) && reportDownloads.delete(delta.id)) {
      restoreWhenIdle();
    }
    if (delta.exists?.current === false) {
      const row = values().flatMap(c => Object.values(c.records)).find(r => r.downloadId === delta.id && r.status === 'done');
      if (row) {
        const [item] = await chrome.downloads.search({ id: delta.id });
        if (item && !belongsTo(row, item)) {
          if (row.downloadId === delta.id) delete row.downloadId;
          await save();
          return;
        }
      }
    }
    if (changed(delta)) {
      await save();
      await sessionSave();
      start();
    }
  }).catch(fault);
});

// A tiny data URL can complete before download() resolves. Search also reconciles
// interrupted saves when a browser or service worker restarts.
async function reconcile(row) {
  const id = row.downloadId;
  if (id == null) return;
  // Chrome can show its download bubble when search discovers a missing file.
  await changeDownloadUi(true);
  const [item] = await chrome.downloads.search({ id });
  if (row.downloadId !== id) return;
  // A filename may still be provisional while a save dialog is open.
  if (row.status === 'saving' && item?.state === 'in_progress' &&
      (!item.byExtensionId || item.byExtensionId === chrome.runtime.id)) return;
  if (item && belongsTo(row, item)) changed({ id, state: { current: item.state }, error: { current: item.error }, exists: { current: item.exists } });
  else if (row.status === 'saving') setStatus(row, 'failed', 'DOWNLOAD_INTERRUPTED');
  else if (row.status === 'done') delete row.downloadId;
}

function belongsTo(row, item) {
  return (!item.byExtensionId || item.byExtensionId === chrome.runtime.id) &&
    (!item.filename || !row.relativePath || samePath(item.filename, row.relativePath));
}

function samePath(filename, expected) {
  const path = filename.replaceAll('\\', '/').normalize().toLowerCase();
  const suffix = '/' + expected.normalize().toLowerCase();
  return ('/' + path).endsWith(suffix) || ('/' + path.replace(/ \(\d+\)\.vtt$/, '.vtt')).endsWith(suffix);
}

function downloadError(e) {
  if (/cancel/i.test(e?.message)) return 'USER_CANCELED';
  return /filename|file name|invalid path/i.test(e?.message) ? 'INVALID_FILENAME' : 'SAVEAS_BLOCKED';
}

async function download(course, row, text) {
  if (!validVtt(text)) return setStatus(row, 'failed', 'INVALID_VTT');
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  const url = 'data:text/vtt;charset=utf-8;base64,' + btoa(binary);
  const records = Object.values(course.records);
  const first = records.map(r => r.date).filter(Boolean).sort()[0];
  const used = values().flatMap(c => Object.values(c.records).map(r => r.relativePath).filter(Boolean));
  row.relativePath ||= relativePath(course.name, row, first, used);
  row.bytes = bytes.length;
  openingSince = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      row.downloadId = await saveFile(url, row.relativePath);
      break;
    } catch (e) {
      const code = downloadError(e);
      rememberError(code);
      delete row.relativePath;
      if (code === 'USER_CANCELED') course.savePaused = true;
      if (attempt || course.savePaused) {
        openingSince = 0;
        return setStatus(row, 'failed', code);
      }
      // Neither directory nor filename should depend on the rejected metadata.
      let index = 1;
      do {
        row.relativePath = 'EchoTranscripts/Recovered/Lecture_' + index++ + '.vtt';
      } while (used.includes(row.relativePath));
    }
  }
  openingSince = 0;
  setStatus(row, 'saving');
  await save();
  await reconcile(row);
  if (row.status !== 'saving') pendingFilenames.delete(url);
}

function plan(key, force = false) {
  if (!courses[key]) return;
  if (force) {
    if (courses[key].paused || cooling(courses[key]) || values().some(saving)) return;
    courses[key].savePaused = false;
    manual.add(key);
  }
  if (enabled(key) && !courses[key].paused) scans.set(key, scans.get(key) || force);
}

async function hello({ ctx, changed, name }, sender) {
  const { documentId, frameId, tab } = sender;
  const url = new URL(sender.url);
  if (!tab || !documentId || url.protocol !== 'https:' || !safeHost(url.hostname)) return;
  const old = frames.get(documentId);
  for (const f of frames.values()) {
    if (f.tabId === tab.id && f.frameId === frameId) frames.delete(f.documentId);
  }
  if (ctx && ctx.key === url.hostname + '/' + (ctx.section || 'player/' + ctx.lessonId)) {
    const section = scheduledSection(ctx.lessonId) || ctx.section;
    const key = section ? url.hostname + '/' + section : ctx.key;
    // With an enrollment index, an unlinked player cannot safely imply consent.
    if (values().some(c => c.enrolled) &&
        (url.origin !== sync.echo || ctx.lessonId && !courses[key]?.enrolled)) {
      frames.set(documentId, { key, lessonId: ctx.lessonId, mediaId: ctx.mediaId, documentId, frameId, tabId: tab.id, seen: Date.now() });
      return sessionSave();
    }
    const course = courses[key] ||= createCourse(name || '单节录像');
    const mediaId = ctx.mediaId || (old?.key === key && old.lessonId === ctx.lessonId ? old.mediaId : '');
    frames.set(documentId, { key, lessonId: ctx.lessonId, mediaId, documentId, frameId, tabId: tab.id, seen: Date.now() });
    if (!old || old.key !== key || changed) {
      Object.assign(course, { host: url.hostname, iframe: ctx.iframe, sectionIdDetected: !!section });
      if (course.paused && !(course.accessAfter > Date.now()) && documentId !== course.pausedDocument && !old) {
        course.paused = false;
        course.error = '';
      }
      plan(key);
      await save();
    }
  }
  await sessionSave();
  start();
}

function requestSync(manualRun = false, visit = '') {
  if (!autoSync && !manualRun || syncCooling() || activeKey === '@discover') return;
  if (visit && !manualRun) {
    if (!sync.error && Date.now() - sync.lastSuccess < VISIT_INTERVAL) return;
    const debounce = visit === 'canvas-visit' && sync.error === 'CANVAS_LOGIN' ? 10000 : 120000;
    if (sync.error && (Date.now() - sync.lastCheck < debounce ||
        sync.retryAt > Date.now() || ltiCooldown(sync) > Date.now())) return;
  }
  sync.requested = manualRun || sync.requested === 'manual' ? 'manual' : 'auto';
}

async function discover(checkCourse) {
  const manualRun = sync.requested === 'manual';
  const candidate = checkCourse ? '' : sync.pendingEcho;
  const canvas = sync.pendingCanvas || sync.canvas;
  // Keep the request durable until this attempt finishes (including LTI).
  const result = await engine.discover({ candidate, verify: !!checkCourse });
  if (candidate && sync.pendingEcho === candidate) delete sync.pendingEcho;
  const followUp = sync.pendingEcho || canvas !== (sync.pendingCanvas || sync.canvas);
  if (!checkCourse && !followUp) sync.requested = '';
  traces.push(...result.traces.map(safeTrace));
  if (traces.length > 50) traces.splice(0, traces.length - 50);
  if (result.ignored) return;
  if (result.verified) {
    checkCourse.accessAfter = Date.now() + RETRY_BASE;
    return;
  }
  sync.lastCheck = Date.now();
  sync.blocked = ['CANVAS_LOGIN', 'LTI_FAILED', 'LTI_NEEDS_INTERACTION'].includes(result.error);
  if (result.error === 'NETWORK') {
    const attempt = Math.min(sync.networkFailures || 0, 2);
    sync.networkFailures = attempt + 1;
    sync.retryAt = Date.now() + [1, 5, 15][attempt] * 60000;
    for (const [key, c] of Object.entries(courses)) if (backgroundReady(c)) plan(key, manualRun);
  } else {
    delete sync.networkFailures;
    delete sync.retryAt;
  }
  if (result.error) {
    rememberError(result.error);
    if (limited(result.error) && syncCooling()) sync.requested = manualRun ? 'manual' : 'auto';
    for (const f of frames.values()) if (courses[f.key] && (!courses[f.key].enrolled || !limited(result.error))) plan(f.key, manualRun);
    return;
  }
  for (const key of result.keys) {
    if (courses[key].enabled) plan(key, manualRun);
    else { scans.delete(key); manual.delete(key); }
  }
}

function nextJob() {
  // Wait for the first save dialog to close before offering another file.
  if (values().some(saving)) return;
  if (sync.requested && (autoSync || sync.requested === 'manual') && !syncCooling()) return { key: '@discover' };
  if (savePaused()) return;
  for (const [key, force] of scans) {
    const c = courses[key];
    if (c && enabled(key) && reachable(key) && !c.paused && !c.savePaused && !cooling(c)) return { key, force };
  }
  let retry;
  for (const [key, course] of Object.entries(courses)) {
    if (!enabled(key) || !reachable(key) || course.savePaused || cooling(course)) continue;
    if (!course.sectionIdDetected) {
      for (const [id, entry] of Object.entries(course.records)) {
        if (entry.status === 'pending' && knownSectionRow(courses, course.host, entry)) delete course.records[id];
      }
    }
    const row = nextPending(course);
    if (row && !row.failures) return { key, row };
    if (row) retry ||= { key, row };
    else manual.delete(key);
  }
  return retry;
}

function queueRows(course, rows, force = false) {
  if (!course.sectionIdDetected) {
    rows = rows.filter(row => !knownSectionRow(courses, course.host, row));
  }
  enqueue(course, rows, force);
}

function adoptPlayerRows(course, rows) {
  for (const row of rows) {
    const from = courses[course.host + '/player/' + row.lessonId];
    if (!from || from === course) continue;
    for (const [key, entry] of Object.entries(from.records)) {
      if (entry.lessonId !== row.lessonId || course.records[key]) continue;
      course.records[key] = entry;
      delete from.records[key];
    }
  }
}

async function frameJob(f, key, row) {
  let result, timer;
  const deadline = Date.now() + 90000;
  try {
    result = await Promise.race([
      chrome.tabs.sendMessage(f.tabId, { type: 'job', key, row, deadline }, { documentId: f.documentId }),
      new Promise(resolve => {
        timer = setTimeout(() => { rememberError('FRAME_TIMEOUT'); resolve(null); }, 92000);
      })
    ]);
  } catch {} finally { clearTimeout(timer); }
  if (!result || result.error === 'FRAME_GONE' || frames.get(f.documentId)?.key !== key) {
    if (frames.get(f.documentId)?.key === key) frames.delete(f.documentId);
    return null;
  }
  return result;
}

async function execute({ key, row, force }) {
  if (key === '@discover') return discover();
  const course = courses[key], f = frameFor(key);
  if (!row && force) {
    for (const r of Object.values(course.records)) if (r.status === 'done') await reconcile(r);
  }
  const result = await engine.run(course, row, backgroundReady(course),
    f ? () => frameJob(f, key, row) : null);
  if (!result || !enabled(key) && !result.saved) return;
  if (!row && scans.get(key) === force) scans.delete(key);
  traces.push(...(result.traces || []).map(safeTrace));
  if (traces.length > 50) traces.splice(0, traces.length - 50);
  const error = result.error ? safeCode(result.error) || 'NETWORK' : '';
  if (error) rememberError(error);
  const previouslyLimited = limited(course.error);
  if (previouslyLimited) course.error = '';
  if (row && error === 'SERVER_ERROR') {
    // A single broken asset should not block other recordings. Two distinct
    // consecutive failures on the same host indicate a wider outage.
    const previous = sync.serverFailure;
    const resource = keyOf(row);
    setStatus(row, 'failed', error);
    if (result.retryAfter > Date.now()) row.retryAfter = result.retryAfter;
    if (previous?.host !== course.host || previous.resource === resource || previous.until <= Date.now()) {
      sync.serverFailure = { host: course.host, resource, until: Date.now() + RETRY_BASE };
      return;
    }
  }
  delete sync.serverFailure;
  if (limited(error)) {
    const limit = limits[course.host] = backoff(limits[course.host], result.retryAfter);
    course.error = error;
    if (row) {
      if (error === 'RATE_LIMIT') setStatus(row, 'failed', error);
      row.retryAfter = limit.retryAfter;
    } else if (limit.strikes < 4) scans.set(key, force);
    return;
  }
  if (!error && (result.saved || !row && previouslyLimited &&
      !Object.values(course.records).some(r => limited(r.lastError)))) delete limits[course.host];
  if (error === 'AUTH_401' || error === 'LOGIN_REDIRECT') {
    pause(course, f?.documentId || '', error);
    scans.delete(key);
    if (backgroundReady(course)) {
      const wasManual = manual.has(key);
      manual.delete(key);
      const pending = sync.requested;
      sync.requested ||= wasManual ? 'manual' : 'auto';
      await save();
      await discover(course);
      if (!sync.pendingEcho && !syncCooling()) sync.requested = pending || '';
      if (sync.blocked && frameFor(key)) {
        // Background authorization failed. Try the live page once. If its
        // session is also unavailable it will pause without another launch.
        course.paused = false;
        plan(key, wasManual);
      }
    } else manual.delete(key);
  } else if (!row) {
    const rows = result.lessons || [];
    if (f?.lessonId) f.mediaId ||= rows.find(r => r.lessonId === f.lessonId)?.mediaId;
    course.error = error || (rows.length ? '' : 'NO_LESSONS');
    if (!course.enrolled) course.name = result.name || course.name;
    course.source = result.source || 'none';
    course.paginated = !!result.paginated;
    adoptPlayerRows(course, rows);
    if (!error) {
      if (force === 'redownload') {
        for (const entry of Object.values(course.records)) {
          if (entry.status === 'done') setStatus(entry, 'pending');
        }
      }
      queueRows(course, rows, force);
    }
  } else if (result.resolved) {
    if (f?.lessonId === row.lessonId) f.mediaId ||= result.resolved[0];
    const rows = result.resolved.map(mediaId => ({ lessonId: row.lessonId, title: row.title, date: row.date, mediaId }));
    queueRows(course, rows);
    if (!course.sectionIdDetected && rows.some(r => knownSectionRow(courses, course.host, r))) {
      delete course.records[keyOf(row)];
    }
  } else if (!result.saved) {
    setStatus(row, error === 'NO_TRANSCRIPT_404' ? 'no_transcript' : 'failed', error);
  }
}

function fault() {
  storageError = true;
  rememberError('STORAGE_ERROR');
  if (courses) badge();
  restoreWhenIdle();
}

// A single owner dispatches both syllabus and transcript requests across all tabs.
// A job stays pending in storage until it has a result, even if the frame vanishes.
function start() {
  if (running || storageError) return;
  running = true;
  (async () => {
    for (let job; (job = nextJob());) {
      activeKey = job.key;
      badge();
      await execute(job);
      await save();
      await sessionSave();
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    activeKey = '';
    badge();
    await sessionSave();
  })().catch(fault).finally(() => {
    running = false;
    if (!storageError && nextJob()) start();
    else restoreWhenIdle();
  });
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== 'resume') return;
  ready.then(async () => {
    await checkReports();
    if (autoSync && (sync.canvas || sync.lastCheck) &&
        Date.now() >= (sync.retryAt || (sync.lastCheck || 0) + POLL_INTERVAL) &&
        (sync.retryAt || !(ltiCooldown(sync) > Date.now()))) requestSync();
    for (const f of frames.values()) if (Date.now() - f.seen > 120000) frames.delete(f.documentId);
    for (const [key, course] of Object.entries(courses)) {
      if (course.accessAfter && course.accessAfter <= Date.now()) {
        delete course.accessAfter;
        course.paused = false;
        course.error = '';
        plan(key);
      }
      for (const row of Object.values(course.records)) {
        if (row.status === 'saving') await reconcile(row);
        if (enabled(key) && !course.paused && !course.savePaused && !cooling(course) && reachable(key) &&
          ['failed','no_transcript'].includes(row.status) && eligible(row, Date.now())) setStatus(row, 'pending');
      }
    }
    await save();
    await sessionSave();
    start();
  }).catch(fault);
});

chrome.tabs.onRemoved.addListener(tabId => {
  ready.then(() => {
    for (const f of frames.values()) if (f.tabId === tabId) frames.delete(f.documentId);
    return sessionSave();
  }).catch(fault);
});

function displayKey(f) {
  if (!f.key.includes('/player/')) return f.key;
  const host = f.key.split('/')[0];
  return Object.entries(courses).find(([, c]) => c.host === host && c.sectionIdDetected &&
    Object.values(c.records).some(r => f.mediaId ? r.mediaId === f.mediaId : r.lessonId === f.lessonId))?.[0] || f.key;
}

function summary(tabId) {
  const pausedSaves = savePaused();
  return Object.entries(courses).filter(([key, c]) => c.sectionIdDetected || counts(c).total || frameFor(key) && displayKey(frameFor(key)) === key)
    .map(([key, c]) => ({
      key, name: c.name, ...counts(c), host: c.host, iframe: c.iframe, sectionIdDetected: c.sectionIdDetected,
      current: [...frames.values()].some(f => f.tabId === tabId && displayKey(f) === key),
      enabled: c.enabled !== false, currentTerm: c.currentTerm ?? true, enrolled: !!c.enrolled,
      online: reachable(key), busy: activeKey === key || scans.has(key) && enabled(key) && reachable(key) && !pausedSaves && !cooling(c),
      retryAfter: cooling(c) ? retryAt(c) : 0, savePaused: !!c.savePaused,
      waitingSave: (activeKey === key && openingSince > 0 && Date.now() - openingSince > 4000) ||
        Date.now() - saving(c)?.updatedAt > 4000,
      paused: c.paused, accessAfter: c.accessAfter, source: c.source, paginated: c.paginated, error: c.error
    }));
}

async function handle(message, sender) {
  await ready;
  if (message.type === 'canvas-visit' || message.type === 'echo-visit') {
    const canvas = message.type === 'canvas-visit';
    const origin = canvas ? canvasOrigin(sender.url) : echoOrigin(sender.url);
    if (!sender.tab || !origin || origin !== message.origin || canvas && sender.frameId !== 0 ||
        !canvas && new URL(origin).hostname.startsWith('captions.')) return;
    if (canvas && sync.canvas !== origin && sync.pendingCanvas !== origin) {
      sync.pendingCanvas = origin;
      requestSync();
    } else if (!canvas && origin !== sync.echo) {
      if (!autoSync) return;
      sync.pendingEcho = origin;
      requestSync();
    } else {
      const courseVisit = !canvas && /^\/(section|lesson)\//.test(new URL(sender.url).pathname);
      requestSync(false, courseVisit && sync.error ? '' : message.type);
    }
    await save();
    start();
    return;
  }
  if (message.type === 'hello') return hello(message, sender);
  if (message.type === 'bye' && frames.delete(sender.documentId)) return sessionSave();
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  if (message.type === 'report' || message.type === 'export') {
    const text = report({
      version: chrome.runtime.getManifest().version, ua: navigator.userAgent,
      courses: summary(), traces, errors, lastErrors: values().flatMap(c => Object.values(c.records).map(r => r.lastError))
    });
    if (message.type === 'report') return text;
    const url = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    return saveFile(url, 'EchoTranscripts/diagnostics.txt', true).catch(() => null);
  }
  if (message.type === 'auto') {
    autoSync = !!message.value;
    if (!autoSync) { manual.clear(); scans.clear(); sync.requested = ''; }
    else {
      requestSync();
      for (const f of frames.values()) plan(f.key);
    }
    await save();
    await sessionSave();
    start();
  }
  if (message.type === 'sync-all') {
    for (const c of values()) if (c.enabled !== false) c.savePaused = false;
    requestSync(true);
    await save();
    start();
  }
  if (message.type === 'course-enabled' && Object.hasOwn(courses, message.key)) {
    const c = courses[message.key];
    c.enabled = c.preference = !!message.value;
    if (c.enabled) {
      if (!reachable(message.key)) requestSync();
      plan(message.key);
    } else {
      scans.delete(message.key);
      manual.delete(message.key);
    }
    await save();
    await sessionSave();
    start();
  }
  if (message.type === 'redownload') {
    const key = message.key;
    const c = courses[key];
    if (c && c.enabled !== false && !c.paused && !cooling(c) && activeKey !== key && !values().some(saving) &&
        (backgroundReady(c) || [...frames.values()].some(f => f.key === key && f.tabId === message.tabId))) {
      plan(key, true);
      scans.set(key, 'redownload');
      await sessionSave();
      start();
    }
  }
  if (message.type === 'scan') {
    for (const f of frames.values()) {
      if (message.all || f.tabId === message.tabId) plan(f.key, true);
    }
    await sessionSave();
    start();
  }
  return { autoSync, courses: summary(message.tabId), storageError, syncError: sync.error,
    syncing: !!activeKey || !!sync.requested && !syncCooling(), lastSuccess: sync.lastSuccess, cooling: syncCooling() };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handle(message, sender).then(respond).catch(() => { fault(); respond({ storageError: true }); });
  return true;
});

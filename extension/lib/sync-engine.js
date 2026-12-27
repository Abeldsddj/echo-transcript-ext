import {
  echoOrigin, needsInteraction, parseCanvasCourses, parseCanvasTabs, parseEchoEnrollments, parseLtiLaunchForm
} from './echo-parser.js';
import { authErrors, boundedText, requester, retryTime, scan, retrieve } from './frame.js';
import { backoff, createCourse, limited, RETRY_BASE } from './state.js';
import { courseCodes } from './naming.js';
import { safeCode } from './diagnostics.js';

export const DEFAULT_ECHO = 'https://echo360.net.au';
export const VISIT_INTERVAL = 10 * 60_000;
export const POLL_INTERVAL = 4 * 3600_000;

export function canvasOrigin(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.port && !u.username && !u.password &&
        u.hostname === 'canvas.anu.edu.au') return u.origin;
  } catch {}
  return '';
}

function normalized(value) {
  return (value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function codes(code, name) {
  return [...new Set([...courseCodes(code), ...courseCodes(name)])];
}

export function selectCourses({ termsById, userSections }, canvas) {
  const active = canvas?.filter(c => !['deleted', 'completed', 'unpublished'].includes(c.workflow_state));
  const names = new Set(active?.map(c => normalized(c.name)).filter(Boolean));
  const keys = new Set(active?.flatMap(c => codes(c.course_code, c.name)));
  const term = s => termsById[s.termId] || {};
  const live = s => !!(term(s).isActive || term(s).isActiveOrFuture);
  const hasLiveTerm = userSections.some(live);
  const best = new Map();
  const choices = userSections.map(s => {
    const all = codes(s.courseCode, s.courseName);
    const matched = active ? all.filter(k => keys.has(k)) : all;
    const selected = active ? matched.length || names.has(normalized(s.courseName)) : !hasLiveTerm || live(s);
    const identifiers = matched.length ? matched : all.length ? all : ['name:' + (normalized(s.courseName) || s.sectionId)];
    // A tie may denote parallel sections in one term. Preserve both.
    const rank = Number(!!term(s).isActive) + ':' + (term(s).startDate || '');
    if (selected) for (const k of identifiers) if (!best.has(k) || rank > best.get(k)) best.set(k, rank);
    return { s, selected, identifiers, rank };
  });
  return choices.map(({ s, selected, identifiers, rank }) => ({
    ...s, current: !!selected && identifiers.some(k => best.get(k) === rank)
  }));
}

const delays = [RETRY_BASE, 3600_000, 4 * 3600_000, 24 * 3600_000];

export function ltiCooldown(sync, canvas = sync.canvas, echo = sync.echo) {
  return sync.ltiAfter?.[canvas + '|' + echo]?.until || 0;
}

// One scheduler in background.js calls discover and job serially. Authentication
// payloads are scoped to a single attempt, never part of the persisted state.
export function createSyncEngine({ fetch: request, storage, persist, download, now = Date.now }) {
  const { sync, courses, limits } = storage;
  const cooling = host => limits[host]?.retryAfter > now();

  async function read(log, step, url, options = {}) {
    const host = new URL(url).hostname;
    if (cooling(host)) throw Error('RATE_LIMIT');
    const trace = { step, status: 0, error: '' };
    log.push(trace);
    try {
      const response = await request(url, {
        credentials: 'include', cache: 'no-store', redirect: 'manual', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(18000), ...options
      });
      const status = trace.status = response.status;
      if (status !== 200 || response.type === 'opaqueredirect') {
        response.body?.cancel().catch(() => {});
        if (status === 429 || status >= 500) {
          limits[host] = backoff(limits[host], retryTime(response.headers.get('retry-after'), now()), now());
          throw Error(status === 429 ? 'RATE_LIMIT' : 'SERVER_ERROR');
        }
        trace.error = status === 403 ? 'FORBIDDEN' : status === 401 ? 'AUTH_401' : 'HTTP_ERROR';
        return null;
      }
      const text = await boundedText(response);
      delete limits[host];
      return { text, url: response.url || url };
    } catch (e) {
      trace.error = safeCode(e.message) || 'NETWORK';
      throw Error(trace.error);
    }
  }

  async function canvasJson(log, step, url) {
    const result = await read(log, step, url, { headers: { Accept: 'application/json' } });
    if (!result) return null;
    try { return JSON.parse(result.text.replace(/^\uFEFF?(?:while\(1\);)?/, '')); }
    catch {
      log.at(-1).error = needsInteraction(result.text, result.url) ? 'CANVAS_LOGIN' : 'BAD_JSON';
      return null;
    }
  }

  async function launch(canvas, echo, active, log) {
    // A generic external tool can be Zoom or another LTI provider. Never
    // spend a one-use launch link just because a tab has an external ID.
    for (const c of active) {
      const api = canvas + '/api/v1/courses/' + c.id;
      const tab = parseCanvasTabs(await canvasJson(log, 'CANVAS_TABS', api + '/tabs'), true);
      if (!tab) {
        if (log.at(-1).error === 'CANVAS_LOGIN') return false;
        continue;
      }
      const base = canvas + '/courses/' + c.id + '/external_tools/';
      const launchUrl = api + '/external_tools/sessionless_launch?id=' + tab.toolId + '&launch_type=course_navigation';
      let page;
      try {
        const launch = await canvasJson(log, 'LTI_LINK', launchUrl);
        if (typeof launch?.url === 'string') {
          const u = new URL(launch.url, canvas);
          if (canvasOrigin(u) === canvas && u.origin + u.pathname === base + 'sessionless_launch' &&
              u.searchParams.get('verifier')) page = await read(log, 'LTI_FORM', u.href);
        }
      } catch (e) {
        if (limited(e.message)) throw e;
      }
      if (!page) page = await read(log, 'LTI_TOOL', base + tab.toolId);
      if (!page) continue;
      const form = parseLtiLaunchForm(page.text, page.url);
      if (form?.needsInteraction) {
        log.at(-1).error = 'LTI_NEEDS_INTERACTION';
        return false;
      }
      if (!form || echoOrigin(form.action) !== echo || !form.body.has('oauth_signature')) {
        log.at(-1).error = 'FORBIDDEN';
        continue;
      }
      const landing = await read(log, 'LTI_POST', form.action, {
        method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.body
      });
      if (!landing || echoOrigin(landing.url) !== echo) throw Error('LTI_FAILED');
      if (needsInteraction(landing.text, landing.url)) {
        log.at(-1).error = 'LTI_NEEDS_INTERACTION';
        return false;
      }
      return true;
    }
    throw Error('LTI_FAILED');
  }

  async function enrollments(echo, log) {
    const host = new URL(echo).hostname;
    if (cooling(host)) throw Error('RATE_LIMIT');
    try {
      const get = requester(echo, log, () => true, Infinity, request);
      const result = await get('/user/enrollments', 'json');
      if (result.error === 'HTML_SHELL') return null;
      if (result.error === 'NETWORK') throw Error('NETWORK');
      const list = parseEchoEnrollments(result.data);
      if (!list) throw Error('ENROLLMENTS_FAILED');
      delete limits[host];
      return list;
    } catch (e) {
      if (authErrors.includes(e.message) || e.message === 'FORBIDDEN') return null;
      if (limited(e.message)) limits[host] = backoff(limits[host], e.retryAfter, now());
      throw e;
    }
  }

  async function discover({ candidate, verify = false } = {}) {
    const echo = echoOrigin(candidate || sync.echo) || DEFAULT_ECHO;
    const host = new URL(echo).hostname;
    const canvas = canvasOrigin(sync.pendingCanvas || sync.canvas);
    const pair = canvas + '|' + echo;
    const log = [];
    const fail = error => {
      if (candidate) return { ignored: true, traces: log, keys: [] };
      if (sync.ltiAfter?.[pair] && error.startsWith('LTI_')) sync.ltiAfter[pair].error = error;
      sync.error = error;
      return { error, traces: log, keys: [] };
    };
    try {
      let list = await enrollments(echo, log), active = null;
      if (candidate) {
        if (!list?.userSections.length) return fail('ENROLLMENTS_FAILED');
        sync.echo = echo;
        candidate = '';
      }
      if (verify && list) return { verified: true, traces: log, keys: [] };
      if (!list && canvas && cooling(new URL(canvas).hostname)) return fail('RATE_LIMIT');
      if (!list && ltiCooldown(sync, canvas, echo) > now()) return fail(sync.ltiAfter[pair].error || 'LTI_FAILED');
      if (canvas && !cooling(new URL(canvas).hostname)) {
        try {
          active = parseCanvasCourses(await canvasJson(log, 'CANVAS_COURSES',
            canvas + '/api/v1/courses?enrollment_state=active&per_page=50'));
          if (active?.length) {
            sync.canvas = canvas;
            delete sync.pendingCanvas;
          } else active = null;
        } catch (e) {
          if (!list) throw e;
        }
      }
      const renewing = !list;
      if (!list) {
        if (!canvas || !active) return fail('CANVAS_LOGIN');
        // Record the attempt before POST so worker eviction cannot replay it.
        if (!sync.ltiAfter || typeof sync.ltiAfter !== 'object') sync.ltiAfter = {};
        const index = Math.min(sync.ltiAfter[pair]?.attempts || 0, delays.length - 1);
        sync.ltiAfter[pair] = { attempts: index + 1, until: now() + delays[index] };
        await persist();
        if (!await launch(canvas, echo, active, log)) return fail('LTI_NEEDS_INTERACTION');
        list = await enrollments(echo, log);
        if (!list) return fail('LTI_FAILED');
      }
      const keys = [];
      for (const section of selectCourses(list, active)) {
        const key = host + '/' + section.sectionId;
        const c = courses[key] ||= createCourse('');
        // A transient Canvas failure must not silently opt historical courses back in.
        const current = !active && c.canvasMatched != null ? c.canvasMatched : section.current;
        if (active) c.canvasMatched = current;
        Object.assign(c, {
          name: [section.courseCode, section.courseName].filter(Boolean).join(' ') || c.name || '课程录像',
          host, sectionIdDetected: true, sectionId: section.sectionId, enrolled: true, currentTerm: current,
          enabled: c.preference ?? current, lessonCount: section.lessonCount
        });
        if (!(c.accessAfter > now())) {
          c.paused = false;
          delete c.accessAfter;
          if (authErrors.includes(c.error)) c.error = '';
        }
        keys.push(key);
      }
      const seen = new Set(keys);
      for (const [key, c] of Object.entries(courses)) {
        if (c.host !== host) continue;
        if (!c.sectionIdDetected && seen.size) c.enabled = false;
        if (c.enrolled && !seen.has(key)) {
          if (!seen.size) keys.push(key);
          else {
            c.enrolled = false;
            c.enabled = false;
          }
        }
      }
      // A successful POST followed by another immediate expiry should not
      // create a tight reauthentication loop on a restrictive browser.
      if (renewing) sync.ltiAfter[pair] = { attempts: 0, until: now() + RETRY_BASE };
      else if (sync.ltiAfter?.[pair] && (sync.ltiAfter[pair].attempts || sync.ltiAfter[pair].until <= now())) {
        delete sync.ltiAfter[pair];
      }
      Object.assign(sync, { lastSuccess: now(), error: '' });
      return { keys, traces: log };
    } catch (e) {
      return fail(safeCode(e.message) || 'ENROLLMENTS_FAILED');
    }
  }

  async function job(course, row) {
    const traces = [];
    const origin = echoOrigin('https://' + course.host);
    if (!origin || cooling(course.host)) return { error: 'RATE_LIMIT', traces };
    const get = requester(origin, traces, () => true, Date.now() + 90000, request);
    try {
      const context = { section: course.sectionId };
      const result = row ? await retrieve(get, row, context) : await scan(get, context, null);
      return { ...result, traces };
    } catch (e) {
      return { error: safeCode(e.message) || 'NETWORK', retryAfter: e.retryAfter, traces };
    }
  }

  // Both transports feed a single download path. Never replay an auth-limited
  // or rate-limited request against another host.
  async function run(course, row, background, fallback) {
    let result = background ? await job(course, row) : null;
    if (fallback && (!result || !limited(result.error) &&
        !authErrors.includes(result.error) &&
        (['FORBIDDEN', 'NETWORK', 'NO_MEDIA_ID', 'HTML_SHELL', 'FRAME_GONE'].includes(result.error) ||
         !row && !result.lessons?.length && result.source !== 'api'))) {
      const fromPage = await fallback();
      if (fromPage) result = { ...fromPage, traces: [...(result?.traces || []), ...(fromPage.traces || [])] };
    }
    if (result?.vtt && row && course.enabled !== false) {
      await download(course, row, result.vtt);
      return { saved: true, traces: result.traces };
    }
    return result;
  }

  return { discover, run };
}

import {
  MAX_BYTES, classroom, dateOf, courseName, domLessons, parseSyllabus, transcriptVtt, validVtt
} from './echo-parser.js';
import { trace } from './diagnostics.js';

export function retryTime(value, now = Date.now()) {
  if (!value) return 0;
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isSafeInteger(time) && time > now && time <= 8.64e15 ? time : 0;
}
export const authErrors = ['AUTH_401', 'LOGIN_REDIRECT'];

export async function boundedText(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    response.body?.cancel().catch(() => {});
    throw Error('TOO_LARGE');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let size = 0, text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BYTES) throw Error('TOO_LARGE');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

// Fatal errors end this job even if another fallback exists.
export function requester(origin, traces, active, deadline = Infinity, request = fetch) {
  return async function get(path, kind) {
    const url = new URL(path, origin).href;
    if (!active() || Date.now() >= deadline) throw Error('FRAME_GONE');
    let response, data, error = '';
    try {
      response = await request(url, {
        credentials: 'include', cache: 'no-store', redirect: 'manual',
        headers: { Accept: kind === 'json' ? 'application/json' : kind === 'html' ? 'text/html' : 'text/vtt, text/plain, */*' },
        signal: AbortSignal.timeout(Math.max(1, Math.min(18000, deadline - Date.now())))
      });
      const status = response.status;
      if (status === 401) error = 'AUTH_401';
      else if (response.redirected || response.type === 'opaqueredirect' || status >= 300 && status < 400) {
        error = /\/(syllabus|enrollments)$/.test(new URL(url).pathname) ? 'LOGIN_REDIRECT' : 'MEDIA_REDIRECT';
      }
      else if (status === 403) error = 'FORBIDDEN';
      else if (status === 429) error = 'RATE_LIMIT';
      else if (status >= 500) error = 'SERVER_ERROR';
      else if (status === 404 || status === 204) error = 'NO_TRANSCRIPT_404';
      else if (status !== 200) error = 'HTTP_ERROR';
      if (error) response.body?.cancel().catch(() => {});
      else {
        const text = await boundedText(response);
        const mime = response.headers.get('content-type') || '';
        if (/<(?:input\b[^>]+type=["']?password|form\b[^>]+(?:login|saml|signin))/i.test(text)) error = 'LOGIN_REDIRECT';
        else if (kind !== 'html' && (/html/i.test(mime) || /^\s*</.test(text))) error = 'HTML_SHELL';
        else if (kind === 'json') {
          try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { error = 'BAD_JSON'; }
        } else if (kind === 'vtt' && (/json/i.test(mime) || !validVtt(text))) error = 'INVALID_VTT';
        else data = text;
      }
    } catch (e) { error = e.message === 'TOO_LARGE' ? e.message : 'NETWORK'; }
    const entry = trace(url, response, error, kind === 'json' ? data : null);
    traces.push(entry);
    if (!active() || Date.now() >= deadline) throw Error('FRAME_GONE');
    // Defer retries to the persistent host scheduler, including the first 429.
    if (error === 'RATE_LIMIT' || error === 'SERVER_ERROR') {
      throw Object.assign(Error(error), { retryAfter: retryTime(response.headers.get('retry-after')) });
    }
    if ([...authErrors, 'MEDIA_REDIRECT', 'FORBIDDEN', 'TOO_LARGE'].includes(error)) throw Error(error);
    return { data, error, entry };
  };
}

export async function scan(get, context, doc, cache) {
  const { section, lessonId, mediaId } = context;
  let result = { lessons: [], paginated: false }, source = 'none', json;
  if (section) {
    const response = await get('/section/' + encodeURIComponent(section) + '/syllabus', 'json');
    json = response.data;
    result = parseSyllabus(json);
    const rawCount = Array.isArray(json?.data) ? json.data.length : 0;
    if (response.entry) Object.assign(response.entry, { rawCount, parsedCount: result.lessons.length });
    if (result.recognizedCount || Array.isArray(json?.data) && !rawCount) source = 'api';
    else if (doc && (rawCount || response.error)) {
      if (rawCount && !result.recognizedCount) result.lessons = domLessons(doc);
      if (result.lessons.length) source = 'dom';
      else if (cache) {
        result = parseSyllabus(cache);
        if (result.lessons.length) source = 'sniffed';
      }
    }
    if (source === 'none' && response.error) result.error = response.error;
  }
  if (lessonId) {
    const match = result.lessons.find(row => row.lessonId === lessonId && (!mediaId || !row.mediaId || row.mediaId === mediaId));
    if (match) match.mediaId ||= mediaId;
    else if (source !== 'api') {
      result.lessons.unshift({ lessonId, mediaId, date: dateOf(lessonId), title: courseName(null, doc) });
    }
    if (source === 'none') source = 'player';
  }
  return { ...result, source, name: courseName(json, doc) };
}

export async function retrieve(get, row, hints) {
  try {
    return await retrieveMedia(get, row, hints);
  } catch (e) {
    if (e.message !== 'MEDIA_REDIRECT') throw e;
    // An opaque redirect could point to storage. Only the syllabus can confirm login.
    if (hints.section) {
      try {
        await get('/section/' + encodeURIComponent(hints.section) + '/syllabus', 'json');
      } catch (check) {
        if (authErrors.includes(check.message) || ['RATE_LIMIT','SERVER_ERROR','FRAME_GONE'].includes(check.message)) throw check;
      }
    }
    return { error: 'MEDIA_REDIRECT' };
  }
}

async function retrieveMedia(get, row, hints) {
  const lid = encodeURIComponent(row.lessonId);
  const base = '/api/ui/echoplayer/lessons/' + lid;
  let room, failure = '';
  async function read(path, kind) {
    const { data, error } = await get(path, kind);
    if (error && error !== 'NO_TRANSCRIPT_404') failure ||= error;
    return data;
  }
  async function player() {
    return room ||= classroom(await read('/lesson/' + lid + '/classroom?focus=Video', 'html') || '', row.lessonId);
  }
  let mediaId = row.mediaId || hints.mediaId;
  let others = [];
  if (!mediaId) {
    const ids = (await player()).ids;
    [mediaId, ...others] = ids;
    // Resolve before fetching any subtitle so the worker can deduplicate aliases.
    if (mediaId) return { resolved: [mediaId, ...others] };
  }
  if (mediaId && !row.mediaId) return { resolved: [mediaId] };
  if (mediaId) {
    const api = base + '/medias/' + encodeURIComponent(mediaId);
    const vtt = await read(api + '/transcript-file?format=vtt', 'vtt');
    if (vtt) return { vtt };
    const json = await read(api + '/transcript', 'json');
    if (json) {
      const converted = transcriptVtt(json);
      if (validVtt(converted)) return { vtt: converted };
      let content = json.data?.contentJSON ?? json.data;
      if (typeof content === 'string') {
        try { content = JSON.parse(content); } catch {}
      }
      const cues = content?.cues ?? content;
      if (cues != null && !(Array.isArray(cues) && !cues.length)) failure ||= 'BAD_JSON';
    }
  }
  const { ids, captions } = await player();
  // Never attach a different video's CC track when the association is ambiguous.
  const candidates = new Set(hints.captions);
  for (const url of captions) {
    if (!mediaId || ids.length <= 1 && (!ids.length || ids[0] === mediaId) || url.includes(mediaId)) candidates.add(url);
  }
  for (const url of [...candidates].slice(0, 3)) {
    const vtt = await read(url, 'vtt');
    if (vtt) return { vtt };
  }
  return { error: failure || (mediaId ? 'NO_TRANSCRIPT_404' : 'NO_MEDIA_ID') };
}

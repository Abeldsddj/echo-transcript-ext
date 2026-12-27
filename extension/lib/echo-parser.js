export const MAX_BYTES = 12 * 1024 * 1024;
const uuid = /[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i;
export const validId = id => typeof id === 'string' && /^[\w:-][\w.:-]{0,399}$/.test(id);
const label = s => typeof s === 'string' ? s.trim().slice(0, 180) : '';

export function pathId(path, name) {
  try {
    const id = decodeURIComponent(path.match(new RegExp('/' + name + '/([^/?#]+)', 'i'))?.[1] || '');
    return validId(id) ? id : '';
  } catch { return ''; }
}

export function scheduledSection(lessonId) {
  const [prefix, schedule, section, start] = String(lessonId).split('_');
  return prefix === 'G' && validId(schedule) && validId(section) && start ? section : '';
}

export function sectionId(url, doc, sniffed = '') {
  const page = new URL(url);
  const id = pathId(page.pathname, 'section');
  if (id) return id;
  const lessonId = pathId(page.pathname, 'lesson');
  if (lessonId) {
    const embedded = scheduledSection(lessonId);
    if (embedded) return embedded;
    for (const link of doc?.querySelectorAll('a[href*="/section/"]') || []) {
      try {
        const target = new URL(link.href, page);
        const linked = pathId(target.pathname, 'section');
        if (target.origin === page.origin && linked) return linked;
      } catch {}
    }
  }
  return validId(sniffed) ? sniffed : '';
}

function* objects(data, depth = 0) {
  if (depth > 20 || !data || typeof data !== 'object') return;
  if (!Array.isArray(data)) yield data;
  for (const child of Object.values(data)) yield* objects(child, depth + 1);
}

export function courseName(json, doc) {
  let name, code, section, number;
  for (const obj of objects(json)) {
    name ||= label(obj.courseName);
    code ||= label(obj.courseCode);
    section ||= label(obj.sectionName);
    number ||= label(obj.sectionNumber) || (Number.isInteger(obj.sectionNumber) ? String(obj.sectionNumber) : '');
  }
  let title = name || section || code;
  if (title) {
    if (code && !title.startsWith(code)) title = code + ' ' + title.replace(code, '').trim();
    return number && !title.split(/[\s()/-]+/).includes(number) ? title + ' ' + number : title;
  }
  for (const selector of ['.course-section-header h1', '[data-test-id="course-name"]',
    '[data-testid="course-name"]', '.section-header h1', 'header h1', 'h1', 'title']) {
    title = label(selector === 'title' ? doc?.title : doc?.querySelector(selector)?.textContent)
      .replace(/\s*\|\s*Echo(?:360|Video).*$/i, '');
    if (title && !/^Echo(?:360|Video)$/i.test(title)) return title;
  }
  return '';
}

export function dateOf(...values) {
  for (const value of values) {
    const day = label(value).match(/\d{4}-\d\d-\d\d/)?.[0];
    if (day && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)) return day;
  }
  return '';
}

function available(item) {
  return item && item.isAvailable !== false && !item.isHiddenDueToCaptions &&
    !item.isProcessing && !item.isFailed && !item.isScheduled &&
    (!item.mediaType || /^(video|audio)$/i.test(item.mediaType));
}

export function isMedia(id, lessonId) {
  return validId(id) && id.length === 36 && uuid.test(id) &&
    !lessonId.toLowerCase().includes(id.toLowerCase());
}

export function mediaIds(data, lessonId) {
  const ids = new Set(), blocked = new Set();
  for (const obj of objects(data)) {
    const media = Array.isArray(obj.medias) ? [...obj.medias] : [];
    if (obj.mediaId) media.push(obj);
    if (obj.media) media.push(obj.media);
    if (obj.mediaType) media.push(obj);
    for (const m of media) {
      const id = m?.mediaId || m?.id;
      if (isMedia(id, lessonId)) (available(m) ? ids : blocked).add(id.toLowerCase());
    }
  }
  return [...ids].filter(id => !blocked.has(id));
}

export function parseSyllabus(json) {
  const lessons = new Map();
  let paginated = false, recognizedCount = 0;
  for (const obj of objects(json)) {
    if (['next', 'nextPage', 'nextCursor', 'continuationToken', 'hasMore'].some(k => Boolean(obj[k]))) paginated = true;
  }
  function visit(item, group = '', depth = 0) {
    if (!item || depth > 20) return;
    const children = item.lessons || item.group?.lessons || item.groupInfo?.lessons;
    if (Array.isArray(children)) {
      const name = label(item.groupInfo?.name || item.group?.name) || group;
      for (const child of children) visit(child, name, depth + 1);
      return;
    }
    const w = item.lesson?.lesson || item.lesson?.medias || item.lesson?.video ? item.lesson : item;
    const lesson = w.lesson || w;
    const lessonId = lesson.id || w.lessonId;
    if (!validId(lessonId)) return;
    recognizedCount++;
    // ANU keeps isScheduled/isFuture on published lessons. Only media flags matter.
    const ids = Array.isArray(w.medias) && w.medias.length ?
      w.medias.filter(available).map(m => m.mediaId || m.id).filter(id => isMedia(id, lessonId)).map(id => id.toLowerCase()) :
      mediaIds({ video: w.video, mediaId: w.mediaId }, lessonId);
    if (!ids.length && (w.medias?.length || w.hasVideo === false && !w.hasAvailableVideo)) return;
    const date = dateOf(lesson.timing?.start, w.startTimeUTC, w.captureStartedAt, lessonId, lesson.createdAt);
    for (const mediaId of ids.length ? ids : ['']) {
      const media = w.medias?.find?.(m => (m?.id || m?.mediaId)?.toLowerCase?.() === mediaId);
      const mediaTitle = label(media?.title);
      let title = ((lesson.lessonHasName ?? w.lessonHasName) === false && mediaTitle) || label(lesson.name || lesson.displayName) || mediaTitle;
      if (group && !title.includes(group)) title = title ? group + ' - ' + title : group;
      lessons.set(mediaId || lessonId, { lessonId, mediaId, date, title });
    }
  }
  if (Array.isArray(json?.data)) for (const item of json.data) visit(item);
  return { lessons: [...lessons.values()], recognizedCount, paginated };
}

export function domLessons(doc) {
  const lessons = new Map();
  const attrs = ['data-test-lessonid', 'data-lesson-id', 'data-lessonid'];
  for (const row of doc.querySelectorAll(attrs.map(a => '[' + a + ']').join(','))) {
    const lessonId = attrs.map(a => row.getAttribute(a)).find(Boolean);
    if (!validId(lessonId) || /\b(live|future)\b/i.test(row.className)) continue;
    const time = row.querySelector('.date, time');
    const title = label(row.querySelector('.title, .header, h2, h3, h4')?.textContent);
    const date = dateOf(lessonId, time?.getAttribute('datetime'), time?.textContent);
    lessons.set(lessonId, { lessonId, mediaId: '', title, date });
  }
  return [...lessons.values()];
}

export function captionUrl(value) {
  try {
    const url = new URL(value);
    if (/^captions\.echo360\.(?:net\.au|org\.au|org\.uk|org|ca|uk)$/i.test(url.hostname) &&
        url.protocol === 'https:' && !url.port && !url.username && !url.password && /\.vtt$/i.test(url.pathname)) return url.href;
  } catch {}
  return '';
}

export function classroom(html, lessonId) {
  // Decode embedded player data strictly as JSON. Never execute scripts from the lesson.
  const ids = new Set();
  for (const [, literal] of html.matchAll(/echoPlayerV2FullApp["']?\]?\s*\(\s*("(?:[^"\\]|\\.)*")/g)) {
    try {
      const payload = JSON.parse(JSON.parse(literal));
      for (const id of mediaIds(payload, lessonId)) ids.add(id);
    } catch {}
  }
  const text = html.replace(/\\+(?=["'/])/g, '').replace(/&quot;|\\u0022/gi, '"')
    .replace(/&amp;|\\u0026/gi, '&').replace(/\\u002f/gi, '/');
  const pattern = /(?:\/medias?\/|["']?mediaId["']?\s*[:=]\s*["']?|["']media["']\s*:\s*\{\s*["']id["']\s*:\s*["'])([a-f\d-]{36})/gi;
  for (const [, id] of text.matchAll(pattern)) if (isMedia(id, lessonId)) ids.add(id.toLowerCase());
  const captions = (text.match(/https:\/\/captions\.[^"'<>\\\s]+/gi) || []).map(captionUrl).filter(Boolean);
  return { ids: [...ids], captions: [...new Set(captions)] };
}

function stamp(ms) {
  const two = n => String(Math.floor(n)).padStart(2, '0');
  return [two(ms / 3600000), two(ms / 60000 % 60), two(ms / 1000 % 60)].join(':') +
    '.' + String(ms % 1000).padStart(3, '0');
}

export function transcriptVtt(json) {
  let data = json?.data?.contentJSON ?? json?.contentJSON ?? json?.data ?? json;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return ''; }
  }
  const cues = Array.isArray(data) ? data : data?.cues;
  if (!Array.isArray(cues) || !cues.length) return '';
  const unit = data.timeUnit || data.unit || json?.data?.timeUnit;
  const ms = unit ? /^(ms|milliseconds?)$/i.test(unit) :
    cues.some(c => c?.end - c?.start >= 100 && Number.isInteger(+c.start) && Number.isInteger(+c.end)) &&
    !cues.some(c => c?.start != null && (!Number.isInteger(+c.start) || !Number.isInteger(+c.end)));
  const escape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const blocks = ['WEBVTT'];
  for (const cue of cues) {
    if (!cue) return '';
    const time = key => {
      const raw = cue[key + 'Ms'] ?? cue[key];
      if (raw == null || raw === '') return NaN;
      return Math.round(Number(raw) * (cue[key + 'Ms'] != null || ms ? 1 : 1000));
    };
    const start = time('start'), end = time('end');
    const text = cue.content ?? cue.text;
    if (!(Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end) && end > start &&
          typeof text === 'string' && text.trim())) return '';
    const speaker = cue.speaker?.name ?? cue.speaker;
    const voice = typeof speaker === 'string' || typeof speaker === 'number' ?
      '<v ' + escape(speaker).replace(/[\r\n]+/g, ' ') + '>' : '';
    blocks.push(stamp(start) + ' --> ' + stamp(end) + '\n' + voice +
      escape(text).replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n'));
  }
  return blocks.join('\n\n') + '\n';
}

export function validVtt(text) {
  return typeof text === 'string' && text.length <= MAX_BYTES &&
    /^\uFEFF?WEBVTT(?:[ \t][^\r\n]*)?[\r\n]/.test(text) &&
    !/<(?:!doctype|html|body|form)\b/i.test(text) &&
    /^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}\b/m.test(text) &&
    new TextEncoder().encode(text).length <= MAX_BYTES;
}

// Keep only fields needed for course selection. Empty enrollments and an
// unrecognized response are distinct, so login failures never erase the index.
export function parseEchoEnrollments(json) {
  const groups = Array.isArray(json?.data) ? json.data : [json?.data];
  if (json?.status && json.status !== 'ok' || groups.some(g => !Array.isArray(g?.userSections))) return null;
  const sections = new Map(), termsById = Object.create(null);
  for (const group of groups) {
    for (const [id, t] of Object.entries(group.termsById || {})) {
      if (validId(id) && t) termsById[id] = {
        id, name: label(t.name), startDate: dateOf(t.startDate),
        isActive: t.isActive === true, isActiveOrFuture: t.isActiveOrFuture === true
      };
    }
    for (const entry of group.userSections) {
      if (!validId(entry?.sectionId)) continue;
      sections.set(entry.sectionId, {
        sectionId: entry.sectionId, courseCode: label(entry.courseCode), courseName: label(entry.courseName),
        lessonCount: Number.isSafeInteger(entry.lessonCount) ? entry.lessonCount : 0,
        termId: validId(entry.termId) ? entry.termId : ''
      });
    }
  }
  return { termsById, userSections: [...sections.values()] };
}

export function parseCanvasCourses(json) {
  if (!Array.isArray(json)) return null;
  return json.filter(c => /^\d+$/.test(c?.id)).map(c => ({
    id: c.id, course_code: label(c.course_code), name: label(c.name), workflow_state: label(c.workflow_state)
  }));
}

export function parseCanvasTabs(json, namedOnly = false) {
  if (!Array.isArray(json)) return null;
  let fallback;
  for (const t of json) {
    if (t?.type !== 'external') continue;
    const named = /class\s*recordings|echo\s*(?:360|video)|lecture\s*recordings/i.test(t.label);
    const id = String(t.id).match(/context_external_tool_(\d+)/)?.[1];
    if (!named && !id) continue;
    const toolId = id || t.full_url?.match?.(/\/external_tools\/(\d+)/)?.[1] || t.url?.match?.(/[?&]id=(\d+)/)?.[1];
    if (!toolId) continue;
    const tool = { toolId, sessionlessLaunchUrl: label(t.url), fullUrl: label(t.full_url) };
    if (named) return tool;
    fallback ||= tool;
  }
  return namedOnly ? null : fallback || null;
}

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' };
function unescapeHtml(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]+|#\d+);/gi, (_, value) => {
    if (value[0] !== '#') return entities[value.toLowerCase()];
    const n = Number(value.slice(1).replace(/^x/i, '0x'));
    return n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD';
  });
}

function attributes(source) {
  const attrs = Object.create(null);
  for (const [, key, a, b, c] of source.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[key.toLowerCase()] ??= unescapeHtml(a ?? b ?? c ?? '');
  }
  return attrs;
}

export function echoOrigin(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.port && !u.username && !u.password &&
        /^(?:[a-z0-9-]+\.)*echo360\.(?:net\.au|org\.au|org\.uk|org|ca|uk)$/i.test(u.hostname)) return u.origin;
  } catch {}
  return '';
}

export function needsInteraction(html, url) {
  const page = new URL(url);
  const gated = /\/(?:terms|login|sign[_-]?in)(?:\/|$)/i;
  if (gated.test(page.pathname) || /<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)) return true;
  for (const [, action] of html.matchAll(/<form\b[^>]*\baction\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const target = new URL(action, page);
      if (target.origin === page.origin && gated.test(target.pathname)) return true;
    } catch {}
  }
  return false;
}

// Service workers have no DOMParser. Tokenize only forms and hidden controls.
// Never evaluate scripts or put the returned object in a message, log or storage.
export function parseLtiLaunchForm(html, baseUrl) {
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style|template|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  if (needsInteraction(clean, baseUrl)) return { needsInteraction: true };
  let form;
  for (const [, end, tag, raw] of clean.matchAll(/<(\/?)(form|input)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    if (tag.toLowerCase() === 'form') {
      if (end) {
        if (form && [...form.body.keys()].length) return form;
        form = null;
        continue;
      }
      form = null;
      const attrs = attributes(raw);
      if (attrs.method?.toLowerCase() !== 'post' || !attrs.action) continue;
      try {
        const action = new URL(attrs.action, baseUrl);
        if (!echoOrigin(action) || !/^\/lti\/[\w-]+\/?$/.test(action.pathname)) continue;
        form = { action: action.href, body: new URLSearchParams() };
      } catch {}
    } else if (form && !end) {
      const attrs = attributes(raw);
      if (attrs.type?.toLowerCase() === 'hidden' && attrs.name && !('disabled' in attrs)) {
        form.body.append(attrs.name, attrs.value || '');
      }
    }
  }
  return null;
}

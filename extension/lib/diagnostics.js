// Only project known fields. Never stringify a response, error, URL or user-provided label.
const allowedKeys = new Set(('status data type lesson lessons group groupInfo id lessonId name title displayName ' +
  'medias media mediaId mediaType video hasVideo hasAvailableVideo isAvailable isProcessing isFailed isScheduled ' +
  'isHiddenDueToCaptions startTimeUTC timing start end contentJSON cues speaker content text startMs endMs ' +
  'next nextPage nextCursor hasMore transcriptFiles label courseName courseCode sectionName sectionNumber ' +
  'captions captionsUrl vttUrl published result results items error').split(' '));

export function skeleton(value, depth = 0, budget = { left: 100 }) {
  if (depth >= 7 || !value || typeof value !== 'object' || budget.left-- <= 0) return null;
  if (Array.isArray(value)) return { length: value.length, sample: skeleton(value[0], depth + 1, budget) };
  const out = {};
  for (const key of Object.keys(value)) {
    if (allowedKeys.has(key)) out[key] = skeleton(value[key], depth + 1, budget);
  }
  return out;
}

const hostPattern = /^(?:[\w-]+\.)*echo360\.(?:net\.au|org\.au|org\.uk|org|ca|uk)$/i;
export function safeHost(host) {
  if (!hostPattern.test(host)) return '';
  return host.replace(/^(?:.*\.)?(echo360\..+)$/i, '$1');
}

export function redact(value) {
  if (typeof value !== 'string') return '';
  if (/^[a-z]:[\\/]users[\\/]/i.test(value)) return 'C:\\Users\\<USER>\\…';
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)) return '<UUID>';
  try {
    const u = new URL(value);
    const host = safeHost(u.hostname);
    if (!host || u.protocol !== 'https:') return '';
    const path = u.pathname.split('/').map(part => {
      if (/^(?:user|enrollments|lti|api|ui|echoplayer|section|lesson|lessons|media|medias|transcript|transcript-file|download-info|classroom|syllabus|captions)?$/.test(part)) return part;
      if (/\.vtt$/i.test(part)) return '<file>.vtt';
      return /[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i.test(part) ? '<UUID>' : '<id>';
    }).join('/');
    const keys = ['format', 'focus', 'signature', 'Signature', 'Expires', 'X-Amz-Signature'].filter(k => u.searchParams.has(k));
    return host + path + (keys.length ? '?' + keys.map(k => k + '=*').join('&') : '');
  } catch { return '<已隐藏>'; }
}

const codes = new Set(('AUTH_401 LOGIN_REDIRECT HTML_SHELL NO_MEDIA_ID NO_TRANSCRIPT_404 CANVAS_LOGIN LTI_FAILED LTI_NEEDS_INTERACTION ENROLLMENTS_FAILED ' +
  'USER_CANCELED INVALID_FILENAME MEDIA_REDIRECT FRAME_TIMEOUT DOWNLOAD_INTERRUPTED SAVEAS_BLOCKED INVALID_VTT TOO_LARGE NETWORK HTTP_ERROR BAD_JSON ' +
  'NO_LESSONS FRAME_GONE STORAGE_ERROR FORBIDDEN RATE_LIMIT SERVER_ERROR').split(' '));
export const safeCode = code => codes.has(code) ? code : '';
const integer = n => Number.isSafeInteger(n) && n >= 0 && n <= 1e7 ? n : 0;

export function trace(url, response, error, data) {
  const mime = response?.headers.get('content-type')?.split(';')[0].toLowerCase();
  return {
    endpointTemplate: redact(url), status: integer(response?.status), redirected: !!response?.redirected,
    contentType: ['text/html', 'text/vtt', 'text/plain', 'application/json', 'application/octet-stream'].includes(mime) ? mime : '',
    errorCode: safeCode(error), schemaSkeleton: skeleton(data)
  };
}

function safeSchema(obj, depth = 0) {
  if (depth >= 7 || !obj || typeof obj !== 'object') return null;
  if (Object.hasOwn(obj, 'length')) return { length: integer(obj.length), sample: safeSchema(obj.sample, depth + 1) };
  return Object.fromEntries(Object.keys(obj).filter(k => allowedKeys.has(k)).map(k => [k, safeSchema(obj[k], depth + 1)]));
}

const steps = new Set(['CANVAS_COURSES', 'CANVAS_TABS', 'LTI_LINK', 'LTI_FORM', 'LTI_TOOL', 'LTI_POST']);

export function safeTrace(t) {
  if (steps.has(t.step)) return { step: t.step, status: integer(t.status), error: safeCode(t.error) };
  return {
    ...(t.rawCount !== undefined ? { rawCount: integer(t.rawCount), parsedCount: integer(t.parsedCount) } : {}),
    endpointTemplate: redact('https://' + t.endpointTemplate), status: integer(t.status),
    redirected: !!t.redirected, errorCode: safeCode(t.errorCode),
    contentType: /^(?:text\/(?:html|vtt|plain)|application\/(?:json|octet-stream))$/.test(t.contentType) ? t.contentType : '',
    schemaSkeleton: safeSchema(t.schemaSkeleton)
  };
}

export function report({ version, ua, courses, traces, errors, lastErrors = [] }) {
  const browser = ua.match(/\bEdg\/\d+/)?.[0] || ua.match(/Chrome\/\d+/)?.[0] || '';
  const summary = courses.map(c => ({
    host: safeHost(c.host), iframe: !!c.iframe, sectionIdDetected: !!c.sectionIdDetected,
    syllabusSource: ['api', 'dom', 'sniffed', 'player'].includes(c.source) ? c.source : 'none',
    paginated: !!c.paginated, paused: !!c.paused, error: safeCode(c.error),
    ...Object.fromEntries(['total','media','done','pending','no_transcript','failed','missing'].map(k => [k, integer(c[k])]))
  }));
  const requests = traces.slice(-20).map(safeTrace);
  const errorCounts = {};
  for (const code of lastErrors.filter(safeCode)) errorCounts[code] = (errorCounts[code] || 0) + 1;
  const details = {
    version: /^\d+(?:\.\d+){0,3}$/.test(version) ? version : '', browser,
    os: /Windows NT 10/.test(ua) ? 'Windows 10/11' : /Macintosh/.test(ua) ? 'macOS' : '其他',
    courses: summary, requests, errorCounts, errors: errors.filter(safeCode).slice(-10)
  };
  return ['EchoVideo 字幕同步 · 脱敏诊断', ...summary.map((c, i) =>
    '课程 ' + (i + 1) + '　已下 ' + c.done + ' / ' + c.total + '，待下 ' + c.pending +
    '，无字幕 ' + c.no_transcript + '，丢失 ' + c.missing + '，失败 ' + c.failed +
    (c.paused ? '，需要重新登录' : '') + (c.paginated ? '，存在分页待确认' : '')),
    '', JSON.stringify(details, null, 2)].join('\n');
}

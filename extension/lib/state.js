import { validId, isMedia } from './echo-parser.js';

export const COOLDOWN = 6 * 3600_000;
export const RETRY_BASE = 15 * 60_000;
export const limited = error => error === 'RATE_LIMIT' || error === 'SERVER_ERROR';

export function backoff(previous, retryAfter, now = Date.now()) {
  const strikes = Math.min(7, (previous?.strikes || 0) + 1);
  const until = Number.isSafeInteger(retryAfter) && retryAfter > now ? retryAfter : now + RETRY_BASE * 2 ** (strikes - 1);
  return { strikes, retryAfter: until };
}

export function knownSectionRow(courses, host, row) {
  return Object.values(courses).some(c => c.host === host && c.sectionIdDetected &&
    (row.mediaId ? !!c.records[keyOf(row)] : Object.values(c.records).some(r => r.lessonId === row.lessonId)));
}
export const keyOf = row => row.mediaId ? 'm:' + row.mediaId.toLowerCase() : 'l:' + row.lessonId;
export const createCourse = name => ({ name, records: {}, paused: false, source: 'none', paginated: false });

export function eligible(record, now, manual = false) {
  switch (record?.status) {
    case 'done': case 'saving': return false;
    case 'failed':
      if (limited(record.lastError) && now < record.retryAfter) return false;
      return manual || (record.lastError !== 'USER_CANCELED' && (record.failures || 0) < 4 &&
        now >= (record.retryAfter || record.updatedAt + RETRY_BASE));
    case 'missing': return manual;
    case 'no_transcript': return manual || now - record.updatedAt >= COOLDOWN;
    default: return true;
  }
}

// Upgrade a provisional lesson key in place so the same download stays tracked.
export function identify(course, row) {
  const records = course.records;
  const key = keyOf(row);
  const provisional = 'l:' + row.lessonId;
  if (!row.mediaId) return Object.values(records).find(r => r.lessonId === row.lessonId);
  if (records[provisional]) {
    records[key] ||= { ...records[provisional], mediaId: row.mediaId };
    delete records[provisional];
  }
  return records[key];
}

export function enqueue(course, rows, manual = false, now = Date.now()) {
  if (course.paused) return;
  for (const row of rows) {
    if (!validId(row.lessonId) || row.mediaId && !isMedia(row.mediaId, row.lessonId)) continue;
    const existing = identify(course, row);
    if (!eligible(existing, now, manual)) continue;
    const entry = existing || { ...row };
    entry.date ||= row.date;
    entry.title ||= row.title;
    setStatus(entry, 'pending', '', now);
    course.records[keyOf(entry)] = entry;
  }
  if (manual) {
    for (const entry of Object.values(course.records)) {
      if (eligible(entry, now, true)) setStatus(entry, 'pending', '', now);
    }
  }
}

export function setStatus(record, status, error = '', now = Date.now()) {
  Object.assign(record, { status, lastError: error, updatedAt: now });
  if (status === 'failed') {
    record.failures = (record.failures || 0) + 1;
    record.retryAfter = now + RETRY_BASE * 2 ** Math.min(6, record.failures - 1);
  } else if (status !== 'pending' && status !== 'saving') {
    delete record.failures;
    delete record.retryAfter;
  }
  if (status === 'pending') delete record.downloadId;
}

export function pause(course, documentId, error) {
  course.paused = true;
  course.pausedDocument = documentId;
  course.error = error;
}

export function nextPending(course) {
  if (course.paused) return false;
  const pending = Object.values(course.records).filter(row => row.status === 'pending');
  return pending.find(row => !row.failures) || pending[0];
}

export function downloadChanged(courses, delta) {
  for (const course of Object.values(courses)) {
    for (const row of Object.values(course.records)) {
      if (row.downloadId !== delta.id) continue;
      if (delta.error?.current === 'USER_CANCELED' &&
          (row.status === 'saving' || row.lastError === 'DOWNLOAD_INTERRUPTED')) {
        setStatus(row, 'failed', 'USER_CANCELED');
        course.savePaused = true;
      } else if (delta.exists?.current === false && row.status === 'done') setStatus(row, 'missing');
      else if (row.status !== 'saving') continue;
      else if (delta.state?.current === 'complete') setStatus(row, 'done');
      else if (delta.state?.current === 'interrupted') setStatus(row, 'failed', 'DOWNLOAD_INTERRUPTED');
      else continue;
      return row;
    }
  }
}

export function counts(course) {
  const out = { done: 0, pending: 0, no_transcript: 0, missing: 0, failed: 0, total: 0, media: 0 };
  for (const row of Object.values(course.records)) {
    out[row.status === 'saving' ? 'pending' : row.status]++;
    out.total++;
    if (row.mediaId) out.media++;
  }
  return out;
}

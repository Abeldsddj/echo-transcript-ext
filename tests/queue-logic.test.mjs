import test from 'node:test';
import assert from 'node:assert/strict';
import { backoff, createCourse, counts, enqueue, nextPending, pause, downloadChanged, setStatus, COOLDOWN } from '../extension/lib/state.js';

const row = { lessonId: 'l1', mediaId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' };
function init() {
  const c = createCourse('A');
  enqueue(c, [row]);
  return [c, nextPending(c)];
}

test('incremental skip across restarts and lesson-only aliases, per-section isolation', () => {
  const [c, item] = init();
  setStatus(item, 'done');
  const restored = JSON.parse(JSON.stringify(c));
  enqueue(restored, [row, { lessonId: 'l1' }, { ...row, lessonId: 'l2' }], true);
  assert.equal(nextPending(restored), undefined);
  assert.equal(counts(restored).done, 1);
  const [other] = init();
  assert.ok(nextPending(other));
});

test('provisional lesson upgraded to canonical media even after download', () => {
  const c = createCourse('A');
  enqueue(c, [{ lessonId: row.lessonId }]);
  setStatus(nextPending(c), 'done');
  enqueue(c, [row]);
  assert.equal(counts(c).total, 1);
  assert.equal(counts(c).done, 1);
  assert.equal(counts(c).media, 1);
});

test('no_transcript deadline at six hours and explicit override', () => {
  const [course, item] = init();
  assert.equal(COOLDOWN, 21600000);
  setStatus(item, 'no_transcript', 'NO_TRANSCRIPT_404', 100);
  enqueue(course, [row], false, 99 + COOLDOWN);
  assert.equal(item.status, 'no_transcript');
  enqueue(course, [row], false, 100 + COOLDOWN);
  assert.equal(item.status, 'pending');
  setStatus(item, 'no_transcript');
  enqueue(course, [], true);
  assert.equal(item.status, 'pending');
});

test('401 or redirect freezes course even on scan, new authenticated document can resume', () => {
  for (const code of ['AUTH_401', 'LOGIN_REDIRECT']) {
    const [course, item] = init();
    pause(course, 'doc', code);
    enqueue(course, [row], true);
    assert.equal(nextPending(course), false);
    assert.equal(course.error, code);
    course.paused = false;
    assert.equal(nextPending(course), item);
  }
});

test('saving, complete, deleted and manual requeue ignore stale download events', () => {
  const [course, item] = init();
  item.downloadId = 3;
  setStatus(item, 'saving');
  enqueue(course, [row], true);
  assert.equal(item.status, 'saving');
  downloadChanged({ course }, { id: 3, state: { current: 'complete' } });
  assert.equal(item.status, 'done');
  downloadChanged({ course }, { id: 3, exists: { current: false } });
  enqueue(course, [row]);
  assert.equal(item.status, 'missing');
  enqueue(course, [row], true);
  downloadChanged({ course }, { id: 3, exists: { current: false } });
  assert.equal(item.status, 'pending');
});

test('interrupted download retried on next discovery after cooldown up to three times', () => {
  const [course, item] = init();
  setStatus(item, 'saving');
  item.downloadId = 9;
  downloadChanged({ course }, { id: 9, state: { current: 'interrupted' } });
  assert.equal(item.status, 'failed');
  enqueue(course, [row]);
  assert.equal(nextPending(course), undefined);
  for (let i = 1; i <= 3; i++) {
    enqueue(course, [row], false, item.retryAfter);
    assert.equal(nextPending(course), item);
    setStatus(item, 'failed', 'NETWORK');
  }
  enqueue(course, [row], false, item.retryAfter + 1);
  assert.equal(nextPending(course), undefined);
  enqueue(course, [row], true);
  assert.equal(nextPending(course), item);
});

test('host cooldown doubles from fifteen minutes unless Retry-After overrides it', () => {
  const first = backoff(null, 0, 100);
  assert.equal(first.retryAfter, 900100);
  assert.equal(backoff(first, 0, 100).retryAfter, 1800100);
  assert.equal(backoff(first, 5000, 100).retryAfter, 5000);
});

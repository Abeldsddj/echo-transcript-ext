import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classroom, parseSyllabus, mediaIds, courseName, sectionId, pathId, domLessons, captionUrl,
  validVtt, transcriptVtt, MAX_BYTES
} from '../extension/lib/echo-parser.js';

const a = '11111111-1111-1111-1111-111111111111';
const b = '22222222-2222-2222-2222-222222222222';
const c = '33333333-3333-3333-3333-333333333333';
const d = '44444444-4444-4444-4444-444444444444';
const id = 'G_' + a + '_' + b + '_2026-09-28T10:00:00.000_2026-09-28T11:00:00.000';
const wrap = props => ({ type: 'SyllabusLessonType', lesson: { lesson: { id, name: 'A' }, ...props } });

test('section from path, same-origin player links, passive cache, or invalid path', () => {
  const base = 'https://echo360.net.au';
  const doc = { querySelectorAll: () => [{ href: 'https://example.com/section/foreign' }, { href: '/section/sec/home' }] };
  assert.equal(sectionId(base + '/section/primary/home', doc), 'primary');
  assert.equal(sectionId(base + '/lesson/foo/classroom', doc), 'sec');
  assert.equal(sectionId(base + '/', null, 'cached'), 'cached');
  for (const id of ['%2Ffoo', '%FF', '..']) assert.equal(pathId('/section/' + id, 'section'), '');
  assert.equal(pathId('/lesson/' + encodeURIComponent(id), 'lesson'), id);
});

test('course metadata and cleaned title', () => {
  assert.match(courseName({ courseCode: 'COMP1234', courseName: 'ECON1234 and COMP1234' }), /^COMP1234/);
  assert.equal(courseName({ data: [{ video: { published: { courseName: 'Economics', sectionNumber: '2', courseCode: 'ECON1234' } } }] }), 'ECON1234 Economics 2');
  assert.equal(courseName({}, { title: 'MGMT7250 | Echo360', querySelector: () => null }), 'MGMT7250');
});

test('nested groups and lesson wrappers preserve distinct available media and dates', () => {
  const lesson = wrap({ medias: [{ id: c, mediaType: 'Video' }, { mediaId: d, mediaType: 'Audio' }], video: { media: { media: { id: c } } } });
  const json = { data: [{ type: 'SyllabusGroupType', group: { lessons: [
    { type: 'SyllabusGroupType', groupInfo: { name: 'W1' }, lessons: [lesson] }
  ] } }] };
  const result = parseSyllabus(json);
  assert.deepEqual(result.lessons, [c,d].map(mediaId => ({ lessonId: id, mediaId, title: 'W1 - A', date: '2026-09-28' })));
  assert.equal(result.paginated, false);
  assert.deepEqual(mediaIds({ video: { media: { media: { id: c } } } }, id), [c]);
  assert.equal(parseSyllabus({ data: [wrap({ lessonHasName: false, medias: [{ id: c, title: 'Talk' }] })] }).lessons[0].title, 'Talk');
});

test('unavailable and unsupported media excluded, missing media can resolve later', () => {
  for (const props of [{ mediaType: 'Presentation' }, { mediaType: 'SlideDeck' }, { isAvailable: false },
    { isProcessing: true }, { isHiddenDueToCaptions: true }, { isFailed: true }, { isScheduled: true }]) {
    assert.deepEqual(parseSyllabus({ data: [wrap({ medias: [{ id: c, ...props }] })] }).lessons, []);
  }
  assert.equal(parseSyllabus({ data: [wrap({ hasVideo: false })] }).lessons.length, 0);
  assert.equal(parseSyllabus({ data: [wrap({})] }).lessons[0].mediaId, '');
});

test('pagination flags found even inside metadata', () => {
  for (const key of ['next','nextPage','nextCursor','continuationToken','hasMore']) {
    assert.equal(parseSyllabus({ data: [], meta: { [key]: 'yes' } }).paginated, true);
    assert.equal(parseSyllabus({ data: [], meta: { [key]: false } }).paginated, false);
  }
});

test('DOM timetable excludes live, future, duplicates and reads date from composite ID', () => {
  const row = (className, value) => ({
    className, getAttribute: k => k === 'data-test-lessonid' ? value : null,
    querySelector: s => s.includes('.title') ? { textContent: ' Lecture ' } : null
  });
  const doc = { querySelectorAll(selector) {
    assert.match(selector, /data-test-lessonid/);
    return [row('live', a), row('class-row future', b), row('class-row', id), row('', id)];
  } };
  assert.deepEqual(domLessons(doc), [{ lessonId: id, mediaId: '', title: 'Lecture', date: '2026-09-28' }]);
});

test('escaped classroom ignores both UUIDs inside lessonId and rejects off-site links', () => {
  const url = 'https://captions.echo360.net.au/course/captions.en.vtt?x=y&z=2';
  const shell = 'Echo["echoPlayerV2FullApp"](' + JSON.stringify(JSON.stringify({ mediaId: c, captionsUrl: url })) + ')';
  const room = classroom('/medias/' + a + ' "mediaId":"' + b + '" ' + shell, id);
  assert.deepEqual(room, { ids: [c], captions: [url] });
  const wrapped = JSON.stringify(JSON.stringify({ medias: [{ id: d, mediaType: 'Video' }, { id: a }] }));
  assert.deepEqual(classroom('Echo["echoPlayerV2FullApp"](' + wrapped + ')', id).ids, [d]);
  for (const u of [url.replace('.au/', '.au.evil.org/'), url.replace('https:', 'http:'), url.replace('vtt','mp4')]) assert.equal(captionUrl(u), '');
});

test('object or serialized contentJSON preserves multilingual cues, voices and units', () => {
  const cues = [{ startMs: 1000, endMs: 2500, speaker: 'Speaker 1', content: '中文 & English' },
    { start: 2.5, end: 3601.25, text: 'end' }];
  for (const data of [{ cues }, JSON.stringify({ cues })]) {
    const result = transcriptVtt({ data: { contentJSON: data } });
    assert.equal(result, 'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<v Speaker 1>中文 &amp; English\n\n00:00:02.500 --> 01:00:01.250\nend\n');
    assert.ok(validVtt(result));
  }
  assert.match(transcriptVtt({ cues: [{ start: 1300, end: 2500, text: 'a' }] }), /01\.300 --> 00:00:02\.500/);
  assert.equal(transcriptVtt({ cues: [{ start: 4, end: 1, text: 'x' }] }), '');
  assert.equal(transcriptVtt({ data: { contentJSON: 'bad' } }), '');
});

test('VTT header, ANU NOTE CONF, timestamp and UTF-8 size limit', () => {
  const valid = '\uFEFFWEBVTT\r\n\r\nNOTE CONF 0.99\r\n\r\n00:00:01.200 --> 00:00:05.600\r\n<v Speaker 2>你好';
  assert.ok(validVtt(valid));
  for (const text of ['', '<html>login</html>', '{}', 'WEBVTT\nno timing', 'WEBVTT\n --> ', 'WEBVTT\n<html>\n' + valid,
    valid + 'a'.repeat(MAX_BYTES), valid + '中'.repeat(MAX_BYTES / 3)]) assert.equal(validVtt(text), false);
});

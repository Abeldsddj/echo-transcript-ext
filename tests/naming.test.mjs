import test from 'node:test';
import assert from 'node:assert/strict';
import { courseCode, safePart, weekNumber, relativePath } from '../extension/lib/naming.js';

test('course codes handle spaces and case', () => {
  for (const word of ['Winter','Autumn','Spring','Summer','Fall','Term','Semester','April','Feb','September','Dec']) {
    assert.equal(courseCode(word + ' 2026 MGMT7250_Sem 2'), 'MGMT7250');
  }
  assert.equal(courseCode('Semester 2026_Jan2026'), '');
  assert.equal(courseCode('AB12345'), '');
  assert.equal(courseCode('Spring MGMT7250 Seminar'), 'MGMT7250');
  assert.equal(courseCode('econ 1101'), 'ECON1101');
  assert.equal(courseCode('无代码'), '');
});

test('UTC Mondays across both Australian DST boundaries', () => {
  assert.equal(weekNumber('2026-10-04T10:00:00+11:00', '2026-09-28'), 1);
  assert.equal(weekNumber('2026-10-05T00:01:00+11:00', '2026-09-28'), 2);
  assert.equal(weekNumber('2026-04-06', '2026-03-30'), 2);
  assert.equal(weekNumber('2027-01-04', '2026-12-28'), 2);
});

test('NTFS device names, illegal characters, controls, truncation and unicode', () => {
  assert.equal(safePart('M~G\u200bM\u200eT\u00ad7\u2066250'), 'MGMT7250');
  for (const device of ['CON','PRN','aux','NUL','COM1','LPT9','com3.txt',' LPT1 . ']) assert.match(safePart(device), /^_/);
  assert.equal(safePart('..x<>:"/\\|?*\x00\x1fy... '), 'xy');
  assert.equal(safePart('..'), '未命名');
  assert.equal(safePart('长'.repeat(49) + '😀').length, 49);
});

test('same-day collisions use case-insensitive numbered suffixes within bounds', () => {
  const row = { title: 'Test', date: '2026-09-28' };
  const path = relativePath('MGMT7250 Course', row);
  assert.equal(path, 'EchoTranscripts/MGMT7250/W01_2026-09-28_Test.vtt');
  assert.equal(relativePath('MGMT7250', row, '', [path.toUpperCase()]), path.replace('.vtt', '_2.vtt'));
  row.title = 'x'.repeat(400);
  const course = '长'.repeat(100);
  const duplicate = relativePath(course, row, '', [relativePath(course, row)]);
  assert.equal(duplicate.split('/')[1].length, 50);
  assert.equal(duplicate.split('/')[2].length, 90);
  assert.match(duplicate, /_2\.vtt$/);
  assert.ok(duplicate.length < 165);
});

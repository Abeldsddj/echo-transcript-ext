import test from 'node:test';
import assert from 'node:assert/strict';
import { redact, report, skeleton, trace } from '../extension/lib/diagnostics.js';

// Fictional identifiers and credentials exercise the redaction rules.
const uuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const url = 'https://echo360.net.au/section/' + uuid + '/syllabus?Signature=PRIVATE&format=SECRET&email=person@example.com';
test('redact all path identifiers, query values, windows users and invalid hosts', () => {
  assert.equal(redact(uuid), '<UUID>');
  assert.equal(redact(url), 'echo360.net.au/section/<UUID>/syllabus?format=*&Signature=*');
  assert.equal(redact('C:\\Users\\DemoUser\\Downloads\\secret.txt'), 'C:\\Users\\<USER>\\…');
  assert.equal(redact('https://echo360.net.au.attacker.org/foo'), '');
  assert.doesNotMatch(redact('Cookie: private'), /private/);
});

test('skeleton contains only known field names and array length', () => {
  const raw = { data: [{ title: 'secret', lesson: { name: 'Student', id: uuid } }, { title: 'hidden' }],
    [uuid]: 'key', 'someone@example.com': 'address', authorization: 'hidden' };
  assert.deepEqual(skeleton(raw), { data: { length: 2, sample: { title: null, lesson: { name: null, id: null } } } });
});

test('report applies a second allowlist even if raw data is supplied to trusted fields', () => {
  const secret = 'Cookie: SESSION=abc Bearer fake.JWT.token WEBVTT 机密字幕 DEMO_STUDENT someone@example.com';
  const response = new Response('test', { headers: { 'content-type': 'application/json; charset=utf-8' } });
  const item = trace(url, response, '', { data: { cues: [{ content: secret }] } });
  const out = report({ version: '2.0.1', ua: 'Windows NT 10.0 Chrome/145.0 Edg/146.0 ' + secret,
    courses: [{ host: 'echo360.net.au', name: secret, source: secret, done: 4, pending: secret, error: secret, paginated: true }],
    traces: [...Array(21).fill(item), { endpointTemplate: secret, contentType: secret, schemaSkeleton: { data: secret, [secret]: 1 } }],
    errors: [secret, ...Array(11).fill('AUTH_401')], lastErrors: [secret, 'NETWORK', 'NETWORK', 'INVALID_FILENAME'] });
  assert.doesNotMatch(out, /Cookie|SESSION|Bearer|JWT|WEBVTT|机密字幕|DEMO_STUDENT|example\.com|SECRET|PRIVATE|aaaaaaaa/);
  const details = JSON.parse(out.split('\n\n')[1]);
  assert.equal(details.browser, 'Edg/146');
  assert.equal(details.requests.length, 20);
  assert.equal(details.errors.length, 10);
  assert.deepEqual(details.errorCounts, { NETWORK: 2, INVALID_FILENAME: 1 });
  assert.match(out, /存在分页待确认/);
  assert.match(out, /syllabus/);
});

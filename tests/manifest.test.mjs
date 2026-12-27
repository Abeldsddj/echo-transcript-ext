import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { crc32, inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = new URL('../extension/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const m = JSON.parse(read('manifest.json'));

test('MV3 permissions, frame worlds and references', () => {
  assert.equal(m.manifest_version, 3);
  assert.equal(m.minimum_chrome_version, '111');
  assert.deepEqual(m.permissions.sort(), ['alarms','downloads','downloads.ui','storage']);
  assert.equal(m.background.type, 'module');
  for (const suffix of ['net.au','org.au','ca','org','uk']) assert.ok(m.host_permissions.includes('https://*.echo360.' + suffix + '/*'));
  assert.equal(m.version, '2.0.1');
  const echo = m.content_scripts.slice(0, 2), canvas = m.content_scripts[2];
  assert.deepEqual(canvas.matches, ['https://canvas.anu.edu.au/*']);
  assert.ok(!m.host_permissions.some(pattern => pattern.includes('instructure')));
  assert.deepEqual(canvas.js, ['canvas-ping.js']);
  assert.equal(canvas.run_at, 'document_idle');
  assert.ok(!canvas.all_frames && canvas.matches.every(host => m.host_permissions.includes(host)));
  assert.deepEqual(echo.map(s => [s.world,s.run_at]), [['MAIN','document_start'],['ISOLATED','document_idle']]);
  for (const s of echo) {
    assert.ok(s.all_frames);
    assert.deepEqual(s.matches, m.host_permissions.filter(p => p.includes('echo360')));
  }
  const popup = read(m.action.default_popup).toString();
  for (const file of [m.background.service_worker, ...m.content_scripts.flatMap(s => s.js),
    ...m.web_accessible_resources.flatMap(r => r.resources), ...popup.matchAll(/(?:src|href)="([^"]+)"/g)].map(f => Array.isArray(f) ? f[1] : f)) {
    assert.ok(existsSync(new URL(file, root)), file);
  }
});

test('all JavaScript passes node --check', () => {
  for (const file of readdirSync(root, { recursive: true }).filter(p => p.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))]);
  }
});

test('all referenced icons are valid PNGs with correct dimensions, CRC and image data', () => {
  for (const size of [16,32,48,128]) {
    assert.equal(m.icons[size], m.action.default_icon[size]);
    const png = read(m.icons[size]);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    const blocks = [];
    for (let i = 8; i < png.length;) {
      const end = i + 8 + png.readUInt32BE(i);
      assert.equal(png.readUInt32BE(end), crc32(png.subarray(i + 4, end)));
      if (png.toString('ascii', i + 4, i + 8) === 'IDAT') blocks.push(png.subarray(i + 8, end));
      i = end + 4;
    }
    assert.equal(inflateSync(Buffer.concat(blocks)).length, size * (size * 4 + 1));
  }
});

// Optional asset regeneration with Node 22. The extension ships all four PNGs.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function uint(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint(data.length), body, uint(crc32(body))]);
}

function color(x, y) {
  const box = (x1, y1, x2, y2, r) => Math.hypot(
    Math.max(0, x1 + r - x, x - x2 + r), Math.max(0, y1 + r - y, y - y2 + r)
  ) <= r;
  if (!box(0, 0, 32, 32, 8)) return [0, 0, 0, 0];
  if (box(6, 20, 15, 23, 1.5) || box(17, 20, 26, 23, 1.5)) return [255, 255, 255, 255];
  for (const [i, h] of [2, 4, 6, 3.5, 2].entries()) {
    if (box(6.5 + i * 4, 11.5 - h, 9.5 + i * 4, 11.5 + h, 1.5)) return [128, 255, 217, 255];
  }
  return [9, 105 - y, 100, 255];
}

for (const n of [16, 32, 48, 128]) {
  const rows = [];
  for (let y = 0; y < n; y++) {
    rows.push(0);
    for (let x = 0; x < n; x++) {
      const pixel = [0, 0, 0, 0];
      for (let i = 0; i < 16; i++) {
        const sample = color((x + (i % 4 + .5) / 4) * 32 / n, (y + (Math.floor(i / 4) + .5) / 4) * 32 / n);
        sample.forEach((v, c) => pixel[c] += v / 16);
      }
      rows.push(...pixel.map(Math.round));
    }
  }
  writeFileSync(new URL('../extension/icons/' + n + '.png', import.meta.url), Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(n), uint(n), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))
  ]));
}

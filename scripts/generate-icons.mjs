/**
 * Generates minimalist, crisp PNG icons (16, 32, 48, 128 px) for JobFit
 * into `public/icon/` using only Node.js built-ins (`node:zlib`, `node:fs`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(size) {
  const rgba = new Uint8Array(size * size * 4);
  const r = size * 0.22;
  const stroke = Math.max(1.2, size * 0.11);

  const ax = 0.26 * size;
  const ay = 0.52 * size;
  const bx = 0.44 * size;
  const by = 0.7 * size;
  const cx = 0.75 * size;
  const cy = 0.33 * size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      const half = size / 2 - 0.5;
      const qx = Math.abs(px - size / 2) - (half - r);
      const qy = Math.abs(py - size / 2) - (half - r);
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;

      const idx = (y * size + x) * 4;
      if (sdf > 0.75) {
        continue;
      }

      const bgAlpha = Math.max(0, Math.min(1, 0.75 - sdf));
      const d1 = distToSegment(px, py, ax, ay, bx, by);
      const d2 = distToSegment(px, py, bx, by, cx, cy);
      const dCheck = Math.min(d1, d2) - stroke / 2;

      const checkAlpha = Math.max(0, Math.min(1, 0.65 - dCheck));
      const rCol = Math.round(15 * (1 - checkAlpha) + 248 * checkAlpha);
      const gCol = Math.round(23 * (1 - checkAlpha) + 250 * checkAlpha);
      const bCol = Math.round(42 * (1 - checkAlpha) + 252 * checkAlpha);

      rgba[idx] = rCol;
      rgba[idx + 1] = gCol;
      rgba[idx + 2] = bCol;
      rgba[idx + 3] = Math.round(bgAlpha * 255);
    }
  }
  return encodePng(size, rgba);
}

const outDir = resolve(process.cwd(), 'public/icon');
mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  writeFileSync(resolve(outDir, `${size}.png`), renderIcon(size));
}
console.log('Generated JobFit icons in public/icon/{16,32,48,128}.png');

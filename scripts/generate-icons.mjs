/**
 * Generates crisp PNG icons (16, 32, 48, 128) for Chrome & Edge Manifest V3
 * using pure Node.js zlib (zero native binary dependencies).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZES = [16, 32, 48, 128];
const OUT_DIR = path.resolve(process.cwd(), 'public', 'icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPixels(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const rCorner = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(rCorner - x, 0, x - (size - 1 - rCorner));
      const dy = Math.max(rCorner - y, 0, y - (size - 1 - rCorner));
      const dist = Math.hypot(dx, dy);

      if (dist > rCorner + 0.5) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Gradient Trust Blue background (#2563EB -> #1D4ED8)
      const t = (x + y) / (2 * size);
      let r = Math.round(37 + (29 - 37) * t);
      let g = Math.round(99 + (78 - 99) * t);
      let b = Math.round(235 + (216 - 235) * t);
      const a = dist > rCorner - 0.5 ? Math.round(255 * Math.max(0, rCorner + 0.5 - dist)) : 255;

      // Normalized coordinates [0..1]
      const nx = x / size;
      const ny = y / size;

      // Draw crisp white stylized checkmark + thumbs-like badge symbol
      const inVerticalStem = nx >= 0.25 && nx <= 0.37 && ny >= 0.44 && ny <= 0.74;
      const inThumbBody = nx >= 0.41 && nx <= 0.74 && ny >= 0.44 && ny <= 0.74;
      const inThumbTip = nx >= 0.46 && nx <= 0.60 && ny >= 0.24 && ny <= 0.46;
      const inSpark =
        Math.hypot(nx - 0.76, ny - 0.26) <= 0.085;

      if (inVerticalStem || inThumbBody || inThumbTip) {
        r = 255;
        g = 255;
        b = 255;
      } else if (inSpark) {
        r = 147;
        g = 197;
        b = 253;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }
  return raw;
}

function createPng(size) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = renderIconPixels(size);
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const filePath = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(filePath, createPng(size));
  console.log(`Generated ${filePath}`);
}

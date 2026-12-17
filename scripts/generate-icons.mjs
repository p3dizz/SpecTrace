import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve('public/icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal CRC32 + PNG writer (zero external dependencies)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter None
    rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hslToRgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function renderParticleIcon(size, maskable) {
  const rgba = Buffer.alloc(size * size * 4);
  // Dark cosmic background gradient (#070913 -> #131c3d)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size) - 0.5;
      const dy = (y / size) - 0.5;
      const dist = Math.hypot(dx, dy);
      const glow = Math.max(0, 1 - dist * 1.6);
      const r = Math.round(7 + glow * 14);
      const g = Math.round(9 + glow * 19);
      const b = Math.round(19 + glow * 44);
      const o = (y * size + x) * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }
  }

  // Deterministic glowing particles forming a swirling 3D vortex / sphere
  const count = 240;
  const safeScale = maskable ? 0.31 : 0.39;
  for (let i = 0; i < count; i++) {
    const u = i / count;
    const angle = u * Math.PI * 10.5;
    const radNorm = 0.14 + 0.86 * Math.pow(u, 0.68);
    const jitterX = Math.sin(i * 19.3) * 0.04;
    const jitterY = Math.cos(i * 23.7) * 0.04;

    const px = (0.5 + (Math.cos(angle) * radNorm + jitterX) * safeScale) * size;
    const py = (0.5 + (Math.sin(angle) * radNorm + jitterY) * safeScale) * size;
    const pr = (0.014 + 0.02 * (1 - u * 0.5)) * size;
    const hue = (0.52 + u * 0.42) % 1;
    const [cr, cg, cb] = hslToRgb(hue, 0.92, 0.62);

    const x0 = Math.max(0, Math.floor(px - pr * 2.5));
    const x1 = Math.min(size - 1, Math.ceil(px + pr * 2.5));
    const y0 = Math.max(0, Math.floor(py - pr * 2.5));
    const y1 = Math.min(size - 1, Math.ceil(py + pr * 2.5));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = ((x - px) ** 2 + (y - py) ** 2) / (pr * pr);
        if (d2 > 6.25) continue;
        const a = Math.exp(-d2 * 1.15) * 0.72;
        const o = (y * size + x) * 4;
        rgba[o] = Math.min(255, Math.round(rgba[o] + cr * 255 * a));
        rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1] + cg * 255 * a));
        rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2] + cb * 255 * a));
      }
    }
  }

  return encodePng(size, size, rgba);
}

const specs = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-192-maskable.png', size: 192, maskable: true },
  { file: 'icon-512-maskable.png', size: 512, maskable: true },
];

for (const s of specs) {
  const buf = renderParticleIcon(s.size, s.maskable);
  fs.writeFileSync(path.join(OUT_DIR, s.file), buf);
  console.log(`Generated ${s.file} (${buf.length} bytes)`);
}

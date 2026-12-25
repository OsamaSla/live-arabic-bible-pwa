/**
 * Generates the PWA icon set (PNG) and favicon (SVG) with zero dependencies.
 *
 *   npm run icons        -> writes web/public/icons/*.png + web/public/favicon.svg
 *
 * The mark is a broadcast/sound-wave glyph (five rounded audio bars, the centre
 * one amber) inside a soft ring, on a deep-navy gradient — drawn procedurally
 * with 3x supersampling and encoded as PNG using Node's zlib.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(rootDir, 'web', 'public', 'icons');
const publicDir = join(rootDir, 'web', 'public');

// ----------------------------------------------------------------- geometry
const BAR_CENTERS = [-0.18, -0.09, 0, 0.09, 0.18];
const BAR_HEIGHTS = [0.2, 0.36, 0.54, 0.36, 0.22];
const BAR_WIDTH = 0.0625;
const BAR_MID_Y = 0.53;
const RING_RADIUS = 0.36;
const RING_WIDTH = 0.022;
const BAR_COLORS = [
  [94, 234, 212],
  [45, 212, 191],
  [251, 191, 36],
  [45, 212, 191],
  [94, 234, 212],
];
const RING_COLOR = [148, 233, 220, 0.22];

function insideRoundRect(x, y, cx, cy, w, h, r) {
  const dx = Math.max(Math.abs(x - cx) - (w / 2 - r), 0);
  const dy = Math.max(Math.abs(y - cy) - (h / 2 - r), 0);
  return dx * dx + dy * dy <= r * r;
}

/** Renders the icon as RGBA bytes at `size` (supersampled for anti-aliasing). */
function renderIcon(size, { maskable = false, rounded = false } = {}) {
  const SS = size >= 512 ? 3 : 4;
  const S = size * SS;
  const acc = new Float64Array(S * S * 4); // premultiplied RGBA at supersampled res

  const scale = maskable ? 0.72 : 1;
  const bars = BAR_CENTERS.map((dx, i) => ({
    cx: 0.5 + dx,
    cy: BAR_MID_Y,
    w: BAR_WIDTH,
    h: BAR_HEIGHTS[i],
    color: BAR_COLORS[i],
  }));

  for (let py = 0; py < S; py++) {
    const v = (py + 0.5) / S;
    for (let px = 0; px < S; px++) {
      const u = (px + 0.5) / S;
      const idx = (py * S + px) * 4;

      // Rounded-corner alpha for the "any" icon (transparent outside the squircle).
      if (rounded) {
        const inset = 0.06;
        if (!insideRoundRect(u, v, 0.5, 0.5, 1 - inset * 2, 1 - inset * 2, 0.115)) continue;
      }

      // Background: diagonal navy gradient + teal glow top-start + warm glow bottom-end.
      const t = Math.min(1, Math.max(0, (u + v) / 2));
      let r = 18 + (8 - 18) * t;
      let g = 58 + (15 - 58) * t;
      let b = 82 + (28 - 82) * t;
      const dTeal = Math.hypot(u - 0.2, v - 0.1) / 0.85;
      const glow = Math.max(0, 1 - dTeal);
      const gA = glow * glow * 0.42;
      r += (45 - r) * gA;
      g += (212 - g) * gA;
      b += (191 - b) * gA;
      const dWarm = Math.hypot(u - 0.95, v - 1.0) / 0.6;
      const warm = Math.max(0, 1 - dWarm) ** 2 * 0.16;
      r += (251 - r) * warm;
      g += (191 - g) * warm;
      b += (36 - b) * warm;

      // Map into content space so maskable icons keep the glyph inside the safe zone.
      const cu = 0.5 + (u - 0.5) / scale;
      const cv = BAR_MID_Y + (v - BAR_MID_Y) / scale;

      // Soft ring.
      const ringDist = Math.abs(Math.hypot(cu - 0.5, cv - 0.5) - RING_RADIUS);
      if (ringDist <= RING_WIDTH / 2) {
        const a = RING_COLOR[3];
        r += (RING_COLOR[0] - r) * a;
        g += (RING_COLOR[1] - g) * a;
        b += (RING_COLOR[2] - b) * a;
      }

      // Audio bars.
      for (const bar of bars) {
        if (insideRoundRect(cu, cv, bar.cx, bar.cy, bar.w, bar.h, bar.w / 2)) {
          r = bar.color[0];
          g = bar.color[1];
          b = bar.color[2];
          break;
        }
      }

      acc[idx] = r;
      acc[idx + 1] = g;
      acc[idx + 2] = b;
      acc[idx + 3] = 255;
    }
  }

  // Box-filter downsample to the target resolution.
  const out = new Uint8Array(size * size * 4);
  const area = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * S + (x * SS + sx)) * 4;
          a += acc[i + 3];
          r += acc[i];
          g += acc[i + 1];
          b += acc[i + 2];
        }
      }
      const o = (y * size + x) * 4;
      const alpha = a / area;
      out[o] = Math.round(r / area);
      out[o + 1] = Math.round(g / area);
      out[o + 2] = Math.round(b / area);
      out[o + 3] = Math.round(alpha);
    }
  }
  return out;
}

// -------------------------------------------------------------------- PNG
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ favicon
function faviconSvg() {
  const bars = BAR_CENTERS.map((dx, i) => {
    const w = BAR_WIDTH * 64;
    const h = BAR_HEIGHTS[i] * 64;
    const cx = (0.5 + dx) * 64;
    const y = BAR_MID_Y * 64 - h / 2;
    const color = `#${BAR_COLORS[i].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    return `  <rect x="${(cx - w / 2).toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${(w / 2).toFixed(2)}" fill="${color}"/>`;
  }).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="ترجمة مباشرة">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#123a52"/>
      <stop offset="1" stop-color="#080f1c"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.2" cy="0.1" r="0.85">
      <stop offset="0" stop-color="#2dd4bf" stop-opacity="0.42"/>
      <stop offset="1" stop-color="#2dd4bf" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#bg)"/>
  <rect width="64" height="64" rx="14" fill="url(#glow)"/>
  <circle cx="32" cy="33.92" r="23.04" fill="none" stroke="#94e9dc" stroke-opacity="0.22" stroke-width="1.41"/>
${bars}
</svg>
`;
}

// -------------------------------------------------------------------- main
mkdirSync(iconsDir, { recursive: true });

const targets = [
  { file: 'pwa-192.png', size: 192, opts: { rounded: true } },
  { file: 'pwa-512.png', size: 512, opts: { rounded: true } },
  { file: 'pwa-maskable-512.png', size: 512, opts: { maskable: true } },
  { file: 'apple-touch-icon.png', size: 180, opts: {} },
  { file: 'favicon-32.png', size: 32, opts: { rounded: true } },
];

for (const t of targets) {
  const rgba = renderIcon(t.size, t.opts);
  const png = encodePng(t.size, t.size, rgba);
  writeFileSync(join(iconsDir, t.file), png);
  console.log(`icons: ${t.file} (${t.size}x${t.size}, ${(png.length / 1024).toFixed(1)} KB)`);
}

writeFileSync(join(publicDir, 'favicon.svg'), faviconSvg());
console.log('icons: favicon.svg');

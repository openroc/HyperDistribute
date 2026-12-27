#!/usr/bin/env node
/**
 * generate-icons.js
 *
 * Generates the application icons required for packaging (pure Node, no
 * ImageMagick / sharp dependency):
 *   build/icon.png   - 512 source image
 *   build/icon.ico   - Windows, multi-size (16/24/32/48/64/128/256; 256 as PNG, the rest as BMP/DIB)
 *   build/icon.icns  - macOS, ic07/ic08/ic09 entries (128/256/512)
 *   public/icon.png  - favicon copy for the renderer (Vite public dir)
 *   src/renderer/assets/icon.png - in-app navbar logo (imported by App.vue)
 *
 * Artwork (HyperDistribute):
 *   - rounded-square deep-navy gradient plate with a violet glow
 *   - a three-node P2P mesh (the Hyperswarm peer network) in cyan
 *   - a white shared folder (Hyperdrive + MirrorDrive directory sync)
 *   - a teal two-way arrow on the folder (bidirectional writer/reader sync)
 *
 * Usage: node scripts/generate-icons.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BUILD_DIR = path.resolve(__dirname, '..', 'build');
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const ASSETS_DIR = path.resolve(__dirname, '..', 'src', 'renderer', 'assets');

/* ------------------------------------------------------------------ */
/* PNG encoding                                                        */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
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
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** rgba: Buffer(size*size*4) -> PNG buffer */
function encodePNG(size, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ */
/* Drawing primitives (signed distance fields, coordinates in [-1, 1])  */
/* ------------------------------------------------------------------ */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Alpha-composites src over dst. */
function over(dst, src, a) {
  const t = clamp(a, 0, 1);
  return [
    dst[0] + (src[0] - dst[0]) * t,
    dst[1] + (src[1] - dst[1]) * t,
    dst[2] + (src[2] - dst[2]) * t,
  ];
}

/** Axis aligned rounded box. */
function sdBox(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Capsule (thick line segment with round caps). */
function sdSeg(x, y, ax, ay, bx, by, hw) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = x - ax;
  const wy = y - ay;
  const t = clamp((wx * vx + wy * vy) / (vx * vx + vy * vy), 0, 1);
  return Math.hypot(wx - vx * t, wy - vy * t) - hw;
}

/** Triangle (vertices in counter-clockwise order for a correct sign). */
function sdTri(x, y, ax, ay, bx, by, cx, cy) {
  const sign = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  // Flip so that the interior is negative, matching the other primitives.
  const s = sign > 0 ? -1 : 1;
  const d1 = (s * ((bx - ax) * (y - ay) - (by - ay) * (x - ax))) / Math.hypot(bx - ax, by - ay);
  const d2 = (s * ((cx - bx) * (y - by) - (cy - by) * (x - bx))) / Math.hypot(cx - bx, cy - by);
  const d3 = (s * ((ax - cx) * (y - cy) - (ay - cy) * (x - cx))) / Math.hypot(ax - cx, ay - cy);
  return Math.max(d1, d2, d3);
}

/* ------------------------------------------------------------------ */
/* Artwork                                                             */
/* ------------------------------------------------------------------ */

// Peer mesh: three hyperswarm peers wired into a symmetric triangle - two
// peers on a horizontal base link, one apex peer above them.
const PEERS = [
  { x: -0.40, y: -0.37, r: 0.105 },
  { x: 0.0, y: -0.58, r: 0.105 },
  { x: 0.40, y: -0.37, r: 0.105 },
];
const PEER_LINKS = [[0, 2], [0, 1], [1, 2]];

// Folder geometry (shared hyperdrive / mirror-drive directory).
// The back panel shares its top edge with the front panel, so no sliver of
// back colour shows above the white body, and it reaches a little lower so
// that a uniform strip reads as depth. The tab rises out of the top-left
// corner and continues behind the front panel, which makes the junction a
// clean step instead of a notch.
const FOLDER_BACK = { cx: 0, cy: 0.275, hw: 0.62, hh: 0.315, r: 0.09 };
const FOLDER_TAB = { cx: -0.41, cy: -0.07, hw: 0.21, hh: 0.12, r: 0.05 };
const FOLDER_FRONT = { cx: 0, cy: 0.26, hw: 0.62, hh: 0.30, r: 0.09 };

// Two-way sync arrow on the folder: a vertical double-headed arrow, mirrored
// around the vertical centre of the front panel (which spans -0.04 .. 0.56,
// so the centre is 0.26).
const ARROW = {
  shaftHalf: 0.055,
  shaftFrom: 0.09,
  shaftTo: 0.43,
  headHalf: 0.17,
  upTip: 0.02,
  upBase: 0.15,
  downTip: 0.50,
  downBase: 0.37,
};

/**
 * Coverage of a signed distance field: 1 inside, 0 outside, with an
 * antialiased edge of one pixel (aa = the pixel footprint in normalised
 * coordinates).
 */
function coverage(d, aa) {
  return clamp(0.5 - d / aa, 0, 1);
}

/**
 * Shades one pixel. Coordinates are normalised to [-1, 1] with y pointing
 * down, aa is the pixel footprint. Returns [r, g, b, alpha] or null when the
 * pixel is fully transparent.
 */
function shade(nx, ny, aa) {
  // --- plate -----------------------------------------------------------
  const dBg = sdBox(nx, ny, 0, 0, 0.95, 0.95, 0.36);
  const bgAlpha = coverage(dBg, aa);
  if (bgAlpha <= 0) return null;

  let color = mix([30, 40, 104], [8, 11, 28], clamp((ny + 1) / 2, 0, 1));

  // violet glow behind the peer mesh
  const gd = Math.hypot(nx, ny + 0.42);
  const g = clamp(1 - gd / 1.15, 0, 1);
  color = over(color, [122, 98, 240], g * g * 0.5);

  // bottom shading for volume
  color = over(color, [4, 6, 18], clamp((ny - 0.15) / 0.85, 0, 1) * 0.35);

  // --- folder drop shadow ---------------------------------------------
  const dShadow = sdBox(nx, ny - 0.05, FOLDER_BACK.cx, FOLDER_BACK.cy, FOLDER_BACK.hw, FOLDER_BACK.hh, FOLDER_BACK.r);
  const shadowA = clamp(-dShadow / 0.10, 0, 1) * 0.5;
  if (shadowA > 0) color = over(color, [0, 0, 0], shadowA);

  // --- peer mesh -------------------------------------------------------
  // Flat vector style, matching the folder: crisp rods and solid discs.
  // The rods stop at the rim of the discs so that no colour bleeds under
  // the antialiased node edges.
  for (const [i, j] of PEER_LINKS) {
    const a = PEERS[i];
    const b = PEERS[j];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const lineA = coverage(
      sdSeg(nx, ny, a.x + ux * a.r, a.y + uy * a.r, b.x - ux * b.r, b.y - uy * b.r, 0.045),
      aa
    );
    if (lineA > 0) color = over(color, [64, 178, 214], lineA);
  }
  for (const p of PEERS) {
    const dist = Math.hypot(nx - p.x, ny - p.y);
    const a = coverage(dist - p.r, aa);
    if (a > 0) color = over(color, [112, 226, 240], a);
  }

  // --- folder ----------------------------------------------------------
  const dBack = Math.min(
    sdBox(nx, ny, FOLDER_BACK.cx, FOLDER_BACK.cy, FOLDER_BACK.hw, FOLDER_BACK.hh, FOLDER_BACK.r),
    sdBox(nx, ny, FOLDER_TAB.cx, FOLDER_TAB.cy, FOLDER_TAB.hw, FOLDER_TAB.hh, FOLDER_TAB.r)
  );
  const backA = coverage(dBack, aa);
  if (backA > 0) color = over(color, [150, 188, 245], backA);

  const dFront = sdBox(nx, ny, FOLDER_FRONT.cx, FOLDER_FRONT.cy, FOLDER_FRONT.hw, FOLDER_FRONT.hh, FOLDER_FRONT.r);
  const frontA = coverage(dFront, aa);
  if (frontA > 0) {
    const c = mix([255, 255, 255], [226, 238, 255], clamp((ny + 0.12) / 0.64, 0, 1));
    color = over(color, c, frontA);
  }

  // --- two-way sync arrow on the folder --------------------------------
  // One vertical double-headed arrow: a shaft with a head at each end,
  // mirrored around the centre of the front panel.
  const dArrow = Math.min(
    sdSeg(nx, ny, 0, ARROW.shaftFrom, 0, ARROW.shaftTo, ARROW.shaftHalf),
    sdTri(nx, ny, 0, ARROW.upTip, -ARROW.headHalf, ARROW.upBase, ARROW.headHalf, ARROW.upBase),
    sdTri(nx, ny, 0, ARROW.downTip, -ARROW.headHalf, ARROW.downBase, ARROW.headHalf, ARROW.downBase)
  );
  const arrowA = coverage(dArrow, aa);
  if (arrowA > 0) color = over(color, [16, 140, 175], arrowA);

  return [color[0], color[1], color[2], bgAlpha * 255];
}

/** Renders the icon at the given size, returns raw RGBA. */
function renderIcon(size) {
  const SS = 4; // supersampling factor
  const aa = 2 / (size * SS); // one subsample pixel in normalised units
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) * 2 / size - 1;
          const y = (py + (sy + 0.5) / SS) * 2 / size - 1;
          const c = shade(x, y, aa);
          if (c) {
            r += c[0] * c[3];
            g += c[1] * c[3];
            b += c[2] * c[3];
            a += c[3];
          }
        }
      }
      const n = SS * SS;
      const idx = (py * size + px) * 4;
      if (a > 0) {
        out[idx] = clamp(Math.round(r / a), 0, 255);
        out[idx + 1] = clamp(Math.round(g / a), 0, 255);
        out[idx + 2] = clamp(Math.round(b / a), 0, 255);
        out[idx + 3] = clamp(Math.round(a / n), 0, 255);
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* ICO encoding                                                        */
/* ------------------------------------------------------------------ */

/** RGBA -> BMP/DIB entry data (BITMAPINFOHEADER + BGRA + AND mask). */
function encodeDIB(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // height is doubled (XOR + AND)
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4, 20);

  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    // BMP rows are stored bottom-up
    const srcRow = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x++) {
      const s = srcRow + x * 4;
      const d = (y * size + x) * 4;
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
    }
  }

  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size, 0);
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x++) {
      if (rgba[srcRow + x * 4 + 3] < 128) {
        mask[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return Buffer.concat([header, pixels, mask]);
}

function buildICO(entries) {
  // entries: [{size, data}] where data is either PNG or DIB
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size; // 256 is stored as 0
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0; // palette
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4); // colour planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32LE(e.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

/* ------------------------------------------------------------------ */
/* ICNS encoding                                                       */
/* ------------------------------------------------------------------ */

function buildICNS(entries) {
  // entries: [{type, png}]
  const chunks = entries.map((e) => {
    const head = Buffer.alloc(8);
    head.write(e.type, 0, 4, 'ascii');
    head.writeUInt32BE(e.png.length + 8, 4);
    return Buffer.concat([head, e.png]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

/* ------------------------------------------------------------------ */

function main() {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  const rgbaCache = new Map();
  const pngCache = new Map();
  for (const s of sizes) {
    rgbaCache.set(s, renderIcon(s));
    pngCache.set(s, encodePNG(s, rgbaCache.get(s)));
  }

  // source PNG (packaging + in-app logo)
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), pngCache.get(512));
  fs.writeFileSync(path.join(PUBLIC_DIR, 'icon.png'), pngCache.get(512));
  // navbar logo: 256px is enough for a 28px @2x image and keeps the bundle small
  fs.writeFileSync(path.join(ASSETS_DIR, 'icon.png'), pngCache.get(256));

  // ICO: <=128 as DIB, 256 as PNG
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const ico = buildICO(icoSizes.map((s) => ({
    size: s,
    data: s >= 256 ? pngCache.get(s) : encodeDIB(s, rgbaCache.get(s)),
  })));
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), ico);

  // ICNS: ic07=128, ic08=256, ic09=512
  const icns = buildICNS([
    { type: 'ic07', png: pngCache.get(128) },
    { type: 'ic08', png: pngCache.get(256) },
    { type: 'ic09', png: pngCache.get(512) },
  ]);
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.icns'), icns);

  process.stdout.write(
    `[generate-icons] build/icon.png (512), build/icon.ico (${ico.length} bytes), ` +
    `build/icon.icns (${icns.length} bytes), public/icon.png, src/renderer/assets/icon.png (256)\n`
  );
}

module.exports = { renderIcon, encodePNG, buildICO, buildICNS, shade };

if (require.main === module) main();

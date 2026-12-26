#!/usr/bin/env node
/**
 * generate-icons.js
 *
 * 生成打包所需的应用图标（纯 Node 实现，不依赖 ImageMagick / sharp）：
 *   build/icon.ico   - Windows，含 16/24/32/48/64/128/256 多尺寸（256 用 PNG，其余用 BMP/DIB）
 *   build/icon.icns  - macOS，ic07/ic08/ic09 三个 PNG 条目（128/256/512）
 *   build/icon.png   - 512 源图
 *
 * 用法：node scripts/generate-icons.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BUILD_DIR = path.resolve(__dirname, '..', 'build');

/* ------------------------------------------------------------------ */
/* PNG 编码                                                             */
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
/* 图标绘制（4x 超采样）                                                 */
/* ------------------------------------------------------------------ */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** 圆角矩形的有符号距离场 */
function roundedRectSDF(x, y, halfW, halfH, radius) {
  const dx = Math.abs(x) - (halfW - radius);
  const dy = Math.abs(y) - (halfH - radius);
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(dx, dy), 0) - radius;
}

/**
 * 画面：深蓝圆角底 + 青色 P2P 三节点连线。
 * 坐标归一化到 [-1, 1]。
 */
function shade(nx, ny) {
  const bgTop = [17, 34, 64];
  const bgBottom = [8, 15, 32];
  let color = mix(bgTop, bgBottom, clamp((ny + 1) / 2, 0, 1));

  const dBg = roundedRectSDF(nx, ny, 0.94, 0.94, 0.34);
  const bgAlpha = clamp(0.5 - dBg, 0, 1);
  if (bgAlpha <= 0) return null;

  // 节点与连线的几何
  const nodes = [
    { x: -0.46, y: 0.34, r: 0.2 },
    { x: 0.46, y: 0.34, r: 0.2 },
    { x: 0.0, y: -0.36, r: 0.24 },
  ];
  const accent = [86, 214, 232];
  const accent2 = [56, 168, 214];

  // 连线（胶囊状）
  let lineAlpha = 0;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const t = clamp(((nx - a.x) * vx + (ny - a.y) * vy) / (vx * vx + vy * vy), 0, 1);
      const px = a.x + vx * t;
      const py = a.y + vy * t;
      const dist = Math.hypot(nx - px, ny - py);
      lineAlpha = Math.max(lineAlpha, clamp(0.075 - dist, 0, 1));
    }
  }
  if (lineAlpha > 0) color = mix(color, accent2, lineAlpha * 0.9);

  // 节点
  for (const n of nodes) {
    const dist = Math.hypot(nx - n.x, ny - n.y);
    const a = clamp(n.r - dist, 0, 1);
    if (a > 0) {
      // 边缘稍亮，中心实心
      const shadeT = clamp((dist / n.r) * 0.45, 0, 1);
      color = mix(color, mix(accent, [255, 255, 255], shadeT * 0.35), a);
    }
  }

  return [color[0], color[1], color[2], bgAlpha * 255];
}

function renderIcon(size) {
  const SS = 4; // 超采样倍数
  const out = Buffer.alloc(size * size * 4);
  const inv = 1 / (size * SS);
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
          const c = shade(x, y);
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
/* ICO 编码                                                            */
/* ------------------------------------------------------------------ */

/** RGBA -> BMP/DIB 条目数据（BITMAPINFOHEADER + BGRA + AND 掩码） */
function encodeDIB(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // 高度是宽度的两倍（含 XOR + AND）
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4, 20);

  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    // BMP 自下而上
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
  // entries: [{size, data}]  data 可能是 PNG 或 DIB
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size; // 256 记作 0
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0; // 调色板
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4); // color planes
    dir.writeUInt16LE(32, o + 6); // bits per pixel
    dir.writeUInt32BE(0, o + 8);
    dir.writeUInt32LE(e.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

/* ------------------------------------------------------------------ */
/* ICNS 编码                                                           */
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

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  const rgbaCache = new Map();
  const pngCache = new Map();
  for (const s of sizes) {
    rgbaCache.set(s, renderIcon(s));
    pngCache.set(s, encodePNG(s, rgbaCache.get(s)));
  }

  // 源 PNG
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), pngCache.get(512));

  // ICO：<=128 用 DIB，256 用 PNG
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const ico = buildICO(icoSizes.map((s) => ({
    size: s,
    data: s >= 256 ? pngCache.get(s) : encodeDIB(s, rgbaCache.get(s)),
  })));
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), ico);

  // ICNS：ic07=128, ic08=256, ic09=512
  const icns = buildICNS([
    { type: 'ic07', png: pngCache.get(128) },
    { type: 'ic08', png: pngCache.get(256) },
    { type: 'ic09', png: pngCache.get(512) },
  ]);
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.icns'), icns);

  process.stdout.write(
    `[generate-icons] 已生成 build/icon.png (512), build/icon.ico (${ico.length} bytes), build/icon.icns (${icns.length} bytes)\n`
  );
}

main();

import zlib from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, '../icons');

// 最小 PNG 编码器：不依赖任何第三方库
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, pixelFn) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  let off = 0;
  for (let y = 0; y < height; y++) {
    raw[off++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y, width, height);
      raw[off++] = r; raw[off++] = g; raw[off++] = b; raw[off++] = a;
    }
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// 深蓝底 + 白色 ">_" 提示符
function draw(x, y, w, h) {
  const bg = [30, 30, 30, 255];
  const fg = [0, 170, 220, 255];
  const u = w / 100;
  const v = h / 100;

  // 大于号：两条斜线
  const inLine = (px, py, x0, y0, x1, y1, thick) => {
    const dx = x1 - x0, dy = y1 - y0;
    const t = ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy);
    if (t < -0.02 || t > 1.02) return false;
    const cx = x0 + t * dx, cy = y0 + t * dy;
    return Math.hypot(px - cx, py - cy) <= thick;
  };

  const thick = 3.2 * u;
  const gt = inLine(x, y, 26 * u, 32 * v, 50 * u, 50 * v, thick)
          || inLine(x, y, 26 * u, 68 * v, 50 * u, 50 * v, thick);

  // 下划线
  const underscore = x >= 56 * u && x <= 82 * u && y >= 66 * v && y <= 74 * v;

  return (gt || underscore) ? fg : bg;
}

mkdirSync(OUT, { recursive: true });
for (const size of [192, 512]) {
  const png = encodePNG(size, size, draw);
  const path = resolve(OUT, `icon-${size}.png`);
  writeFileSync(path, png);
  console.log(`wrote ${path} (${png.length} bytes)`);
}

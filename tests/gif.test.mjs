// The GIF encoder used for the README's animation (tools/gif.mjs). A small decoder here
// reads the file back and checks every pixel of every frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { encodeGIF, decodePNG } from '../tools/gif.mjs';

// Reads a GIF made by encodeGIF: the global palette, then each frame drawn over the last
function decodeGIF(buf) {
  let p = 6;
  const width = buf.readUInt16LE(p), height = buf.readUInt16LE(p + 2), packed = buf[p + 4];
  p += 7;
  const size = 2 << (packed & 7);
  const palette = [];
  for (let i = 0; i < size; i++) palette.push([buf[p + i * 3], buf[p + i * 3 + 1], buf[p + i * 3 + 2]]);
  p += size * 3;
  const canvas = new Array(width * height).fill(null), frames = [];
  let delay = 0;
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[p++];
      if (label === 0xf9) delay = buf.readUInt16LE(p + 2) * 10;
      while (buf[p] !== 0) p += buf[p] + 1;
      p++;
      continue;
    }
    if (b !== 0x2c) throw new Error('unexpected block ' + b);
    const x0 = buf.readUInt16LE(p), y0 = buf.readUInt16LE(p + 2), w = buf.readUInt16LE(p + 4), h = buf.readUInt16LE(p + 6);
    p += 9;
    const minSize = buf[p++];
    const data = [];
    while (buf[p] !== 0) { for (let i = 1; i <= buf[p]; i++) data.push(buf[p + i]); p += buf[p] + 1; }
    p++;
    // LZW
    const clear = 1 << minSize, eoi = clear + 1;
    let codeSize = minSize + 1, dict = [], bitPos = 0, prev = null;
    const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = null; codeSize = minSize + 1; prev = null; };
    reset();
    const out = [];
    for (;;) {
      let code = 0;
      for (let i = 0; i < codeSize; i++, bitPos++) code |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i;
      if (code === clear) { reset(); continue; }
      if (code === eoi) break;
      let entry;
      if (code < dict.length) entry = dict[code];
      else entry = [...dict[prev], dict[prev][0]];
      out.push(...entry);
      if (prev !== null && dict.length < 4096) dict.push([...dict[prev], entry[0]]);
      if (dict.length === (1 << codeSize) && codeSize < 12) codeSize++;
      prev = code;
    }
    assert.equal(out.length, w * h, 'a frame decodes to its full size');
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) canvas[(y0 + y) * width + x0 + x] = palette[out[y * w + x]];
    frames.push({ delay, pixels: canvas.map(c => c && c.join(',')) });
  }
  return { width, height, frames };
}

// A test picture with up to 200 exact colours (one per palette bucket, so they survive exactly)
function picture(width, height, seed, box = null, base = null) {
  const rgb = base ? Buffer.from(base.rgb) : Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (box && (x < box[0] || y < box[1] || x > box[2] || y > box[3])) continue;
    const c = (x * 7 + y * 13 + seed * 31) % 200;
    const i = (y * width + x) * 3;
    rgb[i] = (c % 8) * 32; rgb[i + 1] = (Math.floor(c / 8) % 5) * 48; rgb[i + 2] = (Math.floor(c / 40)) * 48;
  }
  return { width, height, rgb };
}
const asStrings = f => Array.from({ length: f.width * f.height }, (_, i) => `${f.rgb[i * 3]},${f.rgb[i * 3 + 1]},${f.rgb[i * 3 + 2]}`);

test('every pixel of every frame survives, including frames stored as just the part that changed', () => {
  const a = picture(120, 90, 1);
  const b = picture(120, 90, 2, [30, 20, 70, 60], a);   // only a rectangle differs
  const c = { ...b, rgb: Buffer.from(b.rgb) };           // no change at all
  const gif = decodeGIF(encodeGIF([{ ...a, delay: 500 }, { ...b, delay: 80 }, { ...c, delay: 1200 }]));
  assert.equal(gif.width, 120);
  assert.equal(gif.frames.length, 3);
  assert.deepEqual(gif.frames[0].pixels, asStrings(a));
  assert.deepEqual(gif.frames[1].pixels, asStrings(b));
  assert.deepEqual(gif.frames[2].pixels, asStrings(c));
  assert.deepEqual(gif.frames.map(f => f.delay), [500, 80, 1200]);
});

test('a large busy frame (past 4096 codes, so the code table resets) still decodes exactly', () => {
  const big = picture(400, 300, 5);
  const gif = decodeGIF(encodeGIF([big]));
  assert.deepEqual(gif.frames[0].pixels, asStrings(big));
});

test('PNGs decode, with every filter type', () => {
  // A 3 × 5 RGB picture, one row per filter (none, sub, up, average, Paeth)
  const width = 3, height = 5, rgb = Buffer.from(Array.from({ length: width * height * 3 }, (_, i) => (i * 37) % 256));
  const raw = [];
  for (let y = 0; y < height; y++) {
    const filter = y, row = rgb.subarray(y * 9, y * 9 + 9), prev = y ? rgb.subarray((y - 1) * 9, y * 9) : Buffer.alloc(9);
    raw.push(filter);
    for (let x = 0; x < 9; x++) {
      const a = x >= 3 ? row[x - 3] : 0, b = prev[x], c = x >= 3 ? prev[x - 3] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const predict = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      raw.push((row[x] - predict + 256) & 255);
    }
  }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); data.copy(b, 8); return b; };
  const ihdr = Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, 2, 0, 0, 0]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', Buffer.alloc(0))]);
  const out = decodePNG(png);
  assert.equal(out.width, 3);
  assert.deepEqual([...out.rgb], [...rgb]);
});

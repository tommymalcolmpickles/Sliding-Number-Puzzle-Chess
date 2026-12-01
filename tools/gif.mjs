// Just enough image code to make the README's animated GIF from browser screenshots,
// without dependencies: a PNG decoder (8-bit RGB or RGBA, not interlaced, as Chrome writes
// them) and a GIF encoder (one shared 256-colour palette, each frame stored as the
// rectangle that changed since the one before).
import { inflateSync } from 'node:zlib';

/** Decodes a PNG into { width, height, rgb } (3 bytes a pixel). */
export function decodePNG(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let offset = 8, width = 0, height = 0, colourType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      const depth = data[8]; colourType = data[9];
      if (depth !== 8 || (colourType !== 2 && colourType !== 6) || data[12] !== 0) throw new Error('unsupported PNG');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colourType === 6 ? 4 : 3, stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride, prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? pixels[out + x - bpp] : 0;
      const b = y > 0 ? pixels[prev + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[prev + x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      pixels[out + x] = v & 255;
    }
  }
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < width * height; i++, j += bpp) { rgb[i * 3] = pixels[j]; rgb[i * 3 + 1] = pixels[j + 1]; rgb[i * 3 + 2] = pixels[j + 2]; }
  return { width, height, rgb };
}

// The palette: the 256 most common colours, counted at 4 bits a channel and averaged
// within each bucket. Every bucket then maps to its nearest palette colour.
function buildPalette(frames) {
  const count = new Float64Array(4096), sum = new Float64Array(4096 * 3);
  for (const f of frames) {
    for (let i = 0; i < f.rgb.length; i += 3) {
      const r = f.rgb[i], g = f.rgb[i + 1], b = f.rgb[i + 2];
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      count[k]++; sum[k * 3] += r; sum[k * 3 + 1] += g; sum[k * 3 + 2] += b;
    }
  }
  const buckets = [...count.keys()].filter(k => count[k] > 0).sort((a, b) => count[b] - count[a]).slice(0, 256);
  const palette = buckets.map(k => [0, 1, 2].map(c => Math.round(sum[k * 3 + c] / count[k])));
  while (palette.length < 256) palette.push([0, 0, 0]);
  const map = new Uint8Array(4096);
  for (let k = 0; k < 4096; k++) {
    const r = ((k >> 8) << 4) + 8, g = (((k >> 4) & 15) << 4) + 8, b = ((k & 15) << 4) + 8;
    let best = 0, bestD = Infinity;
    for (let p = 0; p < palette.length; p++) {
      const [pr, pg, pb] = palette[p], d = 2 * (r - pr) ** 2 + 4 * (g - pg) ** 2 + 3 * (b - pb) ** 2;
      if (d < bestD) { bestD = d; best = p; }
    }
    map[k] = best;
  }
  return { palette, map };
}

// GIF's LZW compression, with 8-bit codes, written in sub-blocks of up to 255 bytes
function lzw(indices) {
  const clear = 256, eoi = 257;
  const bytes = [];
  let bits = 0, nbits = 0, size = 9, next = eoi + 1;
  let table = new Map();
  const emit = code => {
    bits |= code << nbits; nbits += size;
    while (nbits >= 8) { bytes.push(bits & 255); bits >>>= 8; nbits -= 8; }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = prefix * 256 + k;
    const found = table.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); table = new Map(); next = eoi + 1; size = 9; }
    else { if (next >= (1 << size)) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (nbits > 0) bytes.push(bits & 255);
  const out = Buffer.alloc(bytes.length + Math.ceil(bytes.length / 255) + 1);
  let o = 0;
  for (let i = 0; i < bytes.length; i += 255) {
    const n = Math.min(255, bytes.length - i);
    out[o++] = n;
    for (let j = 0; j < n; j++) out[o++] = bytes[i + j];
  }
  out[o++] = 0;
  return out.subarray(0, o);
}

/**
 * Encodes frames into a looping GIF. frames: [{ width, height, rgb, delay }] (delay in
 * milliseconds), all the same size.
 */
export function encodeGIF(frames) {
  const { width, height } = frames[0];
  const { palette, map } = buildPalette(frames);
  const indexed = frames.map(f => {
    const idx = new Uint8Array(width * height);
    for (let i = 0; i < idx.length; i++) {
      const r = f.rgb[i * 3], g = f.rgb[i * 3 + 1], b = f.rgb[i * 3 + 2];
      idx[i] = map[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)];
    }
    return idx;
  });
  const parts = [];
  const put = (...bytes) => parts.push(Buffer.from(bytes));
  const u16 = n => [n & 255, (n >> 8) & 255];
  parts.push(Buffer.from('GIF89a'));
  put(...u16(width), ...u16(height), 0xf7, 0, 0);
  put(...palette.flat());
  put(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0); // loop forever
  indexed.forEach((idx, n) => {
    // Only the rectangle that changed since the previous frame
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    if (n > 0) {
      const prev = indexed[n - 1];
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (idx[y * width + x] !== prev[y * width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; } // nothing changed: one pixel, to carry the delay
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sub[y * w + x] = idx[(y0 + y) * width + x0 + x];
    const delay = Math.max(2, Math.round((frames[n].delay || 100) / 10));
    put(0x21, 0xf9, 4, 1 << 2, ...u16(delay), 0, 0);  // keep the frame in place under the next
    put(0x2c, ...u16(x0), ...u16(y0), ...u16(w), ...u16(h), 0, 8);
    parts.push(lzw(sub));
  });
  put(0x3b);
  return Buffer.concat(parts);
}

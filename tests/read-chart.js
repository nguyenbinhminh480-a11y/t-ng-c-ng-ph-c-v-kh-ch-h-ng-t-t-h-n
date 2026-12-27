// Đồ dùng chung cho các bài kiểm bộ đọc ảnh: mở ảnh PNG, vẽ một cảnh rồi so từng số đọc ra với số thật.
import assert from 'node:assert/strict';
import path from 'node:path';
import zlib from 'node:zlib';
import { readChart } from '../web/js/core/reader.js';
import { drawChart } from './draw-chart.js';

/** nơi để những ảnh chart thật */
export const dir = path.join(import.meta.dirname, 'fixtures');
export const INK = [19, 23, 34], WHITE = [255, 255, 255], SILVER = [178, 181, 190], ASH = [120, 123, 134], LIME = [0, 255, 0], GREEN = [38, 166, 154], RED = [239, 83, 80], BLACK = [0, 0, 0];
export const prices = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);
/** phóng to mọi giá lên m lần, như màn hình nét gấp m */
export const zoom = (cs, m) => cs.map(c => ({ o: c.o * m, h: c.h * m, l: c.l * m, c: c.c * m }));
export const flat = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4); return { width: w, height: h, data }; };

export function png(buf) { // PNG 8 bit, không xen dòng
  let at = 8, w, h, ch; const parts = [];
  while (at < buf.length) {
    const n = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]]; assert.ok(d[8] === 8 && ch && !d[12]); }
    if (type === 'IDAT') parts.push(d);
    at += 12 + n;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), s = w * ch, out = new Uint8ClampedArray(w * h * 4).fill(255);
  let up = new Uint8Array(s);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (s + 1)], row = Uint8Array.from(raw.subarray(y * (s + 1) + 1, (y + 1) * (s + 1)));
    for (let i = 0; i < s; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = up[i], c = i >= ch ? up[i - ch] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      row[i] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 4 + k] = row[x * ch + k];
    up = row;
  }
  return { width: w, height: h, data: out };
}

// Đọc ảnh vẽ từ candles theo kiểu how: phải ra đủ nến, mỗi số lệch không quá một điểm ảnh. more: vẽ thêm gì lên ảnh trước khi đọc; slack: cho lệch nhiều hơn, khi có thứ che mất đầu râu hay mép thân.
export function exact(candles, how, say, more = () => {}, slack = 1.01) {
  const { img, truth } = drawChart(candles, how); more(img, truth); const { candles: got, colors } = readChart(img);
  assert.equal(got.length, truth.length, `${say}: số nến`);
  got.forEach((g, i) => { for (const k of ['x', 'o', 'h', 'l', 'c']) assert.ok(Math.abs(g[k] - truth[i][k]) <= slack, `${say}: nến ${i + 1} (${candles[i].name ?? 'thường'}): ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}`); });
  return { got, truth, colors };
}

// Đọc một vùng khoanh trên ảnh: phải ra đúng những nến ấy, mỗi số lệch không quá một điểm ảnh.
export function same(img, truth, say, crop) {
  const { candles } = readChart(img, crop); assert.equal(candles.length, truth.length, `${say}: số nến`);
  candles.forEach((q, i) => { for (const k of ['o', 'h', 'l', 'c']) assert.ok(Math.abs(q[k] - truth[i][k]) <= 1.01, `${say}: nến ${i} ${k} đọc ${q[k]}, thật ${truth[i][k]}`); });
}

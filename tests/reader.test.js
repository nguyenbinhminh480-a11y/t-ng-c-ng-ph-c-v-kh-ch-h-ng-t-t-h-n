// Đọc nến từ ảnh chart thật (vẽ bằng Lightweight Charts và KLineChart), rồi tìm lại trong kho.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { readChart, ReadError } from '../web/js/core/reader.js';
import { decode } from '../web/js/core/codec.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { against, looks } from '../web/js/core/shape.js';
import { dice, drawChart, market } from './draw-chart.js';

function png(buf) { // PNG 8 bit, không xen dòng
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

const dir = path.join(import.meta.dirname, 'fixtures');
for (const f of (await readdir(dir)).filter(f => f.endsWith('.json'))) {
  const fx = JSON.parse(await readFile(path.join(dir, f)));
  test(`ảnh ${f.replace('.json', '')}: ${fx.tag}`, async () => {
    const r = readChart(png(await readFile(path.join(dir, f.replace('json', 'png')))));
    assert.ok(Math.abs(r.candles.length - fx.truth.length) <= 1, `đọc ${r.candles.length}, thật ${fx.truth.length}`);
    const near = x => r.candles.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);
    const same = fx.truth.filter(([x, o, , , c]) => (near(x).c > near(x).o) === (c > o) || Math.abs(o - c) < 2).length;
    assert.ok(same >= fx.truth.length * 0.97, `đúng màu ${same}/${fx.truth.length}`);
    const blk = decode(await readFile(path.join(import.meta.dirname, `../web/data/btc/${fx.block}.bin`)));
    const [hit] = scan(prepare(r.candles.flatMap(c => [c.o, c.h, c.l, c.c])), blk, blk.n, 5);
    assert.ok(Math.abs(hit.i - fx.index) <= 1, `tìm ra ${hit.i}, thật ${fx.index}`);
    assert.ok(hit.score > 0.9);
  });
}

const flat = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4); return { width: w, height: h, data }; };
test('ảnh không phải chart thì báo lỗi, không bịa nến', () => {
  let s = 1; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  const cases = { trắng: () => [255, 255, 255], nhiễu: () => [r() * 255, r() * 255, r() * 255], 'chuyển màu': (x, y) => [x / 3, y / 3, 120], sọc: x => x % 20 < 10 ? [240, 50, 60] : [20, 160, 130] };
  for (const [name, f] of Object.entries(cases)) assert.throws(() => readChart(flat(600, 400, f)), ReadError, name);
  for (const crop of [
    { x: 5, y: 5, w: 8, h: 8 },
    { x: NaN, y: 0, w: 25, h: 25 },
    { x: 0, y: NaN, w: 25, h: 25 },
    { x: 0, y: 0, w: NaN, h: 25 },
    { x: 0, y: 0, w: 25, h: NaN },
    { x: Infinity, y: 0, w: 25, h: 25 },
  ]) {
    assert.throws(() => readChart(flat(600, 400, () => [0, 0, 0]), crop), err => err instanceof ReadError && /quá nhỏ/.test(err.message));
  }
});

const prices = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);
test('đọc đúng từng nến trên ảnh sạch, không nhầm nhấn chìm với nằm trong hay doji với nến lớn', () => {
  const candles = market(80), names = new Set(candles.map(c => c.name));
  for (const name of ['nhấn chìm tăng', 'nhấn chìm giảm', 'nằm trong', 'doji', 'nến lớn', 'búa', 'sao băng']) assert.ok(names.has(name), `ảnh thử phải có ${name}`);
  for (const how of [{}, { dark: false }, { hollow: true }, { dark: false, hollow: true }, { pitch: 7, body: 5 }, { pitch: 20, body: 13 }]) {
    const { img, truth } = drawChart(candles, how), { candles: got } = readChart(img), say = `${JSON.stringify(how)}: `;
    assert.equal(got.length, truth.length, `${say}số nến`);
    got.forEach((g, i) => { for (const k of ['x', 'o', 'h', 'l', 'c']) assert.ok(Math.abs(g[k] - truth[i][k]) <= 1.01, `${say}nến ${i + 1} (${candles[i].name ?? 'thường'}): ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}`); });
    const a = looks(prices(got), 0, got.length), b = looks(prices(truth), 0, truth.length);
    a.forEach((f, i) => assert.ok(!against(f, b[i]), `${say}nến ${i + 1} (${candles[i].name ?? 'thường'}) bị đọc thành dáng ngược lại`));
  }
});

// Người dùng có thể đưa nhầm một tấm ảnh chụp cảnh. Ảnh nhiều hạt từng làm bộ đọc chạy 24 giây, hoặc hiện câu lỗi nội bộ của trình duyệt.
test('ảnh chụp cảnh, ảnh nhiều hạt thì từ chối nhanh bằng lời dễ hiểu', () => {
  const W = 1600, rnd = dice(3), four = [[230, 40, 40], [20, 160, 120], [255, 255, 255], [40, 40, 200]], pick = n => Math.floor(rnd() * n);
  const kinds = [
    ['nhiễu màu', /không giống ảnh chụp màn hình chart/, () => [pick(256), pick(256), pick(256)]], ['chuyển màu', /không giống ảnh chụp màn hình chart/, (x, y) => [x / W * 255, y / W * 255, 128]],
    ['nhiễu bốn màu', /Không đọc được dãy nến/, () => four[pick(4)]], ['chấm thưa', /Không đọc được dãy nến/, () => rnd() < 0.01 ? four[pick(2)] : four[2]],
  ];
  for (const [name, why, color] of kinds) {
    const img = flat(W, W, color), t = performance.now();
    assert.throws(() => readChart(img), e => e instanceof ReadError && why.test(e.message), name);
    assert.ok(performance.now() - t < 4000, `${name}: mất ${Math.round(performance.now() - t)} ms`);
  }
});

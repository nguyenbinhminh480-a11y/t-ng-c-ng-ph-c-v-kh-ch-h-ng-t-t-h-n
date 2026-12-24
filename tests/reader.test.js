import test from 'node:test';
import assert from 'node:assert/strict';
import { ReadError, readChart } from '../web/js/core/reader.js';
import { against, looks } from '../web/js/core/shape.js';
import { dice, drawChart, market } from './draw-chart.js';

const flat = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);

test('đọc đúng từng nến trên ảnh sạch, không nhầm nhấn chìm với nằm trong hay doji với nến lớn', () => {
  const candles = market(80), names = new Set(candles.map(c => c.name));
  for (const name of ['nhấn chìm tăng', 'nhấn chìm giảm', 'nằm trong', 'doji', 'nến lớn', 'búa', 'sao băng']) assert.ok(names.has(name), `ảnh thử phải có ${name}`);
  for (const how of [{}, { dark: false }, { hollow: true }, { dark: false, hollow: true }, { pitch: 7, body: 5 }, { pitch: 20, body: 13 }]) {
    const { img, truth } = drawChart(candles, how), { candles: got } = readChart(img), say = `${JSON.stringify(how)}: `;
    assert.equal(got.length, truth.length, `${say}số nến`);
    got.forEach((g, i) => { for (const k of ['x', 'o', 'h', 'l', 'c']) assert.ok(Math.abs(g[k] - truth[i][k]) <= 1.01, `${say}nến ${i + 1} (${candles[i].name ?? 'thường'}): ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}`); });
    const a = looks(flat(got), 0, got.length), b = looks(flat(truth), 0, truth.length);
    a.forEach((f, i) => assert.ok(!against(f, b[i]), `${say}nến ${i + 1} (${candles[i].name ?? 'thường'}) bị đọc thành dáng ngược lại`));
  }
});

// Người dùng có thể đưa nhầm một tấm ảnh chụp cảnh. Ảnh nhiều hạt từng làm bộ đọc chạy 24 giây, hoặc hiện câu lỗi nội bộ của trình duyệt.
test('ảnh không phải chart thì từ chối nhanh bằng lời dễ hiểu', () => {
  const W = 1600, rnd = dice(3), four = [[230, 40, 40], [20, 160, 120], [255, 255, 255], [40, 40, 200]], pick = n => Math.floor(rnd() * n);
  const kinds = [
    ['nhiễu màu', /không giống ảnh chụp màn hình chart/, () => [pick(256), pick(256), pick(256)]], ['chuyển màu', /không giống ảnh chụp màn hình chart/, i => [i % W / W * 255, Math.floor(i / W) / W * 255, 128]],
    ['nhiễu bốn màu', /Không đọc được dãy nến/, () => four[pick(4)]], ['chấm thưa', /Không đọc được dãy nến/, () => rnd() < 0.01 ? four[pick(2)] : four[2]],
  ];
  for (const [name, why, color] of kinds) {
    const data = new Uint8ClampedArray(W * W * 4); for (let i = 0; i < W * W; i++) data.set([...color(i), 255], 4 * i);
    const t = performance.now();
    assert.throws(() => readChart({ width: W, height: W, data }), e => e instanceof ReadError && why.test(e.message), name);
    assert.ok(performance.now() - t < 4000, `${name}: mất ${Math.round(performance.now() - t)} ms`);
  }
});

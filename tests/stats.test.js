// Mốc để so cho phần "sau đó": kiểm bằng cách liệt kê mọi khả năng, và bằng cách đếm thẳng trên cả dãy nến.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groups, byChance, hot } from '../web/js/core/stats.js';
import { tops } from './bench/radar.mjs';
import { rises } from '../web/js/core/match.js';

test('chọn bừa 20 đoạn, mỗi đoạn tăng hay giảm như tung đồng xu: 6 đến 14 đoạn tăng', () => {
  assert.deepEqual(byChance(Array(20).fill(0.5), [...Array(20).keys()]), [6, 14]); // bảng nhị thức: P(≤5) = 2,1%, P(≤6) = 5,8%
  assert.deepEqual(byChance(Array(20).fill(0.6), [...Array(20).keys()]), [8, 16]); // khung lớn hay tăng thì mốc cũng cao hơn
  assert.deepEqual(byChance([], []), [0, 0]);
  assert.deepEqual(byChance([0.5, 0.5], [0, 1]), [0, 2]);
  assert.deepEqual(byChance([1, 1, 0], [0, 1, 2]), [2, 2]);
});

test('khoảng chọn bừa đúng như liệt kê mọi khả năng, kể cả khi nhiều đoạn tăng giảm cùng nhau', () => {
  let s = 5; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let round = 0; round < 40; round++) {
    const n = 1 + Math.floor(r() * 11), group = Array.from({ length: n }, () => Math.floor(r() * n)), rate = Array.from({ length: n }, () => 0.3 + 0.4 * r()), p = group.map(g => rate[g]);
    const names = [...new Set(group)], odds = Array(n + 1).fill(0);
    for (let m = 0; m < 2 ** names.length; m++) { // mỗi nhóm tăng hoặc giảm
      let chance = 1, up = 0;
      names.forEach((g, j) => { const yes = m >> j & 1; chance *= yes ? rate[g] : 1 - rate[g]; if (yes) up += group.filter(x => x === g).length; });
      odds[up] += chance;
    }
    const [a, b] = byChance(p, group), sum = (i, j) => odds.slice(i, j).reduce((x, y) => x + y, 0);
    assert.ok(sum(0, a) <= 0.05 + 1e-9 && sum(b + 1) <= 0.05 + 1e-9, 'mỗi đầu bỏ không quá 5%');
    assert.ok(sum(0, a + 1) > 0.05 - 1e-9 && sum(b) > 0.05 - 1e-9, 'không rộng hơn mức cần');
  }
});

test('ô đậm trong bảng "Giống mẫu ngay lúc này": mẫu chẳng liên quan thì chỉ khoảng 5% số bảng có, đo trên nến thật bằng cách chấm điểm đang dùng', () => {
  for (const n of [5, 10, 20, 40, 100]) { const all = tops(n, 1200), rate = all.filter(v => v >= hot(n)).length / 1200; assert.ok(rate > 0.02 && rate < 0.075, `mẫu ${n} nến: ${(100 * rate).toFixed(1)}%`); }
  for (let n = 5; n <= 300; n++) { const v = hot(n); assert.ok(v > 0.4 && v < 0.91 && Math.abs(100 * v - Math.round(100 * v)) < 1e-9 && v <= hot(Math.max(5, n - 1)) + 0.011, `mức ${v} với mẫu ${n} nến`); }
});

test('những đoạn có phần sau trùng nhau quá nửa là một lần quan sát', () => {
  assert.deepEqual(groups([[0, 10], [2, 12], [100, 110], [9, 19]]), [0, 0, 1, 2]);
  assert.deepEqual(groups([[0, 1000], [10, 20], [30, 40]]), [0, 1, 2], 'nến tháng trùm lên nến giờ thì vẫn là hai chuyện khác nhau');
  assert.deepEqual(groups([[0, 10], [8, 18], [4, 14]]), [0, 1, 0]);
  assert.deepEqual(groups([]), []);
});

test('tỉ lệ tăng của đoạn bất kỳ đúng như đếm thẳng trên cả dãy, không tính hai lần phần chồng giữa các khối', () => {
  let s = 9, p = 5000; const r = () => (s = s * 16807 % 2147483647) / 2147483647, close = Array.from({ length: 2300 }, () => p += Math.round((r() - 0.48) * 8));
  const block = (a, b) => ({ n: b - a, px: Int32Array.from(close.slice(a, b).flatMap(c => [c, c, c, c])) });
  for (const ahead of [1, 10, 100]) {
    const parts = [[0, 1000], [1000, 1000], [2000, Infinity]].map(([a, starts]) => rises(block(a, Math.min(2300, a + 1000 + 150)), starts, ahead));
    const moves = close.slice(ahead).map((c, i) => c - close[i]);
    assert.deepEqual([0, 1].map(k => parts.reduce((x, y) => x + y[k], 0)), [moves.filter(v => v > 0).length, moves.filter(v => v < 0).length]);
  }
  assert.deepEqual(rises(block(0, 5), 5, 10), [0, 0]);
});

// Mốc thống kê trên dãy nến: đếm tỉ lệ tăng/giảm thẳng trên các khối mà không tính hai lần phần chồng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rises } from '../web/js/core/match.js';

test('tỉ lệ tăng của đoạn bất kỳ đúng như đếm thẳng trên cả dãy, không tính hai lần phần chồng giữa các khối', () => {
  let s = 9, p = 5000; const r = () => (s = s * 16807 % 2147483647) / 2147483647, close = Array.from({ length: 2300 }, () => p += Math.round((r() - 0.48) * 8));
  const block = (a, b) => ({ n: b - a, px: Float32Array.from(close.slice(a, b).flatMap(c => [c, c, c, c])) });
  for (const ahead of [1, 10, 100]) {
    const parts = [[0, 1000], [1000, 1000], [2000, Infinity]].map(([a, starts]) => rises(block(a, Math.min(2300, a + 1000 + 150)), starts, ahead));
    const moves = close.slice(ahead).map((c, i) => c - close[i]);
    assert.deepEqual([0, 1].map(k => parts.reduce((x, y) => x + y[k], 0)), [moves.filter(v => v > 0).length, moves.filter(v => v < 0).length]);
  }
  assert.deepEqual(rises(block(0, 5), 5, 10), [0, 0]);
});

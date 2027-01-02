// Bộ 100 bài trên chuỗi tung đồng xu: bài nào cũng chỉ được báo nhầm quanh 5%. Tệp riêng vì phải chấm 600 chuỗi, chạy song song với các tệp khác.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chain } from './helpers/bit-chains.js';
import { gradeBits, measureBits } from '../web/js/core/bits.js';

test('chuỗi tung đồng xu: bài nào cũng báo nhầm quanh 5%, cả bộ đạt trung bình 95 bài', () => {
  const ROUNDS = 600, bad = new Array(100).fill(0); let passed = 0;
  for (let k = 0; k < ROUNDS; k++) { const got = gradeBits(measureBits(chain(5000 + k, { tf: k % 2 ? 5 : 15 }))); passed += got.pass; for (const id of got.fails) bad[id - 1]++; }
  const wrong = bad.map((n, i) => [i + 1, 100 * n / ROUNDS]).filter(([, rate]) => rate < 1.5 || rate > 9); // 5% đo trên 600 chuỗi: lệch chuẩn 0,9%, bài đếm số nguyên lệch thêm tới 1,5%
  assert.deepEqual(wrong, [], 'bài báo nhầm quá ít hoặc quá nhiều');
  assert.ok(Math.abs(passed / ROUNDS - 95) < 0.6, `trung bình ${passed / ROUNDS} bài đạt`);
});

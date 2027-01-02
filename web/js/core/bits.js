// Bộ 100 bài kiểm định chuỗi 0/1 (nến tăng là 1, giảm là 0): 72 bài của tệp "72-Standard Strict XOR Engine" và 28 bài mới bắt kiểu lệch mà
// 72 bài kia hay bỏ sót. Mỗi bài trả một số, càng nhỏ càng lạ; đạt là lớn hơn mức riêng của bài, mức mà đồng xu công bằng chỉ rớt 5%.
// @scar SCAR-BITS-01 | Đau: trang ghi tỉ lệ đúng của bộ bài cũ cho bộ bài mới | Bẫy: sửa công thức hay cách chọn mà không đo lại
// @reflex Chạy `node tests/bench/bits.mjs muc` rồi `trung`, con dấu trong hai tệp số đo phải khớp | Canh: tests/bits.test.js
import { LEVELS } from './bits/levels.js';
import { at } from './bits/num.js';
import { bitSeries, look, withNext } from './bits/series.js';
import { RATE, RHYTHM } from './bits/color.js';
import { GUESS } from './bits/guess.js';
import { LONG, REPEAT, TIES } from './bits/memory.js';
import { SQUEEZE, WORDS } from './bits/pattern.js';
import { PRICE } from './bits/price.js';
import { CLOCK, SHIFT } from './bits/time.js';

export { BIT_FRAMES, BIT_SPAN } from './bits/span.js';
export { bitSeries, withNext } from './bits/series.js';

/** Bài trong một nhóm nhìn gần như cùng một thứ, nên chấm theo nhóm để một kiểu lệch không bị đếm mười lần. @type {readonly BitGroup[]} */
export const BIT_GROUPS = [RATE, RHYTHM, REPEAT, WORDS, CLOCK, TIES, LONG, SHIFT, SQUEEZE, GUESS, PRICE];
const COUNT = LEVELS.length;

/** Số đo của cả 100 bài, xếp theo số hiệu. @param {BitSeries} series */
export function measureBits(series) {
  const v = look(series), out = new Float64Array(COUNT);
  for (const { tests } of BIT_GROUPS) for (const { id, run } of tests) out[id - 1] = run(v);
  return out;
}

/** @param {ArrayLike<number>} values @returns {BitGrade} */
export function gradeBits(values) {
  /** @type {number[]} */
  const fails = [];
  const groups = BIT_GROUPS.map(({ tests }) => tests.filter(({ id }) => { const ok = at(values, id - 1) > at(LEVELS, id - 1); if (!ok) fails.push(id); return ok; }).length);
  const score = 100 * BIT_GROUPS.reduce((s, { tests }, i) => s + at(groups, i) / tests.length, 0) / BIT_GROUPS.length;
  return { pass: COUNT - fails.length, score, groups, fails: fails.sort((a, b) => a - b) };
}

/** Chọn nhánh có điểm nhóm cao hơn. Bằng điểm thì mỗi bài bỏ một phiếu cho nhánh ít lạ hơn, cũng tính theo nhóm.
 * @param {ArrayLike<number>} up @param {ArrayLike<number>} down @returns {BitChoice | null} */
export function choose(up, down) {
  const gap = gradeBits(up).score - gradeBits(down).score;
  if (Math.abs(gap) > 1e-9) return { bit: gap > 0 ? 1 : 0, by: 'score' };
  let lean = 0;
  for (const { tests } of BIT_GROUPS) for (const { id } of tests) lean += Math.sign(at(up, id - 1) - at(down, id - 1)) / tests.length;
  return Math.abs(lean) > 1e-9 ? { bit: lean > 0 ? 1 : 0, by: 'lean' } : null;
}

/** Chấm chuỗi hiện tại và hai nhánh nến mở lúc next đóng cửa tăng hoặc giảm. Nhường chỗ sau mỗi nhóm bài để trang không khựng.
 * @param {readonly BitCandle[]} rows @param {number} next @returns {Generator<void, BitVerdict, void>} */
export function* weighBits(rows, next) {
  const series = bitSeries(rows), views = [series, withNext(series, next, 1), withNext(series, next, 0)].map(look), values = views.map(() => new Float64Array(COUNT));
  for (const { tests } of BIT_GROUPS) for (const [i, out] of values.entries()) {
    const v = views[i];
    if (v) for (const { id, run } of tests) out[id - 1] = run(v);
    yield;
  }
  const [now = [], up = [], down = []] = values;
  return { groups: BIT_GROUPS, now: gradeBits(now), up: gradeBits(up), down: gradeBits(down), choice: choose(up, down) };
}

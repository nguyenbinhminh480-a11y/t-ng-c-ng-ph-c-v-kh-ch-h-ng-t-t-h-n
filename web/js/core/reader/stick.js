// Chart thu nhỏ hết cỡ vẽ thân mảnh đúng bằng râu: ảnh chỉ còn đỉnh, đáy và màu của từng nến, giá mở và giá đóng không còn ở đó.
// Nhận ra ảnh như thế, rồi ước hai giá ấy từ những điều còn biết: nằm giữa đỉnh và đáy, màu nói đóng trên hay dưới mở, và mở ở đúng chỗ nến trước đóng.

/** @typedef {{ h: number, m: number, up: boolean }} Stick vạch từ hàng h, cao m hàng */

const HOLES = 0.15; // giữa đỉnh và đáy, chừng này phần số hàng có cột của thân mà trống: chart thấy được thân có từ 22%, chart chỉ còn vạch không quá 9%
const APART = 1e-6; // nến trước không thể đóng ở đâu trong tầm nến này: hai nến rời nhau

/** Thân mảnh, và hàng nào cũng rộng như hàng nào. @param {import('./paint.js').Paint} paint @param {readonly FittedCandle[]} cs @returns {boolean} */
export function sticks(paint, cs) {
  const { w, p, bw, body } = paint; let rows = 0, holes = 0;
  if (bw > p / 2) return false;
  for (const c of cs) {
    const L = Math.round(c.x - bw / 2), least = 0.12 * body[c.k].l2; if (L < 0 || L + bw > w) continue;
    for (let y = Math.ceil(c.high) + 1; y < Math.floor(c.low); y++) { rows++; for (let q = y * w + L; q < y * w + L + bw; q++) if (paint.far(q) <= least) { holes++; break; } }
  }
  return holes < rows * HOLES;
}

/** @param {readonly FittedCandle[]} cs @param {1 | 2} up @returns {Stick[]} */
const bars = (cs, up) => cs.map(c => { const h = Math.round(c.high); return { h, m: Math.max(1, Math.round(c.low) - h + 1), up: c.k === up }; });

/** Mỗi nến mở và đóng ở từng hàng của nó khả dĩ tới đâu, nếu chỉ biết những nến đứng trước. Mở gần đầu này, đóng gần đầu kia thì khả dĩ hơn: nến thật có thân bằng 44% chiều cao.
 * log: cả dãy khả dĩ tới đâu. @param {readonly Stick[]} list @returns {{ steps: Array<[Float64Array, Float64Array]>, log: number }} */
function flow(list) {
  /** @type {Float64Array | null} */ let was = null; // khả năng đóng của nến trước, kể từ hàng top
  let top = 0, log = 0;
  const steps = list.map(({ h, m, up }) => {
    const open = new Float64Array(m), close = new Float64Array(m); let sum = 0, all = 0, total = 0, any = 0, chance = 0; // any, chance: như all, total, khi chưa biết gì về nến trước
    if (was) { for (let i = 0; i < m; i++) sum += open[i] = was[h + i - top] ?? 0; log += Math.log(Math.max(sum, APART)); }
    if (sum < APART) { open.fill(1); sum = m; }
    for (let j = 0; j < m; j++) {
      const i = up ? m - 1 - j : j, t = (j + 0.5) / m; any += (1 - t) / m; chance += any * t;
      all += /** @type {number} */ (open[i]) * (1 - t) / sum; total += close[i] = all * t;
    }
    log += Math.log(total / chance); was = close.map(v => v / total); top = h;
    return /** @type {[Float64Array, Float64Array]} */ ([open, was]);
  });
  return { steps, log };
}

/** Màu nào là tăng: chiều nào làm cả dãy khả dĩ hơn. Trên nến thật thì đúng 98,9% số lần khi có 8 nến, 99,9% khi có 95 nến. @param {readonly FittedCandle[]} cs @returns {1 | 2} */
export const rising = cs => flow(bars(cs, 1)).log >= flow(bars(cs, 2)).log ? 1 : 2;

/** Đặt giá mở, giá đóng vào chỗ trung bình của những chỗ khả dĩ, xét cả nến trước lẫn nến sau. Đọc ngược thời gian thì mở thành đóng, tăng thành giảm.
 * @param {readonly FittedCandle[]} cs @param {1 | 2} up @returns {FittedCandle[]} */
export function guess(cs, up) {
  const list = bars(cs, up), before = flow(list).steps, after = flow(list.map(b => ({ ...b, up: !b.up })).reverse()).steps.reverse();
  return cs.map((c, i) => {
    const { h, m, up: rise } = /** @type {Stick} */ (list[i]), [open, close] = /** @type {[Float64Array, Float64Array]} */ (before[i]), [end, start] = /** @type {[Float64Array, Float64Array]} */ (after[i]);
    /** @param {Float64Array} a @param {Float64Array} b @param {number} other */
    const at = (a, b, other) => { let n = 0, sum = 0; a.forEach((v, r) => { const t = v * /** @type {number} */ (b[r]); n += t; sum += t * r; }); return h + (n > 0 ? sum / n : other * (m - 1)); };
    const o = at(open, start, rise ? 0.75 : 0.25), e = at(close, end, rise ? 0.25 : 0.75);
    return { ...c, top: Math.min(o, e), bottom: Math.max(o, e), sure: false };
  });
}

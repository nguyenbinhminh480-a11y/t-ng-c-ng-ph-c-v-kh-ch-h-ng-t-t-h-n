// Hai nhóm bài xem thời điểm: chu kỳ và giờ trong ngày, và chuỗi có đổi tính giữa chừng không.
import { above, add, at, chi, coin, echo, ks, power, sum, tail } from './num.js';

const HOUR = 36e5;
/** @param {BitView} v */
function spectrum({ m, n }) {
  const p = power(m.subarray(n - 512), 512).subarray(1), all = sum(p);
  let s = 0, top = 0, gap = 0;
  p.forEach((a, i) => { s += a / all; top = Math.max(top, a / all); gap = Math.max(gap, Math.abs(s - (i + 1) / p.length)); });
  return Math.min(ks(gap, p.length), p.length * (1 - top) ** (p.length - 1));
}
/** NIST: 95% số đỉnh phổ phải nằm dưới ngưỡng. @param {BitView} v */
const peaks = ({ z, n }) => -Math.abs(power(z.subarray(n - 512), 512).filter(a => a < Math.log(20) * 512).length - 0.95 * 256);
/** @param {BitView} v */
function walsh({ z, n }) {
  const a = z.slice(n - 512);
  for (let half = 1; half < 512; half *= 2) for (let i = 0; i < 512; i += 2 * half) for (let j = i; j < i + half; j++) { const p = at(a, j), q = at(a, j + half); a[j] = p + q; a[j + half] = p - q; }
  return -Math.max(...a.map(Math.abs));
}

/** Cộng a theo ô của từng nến. @param {Float64Array} a @param {number} boxes @param {(i: number) => number} boxOf @param {number} [from] */
function boxed(a, boxes, boxOf, from = 0) {
  const s = new Float64Array(boxes), count = new Float64Array(boxes);
  for (let i = from; i < a.length; i++) { const k = boxOf(i); add(s, k, at(a, i)); add(count, k); }
  return { s, count };
}
/** @param {BitView} v */
function sessions({ m, t, rate }) {
  const { s, count } = boxed(m, 6, i => Math.floor(at(t, i) / HOUR / 4) % 6);
  return -s.reduce((all, a, k) => all + (at(count, k) >= 4 ? a * a / at(count, k) : 0), 0) / (rate * (1 - rate));
}
/** Giờ lệch nhất trong 24 giờ của ngày. @param {Float64Array} a @param {BitView} v @param {number} [from] */
function worstHour(a, { t }, from = 0) {
  const { s, count } = boxed(a, 24, i => Math.floor(at(t, i) / HOUR) % 24, from);
  return -s.reduce((top, b, k) => (at(count, k) >= 8 ? Math.max(top, Math.abs(b) / Math.sqrt(at(count, k))) : top), 0);
}
/** Nến thứ mấy trong giờ: 12 chỗ với nến 5 phút, 4 chỗ với nến 15 phút. @param {Float64Array} a @param {BitView} v @param {number} [from] */
function withinHour(a, { t, step }, from = 0) {
  const boxes = HOUR / step, { s, count } = boxed(a, boxes, i => Math.floor(at(t, i) % HOUR / step), from);
  return chi(s.reduce((all, b, k) => all + b * b / at(count, k), 0), boxes);
}
/** Cứ P nến một lần, đúng một chỗ nghiêng hẳn về một màu. @param {BitView} v */
function pulse({ z, n }) {
  let top = 0;
  for (let size = 5; size <= 48; size++) for (let from = 0; from < size; from++) { let s = 0; for (let i = from; i < n; i += size) s += at(z, i); top = Math.max(top, Math.abs(s) / Math.sqrt(Math.ceil((n - from) / size))); }
  return -top;
}
/** Nhịp đổi màu lên xuống đều đặn: đỉnh phổ cao nhất trên tổng. @param {BitView} v */
function swing({ d }) {
  const own = d.subarray(1), mean = sum(own) / own.length, p = power(own.map(a => a - mean), 1024).subarray(1);
  return -Math.max(...p) / sum(p);
}

/** @type {BitGroup} */
export const CLOCK = {
  name: 'Chu kỳ và giờ giấc',
  tests: [
    { id: 14, name: 'Phổ của 512 nến cuối (Bartlett, Fisher)', run: spectrum },
    { id: 32, name: 'Số đỉnh phổ cao bất thường (NIST DFT)', run: peaks },
    { id: 55, name: 'Phổ Walsh–Hadamard của 512 nến cuối', run: walsh },
    { id: 61, name: 'Sáu phiên 4 giờ trong ngày (UTC)', run: sessions },
    { id: 78, name: 'Một chỗ cố định trong chu kỳ 5 tới 48 nến', run: pulse },
    { id: 79, name: 'Nhịp đổi màu lên xuống theo chu kỳ', run: swing },
    { id: 80, name: 'Từng giờ trong ngày lệch màu', run: v => worstHour(v.z, v) },
    { id: 81, name: 'Nến thứ mấy trong giờ lệch màu', run: v => withinHour(v.z, v) },
    { id: 82, name: 'Nến thứ mấy trong giờ lệch nhịp', run: v => withinHour(v.d, v, 1) },
    { id: 83, name: 'Từng giờ trong ngày lệch nhịp', run: v => worstHour(v.d, v, 1) },
  ],
};

/** Ba đoạn của chuỗi khác nhau về tỉ lệ nến tăng và về nhịp tới đâu. @param {BitView} v */
function regimes({ x, n }) {
  const size = n / 3, parts = [0, 1, 2].map(k => { const a = Float64Array.from(x.subarray(k * size, k * size + size)), mean = sum(a) / size; return { mean, link: echo(a.map(b => b - mean), 1) / (size - 1) }; });
  return -Math.sqrt(n) * parts.reduce((s, { mean, link }, k) => { const was = parts[k - 1]; return s + Math.abs(link) + (was ? Math.abs(link - was.link) + Math.abs(mean - was.mean) / 2 : 0); }, 0);
}
/** Số nến tăng của từng khối 4 nến: khối này kéo theo khối sau, hoặc nửa đầu khác nửa sau. @param {BitView} v */
function halves({ x, n }) {
  const count = n / 4, blocks = Float64Array.from({ length: count }, (_, b) => sum(x.subarray(4 * b, 4 * b + 4)) / 4), mean = sum(blocks) / count, off = blocks.map(a => a - mean), half = count / 2;
  const first = blocks.slice(0, half).sort(), second = blocks.slice(half).sort(), apart = first.reduce((s, a, i) => s + Math.abs(a - at(second, i)), 0) / half;
  return Math.min(tail(Math.sqrt(count - 1) * echo(off, 1) / echo(off.subarray(0, count - 1), 0)), above((apart - 0.42 / Math.sqrt(half)) / Math.max(0.02, 0.25 / Math.sqrt(half))));
}
/** Tổng bình phương độ lệch của từng khối, chuẩn hoá. @param {Float64Array} a @param {number} size */
function blocky(a, size) {
  let s = 0;
  for (let end = a.length; end >= size; end -= size) s += sum(a.subarray(end - size, end)) ** 2 / size;
  return -s;
}
/** Biến động của từng khối 12 nến dồn lại không đều, hoặc hai nửa lệch nhau. @param {BitView} v */
function broken({ x, n, rate }) {
  const count = n / 12, spread = Float64Array.from({ length: count }, (_, b) => { const p = sum(x.subarray(12 * b, 12 * b + 12)) / 12; return p * (1 - p) + 1e-4; }), all = sum(spread);
  let s = 0, gap = 0;
  spread.forEach((a, b) => { s += a; gap = Math.max(gap, Math.abs(s / all - (b + 1) / count)); });
  return Math.min(ks(gap, count), tail((2 * sum(x.subarray(0, n / 2)) / n - 2 * sum(x.subarray(n / 2)) / n) / Math.sqrt(rate * (1 - rate) * 4 / n)));
}
/** 16, 32, 64 nến cuối: đoạn nào lệch nhất. @param {Float64Array} a */
const recent = a => Math.min(...[16, 32, 64].map(k => coin(sum(a.subarray(a.length - k)), k)));

/** @type {BitGroup} */
export const SHIFT = {
  name: 'Đổi chế độ',
  tests: [
    { id: 21, name: 'Ba đoạn khác nhau về tỉ lệ và nhịp', run: regimes },
    { id: 22, name: 'Nửa đầu khác nửa sau (Wasserstein)', run: halves },
    { id: 27, name: 'Tỉ lệ tăng của từng khối 20 nến (NIST)', run: ({ z }) => blocky(z, 20) },
    { id: 54, name: 'Biến động đổi giữa chừng (CUSUM-SQ)', run: broken },
    { id: 88, name: 'Nhịp đổi màu của từng khối 32 nến', run: ({ d }) => blocky(d.subarray(1), 32) },
    { id: 89, name: 'Màu lệch ở 16, 32, 64 nến cuối', run: ({ z }) => recent(z) },
    { id: 90, name: 'Nhịp lệch ở 16, 32, 64 nến cuối', run: ({ d }) => recent(d) },
  ],
};

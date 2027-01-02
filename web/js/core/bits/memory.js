// Ba nhóm bài xem nến cũ còn để lại dấu vết không: lặp lại sau nhiều nến, quan hệ nhiều nến, trí nhớ dài.
import { add, among, at, chi, dot, echo, ljung, loudest, misfit, parity, slope, sum, tail, words } from './num.js';

/** Tương quan với nến cách k nến. @param {Float64Array} m @param {number} k */
const linkAt = (m, k) => echo(m, k) / echo(m, 0);

/** @param {BitView} v */
function portmanteau({ m, n }) {
  let top = 0;
  for (let k = 1; k <= 16; k++) top = Math.max(top, Math.abs(linkAt(m, k)));
  return Math.min(chi(ljung(m, 16), 16), among(tail(top * Math.sqrt(n)), 16));
}
/** Bốn khoảng cách gần cộng thêm tác động kép của hai nến trước. @param {BitView} v */
function joint({ m, n }) {
  let pair = 0;
  for (let t = 2; t < n; t++) pair += at(m, t) * at(m, t - 1) * at(m, t - 2);
  return -[1, 1, 0.7, 0.5].reduce((s, w, k) => s + w * Math.abs(echo(m, k + 1)), Math.abs(pair)) / echo(m, 0);
}
/** Hồi quy nến này theo q nến trước: số nến nhân phần giải thích được (khử Gauss trên ma trận đối xứng). @param {Float64Array} m @param {number} q */
function explained(m, q) {
  const count = m.length - q, now = m.subarray(q), old = [new Float64Array(count).fill(1), ...Array.from({ length: q }, (_, k) => m.subarray(k, k + count))];
  const rows = old.map(a => Float64Array.from([...old, now], b => dot(a, b)));
  let part = 0;
  rows.forEach((r, i) => {
    part += at(r, q + 1) ** 2 / at(r, i);
    for (const below of rows.slice(i + 1)) { const f = at(below, i) / at(r, i); for (let j = i; j < r.length; j++) add(below, j, -f * at(r, j)); }
  });
  return count * part / dot(now, now);
}
/** Phương sai của q nến cộng lại so với q lần phương sai một nến, chịu được biến động đổi. @param {BitView} v */
function varianceRatio({ m, n }) {
  const all = echo(m, 0), sq = m.map(a => a * a);
  let top = 0;
  for (const q of [2, 4, 8]) {
    let part = 0, s = 0, noise = 0;
    for (let t = 0; t < n; t++) { s += at(m, t) - (t >= q ? at(m, t - q) : 0); if (t >= q - 1) part += s * s; }
    for (let j = 1; j < q; j++) noise += (2 * (q - j) / q) ** 2 * echo(sq, j) / all ** 2;
    const ratio = part / (q * (n - q + 1) * (1 - q / n)) / (all / (n - 1));
    top = Math.max(top, Math.abs(ratio - 1) / Math.sqrt(noise));
  }
  return -top;
}
/** Cặp hai nến tăng liền có quay lại theo nhịp không. @param {BitView} v */
function pairsReturn({ x, m, n }) {
  const hit = Float64Array.from({ length: n - 1 }, (_, i) => at(x, i) * at(x, i + 1)), rate = sum(hit) / hit.length, c = hit.map(a => a - rate);
  return Math.min(chi(ljung(c, 8, 2) / (1 + 2 * linkAt(c, 1) ** 2), 7), tail(linkAt(m, 1) * Math.sqrt(n)));
}
/** @param {BitView} v */
function weighted({ m, n }) {
  let total = 0;
  for (let k = 1; k <= 6; k++) { const len = n - k, cov = echo(m, k) / len - sum(m.subarray(k)) / len * (sum(m.subarray(0, len)) / len); total += (1 - k / 7) * len * cov * cov; }
  return -total;
}
/** @param {BitView} v */
function shifts({ z, n }) {
  let all = 0;
  for (let k = 1; k <= 8; k++) all += echo(z, k) ** 2 / (n - k);
  return Math.min(chi(all, 8), 8 * tail(loudest(z, 1, 8)));
}
/** Số nến tăng của từng khối 8 nến có kéo theo khối sau không. @param {BitView} v */
function weights({ m, n }) {
  const blocks = Float64Array.from({ length: Math.floor(n / 8) }, (_, b) => sum(m.subarray(8 * b, 8 * b + 8)));
  return -Math.max(Math.abs(linkAt(blocks, 1)), Math.abs(linkAt(blocks, 2)));
}
/** @param {BitView} v */
function yesterday({ z, t, n }) {
  let s = 0, count = 0;
  for (let i = 0, j = 0; i < n; i++) { const then = at(t, i) - 864e5; while (at(t, j) < then) j++; if (at(t, j) === then) { s += at(z, i) * at(z, j); count++; } }
  return count ? -Math.abs(s) / Math.sqrt(count) : 0;
}

/** @type {BitGroup} */
export const REPEAT = {
  name: 'Lặp lại sau nhiều nến',
  tests: [
    { id: 2, name: 'Tương quan với 16 nến trước (Ljung–Box)', run: portmanteau },
    { id: 4, name: 'Tương quan gộp với 4 nến trước', run: joint },
    { id: 6, name: 'Hồi quy theo 6 nến trước (Engle)', run: ({ m }) => -Math.max(explained(m, 6), ljung(m, 6)) },
    { id: 7, name: 'Tỉ số phương sai 2, 4, 8 (Chow–Denning)', run: varianceRatio },
    { id: 10, name: 'Hai nến tăng liền quay lại theo nhịp', run: pairsReturn },
    { id: 12, name: 'Phụ thuộc 6 nến trước, gần nặng hơn (HSIC)', run: weighted },
    { id: 35, name: 'Dời 1 tới 8 nến rồi XOR (BSI AIS 31)', run: shifts },
    { id: 57, name: 'Khối 8 nến kéo theo khối sau (Hamming)', run: weights },
    { id: 75, name: 'Lặp lại sau 17 tới 64 nến', run: ({ z }) => -loudest(z, 17, 64) },
    { id: 76, name: 'Lặp lại sau 65 tới 480 nến', run: ({ z }) => -loudest(z, 65, 480) },
    { id: 77, name: 'Cùng giờ này hôm qua', run: yesterday },
  ],
};

/** Hai cụm 2 nến (hoặc 3 nến) giống nhau nhiều hơn mức ngẫu nhiên không. @param {BitView} v */
function clusters({ x, n, rate }) {
  const p = rate, q = 1 - p, one = p * p + q * q, K = p ** 3 + q ** 3, d = (2 * p * q) ** 2;
  /** @param {number} size */
  const same = size => { const len = n - size + 1; let s = 0; for (const k of words(x, size, { step: 1 })) s += k * (k - 1); return s / len / (len - 1); };
  const two = (same(2) - one ** 2) / Math.sqrt(4 * (K * K + 2 * K * one ** 2 - 3 * one ** 4) + 2 * d * d / n);
  const three = (same(3) - one ** 3) / Math.sqrt(4 * (K ** 3 + 2 * K * K * one ** 2 + 2 * K * one ** 4 + 4 * one ** 6 - 9 * K * one ** 4) + 4 * d * d / n);
  return -Math.sqrt(n) * Math.max(Math.abs(two), Math.abs(three));
}
/** @param {BitView} v */
function triples({ m, n }) {
  const scale = (echo(m, 0) / n) ** 3;
  let all = 0;
  for (let far = 2; far <= 8; far++) for (let near = 1; near < far; near++) { let s = 0; for (let t = far; t < n; t++) s += at(m, t) * at(m, t - far) * at(m, t - far + near); all += s * s / (n - far); }
  return -all / scale;
}
/** Nến sau lệch khỏi mức chung theo ba nến trước tới đâu (khoảng cách martingale). @param {BitView} v */
function distance({ x, n }) {
  const len = n - 3, rate = sum(x.subarray(3)) / len, off = new Float64Array(8);
  for (let t = 3; t < n; t++) add(off, 4 * at(x, t - 1) + 2 * at(x, t - 2) + at(x, t - 3), at(x, t) - rate);
  let s = 0;
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) { const d = a ^ b; s += at(off, a) * at(off, b) * Math.sqrt((d & 1) + (d >> 1 & 1) + (d >> 2)); }
  return s / len / len;
}
/** Biết thêm nến thứ hai trước thì đoán nến sau chắc hơn bao nhiêu bit. @param {BitView} v */
function transfer({ x }) {
  const c = words(x, 3, { step: 1 }), m = sum(c); // từ 3 nến: cũ nhất ở bit cao
  let s = 0;
  for (let w = 0; w < 8; w++) {
    const k = at(c, w), other = w ^ 4, pair = k + at(c, w ^ 1), one = k + at(c, other), mid = pair + one - k + at(c, other ^ 1);
    if (k) s += k / m * Math.log2(k * mid / (pair * one));
  }
  return -Math.max(0, s);
}
/** Trung bình của nến này, và của nến hai bước trước, khi đã biết nến ở giữa. @param {Uint8Array} x @param {number} from @param {number} to */
function given(x, from, to) {
  const next = [0, 0], prev = [0, 0], count = [0, 0];
  for (let t = from; t < to; t++) { const mid = at(x, t - 1); add(next, mid, at(x, t)); add(prev, mid, at(x, t - 2)); add(count, mid); }
  /** Phần dư của hai đầu nhân với nhau ở nến t. @param {number} t */
  return t => { const mid = at(x, t - 1), k = at(count, mid); return [at(x, t) - at(next, mid) / k, at(x, t - 2) - at(prev, mid) / k]; };
}
/** Hai nửa chuỗi chấm chéo nhau, tự chuẩn hoá theo Lobato. @param {BitView} v */
function crossed({ x, n }) {
  const half = (n - 2) / 2, one = given(x, 2, 2 + half), two = given(x, 2 + half, n), q = new Float64Array(half);
  /** @param {(t: number) => number[]} f @param {number} t */
  const product = (f, t) => f(t).reduce((a, b) => a * b);
  for (let i = 0; i < half; i++) q[i] = (product(one, 2 + half + i) + product(two, 2 + i)) / 2;
  const all = sum(q);
  let part = 0, spread = 0;
  q.forEach((a, i) => { part += a; spread += (part - (i + 1) / half * all) ** 2; });
  return -Math.abs(all) * Math.sqrt(half / spread);
}
/** @param {BitView} v */
function adaptive({ x, n }) {
  const rest = given(x, 2, n);
  let s = 0, sq = 0, noise = 0.25;
  for (let t = 2; t < n; t++) { const [a = 0, b = 0] = rest(t), r = a * b / (noise + 0.05); s += r; sq += r * r; noise = 0.85 * noise + 0.15 * a * a; }
  return -Math.abs(s) / Math.sqrt(sq);
}
/** Nhân mỗi nến với nến cách nó k nến; đầu chuỗi chưa đủ nến thì là 0. @param {Float64Array} a @param {Float64Array} z @param {number} k */
const back = (a, z, k) => a.map((p, t) => (t < k ? 0 : p * at(z, t - k)));
/** Nến này nhân với mọi bộ size nến cũ mà nến xa nhất cách từ near tới far: tổng của bộ lệch nhất. @param {Float64Array} z @param {number} size @param {number} near @param {number} far */
function oddest(z, size, near, far) {
  let top = 0;
  /** @param {Float64Array} a @param {number} edge @param {number} before @param {number} left */
  const dig = (a, edge, before, left) => {
    for (let k = left; k < before; k++) if (left > 1) dig(back(a, z, k), edge, k, left - 1); else top = Math.max(top, Math.abs(dot(a.subarray(edge), z.subarray(edge - k))) / Math.sqrt(z.length - edge));
  };
  for (let edge = near; edge <= far; edge++) dig(back(z, z, edge), edge, edge, size - 1);
  return top;
}

/** @type {BitGroup} */
export const TIES = {
  name: 'Quan hệ nhiều nến',
  tests: [
    { id: 5, name: 'Cụm 2 và 3 nến giống nhau (BDS)', run: clusters },
    { id: 8, name: 'Mọi bộ ba trong 8 nến (Hinich)', run: triples },
    { id: 13, name: 'Ba nến trước làm lệch nến sau (MDD)', run: distance },
    { id: 16, name: 'Nến thứ hai trước giúp đoán thêm (TE)', run: transfer },
    { id: 23, name: 'Hai nến cách nhau 1 nến, chấm chéo (SN)', run: crossed },
    { id: 26, name: 'Hai nến cách nhau 1 nến, có trọng số (GTCM)', run: adaptive },
    { id: 70, name: 'Chẵn lẻ của ba nến gần (XOR)', run: ({ z }) => -Math.max(parity(z, [1, 2]), parity(z, [1, 3])) },
    { id: 84, name: 'Chẵn lẻ của 5 nến liền nhau', run: ({ z }) => -parity(z, [1, 2, 3, 4]) },
    { id: 85, name: 'Chẵn lẻ của 6 nến liền nhau', run: ({ z }) => -parity(z, [1, 2, 3, 4, 5]) },
    { id: 86, name: 'Bộ ba nến trải dài 9 tới 20 nến', run: ({ z }) => -oddest(z, 2, 9, 20) },
    { id: 87, name: 'Bộ bốn nến trong tầm 8 nến', run: ({ z }) => -oddest(z, 3, 4, 8) },
  ],
};

/** Các cỡ đoạn tăng dần theo cấp nhân. @param {number} from @param {number} to @param {number} by */
function scales(from, to, by) {
  const out = [];
  for (let s = from; s <= to; s = Math.max(s + 2, Math.floor(s * by))) out.push(s);
  return out;
}
/** Chạy f trên mọi đoạn dài size, xếp từ đầu tới rồi từ cuối về. @param {number} n @param {number} size @param {(from: number) => void} f */
function bothWays(n, size, f) {
  for (let i = 0; i + size <= n; i += size) { f(i); f(n - size - i); }
}
/** Độ rộng của đường đi (cao nhất trừ thấp nhất, kể cả lúc chưa đi) và tổng bình phương, sau khi trừ trung bình. @param {Float64Array} m */
function reach(m) {
  const mean = sum(m) / m.length;
  let s = 0, hi = 0, lo = 0, sq = 0;
  for (const a of m) { s += a - mean; hi = Math.max(hi, s); lo = Math.min(lo, s); sq += (a - mean) ** 2; }
  return { wide: hi - lo, sq };
}
/** R/S trung bình của đồng xu ở đoạn dài s, theo Anis và Lloyd. @param {number} s */
function fairReach(s) {
  let ratio = s % 2 ? 2 / Math.PI : 1, all = 0; // Γ((s−1)/2) / (√π·Γ(s/2)), truy hồi hai bước một
  for (let k = s % 2 ? 5 : 4; k <= s; k += 2) ratio *= (k - 3) / (k - 2);
  for (let r = 1; r < s; r++) all += Math.sqrt((s - r) / r);
  return ratio * all;
}
/** @param {BitView} v */
function hurst({ m, n }) {
  const sizes = scales(8, n / 2, 1.42), heights = sizes.map(size => {
    let all = 0, count = 0;
    bothWays(n, size, i => { const { wide, sq } = reach(m.subarray(i, i + size)); if (sq > 1e-9) { all += wide / Math.sqrt(sq / size); count++; } });
    return Math.log(all / count / fairReach(size) * Math.sqrt(size));
  });
  const { wide, sq } = reach(m);
  let noise = sq / n;
  for (let j = 1; j <= 8; j++) noise += 2 * (1 - j / 9) * echo(m, j) / n;
  const lo = wide / Math.sqrt(noise * n), off = Math.max(0.809 - lo, lo - 1.862); // khoảng chấp nhận 90% trong bảng của Lo (1991)
  return Math.min(tail((slope(sizes.map(Math.log), heights) - 0.5) * Math.sqrt(n) / 1.05), off > 0 ? Math.max(0.001, 0.045 * Math.exp(-2 * off)) : Math.max(0.06, 1 - Math.abs(lo - 1.25) / 0.9));
}
/** @param {BitView} v */
function fluctuation({ m, n }) {
  const path = new Float64Array(n), sizes = scales(6, n / 3, 1.45);
  let s = 0;
  m.forEach((a, i) => { s += a; path[i] = s; });
  /** @type {[number[], number[], number[]]} */
  const [mid, low, high] = [[], [], []];
  for (const size of sizes) {
    const centre = (size - 1) / 2, spread = size * (size * size - 1) / 12, off = /** @type {number[]} */ ([]);
    bothWays(n, size, from => {
      const mean = sum(path.subarray(from, from + size)) / size;
      let lean = 0, rest = 0;
      for (let i = 0; i < size; i++) { const y = at(path, from + i) - mean; lean += (i - centre) * y; rest += y * y; }
      rest = (rest - lean * lean / spread) / size;
      if (rest > 1e-12) off.push(rest);
    });
    mid.push(Math.log(sum(off) / off.length) / 2);
    low.push(-Math.log(sum(off.map(a => 1 / a)) / off.length) / 2);
    high.push(Math.log(sum(off.map(a => a * a)) / off.length) / 4);
  }
  const xs = sizes.map(Math.log), gap = Math.abs(slope(xs, low) - slope(xs, high));
  return Math.min(tail((slope(xs, mid) - 0.5) * Math.sqrt(n) / 1.15), gap < 0.5 ? Math.max(0.06, 1 - gap / 0.65) : Math.max(0.001, 0.04 * Math.exp(-4 * (gap - 0.5))));
}
/** Mỗi lợi suất nhìn thấy bao nhiêu lợi suất khác theo phương ngang, trên 256 nến cuối. @param {BitView} v */
function horizon({ r, n }) {
  const a = r.slice(n - 256).map((b, i) => b + 1e-9 * (i * 0.618034 % 1)), sees = new Float64Array(256), seen = new Float64Array(4);
  // Đồng có bước giá thô hay ra hai lợi suất bằng hệt nhau; phần nhỏ cộng thêm phân định chúng như tệp HTML, nhưng không bốc thăm.
  for (let i = 0; i < 255; i++) for (let j = i + 1, wall = -Infinity; j < 256 && wall < at(a, i); j++) { if (wall < Math.min(at(a, i), at(a, j))) { add(sees, i); add(sees, j); } wall = Math.max(wall, at(a, j)); }
  for (const k of sees.subarray(1, 255)) add(seen, Math.min(3, Math.max(0, k - 2)));
  return -misfit(seen, [1 / 3, 2 / 9, 4 / 27, 8 / 27]);
}
/** Trong 130 nến cuối, chỗ nào quay lại mẫu 3 nến cũ thì có đi tiếp theo lối cũ không. @param {BitView} v */
function recurrence({ x, n }) {
  const last = x.subarray(n - 130), state = Uint8Array.from({ length: 128 }, (_, i) => 4 * at(last, i) + 2 * at(last, i + 1) + at(last, i + 2));
  let all = 0, kept = 0;
  for (let i = 0; i < 128; i++) for (let j = i + 3; j < 128; j++) if (at(state, i) === at(state, j)) { all++; if ((i && at(state, i - 1) === at(state, j - 1)) || (j < 127 && at(state, i + 1) === at(state, j + 1))) kept++; }
  return -Math.abs(kept / all - 0.75) * Math.sqrt(all / 2.2 / 0.1875);
}
/** @param {BitView} v */
function higuchi({ z, n }) {
  const path = new Float64Array(n), fair = [1, 1, 1.5, 1.5, 1.875, 1.875, 2.1875, 2.1875, 2.4609375, 2.4609375];
  let s = 0;
  z.forEach((a, i) => { s += a; path[i] = s; });
  const lengths = fair.map((want, i) => {
    const k = i + 1;
    let all = 0;
    for (let from = 0; from < k; from++) { const count = Math.floor((n - 1 - from) / k); let part = 0; for (let j = 1; j <= count; j++) part += Math.abs(at(path, from + j * k) - at(path, from + j * k - k)); all += part / count; }
    return Math.log(all / k ** 3 * Math.sqrt(k) / want);
  });
  return -Math.abs(slope(fair.map((_, i) => -Math.log(i + 1)), lengths) - 1.5);
}

/** @type {BitGroup} */
export const LONG = {
  name: 'Trí nhớ dài',
  tests: [
    { id: 1, name: 'Số mũ Hurst và R/S của Lo', run: hurst },
    { id: 17, name: 'Dao động ở nhiều thang (MF-DFA)', run: fluctuation },
    { id: 67, name: 'Tầm nhìn ngang của lợi suất (Lacasa)', run: horizon },
    { id: 68, name: 'Quay lại lối cũ trong 130 nến cuối (RQA)', run: recurrence },
    { id: 69, name: 'Độ gồ ghề của đường đi (Higuchi)', run: higuchi },
  ],
};

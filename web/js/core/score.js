// Điểm giống nhau giữa mẫu và một đoạn nến (tương quan đường giá + dáng thân/râu - phạt lệch dáng, nhân kích thước và bối cảnh).
import { aim, misses } from './context.js';
import { looks, banned, clashes, bodies } from './shape.js';

export const MIN_LEN = 1, CTX_LEN = 14;
const SIZE_WEIGHT = [0, 0.55, 0.35, 0.2, 0.1], AROUND = 0.5;
const CHEAP = 8; // mẫu tới chừng này nến thì so hình rẻ hơn xét tín hiệu bối cảnh, nên so hình trước
/** @param {number} n */
export const fine = n => n > 300 ? 0 : Math.min(0.1, 25 / n ** 1.5);

/** @param {PriceSeries | null | undefined} sample @param {PriceSeries | null} [before] @param {boolean} [real] @returns {ContextMeta | null} */
export function contextMeta(sample, before = null, real = false) {
  if (!sample) return null;
  const n = sample.length / 4;
  if (!Number.isInteger(n) || n < MIN_LEN) return null;
  let range = 0, mid = 0;
  for (let j = 0; j < 4 * n; j += 4) {
    const h = sample[j + 1] ?? 0, l = sample[j + 2] ?? 0;
    range += h - l; mid += (h + l) / 2;
  }
  range /= n; mid /= n;
  if (!Number.isFinite(range) || !(range > 0)) return null;
  const amp = real && Number.isFinite(mid) && mid > 0 ? range / mid : 0, k = Math.min(CTX_LEN, Math.floor((before?.length ?? 0) / 4));
  let near = 0;
  if (before) for (let j = 4 * k; j; j -= 4) near += (before[before.length + 1 - j] ?? 0) - (before[before.length + 2 - j] ?? 0);
  const rel = near > 0 && Number.isFinite(near) ? range / (near / k) : 0;
  return amp || rel ? { amp, rel } : null;
}

/** @param {PriceSeries} px @param {ContextMeta | null} [meta] @param {ContextFacts | null} [facts] @returns {PreparedQuery} */
export function prepare(px, meta = null, facts = null) {
  const m = px.length, n = m / 4, flat = () => new RangeError('Mẫu phẳng, không có hình dạng để so');
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu cần ít nhất ${MIN_LEN} nến`);
  const x0 = px[0] ?? 0;
  let mean = 0;
  for (const v of px) mean += v - x0;
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { const d = (px[i] ?? 0) - x0 - mean; path[i] = d; ss += d * d; }
  const h0 = px[1] ?? 0, l0 = px[2] ?? 0;
  if (!(ss > 0) || (n === 1 && !(h0 > l0))) throw flat();
  ss = Math.sqrt(ss);
  for (let i = 0; i < m; i++) path[i] = (path[i] ?? 0) / ss;
  const shape = new Float64Array(n * 3);
  let st = 0;
  for (let k = 0; k < n; k++) {
    const o = px[4 * k] ?? 0, h = px[4 * k + 1] ?? 0, l = px[4 * k + 2] ?? 0, c = px[4 * k + 3] ?? 0;
    const top = o > c ? o : c, bot = o > c ? c : o;
    shape[3 * k] = c - o; shape[3 * k + 1] = h - top; shape[3 * k + 2] = bot - l;
    st += (c - o) ** 2 + (h - top) ** 2 + (bot - l) ** 2;
  }
  const geo = n === 1 ? Array.from(shape, v => v / (h0 - l0)) : null;
  st = Math.sqrt(st) || 1;
  for (let k = 0; k < shape.length; k++) shape[k] = (shape[k] ?? 0) / st;
  const marks = looks(px, 0, n);
  /** @param {number | undefined} v */
  const sure = v => v !== undefined && Number.isFinite(v) && v > 0 ? v : 0;
  const amp = sure(meta?.amp), rel = sure(meta?.rel);
  return { n, path, shape, geo, amp, rel, weight: amp || rel ? SIZE_WEIGHT[n] ?? 0 : 0, marks, ban: banned(marks), body: bodies(marks), fine: fine(n), aim: aim(facts), blame: AROUND };
}

/** @param {PreparedQuery} q @param {PriceSeries} px @param {number} i */
function fit({ n, amp, rel }, px, i) {
  let range = 0, mid = 0;
  for (let j = 4 * i, e = j + 4 * n; j < e; j += 4) {
    const h = px[j + 1] ?? 0, l = px[j + 2] ?? 0;
    range += h - l; mid += (h + l) / 2;
  }
  if (!(range > 0)) return 0;
  /** @param {number} a @param {number} b */
  const like = (a, b) => a <= b ? a / b : b / a;
  let size = 1, around = 1;
  if (amp) { if (!(mid > 0)) return 0; size = like(range / mid, amp); }
  if (rel && i > 0) {
    const from = Math.max(0, i - CTX_LEN);
    let near = 0;
    for (let k = from; k < i; k++) near += (px[4 * k + 1] ?? 0) - (px[4 * k + 2] ?? 0);
    if (!(near > 0)) return 0;
    around = like(range / n / (near / (i - from)), rel);
  }
  return amp && rel ? size ** 0.55 * around ** 0.45 : amp ? size : around;
}

/** Điểm hình của đoạn này còn giữ lại được bao nhiêu phần sau khi xét tín hiệu bối cảnh; -1 nếu lệch nhiều tới mức chắc chắn không vượt được cut.
 * most: chặn trên của điểm hình. Tốn như nhau với mẫu dài hay ngắn, còn điểm hình thì mẫu dài gấp đôi là lâu gấp đôi.
 * @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {number} [cut] @param {ContextPlace | null} [where] @param {number} [most] */
export function share({ aim: use, blame, n }, px, i, cut = -Infinity, where = null, most = 1 + 1e-9) {
  if (!use || !where) return 1;
  const all = use.length, spare = cut > 0 ? (1 - cut / most) * all / blame + 1e-9 : all, bad = misses(use, px, i + n - 1, where, spare);
  return bad > spare ? -1 : 1 - blame * bad / all;
}
/** Điểm của đoạn bắt đầu ở nến i. Chỉ chắc là đúng khi lớn hơn cut; còn lại chỉ chắc là không vượt được cut.
 * left: phần điểm giữ lại sau khi xét tín hiệu bối cảnh, nếu đã biết.
 * @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {number} [cut] @param {ContextPlace | null} [where] @param {number} [left] */
export function score(q, px, i, cut = -Infinity, where = null, left) {
  if (left === undefined && q.n > CHEAP) left = share(q, px, i, cut, where);
  if (left !== undefined && left < 0) return -Infinity;
  const s = form(q, px, i, cut / (left ?? 1) - 1e-12);
  if (!(s > 0 && s > cut)) return s;
  left ??= share(q, px, i, cut, where, s);
  return left < 0 ? -Infinity : s * left;
}

/** @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {number} cut */
function form(q, px, i, cut) {
  const { n, path, shape, geo, ban, weight } = q, m = 4 * n, base = 4 * i, x0 = px[base] ?? 0;
  let s = 0, ss = 0, d = 0, e = 0, ee = 0;
  for (let j = 0; j < m; j++) { const v = (px[base + j] ?? 0) - x0; s += v; ss += v * v; d += (path[j] ?? 0) * v; }
  const spread = ss - s * s / m;
  if (!(spread > 0) || !Number.isFinite(spread)) return -Infinity;
  for (let j = base, k = 0; k < 3 * n; j += 4, k += 3) {
    const o = px[j] ?? 0, c = px[j + 3] ?? 0, body = c - o;
    const up = (px[j + 1] ?? 0) - (body > 0 ? c : o), down = (body > 0 ? o : c) - (px[j + 2] ?? 0);
    e += (shape[k] ?? 0) * body + (shape[k + 1] ?? 0) * up + (shape[k + 2] ?? 0) * down;
    ee += body * body + up * up + down * down;
  }
  const line = d / Math.sqrt(spread), shapeScore = ee > 0 ? e / Math.sqrt(ee) : 0;
  if (!Number.isFinite(line) || !Number.isFinite(shapeScore)) return -Infinity;
  let sum = 0.5 * line + 0.5 * shapeScore;
  if (geo) {
    const o = x0, h = px[base + 1] ?? 0, l = px[base + 2] ?? 0, c = px[base + 3] ?? 0;
    const top = o > c ? o : c, bot = o > c ? c : o, r = h - l;
    if (!(r > 0) || !Number.isFinite(r)) return -Infinity;
    sum = 0.5 * sum + 0.5 - Math.min(1, (Math.abs((c - o) / r - (geo[0] ?? 0)) + Math.abs((h - top) / r - (geo[1] ?? 0)) + Math.abs((bot - l) / r - (geo[2] ?? 0))) / 2);
  }
  if (sum > 1) sum = 1;
  if (sum <= cut) return sum;
  if (q.fine) sum -= q.fine * clashes(ban, px, i, (sum - cut) / q.fine);
  return Math.min(1, weight && sum > 0 ? sum * (1 - weight + weight * fit(q, px, i)) : sum);
}

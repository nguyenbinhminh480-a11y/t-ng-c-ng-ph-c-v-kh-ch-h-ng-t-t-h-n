// Chấm điểm giống nhau giữa mẫu và đoạn nến (đường giá + dáng thân/râu - phạt lệch dáng, nhân kích thước và bối cảnh).
// @scar SCAR-SCORE-01 | Đau: điểm NaN hoặc >1 sát trần MOST | Bẫy: không kẹp biên chia 0
// @reflex Chặn NaN/Infinity và kẹp điểm trong [0,1] | Canh: tests/match.test.js
// @scar SCAR-SCORE-02 | Đau: chặn trên bối cảnh < điểm thật gây tỉa nhầm | Bẫy: giảm hệ số sai
// @reflex Đảm bảo chặn trên luôn >= điểm thật | Canh: tests/context.test.js
// @scar SCAR-SCORE-03 | Đau: mẫu 1–5 nến kịch trần 99.9% vô ích | Bẫy: bỏ 13 tín hiệu
// @reflex Giữ đủ hình dáng + 13 tín hiệu bối cảnh | Canh: tests/context.test.js
import { OHLC, assertSlice, sane } from './candles.js';
import { aim, misses } from './context.js';
import { banned, bodies, clashes, looks } from './shape.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
export const MIN_LEN = 1;
export const CTX_LEN = 14;
const SIZE_WEIGHT = [0, 0.55, 0.35, 0.2, 0.1];
const AROUND = 0.5;
const CHEAP = 8; // mẫu tới chừng này nến thì so hình rẻ hơn xét tín hiệu bối cảnh, nên so hình trước

/** @param {number} n */
export const fine = n => (n > 300 ? 0 : Math.min(0.1, 25 / n ** 1.5));

/** @param {PriceSeries | null | undefined} sample @param {PriceSeries | null} [before] @param {boolean} [real] @returns {ContextMeta | null} */
export function contextMeta(sample, before = null, real = false) {
  if (!sample) return null;
  const n = sample.length / STRIDE;
  if (!Number.isInteger(n) || n < MIN_LEN) return null;
  let range = 0;
  let mid = 0;
  for (let j = 0; j < STRIDE * n; j += STRIDE) {
    const h = sample[j + HIGH] ?? 0;
    const l = sample[j + LOW] ?? 0;
    range += h - l;
    mid += (h + l) / 2;
  }
  range /= n;
  mid /= n;
  if (!Number.isFinite(range) || !(range > 0)) return null;
  const amp = real && Number.isFinite(mid) && mid > 0 ? range / mid : 0;
  const k = Math.min(CTX_LEN, Math.floor((before?.length ?? 0) / STRIDE));
  let near = 0;
  if (before && k > 0) {
    for (let j = STRIDE * k; j; j -= STRIDE) {
      near += (before[before.length + HIGH - j] ?? 0) - (before[before.length + LOW - j] ?? 0);
    }
  }
  const rel = near > 0 && Number.isFinite(near) ? range / (near / k) : 0;
  return amp || rel ? { amp, rel } : null;
}

/** @param {number | undefined} v */
const sure = v => (v !== undefined && Number.isFinite(v) && v > 0 ? v : 0);

const FLAT_ERR = 'Mẫu phẳng hoặc không hữu hạn, không có hình dạng để so';

/** @param {PriceSeries} px @param {ContextMeta | null} [meta] @param {ContextFacts | null} [facts] @returns {PreparedQuery} */
export function prepare(px, meta = null, facts = null) {
  const m = px.length, n = m / STRIDE;
  if (!Number.isInteger(n) || n < MIN_LEN) throw Object.assign(new RangeError(`Mẫu cần ít nhất ${MIN_LEN} nến`), { userFacing: true });
  const x0 = px[OPEN] ?? 0;
  let mean = 0, ss = 0;
  for (const v of px) mean += v - x0;
  mean /= m;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { const d = (px[i] ?? 0) - x0 - mean; path[i] = d; ss += d * d; }
  const h0 = px[HIGH] ?? 0, l0 = px[LOW] ?? 0;
  if (!Number.isFinite(ss) || !(ss > 0) || (n === 1 && !(h0 > l0))) throw Object.assign(new RangeError(FLAT_ERR), { userFacing: true });
  ss = Math.sqrt(ss);
  for (let i = 0; i < m; i++) path[i] = (path[i] ?? 0) / ss;

  const shape = new Float64Array(n * 3);
  let st = 0;
  for (let k = 0; k < n; k++) {
    const b = STRIDE * k, o = px[b + OPEN] ?? 0, h = px[b + HIGH] ?? 0, l = px[b + LOW] ?? 0, c = px[b + CLOSE] ?? 0;
    const top = o > c ? o : c, bot = o > c ? c : o, body = c - o, up = h - top, down = bot - l;
    shape[3 * k] = body; shape[3 * k + 1] = up; shape[3 * k + 2] = down;
    st += body * body + up * up + down * down;
  }
  if (!Number.isFinite(st)) throw Object.assign(new RangeError(FLAT_ERR), { userFacing: true });
  const geo = n === 1 ? Array.from(shape, v => v / (h0 - l0)) : null;
  st = Math.sqrt(st) || 1;
  for (let k = 0; k < shape.length; k++) shape[k] = (shape[k] ?? 0) / st;

  const marks = looks(px, 0, n);
  const amp = sure(meta?.amp);
  const rel = sure(meta?.rel);
  return {
    n, path, shape, geo, amp, rel,
    weight: amp || rel ? (SIZE_WEIGHT[n] ?? 0) : 0,
    marks, ban: banned(marks), body: bodies(marks),
    fine: fine(n), aim: aim(facts), blame: AROUND,
  };
}

/** @param {PreparedQuery} q @param {PriceSeries} px @param {number} i */
function fit({ n, amp, rel }, px, i) {
  assertSlice(px, STRIDE * i, STRIDE * n);
  let range = 0;
  let mid = 0;
  for (let j = STRIDE * i, e = j + STRIDE * n; j < e; j += STRIDE) {
    const h = /** @type {number} */ (px[j + HIGH]);
    const l = /** @type {number} */ (px[j + LOW]);
    range += h - l;
    mid += (h + l) / 2;
  }
  if (!(range > 0)) return 0;
  /** @param {number} a @param {number} b */
  const like = (a, b) => (a <= b ? a / b : b / a);
  let size = 1;
  let around = 1;
  if (amp) {
    if (!(mid > 0)) return 0;
    size = like(range / mid, amp);
  }
  if (rel && i > 0) {
    const from = Math.max(0, i - CTX_LEN);
    assertSlice(px, STRIDE * from, STRIDE * (i - from));
    let near = 0;
    for (let k = from; k < i; k++) near += /** @type {number} */ (px[STRIDE * k + HIGH]) - /** @type {number} */ (px[STRIDE * k + LOW]);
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
  const all = use.length;
  const spare = cut > 0 ? (1 - cut / most) * all / blame + 1e-9 : all;
  const bad = misses(use, px, i + n - 1, where, spare);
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
  const { n, path, shape, geo, ban, weight } = q;
  const m = STRIDE * n;
  const base = STRIDE * i;
  assertSlice(px, base, m);
  const x0 = /** @type {number} */ (px[base]);
  let s = 0;
  let ss = 0;
  let d = 0;
  for (let j = 0; j < m; j++) {
    const v = /** @type {number} */ (px[base + j]) - x0;
    s += v;
    ss += v * v;
    d += /** @type {number} */ (path[j]) * v;
  }
  const spread = ss - s * s / m;
  if (!(spread > 0) || !Number.isFinite(spread)) return -Infinity;

  let e = 0;
  let ee = 0;
  for (let j = base, k = 0; k < 3 * n; j += STRIDE, k += 3) {
    const o = /** @type {number} */ (px[j + OPEN]);
    const c = /** @type {number} */ (px[j + CLOSE]);
    const body = c - o;
    const up = /** @type {number} */ (px[j + HIGH]) - (body > 0 ? c : o);
    const down = (body > 0 ? o : c) - /** @type {number} */ (px[j + LOW]);
    e += /** @type {number} */ (shape[k]) * body + /** @type {number} */ (shape[k + 1]) * up + /** @type {number} */ (shape[k + 2]) * down;
    ee += body * body + up * up + down * down;
  }
  const line = d / Math.sqrt(spread);
  const shapeScore = ee > 0 ? e / Math.sqrt(ee) : 0;
  if (!Number.isFinite(line) || !Number.isFinite(shapeScore)) return -Infinity;
  let sum = 0.5 * line + 0.5 * shapeScore;
  if (geo) {
    const o = x0;
    const h = /** @type {number} */ (px[base + HIGH]);
    const l = /** @type {number} */ (px[base + LOW]);
    const c = /** @type {number} */ (px[base + CLOSE]);
    const top = o > c ? o : c;
    const bot = o > c ? c : o;
    const r = h - l;
    if (!(r > 0) || !Number.isFinite(r)) return -Infinity;
    const diff = (
      Math.abs((c - o) / r - (geo[0] ?? 0))
      + Math.abs((h - top) / r - (geo[1] ?? 0))
      + Math.abs((bot - l) / r - (geo[2] ?? 0))
    ) / 2;
    sum = 0.5 * sum + 0.5 - Math.min(1, diff);
  }
  if (sum > 1) sum = 1;
  if (sum <= cut) return sum;
  if (q.fine) sum -= q.fine * clashes(ban, px, i, (sum - cut) / q.fine);
  return Math.min(1, weight && sum > 0 ? sum * (1 - weight + weight * fit(q, px, i)) : sum);
}

const FEAT_EPS = 1e-12;
const MAX_IDLE_RATIO = 0.25;
export const ENGINE_SCHEMA_VERSION = 1;
export const DEFAULT_ENGINE_ID = 'ohlc-hybrid-v1';
export const FEATURE_VECTOR_DIMS = 6;
/** @param {number} v */
const finite = v => (Number.isFinite(v) ? v : 0);

/** Vector đặc trưng 6 chiều bất biến tỷ lệ, không nhìn trước.
 * Khi truyền thêm mảng cờ `idle`, gắn tỷ lệ nến lặng `idleRatio` và cờ `tooIdle` (>25% nến lặng).
 * @param {PriceSeries} px @param {ContextMeta | null} [meta] @param {Uint8Array | readonly number[] | null} [idle] @returns {FeatureVector} */
export function extractFeatures(px, meta = null, idle = null) {
  const n = px.length / STRIDE;
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu đặc trưng cần ít nhất ${MIN_LEN} nến`);
  if (idle !== null && idle.length !== n) throw new RangeError(`Độ dài cờ nến lặng (${idle.length}) không khớp số nến (${n})`);
  const requireRealPrice = Boolean(meta && Number.isFinite(meta.amp) && meta.amp > 0);
  let sumRange = 0, sumBody = 0, sumUp = 0, sumLow = 0, sumPath = 0, lastRange = 0, idleCount = 0;
  for (let bar = 0, i = 0; bar < n; bar++, i += STRIDE) {
    const o = px[i + OPEN] ?? 0, h = px[i + HIGH] ?? 0, l = px[i + LOW] ?? 0, c = px[i + CLOSE] ?? 0;
    const top = o > c ? o : c, bot = o > c ? c : o;
    if (
      !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)
      || h < top || l > bot
      || (requireRealPrice && !sane(o, h, l, c))
    ) {
      throw new RangeError('Dữ liệu nến không hợp lệ để trích xuất đặc trưng');
    }
    if (idle && idle[bar]) idleCount++;
    const r = h - l, body = c - o;
    sumRange += r; lastRange = r; sumPath += Math.abs(body);
    if (r > FEAT_EPS) { sumBody += body / r; sumUp += (h - top) / r; sumLow += (bot - l) / r; }
  }
  const meanRange = sumRange / n, netMove = (px[px.length - 1] ?? 0) - (px[OPEN] ?? 0);
  const values = Float64Array.of(
    meanRange > FEAT_EPS ? finite(netMove / (n * meanRange)) : 0,
    finite(sumBody / n),
    finite(sumUp / n),
    finite(sumLow / n),
    sumPath > FEAT_EPS ? finite(Math.abs(netMove) / sumPath) : 0,
    meta && Number.isFinite(meta.rel) && meta.rel > 0 ? meta.rel : (meanRange > FEAT_EPS ? finite(lastRange / meanRange) : 0),
  );
  let normSq = 0;
  for (let i = 0; i < FEATURE_VECTOR_DIMS; i++) normSq += (values[i] ?? 0) ** 2;
  const idleRatio = idleCount / n;
  const tooIdle = idleCount > Math.floor(n * MAX_IDLE_RATIO);
  return Object.freeze({ schema: ENGINE_SCHEMA_VERSION, bars: n, values, normL2: Math.sqrt(normSq), idleRatio, tooIdle });
}


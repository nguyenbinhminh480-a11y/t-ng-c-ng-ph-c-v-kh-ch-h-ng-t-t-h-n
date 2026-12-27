// Chấm điểm giống nhau giữa mẫu và đoạn nến (đường giá + dáng thân/râu - phạt lệch dáng, nhân kích thước và bối cảnh).
import { OHLC } from './candles.js';
import { aim, misses } from './context.js';
import { banned, bodies, clashes, looks } from './shape.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
export const MIN_LEN = 1;
export const CTX_LEN = 14;
const SIZE_WEIGHT = [0, 0.55, 0.35, 0.2, 0.1];
const AROUND = 0.5;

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

/** @param {PriceSeries} px @param {ContextMeta | null} [meta] @param {ContextFacts | null} [facts] @returns {PreparedQuery} */
export function prepare(px, meta = null, facts = null) {
  const m = px.length;
  const n = m / STRIDE;
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu cần ít nhất ${MIN_LEN} nến`);
  const x0 = px[OPEN] ?? 0;
  let mean = 0;
  for (const v of px) mean += v - x0;
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const d = (px[i] ?? 0) - x0 - mean;
    path[i] = d;
    ss += d * d;
  }
  const h0 = px[HIGH] ?? 0;
  const l0 = px[LOW] ?? 0;
  if (!(ss > 0) || (n === 1 && !(h0 > l0))) throw new RangeError('Mẫu phẳng, không có hình dạng để so');
  ss = Math.sqrt(ss);
  for (let i = 0; i < m; i++) path[i] = (path[i] ?? 0) / ss;

  const shape = new Float64Array(n * 3);
  let st = 0;
  for (let k = 0; k < n; k++) {
    const b = STRIDE * k;
    const o = px[b + OPEN] ?? 0;
    const h = px[b + HIGH] ?? 0;
    const l = px[b + LOW] ?? 0;
    const c = px[b + CLOSE] ?? 0;
    const top = o > c ? o : c;
    const bot = o > c ? c : o;
    const body = c - o;
    const up = h - top;
    const down = bot - l;
    shape[3 * k] = body;
    shape[3 * k + 1] = up;
    shape[3 * k + 2] = down;
    st += body * body + up * up + down * down;
  }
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
  let range = 0;
  let mid = 0;
  for (let j = STRIDE * i, e = j + STRIDE * n; j < e; j += STRIDE) {
    const h = px[j + HIGH] ?? 0;
    const l = px[j + LOW] ?? 0;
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
    let near = 0;
    for (let k = from; k < i; k++) near += (px[STRIDE * k + HIGH] ?? 0) - (px[STRIDE * k + LOW] ?? 0);
    if (!(near > 0)) return 0;
    around = like(range / n / (near / (i - from)), rel);
  }
  return amp && rel ? size ** 0.55 * around ** 0.45 : amp ? size : around;
}

/** Chặn trên O(1) sau hệ số phạt bối cảnh.
 * @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {ContextPlace} where @param {number} most */
export function cap(q, px, i, where, most) {
  const { aim: use, blame, n } = q;
  if (!use || !(most > 0)) return most;
  return most * (1 - blame * misses(use, px, i + n - 1, where, use.length) / use.length);
}

/** @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {number} [cut] @param {ContextPlace | null} [where] @param {number} [most] */
export function score(q, px, i, cut = -Infinity, where = null, most = 1 + 1e-9) {
  const { aim: use, blame, n } = q;
  if (!use || !where) return form(q, px, i, cut);
  const all = use.length;
  const spare = cut > 0 ? (1 - cut / most) * all / blame + 1e-9 : all;
  const bad = misses(use, px, i + n - 1, where, spare);
  if (bad > spare) return -Infinity;
  const left = 1 - blame * bad / all;
  const s = form(q, px, i, cut / left - 1e-12);
  return s > 0 ? Math.min(1, s * left) : s;
}

/** @param {PreparedQuery} q @param {PriceSeries} px @param {number} i @param {number} cut */
function form(q, px, i, cut) {
  const { n, path, shape, geo, ban, weight } = q;
  const m = STRIDE * n;
  const base = STRIDE * i;
  const x0 = px[base] ?? 0;
  let s = 0;
  let ss = 0;
  let d = 0;
  for (let j = 0; j < m; j++) {
    const v = (px[base + j] ?? 0) - x0;
    s += v;
    ss += v * v;
    d += (path[j] ?? 0) * v;
  }
  const spread = ss - s * s / m;
  if (!(spread > 0) || !Number.isFinite(spread)) return -Infinity;

  let e = 0;
  let ee = 0;
  for (let j = base, k = 0; k < 3 * n; j += STRIDE, k += 3) {
    const o = px[j + OPEN] ?? 0;
    const c = px[j + CLOSE] ?? 0;
    const body = c - o;
    const up = (px[j + HIGH] ?? 0) - (body > 0 ? c : o);
    const down = (body > 0 ? o : c) - (px[j + LOW] ?? 0);
    e += (shape[k] ?? 0) * body + (shape[k + 1] ?? 0) * up + (shape[k + 2] ?? 0) * down;
    ee += body * body + up * up + down * down;
  }
  const line = d / Math.sqrt(spread);
  const shapeScore = ee > 0 ? e / Math.sqrt(ee) : 0;
  if (!Number.isFinite(line) || !Number.isFinite(shapeScore)) return -Infinity;
  let sum = 0.5 * line + 0.5 * shapeScore;
  if (geo) {
    const o = x0;
    const h = px[base + HIGH] ?? 0;
    const l = px[base + LOW] ?? 0;
    const c = px[base + CLOSE] ?? 0;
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

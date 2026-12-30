// Phần nhẹ dùng chung luồng chính và worker: gộp top kết quả không chồng lấn, thống kê diễn biến và metadata chấm điểm.
import { OHLC } from './candles.js';
import { SpacingFilter } from './ds.js';

const { HIGH, LOW, STRIDE } = OHLC;

export const LEFT = 1;
export const RIGHT = 2;
export const MIN_LEN = 1;
export const CTX_LEN = 14;

/** @type {Set<() => void>} */
const scratchCleaners = new Set();

/** Đăng ký hàm dọn bộ đệm nháp từ nhân quét nặng (chỉ gọi khi nhân quét thực sự được nạp).
 * @param {() => void} fn */
export function registerScratchCleaner(fn) {
  scratchCleaners.add(fn);
}

/** Giải phóng mọi bộ đệm nháp đã đăng ký (không kéo mã nhân quét FFT vào luồng chính khi chạy Worker). */
export function clearRegisteredScratchCaches() {
  for (const fn of scratchCleaners) fn();
}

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

/** @param {number} k */
const mostInt = k => (k > 0 ? Math.floor(k) : 0);
/** @param {string} [a] @param {string} [b] */
const text = (a = '', b = '') => (a < b ? -1 : a > b ? 1 : 0);
/** @param {MergeableHit} hit */
const asset = ({ store: s }) => (typeof s === 'string' ? s : s?.asset ?? '');
/** @param {MergeableHit} a @param {MergeableHit} b */
const order = (a, b) => b.score - a.score || text(asset(a), asset(b)) || text(a.tf, b.tf) || a.i - b.i;

/** Gộp kết quả không chồng lấn bằng SpacingFilter O(1) cho mỗi ứng viên.
 * @template {MergeableHit} T @param {readonly T[]} hits @param {number} n @param {number} [keep] */
export function merge(hits, n, keep = 20) {
  const limit = mostInt(keep);
  if (!limit) return [];
  const filter = new SpacingFilter(n / 2);
  /** @type {T[]} */
  const out = [];
  for (const h of hits.toSorted(order)) {
    if (!filter.accept(h.store, h.tf, h.i)) continue;
    out.push(h);
    if (out.length === limit) break;
  }
  return out;
}

/** @param {number} s */
const below = s => (s > 0 ? Math.max(0, s - Number.EPSILON * Math.max(1, s)) : 0);

/** @template {MergeableHit} [T=SearchHit] */
export class Best {
  /** @type {T[]} */ all = [];
  /** @type {T[]} */ apart = [];
  floor = 0;

  /** @param {number} n @param {number} [keep] */
  constructor(n, keep = 20) {
    this.n = n;
    this.keep = mostInt(keep);
  }

  /** @param {readonly T[]} hits */
  add(hits) {
    if (!this.keep) return;
    for (const h of hits) this.all.push(h);
    this.apart = merge([...this.apart, ...hits], this.n, 2 * this.keep);
    const tail = this.apart.at(-1);
    if (this.apart.length === 2 * this.keep && tail) this.floor = below(tail.score);
  }

  list() { return merge(this.all, this.n, this.keep); }
}

/** @param {number} close @param {PriceSeries | null | undefined} after @returns {OutcomeSummary | null} */
export function outcome(close, after) {
  if (!(Number.isFinite(close) && close > 0) || !after?.length || after.length % STRIDE) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let j = 0; j < after.length; j += STRIDE) {
    hi = Math.max(hi, /** @type {number} */ (after[j + HIGH]));
    lo = Math.min(lo, /** @type {number} */ (after[j + LOW]));
  }
  const endClose = /** @type {number} */ (after[after.length - 1]);
  const change = (endClose / close - 1) * 100;
  const high = (hi / close - 1) * 100;
  const low = (lo / close - 1) * 100;
  return Number.isFinite(change) && Number.isFinite(high) && Number.isFinite(low)
    ? { bars: after.length / STRIDE, change, high, low }
    : null;
}

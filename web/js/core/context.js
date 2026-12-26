// Bối cảnh của một đoạn nến: mười ba tín hiệu đọc ở nến cuối (tối đa LEAD nến đứng trước và các phiên 8h đã đóng, không nhìn nến sau).
import { slot, timeOf } from './frame.js';

export const LEAD = 100;
const LOOK = 14, MIN = 6e4, H8 = 480 * MIN, DAY = 1440 * MIN;
/** @type {Record<string, readonly [string, string]>} */
export const UPPER = { '1m': ['5m', '15m'], '3m': ['15m', '1h'], '5m': ['15m', '1h'], '15m': ['1h', '4h'], '30m': ['1h', '4h'], '1h': ['4h', '1d'], '2h': ['8h', '1d'], '4h': ['1d', '1w'], '6h': ['1d', '1w'], '8h': ['1d', '1w'], '12h': ['1d', '1w'], '1d': ['1w', '1M'] };
/** @type {Record<string, FrameGrid>} */
const GRIDS = { '5m': { start: 0, step: 5 * MIN }, '15m': { start: 0, step: 15 * MIN }, '1h': { start: 0, step: 60 * MIN }, '4h': { start: 0, step: 240 * MIN }, '8h': { start: 0, step: H8 }, '1d': { start: 0, step: DAY }, '1w': { start: 4 * DAY, step: 7 * DAY }, '1M': { start: 0, step: 0 } };

/** @param {ContextStand} stand @returns {ContextPlace} */
export function place({ tf, start, step, first = 0, eight = null }) {
  const grid = { start, step };
  /** @type {FrameGrid[]} */
  const ups = [];
  for (const k of UPPER[tf] ?? []) { const g = GRIDS[k]; if (g) ups.push(g); }
  return { step, eight, ups, time: i => timeOf(grid, first + i) };
}
/** @param {EightSessions} sessions @param {number} from @param {number} to */
export function nearby({ start, px }, from, to) {
  const a = Math.max(0, Math.floor((from - start) / H8) - 5);
  return { start: start + a * H8, px: px.slice(4 * a, 4 * Math.max(a, Math.ceil((to - start) / H8))) };
}

/** @param {number} a @param {number} b @param {number} d */
const near = (a, b, d) => Math.abs(a - b) <= d;
/** @param {number} a @param {number} b @param {number} k */
const times = (a, b, k) => a <= k * b && b <= k * a;
/** @param {number} a @param {number} b */
const equal = (a, b) => a === b;
/** @param {number} c @param {number} H @param {number} L */
const at = (c, H, L) => H > L ? (c - L) / (H - L) : 0.5;
/** @param {PriceSeries} px @param {number} e @param {number} H @param {number} L */
const side = (px, e, H, L) => {
  const h = px[4 * e + 1] ?? 0, l = px[4 * e + 2] ?? 0, c = px[4 * e + 3] ?? 0;
  return c > H ? 3 : c < L ? 4 : h > H && (l >= L || c - L <= H - c) ? 1 : l < L ? 2 : 0;
};
/** @param {PriceSeries} px @param {number} e @param {number} n */
function span(px, e, n) { let s = 0; for (let j = 4 * (e - n); j < 4 * e; j += 4) s += (px[j + 1] ?? 0) - (px[j + 2] ?? 0); return s; }

/** @param {UpperSignalValue} a @param {number} k @param {number} m */
const level = (a, k, m) => Math.abs(a.k * m - k * a.m) * 6 <= a.m * m;
/** @param {number} n @returns {ContextSignal<UpperSignalValue>} */
const upper = n => ({
  at(px, e, { ups, step, time }, want) {
    const up = ups[n];
    if (!up) return null;
    const t = time(e), s = slot(up, t), open = timeOf(up, s), k = (t - open) / step + 1, m = (timeOf(up, s + 1) - open) / step;
    if (k > e + 1 || (want && !level(want, k, m))) return null;
    let H = -Infinity, L = Infinity;
    for (let j = 4 * (e - k + 1); j <= 4 * e; j += 4) {
      const hi = px[j + 1] ?? 0, lo = px[j + 2] ?? 0;
      if (hi > H) H = hi;
      if (lo < L) L = lo;
    }
    const c = px[4 * e + 3] ?? 0;
    return { k, m, dir: Math.sign(c - (px[4 * (e - k + 1)] ?? 0)), at: at(c, H, L) };
  },
  same: (a, b) => level(a, b.k, b.m) && a.dir === b.dir && near(a.at, b.at, 0.25),
});
/** @param {number} n @param {number} most @returns {ContextSignal<number>} */
const last = (n, most) => ({
  at(px, e, { eight, step, time }) {
    if (!eight || !step || step > most || eight.start % H8 !== 0) return null;
    const j = (Math.floor(time(e) / (n * H8)) - 1) * n - eight.start / H8;
    if (!Number.isInteger(j) || j < 0 || 4 * (j + n) > eight.px.length) return null;
    let H = -Infinity, L = Infinity;
    for (let k = 4 * j; k < 4 * (j + n); k += 4) {
      const hi = eight.px[k + 1] ?? 0, lo = eight.px[k + 2] ?? 0;
      if (hi > H) H = hi;
      if (lo < L) L = lo;
    }
    return side(px, e, H, L);
  }, same: equal,
});

/** @template {SignalValue} T @param {ContextSignal<T>} sig */
const boxed = sig => /** @type {ContextSignal<SignalValue>} */ (/** @type {unknown} */ (sig));

/** @type {Record<string, ContextSignal<SignalValue>>} */
const SIGNALS = {
  hour: boxed({ at: (_px, e, { step, time }) => { if (!step || step > 240 * MIN) return null; const t = time(e); return Number.isFinite(t) ? (((t + step) % DAY) + DAY) % DAY / MIN : null; }, same: (/** @type {number} */ a, /** @type {number} */ b) => { const d = Math.abs(a - b); return Math.min(d, 1440 - d) <= 120; } }),
  streak: boxed({
    at(px, e) {
      /** @param {number} i */
      const way = i => Math.sign((px[4 * i + 3] ?? 0) - (px[4 * i] ?? 0)), d = way(e); let k = 1;
      while (d && k < 4 && e >= k && way(e - k) === d) k++;
      return d * k;
    }, same: equal,
  }),
  ibs: boxed({
    at(px, e) {
      const o = px[4 * e] ?? 0, h = px[4 * e + 1] ?? 0, l = px[4 * e + 2] ?? 0, c = px[4 * e + 3] ?? 0, r = h - l;
      return r > 0 ? { at: (c - l) / r, up: (h - Math.max(o, c)) / r, low: (Math.min(o, c) - l) / r } : { at: 0.5, up: 0, low: 0 };
    }, same: (/** @type {IbsSignalValue} */ a, /** @type {IbsSignalValue} */ b) => near(a.at, b.at, 0.15) && near(a.up, b.up, 0.15) && near(a.low, b.low, 0.15),
  }),
  fvg: boxed({ at: (px, e) => e < 2 ? null : (px[4 * e + 2] ?? 0) > (px[4 * e - 7] ?? 0) ? 1 : (px[4 * e + 1] ?? 0) < (px[4 * e - 6] ?? 0) ? -1 : 0, same: equal }),
  session: boxed(last(1, 240 * MIN)), day: boxed(last(3, DAY - 1)),
  atr: boxed({ at(px, e) { const s = e < LOOK ? 0 : span(px, e, LOOK); return s ? ((px[4 * e + 1] ?? 0) - (px[4 * e + 2] ?? 0)) * LOOK / s : null; }, same: (/** @type {number} */ a, /** @type {number} */ b) => times(a, b, 1.3) }),
  sweep: boxed({
    at(px, e) {
      if (e < LOOK) return null;
      let H = -Infinity, L = Infinity;
      for (let j = 4 * (e - LOOK); j < 4 * e; j += 4) {
        const hi = px[j + 1] ?? 0, lo = px[j + 2] ?? 0;
        if (hi > H) H = hi;
        if (lo < L) L = lo;
      }
      return { side: side(px, e, H, L), at: at(px[4 * e + 3] ?? 0, H, L) };
    }, same: (/** @type {SweepSignalValue} */ a, /** @type {SweepSignalValue} */ b) => a.side === b.side && (a.side > 0 || near(a.at, b.at, 0.2)),
  }),
  er: boxed({
    at(px, e) {
      if (e < LOOK) return null;
      let s = 0; for (let j = 4 * (e - LOOK) + 3; j < 4 * e; j += 4) s += Math.abs((px[j + 4] ?? 0) - (px[j] ?? 0));
      return s ? ((px[4 * e + 3] ?? 0) - (px[4 * (e - LOOK) + 3] ?? 0)) / s : 0;
    }, same: (/** @type {number} */ a, /** @type {number} */ b) => near(a, b, 0.15),
  }),
  up1: boxed(upper(0)), up2: boxed(upper(1)),
  round: boxed({
    at(px, e) {
      const s = e < LOOK ? 0 : span(px, e, LOOK); if (!s) return null;
      let wide = 1; while (wide * LOOK < 5 * s) wide *= String(wide)[0] === '1' ? 5 : 2;
      const c = px[4 * e + 3] ?? 0, mark = Math.floor(c / wide + 0.5) * wide, under = c < mark ? 1 : 0;
      return (px[4 * e + 2] ?? 0) <= mark && mark <= (px[4 * e + 1] ?? 0) ? 1 + under : Math.abs(c - mark) * LOOK <= s ? 3 + under : 0;
    }, same: equal,
  }),
  pace: boxed({ at(px, e) { const s = e < LEAD ? 0 : span(px, e, LEAD); return s ? span(px, e, LOOK) * LEAD / (s * LOOK) : null; }, same: (/** @type {number} */ a, /** @type {number} */ b) => times(a, b, 1.25) }),
};
export const NAMES = Object.keys(SIGNALS);

/** @param {PriceSeries} px @param {number} e @param {ContextPlace} where @returns {ContextFacts} */
export const read = (px, e, where) => Object.fromEntries(NAMES.map(k => [k, /** @type {ContextSignal<SignalValue>} */ (SIGNALS[k]).at(px, e, where)]));
/** @param {ContextFacts | null | undefined} facts */
export function aim(facts) {
  /** @type {ContextAimItem[]} */
  const use = [];
  if (facts) for (const name of NAMES) {
    const want = facts[name], signal = SIGNALS[name];
    if (want != null && signal) use.push({ name, want, signal });
  }
  return use.length ? use : null;
}
/** @param {ContextAimItem} item @param {PriceSeries} px @param {number} e @param {ContextPlace} where */
const off = ({ want, signal }, px, e, where) => { const got = signal.at(px, e, where, want); return got === null || !signal.same(want, got); };
/** @param {readonly ContextAimItem[]} use @param {PriceSeries} px @param {number} e @param {ContextPlace} where @param {number} most */
export function misses(use, px, e, where, most) {
  let bad = 0;
  for (let k = 0; k < use.length; k++) if (off(/** @type {ContextAimItem} */ (use[k]), px, e, where) && ++bad > most) break;
  return bad;
}
/** @param {readonly ContextAimItem[]} use @param {PriceSeries} px @param {number} e @param {ContextPlace} where */
export const differ = (use, px, e, where) => use.filter(x => off(x, px, e, where)).map(x => x.name);

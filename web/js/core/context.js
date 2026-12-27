// 13 tín hiệu bối cảnh đọc ở nến cuối (tối đa LEAD nến trước và phiên 8h đã đóng, không nhìn nến sau).
import { OHLC } from './candles.js';
import { slot, timeOf } from './frame.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;

export const LEAD = 100;
const LOOK = 14;
const MIN = 6e4;
const H8 = 480 * MIN;
const DAY = 1440 * MIN;

export const BreakoutSide = Object.freeze({
  INSIDE: 0,
  SWEEP_HIGH: 1,
  SWEEP_LOW: 2,
  CLOSE_ABOVE: 3,
  CLOSE_BELOW: 4,
});

export const FvgDirection = Object.freeze({ BEARISH: -1, NONE: 0, BULLISH: 1 });

export const RoundProximity = Object.freeze({
  FAR: 0,
  TOUCH_ABOVE: 1,
  TOUCH_BELOW: 2,
  NEAR_ABOVE: 3,
  NEAR_BELOW: 4,
});

/** @type {Record<string, readonly [string, string]>} */
export const UPPER = {
  '1m': ['5m', '15m'], '3m': ['15m', '1h'], '5m': ['15m', '1h'],
  '15m': ['1h', '4h'], '30m': ['1h', '4h'], '1h': ['4h', '1d'],
  '2h': ['8h', '1d'], '4h': ['1d', '1w'], '6h': ['1d', '1w'],
  '8h': ['1d', '1w'], '12h': ['1d', '1w'], '1d': ['1w', '1M'],
};

/** @type {Record<string, FrameGrid>} */
const GRIDS = {
  '5m': { start: 0, step: 5 * MIN }, '15m': { start: 0, step: 15 * MIN },
  '1h': { start: 0, step: 60 * MIN }, '4h': { start: 0, step: 240 * MIN },
  '8h': { start: 0, step: H8 }, '1d': { start: 0, step: DAY },
  '1w': { start: 4 * DAY, step: 7 * DAY }, '1M': { start: 0, step: 0 },
};

/** @param {ContextStand} stand @returns {ContextPlace} */
export function place({ tf, start, step, first = 0, eight = null }) {
  const grid = { start, step };
  /** @type {FrameGrid[]} */
  const ups = [];
  for (const k of UPPER[tf] ?? []) {
    const g = GRIDS[k];
    if (g) ups.push(g);
  }
  return { step, eight, ups, time: i => timeOf(grid, first + i) };
}

/** @param {EightSessions} sessions @param {number} from @param {number} to */
export function nearby({ start, px }, from, to) {
  const a = Math.max(0, Math.floor((from - start) / H8) - 5);
  return {
    start: start + a * H8,
    px: px.slice(STRIDE * a, STRIDE * Math.max(a, Math.ceil((to - start) / H8))),
  };
}

/** @param {number} a @param {number} b @param {number} d */
const near = (a, b, d) => Math.abs(a - b) <= d;
/** @param {number} a @param {number} b @param {number} k */
const times = (a, b, k) => a <= k * b && b <= k * a;
/** @param {number} a @param {number} b */
const equal = (a, b) => a === b;
/** @param {number} c @param {number} H @param {number} L */
const posIn = (c, H, L) => (H > L ? (c - L) / (H - L) : 0.5);

/** @param {PriceSeries} px @param {number} e @param {number} H @param {number} L */
function sideOf(px, e, H, L) {
  const base = STRIDE * e;
  const h = px[base + HIGH] ?? 0;
  const l = px[base + LOW] ?? 0;
  const c = px[base + CLOSE] ?? 0;
  if (c > H) return BreakoutSide.CLOSE_ABOVE;
  if (c < L) return BreakoutSide.CLOSE_BELOW;
  if (h > H && (l >= L || c - L <= H - c)) return BreakoutSide.SWEEP_HIGH;
  if (l < L) return BreakoutSide.SWEEP_LOW;
  return BreakoutSide.INSIDE;
}

/** @param {PriceSeries} px @param {number} e @param {number} n */
function sumRange(px, e, n) {
  let s = 0;
  for (let j = STRIDE * (e - n), end = STRIDE * e; j < end; j += STRIDE) {
    s += (px[j + HIGH] ?? 0) - (px[j + LOW] ?? 0);
  }
  return s;
}

/** @param {UpperSignalValue} a @param {number} k @param {number} m */
const sameStage = (a, k, m) => Math.abs(a.k * m - k * a.m) * 6 <= a.m * m;

/** @param {number} n @returns {ContextSignal<UpperSignalValue>} */
function upper(n) {
  return {
    at(px, e, { ups, step, time }, want) {
      const up = ups[n];
      if (!up) return null;
      const t = time(e);
      const s = slot(up, t);
      const open = timeOf(up, s);
      const k = (t - open) / step + 1;
      const m = (timeOf(up, s + 1) - open) / step;
      if (k > e + 1 || (want && !sameStage(want, k, m))) return null;
      let H = -Infinity;
      let L = Infinity;
      for (let j = STRIDE * (e - k + 1), end = STRIDE * e; j <= end; j += STRIDE) {
        const hi = px[j + HIGH] ?? 0;
        const lo = px[j + LOW] ?? 0;
        if (hi > H) H = hi;
        if (lo < L) L = lo;
      }
      const c = px[STRIDE * e + CLOSE] ?? 0;
      const o = px[STRIDE * (e - k + 1) + OPEN] ?? 0;
      return { k, m, dir: Math.sign(c - o), at: posIn(c, H, L) };
    },
    same: (a, b) => sameStage(a, b.k, b.m) && a.dir === b.dir && near(a.at, b.at, 0.25),
  };
}

/** @param {number} n @param {number} most @returns {ContextSignal<number>} */
function priorSessions(n, most) {
  return {
    at(px, e, { eight, step, time }) {
      if (!eight || !step || step > most || eight.start % H8 !== 0) return null;
      const idx = (Math.floor(time(e) / (n * H8)) - 1) * n - eight.start / H8;
      if (!Number.isInteger(idx) || idx < 0 || STRIDE * (idx + n) > eight.px.length) return null;
      let H = -Infinity;
      let L = Infinity;
      for (let k = STRIDE * idx, end = STRIDE * (idx + n); k < end; k += STRIDE) {
        const hi = eight.px[k + HIGH] ?? 0;
        const lo = eight.px[k + LOW] ?? 0;
        if (hi > H) H = hi;
        if (lo < L) L = lo;
      }
      return sideOf(px, e, H, L);
    },
    same: equal,
  };
}

/** @template {SignalValue} T @param {ContextSignal<T>} sig */
const boxed = sig => /** @type {ContextSignal<SignalValue>} */ (/** @type {unknown} */ (sig));

/** @type {Record<string, ContextSignal<SignalValue>>} */
const SIGNALS = {
  hour: boxed({
    at(_px, e, { step, time }) {
      if (!step || step > 240 * MIN) return null;
      const t = time(e);
      return Number.isFinite(t) ? (((t + step) % DAY) + DAY) % DAY / MIN : null;
    },
    same: (/** @type {number} */ a, /** @type {number} */ b) => {
      const d = Math.abs(a - b);
      return Math.min(d, 1440 - d) <= 120;
    },
  }),
  streak: boxed({
    at(px, e) {
      /** @param {number} i */
      const way = i => Math.sign((px[STRIDE * i + CLOSE] ?? 0) - (px[STRIDE * i + OPEN] ?? 0));
      const d = way(e);
      if (!d) return 0;
      let k = 1;
      while (k < 4 && e >= k && way(e - k) === d) k++;
      return d * k;
    },
    same: equal,
  }),
  ibs: boxed({
    at(px, e) {
      const b = STRIDE * e;
      const o = px[b + OPEN] ?? 0;
      const h = px[b + HIGH] ?? 0;
      const l = px[b + LOW] ?? 0;
      const c = px[b + CLOSE] ?? 0;
      const r = h - l;
      if (!(r > 0)) return { at: 0.5, up: 0, low: 0 };
      return { at: (c - l) / r, up: (h - Math.max(o, c)) / r, low: (Math.min(o, c) - l) / r };
    },
    same: (/** @type {IbsSignalValue} */ a, /** @type {IbsSignalValue} */ b) => (
      near(a.at, b.at, 0.15) && near(a.up, b.up, 0.15) && near(a.low, b.low, 0.15)
    ),
  }),
  fvg: boxed({
    at(px, e) {
      if (e < 2) return null;
      const cur = STRIDE * e;
      const prev2 = STRIDE * (e - 2);
      if ((px[cur + LOW] ?? 0) > (px[prev2 + HIGH] ?? 0)) return FvgDirection.BULLISH;
      if ((px[cur + HIGH] ?? 0) < (px[prev2 + LOW] ?? 0)) return FvgDirection.BEARISH;
      return FvgDirection.NONE;
    },
    same: equal,
  }),
  session: boxed(priorSessions(1, 240 * MIN)),
  day: boxed(priorSessions(3, DAY - 1)),
  atr: boxed({
    at(px, e) {
      const s = e < LOOK ? 0 : sumRange(px, e, LOOK);
      if (!s) return null;
      const b = STRIDE * e;
      return ((px[b + HIGH] ?? 0) - (px[b + LOW] ?? 0)) * LOOK / s;
    },
    same: (/** @type {number} */ a, /** @type {number} */ b) => times(a, b, 1.3),
  }),
  sweep: boxed({
    at(px, e) {
      if (e < LOOK) return null;
      let H = -Infinity;
      let L = Infinity;
      for (let j = STRIDE * (e - LOOK), end = STRIDE * e; j < end; j += STRIDE) {
        const hi = px[j + HIGH] ?? 0;
        const lo = px[j + LOW] ?? 0;
        if (hi > H) H = hi;
        if (lo < L) L = lo;
      }
      return { side: sideOf(px, e, H, L), at: posIn(px[STRIDE * e + CLOSE] ?? 0, H, L) };
    },
    same: (/** @type {SweepSignalValue} */ a, /** @type {SweepSignalValue} */ b) => (
      a.side === b.side && (a.side > BreakoutSide.INSIDE || near(a.at, b.at, 0.2))
    ),
  }),
  er: boxed({
    at(px, e) {
      if (e < LOOK) return null;
      let s = 0;
      for (let j = STRIDE * (e - LOOK) + CLOSE, end = STRIDE * e; j < end; j += STRIDE) {
        s += Math.abs((px[j + STRIDE] ?? 0) - (px[j] ?? 0));
      }
      return s ? ((px[STRIDE * e + CLOSE] ?? 0) - (px[STRIDE * (e - LOOK) + CLOSE] ?? 0)) / s : 0;
    },
    same: (/** @type {number} */ a, /** @type {number} */ b) => near(a, b, 0.15),
  }),
  up1: boxed(upper(0)),
  up2: boxed(upper(1)),
  round: boxed({
    at(px, e) {
      const s = e < LOOK ? 0 : sumRange(px, e, LOOK);
      if (!s) return null;
      let wide = 1;
      while (wide * LOOK < 5 * s) wide *= String(wide)[0] === '1' ? 5 : 2;
      const b = STRIDE * e;
      const c = px[b + CLOSE] ?? 0;
      const mark = Math.floor(c / wide + 0.5) * wide;
      if ((px[b + LOW] ?? 0) <= mark && mark <= (px[b + HIGH] ?? 0)) {
        return c < mark ? RoundProximity.TOUCH_BELOW : RoundProximity.TOUCH_ABOVE;
      }
      if (Math.abs(c - mark) * LOOK <= s) {
        return c < mark ? RoundProximity.NEAR_BELOW : RoundProximity.NEAR_ABOVE;
      }
      return RoundProximity.FAR;
    },
    same: equal,
  }),
  pace: boxed({
    at(px, e) {
      const s = e < LEAD ? 0 : sumRange(px, e, LEAD);
      return s ? sumRange(px, e, LOOK) * LEAD / (s * LOOK) : null;
    },
    same: (/** @type {number} */ a, /** @type {number} */ b) => times(a, b, 1.25),
  }),
};

export const NAMES = Object.keys(SIGNALS);

/** @param {PriceSeries} px @param {number} e @param {ContextPlace} where @returns {ContextFacts} */
export const read = (px, e, where) => (
  Object.fromEntries(NAMES.map(k => [k, /** @type {ContextSignal<SignalValue>} */ (SIGNALS[k]).at(px, e, where)]))
);

/** @param {ContextFacts | null | undefined} facts */
export function aim(facts) {
  /** @type {ContextAimItem[]} */
  const use = [];
  if (facts) {
    for (const name of NAMES) {
      const want = facts[name];
      const signal = SIGNALS[name];
      if (want !== null && want !== undefined && signal) use.push({ name, want, signal });
    }
  }
  return use.length ? use : null;
}

/** @param {ContextAimItem} item @param {PriceSeries} px @param {number} e @param {ContextPlace} where */
const off = ({ want, signal }, px, e, where) => {
  const got = signal.at(px, e, where, want);
  return got === null || !signal.same(want, got);
};

/** @param {readonly ContextAimItem[]} use @param {PriceSeries} px @param {number} e @param {ContextPlace} where @param {number} most */
export function misses(use, px, e, where, most) {
  let bad = 0;
  for (let k = 0; k < use.length; k++) {
    if (off(/** @type {ContextAimItem} */ (use[k]), px, e, where) && ++bad > most) break;
  }
  return bad;
}

/** @param {readonly ContextAimItem[]} use @param {PriceSeries} px @param {number} e @param {ContextPlace} where */
export const differ = (use, px, e, where) => use.filter(x => off(x, px, e, where)).map(x => x.name);

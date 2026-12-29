// Dáng của từng cây nến trong một đoạn: thân đặc, doji, nhấn chìm, nằm trong, búa, sao băng.
// Mọi phép so dùng phép nhân nguyên (không làm tròn) theo biên độ trung bình của chính đoạn đó.
import { OHLC, assertSlice } from './candles.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
export const TINY = 1;
export const BIG = 2;
export const UP = 4;
export const DOWN = 8;
export const SOLID = 16;
export const ENGULF = 32;
export const INSIDE = 64;
export const HAMMER = 128;
export const STAR = 256;

const SINGLE_FLAG_SHAPES = TINY | BIG | ENGULF | INSIDE | HAMMER | STAR;

/** Các cặp dáng đối nghịch nhau. @type {readonly (readonly [number, number])[]} */
const OPPOSITE_SHAPES = [
  [TINY, BIG],
  [ENGULF, INSIDE],
  [HAMMER, STAR],
  [SOLID | UP, SOLID | DOWN],
];

/** Đọc mặt nạ dáng của cây nến tại offset j trong mảng px.
 * @param {PriceSeries} px @param {number} j @param {number} len @param {number} rangeSum
 * @param {boolean} isFirst @param {number} [mask] @returns {number} */
function lookCandle(px, j, len, rangeSum, isFirst, mask = ~0) {
  if (!rangeSum) return 0;
  const o = /** @type {number} */ (px[j + OPEN]);
  const h = /** @type {number} */ (px[j + HIGH]);
  const l = /** @type {number} */ (px[j + LOW]);
  const c = /** @type {number} */ (px[j + CLOSE]);
  const top = o > c ? o : c;
  const bot = o > c ? c : o;
  const scaledBody = len * (top - bot);

  let flags = c > o ? UP : c < o ? DOWN : 0;
  if (10 * scaledBody <= rangeSum) flags |= TINY;
  if (5 * scaledBody >= 3 * rangeSum) {
    flags |= SOLID;
    if (5 * scaledBody >= 4 * rangeSum) flags |= BIG;
  }
  if (mask & (HAMMER | STAR)) {
    const upWick = len * (h - top);
    const lowWick = len * (bot - l);
    if (5 * lowWick >= 3 * rangeSum && 5 * upWick <= rangeSum) flags |= HAMMER;
    if (5 * upWick >= 3 * rangeSum && 5 * lowWick <= rangeSum) flags |= STAR;
  }
  if (isFirst || !(mask & (ENGULF | INSIDE))) return flags;

  const prev = j - STRIDE;
  const po = /** @type {number} */ (px[prev + OPEN]);
  const ph = /** @type {number} */ (px[prev + HIGH]);
  const pl = /** @type {number} */ (px[prev + LOW]);
  const pc = /** @type {number} */ (px[prev + CLOSE]);
  const prevTop = po > pc ? po : pc;
  const prevBot = po > pc ? pc : po;
  const prevBody = len * (prevTop - prevBot);
  const oppositeDir = c > o ? pc < po : c < o && pc > po;
  const isEngulf = (
    oppositeDir
    && 4 * prevBody >= rangeSum
    && 5 * scaledBody >= 6 * prevBody
    && 10 * len * (prevTop - top) <= rangeSum
    && 10 * len * (bot - prevBot) <= rangeSum
  );
  const isInside = h <= ph && l >= pl;
  if (isEngulf !== isInside) {
    if (isEngulf) flags |= ENGULF;
    else if (5 * len * (ph - pl) >= 3 * rangeSum) flags |= INSIDE;
  }
  return flags;
}

/** Tổng biên độ (cao - thấp) của n nến tính từ chỉ số i.
 * @param {PriceSeries} px @param {number} i @param {number} n @returns {number} */
function sumRanges(px, i, n) {
  assertSlice(px, STRIDE * i, STRIDE * n);
  let total = 0;
  for (let j = STRIDE * i, end = j + STRIDE * n; j < end; j += STRIDE) {
    total += /** @type {number} */ (px[j + HIGH]) - /** @type {number} */ (px[j + LOW]);
  }
  return total;
}

/** Dáng của n nến từ vị trí i.
 * @param {PriceSeries} px @param {number} i @param {number} n @returns {Uint16Array} */
export function looks(px, i, n) {
  const total = sumRanges(px, i, n);
  return Uint16Array.from({ length: n }, (_, k) => lookCandle(px, STRIDE * (i + k), n, total, !k));
}

/** Kiểm tra hai mặt nạ dáng có đối nghịch nhau không.
 * @param {number} a @param {number} b @returns {boolean} */
export const against = (a, b) => (
  OPPOSITE_SHAPES.some(([x, y]) => ((a & x) === x && (b & y) === y) || ((a & y) === y && (b & x) === x))
);

/** Vị trí những cây nến khác dáng đối nghịch giữa hai đoạn cùng độ dài n.
 * @param {PriceSeries} a @param {PriceSeries} b @param {number} n @returns {number[]} */
export function unlike(a, b, n) {
  const x = looks(a, 0, n);
  const y = looks(b, 0, n);
  return [...x.keys()].filter(k => against(/** @type {number} */ (x[k]), /** @type {number} */ (y[k])));
}

/** Với mỗi nến của mẫu, gộp mặt nạ các dáng đối nghịch với nó.
 * @param {Uint16Array} marks @returns {Uint16Array} */
export const banned = marks => Uint16Array.from(
  marks,
  f => OPPOSITE_SHAPES.reduce((acc, [x, y]) => acc | ((f & x) === x ? y : 0) | ((f & y) === y ? x : 0), 0),
);

/** Luật ràng buộc riêng cho phần thân nến (để sàng nhanh trong FFT/WASM).
 * @param {Uint16Array} marks @returns {BodyRules} */
export function bodies(marks) {
  /** @param {number} f */
  const priority = f => (f & BIG ? 0 : f & SOLID ? 1 : 2);
  const at = Int32Array.from(
    [...marks.keys()]
      .filter(k => (/** @type {number} */ (marks[k])) & (TINY | SOLID))
      .sort((a, b) => priority(/** @type {number} */ (marks[a])) - priority(/** @type {number} */ (marks[b]))),
  );
  /** @param {(f: number) => number} pick */
  const mapRule = pick => Float64Array.from(at, k => pick(/** @type {number} */ (marks[k])));
  return {
    at,
    low: mapRule(f => (f & TINY ? -0.8 : f & UP ? -0.6 : -Infinity)),
    high: mapRule(f => (f & TINY ? 0.8 : f & DOWN ? 0.6 : Infinity)),
    bare: mapRule(f => (f & BIG ? 0.1 : -1)),
  };
}

/** Đếm số nến trái dáng trong đoạn n nến từ i, dừng sớm khi chạm ngưỡng enough.
 * @param {Uint16Array} ban @param {PriceSeries} px @param {number} i @param {number} [enough] @returns {number} */
export function clashes(ban, px, i, enough = Infinity) {
  const n = ban.length;
  const total = sumRanges(px, i, n);
  let bad = 0;
  for (let k = 0; k < n && bad < enough; k++) {
    const forbid = /** @type {number} */ (ban[k]);
    if (!forbid) continue;
    const hit = lookCandle(px, STRIDE * (i + k), n, total, !k, forbid) & forbid;
    if ((hit & SINGLE_FLAG_SHAPES) || ((hit & SOLID) && (hit & (UP | DOWN)))) bad++;
  }
  return bad;
}

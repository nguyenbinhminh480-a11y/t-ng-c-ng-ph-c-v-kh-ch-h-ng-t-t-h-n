// Chuỗi 960 nến có màu để chấm: lấy từ nến đã đóng, nối thử một nến tăng hoặc giảm, và bóc sẵn những thứ các bài cùng cần.
import { OHLC } from '../candles.js';
import { at, sum } from './num.js';
import { BIT_SPAN } from './span.js';

const { OPEN, HIGH, LOW, CLOSE } = OHLC;
const RECENT = 14; // nến nối thử lấy thân, râu, khối lượng trung bình của chừng này nến cuối, như tệp HTML
const KEYS = /** @type {const} */ (['t', 'o', 'h', 'l', 'c', 'v']);

/** 960 nến có màu mới nhất trong các nến đã đóng. Nến đứng giá không tăng cũng không giảm nên bị bỏ, không tính bừa là 1.
 * @param {readonly BitCandle[]} rows @returns {BitSeries} */
export function bitSeries(rows) {
  const kept = rows.filter(r => r.closed && r.px[OPEN] !== r.px[CLOSE]).slice(-BIT_SPAN);
  if (kept.length < BIT_SPAN) throw new RangeError(`Cần ${BIT_SPAN} nến có màu, mới có ${kept.length}`);
  /** @param {(r: BitCandle) => number | undefined} f */
  const column = f => Float64Array.from(kept, r => f(r) ?? Number.NaN);
  const v = column(r => r.vol);
  if (v.some(Number.isNaN)) throw new RangeError('Nến thiếu khối lượng');
  return { t: column(r => r.t), o: column(r => r.px[OPEN]), h: column(r => r.px[HIGH]), l: column(r => r.px[LOW]), c: column(r => r.px[CLOSE]), v };
}

/** Chuỗi nếu nến mở lúc t đóng cửa tăng (1) hoặc giảm (0): bỏ nến cũ nhất, thêm một nến cỡ trung bình. @param {BitSeries} s @param {number} t @param {number} bit @returns {BitSeries} */
export function withNext(s, t, bit) {
  let body = 0, wick = 0, v = 0;
  for (let i = BIT_SPAN - RECENT; i < BIT_SPAN; i++) { const b = Math.abs(at(s.c, i) - at(s.o, i)); body += b / RECENT; wick += (at(s.h, i) - at(s.l, i) - b) / RECENT; v += at(s.v, i) / RECENT; }
  const o = at(s.c, BIT_SPAN - 1), c = o + (bit ? body : -body), shade = Math.max(body / 4, wick / 2);
  const next = { t, o, h: Math.max(o, c) + shade, l: Math.min(o, c) - shade, c, v }, out = { ...s };
  for (const k of KEYS) { const a = new Float64Array(BIT_SPAN); a.set(s[k].subarray(1)); a[BIT_SPAN - 1] = next[k]; out[k] = a; }
  return out;
}

/** @param {BitSeries} s @returns {BitView} */
export function look(s) {
  const n = BIT_SPAN;
  if (KEYS.some(k => s[k].length !== n)) throw new RangeError(`Chuỗi phải dài đúng ${n} nến`);
  const x = Uint8Array.from(s.c, (c, i) => (c > at(s.o, i) ? 1 : 0)), z = Float64Array.from(x, b => 2 * b - 1), rate = sum(x) / n;
  const r = s.c.map((c, i) => Math.log(c / at(s.o, i)));
  let step = Infinity;
  for (let i = 1; i < n; i++) step = Math.min(step, at(s.t, i) - at(s.t, i - 1));
  return { ...s, n, step, x, z, rate, r, d: z.map((a, i) => (i ? a * at(z, i - 1) : 0)), m: Float64Array.from(x, b => b - rate), size: r.map(Math.abs) };
}

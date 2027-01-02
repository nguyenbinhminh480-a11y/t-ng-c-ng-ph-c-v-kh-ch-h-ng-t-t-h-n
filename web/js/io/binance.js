// Nến từ API công khai của Binance: dùng chung cho kho nến và phần nến trực tiếp. Thứ gì sàn trả về cũng được kiểm trước khi dùng.
import { Clock } from './clock.js';
import { say } from './tabs.js';
import { ErrorCode, UserError, codedError, sane } from '../core/candles.js';

export const API = 'https://data-api.binance.vision/api/v3/';
export const PAGE = 1000;
const SLOW = 8000;
const REST = 60000;
const MAX_REST = 300_000;
const SETTLE = 1000;
// Nến vừa đóng còn được sàn sửa thêm: đo ngày 28/12/2026 thì giá đổi muộn nhất ở giây thứ 5,8 sau giờ đóng. Lấy sau mốc này thì là số chốt; tools/build.py cũng chờ từng ấy.
export const FINAL_MS = 60_000;
const FIELDS = 7;
const DIGITS = 12;

let until = -Infinity;
export const resting = () => Math.max(0, until - performance.now());
/** @param {unknown} e */
export const slowed = e => {
  const s = typeof e === 'object' && e !== null && 'status' in e ? /** @type {{ status?: unknown }} */ (e).status : undefined;
  return s === 418 || s === 429;
};
/** @param {Response} res */
const retryAfterMs = res => {
  const raw = res.headers?.get('retry-after')?.trim();
  if (!raw) return REST;
  if (/^\d+$/.test(raw)) return Math.min(MAX_REST, Math.max(REST, Number(raw) * 1000));
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.min(MAX_REST, Math.max(REST, at - Date.now())) : REST;
};
/** @param {number} ms */
export function rest(ms) { if (Number.isFinite(ms) && ms > 0) until = Math.max(until, performance.now() + Math.min(ms, MAX_REST)); }
/** @param {number} [ms] */
export function slowDown(ms = REST) {
  const wait = Number.isFinite(ms) ? Math.min(MAX_REST, Math.max(REST, ms)) : REST;
  if (resting() < wait) {
    rest(wait);
    say('rest', wait);
  }
}

/** @param {number} status @returns {CodedError} */
const refuse = status => new UserError(`Binance trả lời ${status}`, { status });
/** @param {string} path @returns {Promise<unknown>} */
async function get(path) {
  if (resting()) throw refuse(429);
  const res = await fetch(API + path, { signal: AbortSignal.timeout(SLOW), redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (slowed(res)) slowDown(retryAfterMs(res));
  if (!res.ok) throw refuse(res.status);
  try {
    return await res.json();
  } catch (cause) {
    throw new UserError('Phản hồi từ Binance không đọc được', { cause });
  }
}
/** @param {string} what @returns {CodedError} */
const wrong = what => codedError(`${what} không hợp lệ`, ErrorCode.ODD);

/** @param {unknown} data @returns {number} */
export function parseServerTime(data) {
  const t = typeof data === 'object' && data !== null && 'serverTime' in data ? /** @type {{ serverTime?: unknown }} */ (data).serverTime : undefined;
  if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0) throw wrong('Giờ máy chủ Binance');
  return t;
}
const clock = new Clock(async () => parseServerTime(await get('time')));
export const now = () => clock.now();
export const sync = () => clock.sync();
export const skew = () => (clock.off === null ? null : { off: clock.off, err: clock.err });

const DEC = /^\d+(?:\.\d+)?$/, BAD = Number.NaN;
/** @param {unknown} raw */
const number = raw => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : BAD;
  if (typeof raw !== 'string') return BAD;
  return DEC.test(raw) ? Number(raw) : BAD;
};
/** Đổi chuỗi thập phân sang số nguyên 10^-digits không qua nhân float (tránh 1.005 * 100 === 100.49999999999999).
 * @param {unknown} raw @param {number} digits */
export function scaled(raw, digits) {
  let text;
  if (typeof raw === 'string') text = raw;
  else if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && !/e/i.test(String(raw))) text = String(raw);
  else return BAD;
  if (!DEC.test(text)) return BAD;
  const [whole = '0', frac = ''] = text.split('.');
  const pad = frac.padEnd(digits, '0');
  const base = Number(whole + pad.slice(0, digits));
  const tail = pad.slice(digits);
  if (!Number.isSafeInteger(base)) return BAD;
  const out = base + (tail.length > 0 && (tail[0] ?? '0') >= '5' ? 1 : 0);
  return Number.isSafeInteger(out) ? out : BAD;
}
/** Câu trả lời thô của sàn -> [{ t: giờ mở, closed, idle, px: [o, h, l, c], vol }], giá là số nguyên của 10^-digits USD.
 * clock: giờ sàn chắc chắn đã qua khi sàn đưa ra các số này. Nến đóng sau lúc đó thì coi như còn đang chạy.
 * fits(t): giờ mở này có đúng vạch của khung không.
 * @param {unknown} rows @param {number} digits @param {number} clockMs @param {(t: number) => boolean} [fits] @returns {KlineRow[]} */
export function parseKlines(rows, digits, clockMs, fits = () => true) {
  if (!Number.isInteger(digits) || digits < 0 || digits > DIGITS) throw new RangeError('Số chữ số thập phân không hợp lệ');
  if (!Number.isFinite(clockMs)) throw new RangeError('Mốc thời gian không hợp lệ');
  if (!Array.isArray(rows)) throw wrong('Dữ liệu nến từ Binance');
  let last = -1;
  return rows.map((/** @type {unknown} */ r) => {
    if (!Array.isArray(r) || r.length < FIELDS) throw wrong('Dữ liệu nến từ Binance');
    const t = r[0];
    const end = r[6];
    /** @type {OhlcTuple} */
    const px = [scaled(r[1], digits), scaled(r[2], digits), scaled(r[3], digits), scaled(r[4], digits)];
    const volume = number(r[5]);
    if (
      typeof t !== 'number' || typeof end !== 'number'
      || !Number.isSafeInteger(t) || !Number.isSafeInteger(end)
      || t <= last || end <= t || !fits(t)
    ) throw wrong('Mốc thời gian nến từ Binance');
    if (!sane(px[0], px[1], px[2], px[3])) throw wrong('Giá nến từ Binance');
    if (!(volume >= 0 && volume < Infinity)) throw wrong('Khối lượng nến từ Binance');
    if (volume === 0 && px[1] !== px[2]) throw wrong('Giá nến từ Binance');
    last = t;
    return { t, closed: end + SETTLE < clockMs, idle: volume === 0 ? 1 : 0, px, vol: volume };
  });
}

/** -> { raw, asked }: đưa cho parseKlines(), ở tab này hay ở tab khác. Nến cuối thường còn đang chạy.
 * @param {string} asset @param {string} tf @param {string} query @returns {Promise<RawKlinesResponse>} */
export async function klines(asset, tf, query) {
  await sync();
  const asked = now() - clock.err; // giờ trước khi hỏi, vì câu trả lời có thể đi đường mất vài giây
  return { raw: await get(`klines?symbol=${asset}USDT&interval=${tf}&${query}`), asked };
}

// Nến từ API công khai của Binance: dùng chung cho kho nến và phần nến trực tiếp. Thứ gì sàn trả về cũng được kiểm trước khi dùng.
import { Clock } from './clock.js';
import { sane } from '../core/candles.js';

export const API = 'https://data-api.binance.vision/api/v3/';
const SETTLE = 1000; // số của sàn chỉ coi là chốt sau giờ đóng 1 giây

async function get(path) {
  const res = await fetch(API + path, { signal: AbortSignal.timeout(8000) }); // mạng yếu có thể treo mãi
  if (!res.ok) throw Object.assign(new Error(`Binance trả lời ${res.status}`), { status: res.status });
  return res.json();
}
const wrong = what => Object.assign(new Error(`Binance vừa trả về nến không hợp lệ (${what}) nên trang không dùng.`), { code: 'odd' });

const clock = new Clock(async () => {
  const { serverTime } = await get('time');
  if (!Number.isSafeInteger(serverTime)) throw wrong('giờ sàn');
  return serverTime;
});
export const now = () => clock.now(), sync = () => clock.sync(), skew = () => clock.off == null ? null : { off: clock.off, err: clock.err };

// Câu trả lời thô của sàn -> [{ t: giờ mở, closed, idle, px: [o, h, l, c] }], giá là số nguyên của 10^-digits USD.
// asked: giờ sàn chắc chắn đã qua khi sàn đưa ra các số này. Nến đóng sau lúc đó thì coi như còn đang chạy.
// fits(t): giờ mở này có đúng vạch của khung không.
export function parse(raw, digits, asked, fits) {
  if (!Array.isArray(raw)) throw wrong('không phải danh sách nến');
  const k = 10 ** digits;
  let last = -Infinity;
  return raw.map(r => {
    if (!Array.isArray(r) || !Number.isSafeInteger(r[0]) || !Number.isSafeInteger(r[6]) || r[0] <= last || r[6] <= r[0] || !fits(r[0])) throw wrong('giờ của nến');
    const px = [1, 2, 3, 4].map(j => Math.round(r[j] * k));
    if (!sane(...px)) throw wrong('giá');
    last = r[0];
    return { t: r[0], closed: r[6] < asked, idle: +r[5] === 0 ? 1 : 0, px };
  });
}

// -> { raw, asked }: đưa cho parse(), ở tab này hay ở tab khác. Nến cuối thường còn đang chạy.
export async function klines(asset, tf, query) {
  await sync();
  const asked = now() - clock.err - SETTLE; // trước khi hỏi, vì câu trả lời có thể đi đường mất vài giây
  return { raw: await get(`klines?symbol=${asset}USDT&interval=${tf}&${query}`), asked };
}

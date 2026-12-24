// Cách viết thời gian, giá, con số và dáng nến trên trang.
import { TINY, BIG, UP, SOLID, ENGULF, INSIDE, HAMMER, STAR } from '../core/shape.js';
export const TF_NAME = {
  '1m': '1 phút', '3m': '3 phút', '5m': '5 phút', '15m': '15 phút', '30m': '30 phút', '1h': '1 giờ', '2h': '2 giờ', '4h': '4 giờ',
  '6h': '6 giờ', '8h': '8 giờ', '12h': '12 giờ', '1d': '1 ngày', '3d': '3 ngày', '1w': '1 tuần', '1M': '1 tháng',
};
export const TFS = Object.keys(TF_NAME), TF_CHIPS = Object.entries(TF_NAME).map(([k, name]) => [k, k, name]);
const daily = tf => ['1d', '3d', '1w', '1M'].includes(tf);
const D = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const M = new Intl.DateTimeFormat('vi-VN', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const LD = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const LT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
// Nến ngày trở lên ghi theo ngày UTC như sàn; nến trong ngày ghi theo giờ máy người xem.
export const when = (tf, ms) => tf === '1M' ? M.format(ms) : daily(tf) ? D.format(ms) : `${LD.format(ms)} ${LT.format(ms)}`;
export const day = ms => LD.format(ms);
export const clock = ms => LT.format(ms);
export const zone = () => { const m = -new Date().getTimezoneOffset(); return `UTC${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${m % 60 ? ':' + String(Math.abs(m) % 60).padStart(2, '0') : ''}`; };
const P2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const N0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }), N1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const P4 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
// v là số nguyên của 10^-digits USD
export const price = (v, digits) => (digits > 2 ? P4 : P2).format(v / 10 ** digits);
export const int = v => N0.format(v);
export const dec = v => N1.format(v);
export const pct = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${(Math.abs(v) < 10 ? P2 : N1).format(Math.abs(v))}%`;
export const whole = v => `${Math.floor(Math.min(1, Math.max(0, v)) * 100)}%`;
export const score = v => `${N1.format(Math.min(100, Math.max(0, Math.floor(v * 1000) / 10)))}%`;
// Tên dáng của một nến, từ các cờ của core/shape.js. Chỉ tả hình: trang không nói dáng nào báo hiệu điều gì.
export const shapeName = f => [f & ENGULF && `nhấn chìm ${f & UP ? 'tăng' : 'giảm'}`, f & INSIDE && 'nằm trong nến trước', f & TINY && 'doji',
  f & BIG ? 'thân rất lớn' : f & SOLID && 'thân lớn', f & HAMMER && 'râu dưới dài', f & STAR && 'râu trên dài'].filter(Boolean).join(', ') || 'bình thường';
export const big = b => b >= 1e9 ? `${N1.format(b / 1e9)} GB` : mb(b);
export const mb = b => `${b < 1e6 ? P2.format(b / 1e6) : N1.format(b / 1e6)} MB`;

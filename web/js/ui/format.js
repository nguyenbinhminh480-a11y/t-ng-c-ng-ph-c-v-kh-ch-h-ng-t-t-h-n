// Chữ và số hiện trên trang: ngày giờ, giá, phần trăm, dung lượng, tên dáng nến.
import { TINY, BIG, UP, SOLID, ENGULF, INSIDE, HAMMER, STAR } from '../core/shape.js';

export const TF_NAME = {
  '1m': '1 phút', '3m': '3 phút', '5m': '5 phút', '15m': '15 phút', '30m': '30 phút', '1h': '1 giờ', '2h': '2 giờ', '4h': '4 giờ',
  '6h': '6 giờ', '8h': '8 giờ', '12h': '12 giờ', '1d': '1 ngày', '3d': '3 ngày', '1w': '1 tuần', '1M': '1 tháng',
};
const daily = tf => ['1d', '3d', '1w', '1M'].includes(tf);
const D = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const M = new Intl.DateTimeFormat('vi-VN', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const LD = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const LT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
// Nến ngày trở lên ghi theo ngày UTC như sàn; nến trong ngày ghi theo giờ máy người xem.
export const when = (tf, ms) => tf === '1M' ? M.format(ms) : daily(tf) ? D.format(ms) : `${LD.format(ms)} ${LT.format(ms)}`;
export const day = ms => LD.format(ms);
export const clock = ms => LT.format(ms);
const P2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const N0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }), N1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const P4 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
// v là số nguyên của 10^-digits USD
export const price = (v, digits) => {
  const scale = 10 ** digits;
  if (!Number.isFinite(v) || !Number.isInteger(digits) || digits < 0 || !Number.isFinite(scale)) return '';
  return (digits > 2 ? P4 : P2).format(v / scale);
};
export const int = v => Number.isFinite(v) ? N0.format(v) : '';
// Chỉ ghi khi chữ thật sự đổi, để trình đọc màn hình không đọc đi đọc lại phần cập nhật liên tục.
export const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
// Nhóm nút bật tắt. list: [[giá trị, chữ trên nút, tên đầy đủ]]; on(giá trị): nút có đang bật không.
// Chỉ dựng lại khi danh sách đổi: thay nút đang được chọn bằng nút mới thì người dùng bàn phím mất chỗ đang đứng.
export const chips = (box, key, list, on) => {
  const html = list.map(([v, text, name]) => `<button type="button" data-${key}="${v}"${name ? ` aria-label="${text}, ${name}"` : ''}>${text}</button>`).join('');
  if (box.drawn !== html) box.innerHTML = box.drawn = html;
  for (const b of box.children) b.setAttribute('aria-pressed', on(b.dataset[key]));
};
export const TF_GROUPS = [
  ['Phút', ['1m', '3m', '5m', '15m', '30m']],
  ['Giờ', ['1h', '2h', '4h', '6h', '8h', '12h']],
  ['Ngày & dài hạn', ['1d', '3d', '1w', '1M']],
];
export const groupedChips = (box, key, groups, on) => {
  const html = groups.map(([label, items]) => `<div class="fg-group"><span class="fg-label">${label}</span><div class="fg-grid">${items.map(([v, text, name]) => `<button type="button" data-${key}="${v}"${name ? ` aria-label="${text}, ${name}"` : ''}>${text}</button>`).join('')}</div></div>`).join('');
  if (box.drawn !== html) box.innerHTML = box.drawn = html;
  for (const b of box.querySelectorAll(`[data-${key}]`)) b.setAttribute('aria-pressed', on(b.dataset[key]));
};
// Ngưỡng làm tròn hiển thị phần trăm: dưới 0,005% hiển thị trung tính "0,00%" (không dấu, không tô màu tăng/giảm); từ 9,995% chuyển sang 1 chữ số thập phân để không nhảy "10,00%".
const PCT_ZERO = 0.005, PCT_N1_AT = 9.995;
const formatPctAbs = abs => (abs < PCT_N1_AT ? P2 : N1).format(abs);
export const pct = v => {
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs < PCT_ZERO) return `${P2.format(0)}%`;
  return `${v > 0 ? '+' : '−'}${formatPctAbs(abs)}%`;
};
export const pctClass = v => !Number.isFinite(v) || Math.abs(v) < PCT_ZERO ? '' : v > 0 ? 'up' : 'down';
export const rangePct = v => Number.isFinite(v) ? `${formatPctAbs(Math.abs(v))}%` : '';
export const score = v => Number.isFinite(v) ? `${N1.format(Math.min(100, Math.max(0, Math.floor(v * 1000) / 10)))}%` : '';
export const mb = b => Number.isFinite(b) && b >= 0 ? `${b < 1e6 ? P2.format(b / 1e6) : N1.format(b / 1e6)} MB` : '';
export const big = b => b >= 1e9 ? `${N1.format(b / 1e9)} GB` : mb(b);
// Tên dáng của một nến, từ các cờ của core/shape.js. Chỉ tả hình: trang không nói dáng nào báo hiệu điều gì.
export const shapeName = f => [f & ENGULF && `nhấn chìm ${f & UP ? 'tăng' : 'giảm'}`, f & INSIDE && 'nằm trong nến trước', f & TINY && 'doji',
  f & BIG ? 'thân rất lớn' : f & SOLID && 'thân lớn', f & HAMMER && 'râu dưới dài', f & STAR && 'râu trên dài'].filter(Boolean).join(', ') || 'bình thường';
export const countdown = sec => {
  if (!Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.round(sec)), two = v => String(v).padStart(2, '0');
  return `${s >= 86400 ? `${Math.floor(s / 86400)}d ` : ''}${s >= 3600 ? `${two(Math.floor(s / 3600) % 24)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
export const liveStatus = (ok, hadLive, stale = false, noData = false) => ok === true ? (stale ? ['stale', 'Sàn tạm ngừng cập nhật nến mới'] : ['live', 'Trực tiếp'])
  : ok === null ? ['init', 'Đang kết nối…']
  : hadLive ? ['retry', 'Mất kết nối, đang thử lại']
  : ['offline', noData ? 'Không gọi được Binance và chưa tải được dữ liệu' : 'Không gọi được Binance, dùng dữ liệu có sẵn'];
// Tên đọc lên phải chứa nguyên văn chữ đang hiện trên nút (WCAG 2.5.3): người điều khiển bằng giọng nói đọc đúng chữ họ thấy.
export const findLabel = left => left > 0 ? ['Tìm', mb(left), `Tìm ${mb(left)}: tải nến về rồi tìm đoạn giống`] : ['Tìm', '', 'Tìm đoạn giống'];
export const parseIntRange = (raw, min, max = Infinity) => {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const v = Number(s);
  if (!Number.isSafeInteger(v)) return Number.isFinite(max) ? max : null;
  return Math.min(max, Math.max(min, v));
};




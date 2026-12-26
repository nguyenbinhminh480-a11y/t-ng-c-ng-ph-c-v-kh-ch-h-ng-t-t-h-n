// Chữ và số hiện trên trang: ngày giờ, giá, phần trăm, dung lượng, tên dáng nến, tín hiệu bối cảnh.
import { UPPER } from '../core/context.js';
import { TINY, BIG, UP, SOLID, ENGULF, INSIDE, HAMMER, STAR } from '../core/shape.js';

export const TF_NAME = {
  '1m': '1 phút', '3m': '3 phút', '5m': '5 phút', '15m': '15 phút', '30m': '30 phút', '1h': '1 giờ', '2h': '2 giờ', '4h': '4 giờ',
  '6h': '6 giờ', '8h': '8 giờ', '12h': '12 giờ', '1d': '1 ngày', '3d': '3 ngày', '1w': '1 tuần', '1M': '1 tháng',
};
export const TFS = Object.keys(TF_NAME);
const daily = tf => ['1d', '3d', '1w', '1M'].includes(tf);
const D = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const M = new Intl.DateTimeFormat('vi-VN', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const LD = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const LT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
// Nến ngày trở lên ghi theo ngày UTC như sàn; nến trong ngày ghi theo giờ máy người xem.
export const when = (tf, ms) => tf === '1M' ? M.format(ms) : daily(tf) ? D.format(ms) : `${LD.format(ms)} ${LT.format(ms)}`;
export const day = ms => LD.format(ms);
export const clock = ms => LT.format(ms);
export const since = (ms, today = Date.now()) => `${day(ms) === day(today) ? '' : `${day(ms).slice(0, 5)} `}${clock(ms)}`; // khác hôm nay thì ghi thêm ngày
// Những mốc tròn để ghi dưới chân hình, trong các nến [a, z): giờ chẵn, đầu ngày, đầu tháng, hai mốc cách nhau ít nhất need nến. time(i): giờ mở của nến i.
// Giờ máy người xem với nến trong ngày, ngày UTC với nến từ 1 ngày, như when(). -> [[i, chữ], ...]
const MIN = 60000, DAY = 1440 * MIN, STEPS = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 10080].map(m => m * MIN), MONTHS = [1, 2, 3, 6, 12, 24, 60];
export function ticks(a, z, time, need) {
  if (z - a < 2) return [];
  const each = (time(z - 1) - time(a)) / (z - 1 - a), wall = ms => each < DAY ? ms - new Date(ms).getTimezoneOffset() * MIN : ms, least = need * each * 0.999;
  const step = STEPS.find(s => s >= least), months = MONTHS.find(m => m * 30 * DAY >= least) ?? 120, out = [];
  const mark = t => { if (step) return Math.floor((t + 3 * DAY) / step); const d = new Date(t); return Math.floor((12 * d.getUTCFullYear() + d.getUTCMonth()) / months); }; // cộng 3 ngày để tuần bắt đầu từ thứ hai
  for (let i = a, was, eve; i < z; i++) {
    const t = wall(time(i)), m = mark(t), day = Math.floor(t / DAY), s = new Date(t).toISOString();
    if (i > a && m !== was) out.push([i, !step ? months < 12 ? `${s.slice(5, 7)}/${s.slice(0, 4)}` : s.slice(0, 4) : day !== eve ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : s.slice(11, 16)]);
    was = m; eve = day;
  }
  return out;
}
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
export const TF_GROUPS = [
  ['Phút', ['1m', '3m', '5m', '15m', '30m']],
  ['Giờ', ['1h', '2h', '4h', '6h', '8h', '12h']],
  ['Ngày & dài hạn', ['1d', '3d', '1w', '1M']],
];
export const TF_CHIPS = TF_GROUPS.map(([label, list]) => [label, list.map(tf => [tf, tf, TF_NAME[tf]])]); // cho groupedChips() trong dom.js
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
// Tín hiệu bối cảnh (core/context.js) bằng lời, theo thứ tự hiện trên trang: [tên trong câu, tên đứng đầu dòng nếu khác, giá trị thành chữ].
// Chỉ tả nến đang đứng ở đâu: trang không nói tín hiệu nào báo hiệu điều gì.
const full = v => `${N0.format(100 * v)}%`, way = d => d > 0 ? 'tăng' : d < 0 ? 'giảm' : 'đứng giá', times = v => `${P2.format(v)} lần`;
const sides = (inside, top = '', low = '') => [inside, `quét đỉnh${top}`, `quét đáy${low}`, `đóng trên đỉnh${top}`, `đóng dưới đáy${low}`], [NEAR, FAR, LAST] = [sides('trong biên độ'), sides('trong biên độ', ' (PDH)', ' (PDL)'), sides('trong kênh')];
const upper = k => [tf => UPPER[tf] ? `nến ${UPPER[tf][k]}` : 'nến khung lớn', null, ({ k, m, dir, at }) => `${way(dir)}, xong ${k}/${m}, giá ở ${full(at)}`];
const SIGNS = {
  up1: upper(0), up2: upper(1),
  sweep: ['Donchian 14', null, ({ side, at }) => side ? LAST[side] : `${LAST[0]}, giá ở ${full(at)}`],
  fvg: ['FVG', null, v => v ? way(v) : 'không có'],
  atr: ['nến/ATR', 'Nến / ATR 14', times],
  streak: ['chuỗi nến', null, v => v ? `${Math.abs(v) < 4 ? '' : 'từ '}${Math.abs(v)} nến ${way(v)}` : 'nến không thân'],
  ibs: ['IBS và râu', 'IBS', ({ at, up, low }) => `${P2.format(at)}, râu trên ${full(up)}, dưới ${full(low)}`],
  er: ['ER 14', null, v => `${v <= -PCT_ZERO ? '−' : ''}${P2.format(Math.abs(v))}`],
  hour: ['giờ', 'Giờ đóng nến', (_, closed) => clock(closed)],
  day: ['hôm trước', null, v => FAR[v]], session: ['phiên trước', null, v => NEAR[v]],
  round: ['số tròn', null, v => ['ở xa mốc', 'chạm mốc, đóng bên trên', 'chạm mốc, đóng bên dưới', 'sát trên mốc', 'sát dưới mốc'][v]],
  pace: ['ATR 14/100', 'ATR 14 / ATR 100', times],
};
const named = (k, tf) => { const [name] = SIGNS[k]; return typeof name === 'string' ? name : name(tf); };
// facts: kết quả của read(); closed: giờ đóng của nến cuối mẫu, để ghi theo giờ máy người xem. -> [[tên, giá trị], ...], bỏ tín hiệu mà mẫu không có
export const signs = (facts, tf, closed) => Object.keys(SIGNS).filter(k => facts[k] !== null).map(k => { const [, title, say] = SIGNS[k], name = title ?? named(k, tf); return [name[0].toUpperCase() + name.slice(1), say(facts[k], closed)]; });
// Tên những tín hiệu trong list của một đoạn khung tf, viết liền thành một câu.
export const signNames = (list, tf) => [...new Set(Object.keys(SIGNS).filter(k => list.includes(k)).map(k => named(k, tf)))].join(', ');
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

// Ô cấu hình gộp trên nút: mẫu đang so, xem tiếp bao nhiêu nến, tìm trong đâu.
export function summarizeScope(assets, allAssets, tfs, sets) {
  if (!assets.length || !tfs.length) return 'Chưa chọn phạm vi';
  const a = assets.length === allAssets.length ? `${allAssets.length} đồng` : assets.length <= 2 ? assets.join(', ') : `${assets.length}/${allAssets.length} đồng`;
  const hit = sets.find(([, list]) => list.length === tfs.length && list.every(t => tfs.includes(t)));
  return `${a} · ${hit ? (hit[2] ?? hit[0]) : tfs.length === 1 ? tfs[0] : `${tfs.length} khung`}`;
}
export function summarizeSpan(a, b, n) {
  if (!n) return '';
  const k = b - a + 1;
  return a === 0 && b === n - 1 ? `${n} nến` : b === n - 1 ? `${k}/${n} cuối` : `${k} nến (#${a + 1}–${b + 1})`;
}
export function summarizeConfig(sampleText, scopeText, ahead = 0) {
  const lead = sampleText && ahead > 0 ? sampleText.replace(/ nến$/, `→${ahead} nến`) : sampleText;
  const tail = ahead > 0 && (!sampleText || lead === sampleText) ? `+${ahead}n` : '';
  return [lead, tail, scopeText].filter(Boolean).join(' · ') || 'Cấu hình tìm';
}
// Kho nến có gì, tới đâu. ok: hỏi sàn được không; stale: sàn đang ngừng ra nến mới.
export function summarizeStores(all, ok, stale) {
  const total = all.reduce((s, x) => s + TFS.reduce((n, t) => n + x.count(t), 0), 0), first = Math.min(...all.map(s => s.timeOf('1m', 0)));
  const last = Math.max(...all.flatMap(s => TFS.slice(0, 6).map(t => s.timeOf(t, s.count(t)))));
  const upto = ok && !stale ? 'nay' : `${day(last)} ${clock(last)}${ok === false ? ' (chưa lấy được nến mới hơn)' : stale ? ' (sàn tạm ngừng cập nhật)' : ''}`;
  return `${int(total)} nến · ${all.length} đồng · ${day(first)}–${upto}`;
}

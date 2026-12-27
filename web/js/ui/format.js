// Định dạng chữ và số hiển thị trên trang: ngày giờ, giá, phần trăm, dung lượng, dáng nến và tín hiệu bối cảnh.
import { BreakoutSide, RoundProximity, UPPER } from '../core/context.js';
import { BIG, ENGULF, HAMMER, INSIDE, SOLID, STAR, TINY, UP } from '../core/shape.js';

/** @type {Record<string, string>} */
export const TF_NAME = {
  '1m': '1 phút', '3m': '3 phút', '5m': '5 phút', '15m': '15 phút', '30m': '30 phút',
  '1h': '1 giờ', '2h': '2 giờ', '4h': '4 giờ', '6h': '6 giờ', '8h': '8 giờ', '12h': '12 giờ',
  '1d': '1 ngày', '3d': '3 ngày', '1w': '1 tuần', '1M': '1 tháng',
};
export const TFS = Object.keys(TF_NAME);

/** @type {Array<[string, string[]]>} */
export const TF_GROUPS = [
  ['Phút', ['1m', '3m', '5m', '15m', '30m']],
  ['Giờ', ['1h', '2h', '4h', '6h', '8h', '12h']],
  ['Ngày & dài hạn', ['1d', '3d', '1w', '1M']],
];

/** @type {readonly ChipGroup[]} */
export const TF_CHIPS = Object.freeze(TF_GROUPS.map(([label, list]) => Object.freeze(/** @type {ChipGroup} */ ([
  label,
  Object.freeze(list.map(tf => Object.freeze(/** @type {ChipItem} */ ([tf, tf, TF_NAME[tf]])))),
]))));

const DAILY_TFS = new Set(['1d', '3d', '1w', '1M']);
const UTC_DATE = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const UTC_MONTH = new Intl.DateTimeFormat('vi-VN', { month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const LOCAL_DATE = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const LOCAL_TIME = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });

const FMT_INT = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const FMT_DEC1 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const FMT_DEC2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FMT_PRICE4 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

const MINUTE_MS = 6e4;
const DAY_MS = 864e5;
const TICK_STEPS = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 10080].map(m => m * MINUTE_MS);
const TICK_MONTHS = [1, 2, 3, 6, 12, 24, 60];

const PCT_ZERO = 0.005;
const PCT_N1_AT = 9.995;

/** Nến ngày trở lên ghi theo UTC như sàn; nến trong ngày ghi theo giờ máy người xem.
 * @param {string} tf @param {number} ms */
export const when = (tf, ms) => (
  tf === '1M'
    ? UTC_MONTH.format(ms)
    : DAILY_TFS.has(tf)
      ? UTC_DATE.format(ms)
      : `${LOCAL_DATE.format(ms)} ${LOCAL_TIME.format(ms)}`
);

/** @param {number} ms */
export const day = ms => LOCAL_DATE.format(ms);

/** @param {number} ms */
export const clock = ms => LOCAL_TIME.format(ms);

/** Khác hôm nay thì ghi thêm ngày. @param {number} ms @param {number} [today] */
export const since = (ms, today = Date.now()) => (
  `${day(ms) === day(today) ? '' : `${day(ms).slice(0, 5)} `}${clock(ms)}`
);

/** Những mốc tròn để ghi dưới chân hình, trong các nến [a, z): giờ chẵn, đầu ngày, đầu tháng, hai mốc cách nhau ít nhất need nến. time(i): giờ mở của nến i.
 * Giờ máy người xem với nến trong ngày, ngày UTC với nến từ 1 ngày, như when().
 * @param {number} a @param {number} z @param {(i: number) => number} time @param {number} need @returns {Array<[number, string]>} [[i, chữ], ...] */
export function ticks(a, z, time, need) {
  if (z - a < 2 || !(need > 0)) return [];
  const each = (time(z - 1) - time(a)) / (z - 1 - a);
  if (!(each > 0 && Number.isFinite(each))) return [];
  const least = need * each * 0.999;
  const step = TICK_STEPS.find(s => s >= least);
  const months = TICK_MONTHS.find(m => m * 30 * DAY_MS >= least) ?? 120;
  /** @param {number} ms */
  const wall = ms => (each < DAY_MS ? ms - new Date(ms).getTimezoneOffset() * MINUTE_MS : ms);
  /** Mốc thứ mấy kể từ 1970; cộng 3 ngày để tuần bắt đầu từ thứ hai. @param {number} t */
  const mark = t => {
    if (step) return Math.floor((t + 3 * DAY_MS) / step);
    const d = new Date(t);
    return Math.floor((12 * d.getUTCFullYear() + d.getUTCMonth()) / months);
  };
  /** @param {string} iso @param {boolean} newDay */
  const label = (iso, newDay) => {
    if (!step) return months < 12 ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso.slice(0, 4);
    return newDay ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : iso.slice(11, 16);
  };
  /** @type {Array<[number, string]>} */
  const out = [];
  for (let i = a, lastMark = NaN, lastDay = NaN; i < z; i++) {
    const raw = time(i);
    if (!Number.isFinite(raw)) continue;
    const t = wall(raw);
    const m = mark(t);
    const today = Math.floor(t / DAY_MS);
    if (i > a && m !== lastMark) out.push([i, label(new Date(t).toISOString(), today !== lastDay)]);
    lastMark = m;
    lastDay = today;
  }
  return out;
}

/** Giá nguyên theo đơn vị 10^-digits USD. @param {number} v @param {number} digits */
export function price(v, digits) {
  const scale = 10 ** digits;
  if (!Number.isFinite(v) || !Number.isInteger(digits) || digits < 0 || !Number.isFinite(scale)) return '';
  return (digits > 2 ? FMT_PRICE4 : FMT_DEC2).format(v / scale);
}

/** @param {number} v */
export const int = v => (Number.isFinite(v) ? FMT_INT.format(v) : '');

/** @param {number} abs */
const formatPctAbs = abs => (abs < PCT_N1_AT ? FMT_DEC2 : FMT_DEC1).format(abs);

/** @param {number} v */
export function pct(v) {
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs < PCT_ZERO) return `${FMT_DEC2.format(0)}%`;
  return `${v > 0 ? '+' : '−'}${formatPctAbs(abs)}%`;
}

/** @param {number} v */
export const pctClass = v => (!Number.isFinite(v) || Math.abs(v) < PCT_ZERO ? '' : v > 0 ? 'up' : 'down');

/** @param {number} v */
export const rangePct = v => (Number.isFinite(v) ? `${formatPctAbs(Math.abs(v))}%` : '');

/** @param {number} v */
export const score = v => (
  Number.isFinite(v) ? `${FMT_DEC1.format(Math.min(100, Math.max(0, Math.floor(v * 1000) / 10)))}%` : ''
);

/** @param {number} bytes */
export const mb = bytes => (
  Number.isFinite(bytes) && bytes >= 0 ? `${bytes < 1e6 ? FMT_DEC2.format(bytes / 1e6) : FMT_DEC1.format(bytes / 1e6)} MB` : ''
);

/** @param {number} bytes */
export const big = bytes => (bytes >= 1e9 ? `${FMT_DEC1.format(bytes / 1e9)} GB` : mb(bytes));

/** Mô tả hình dáng một cây nến từ mặt nạ cờ của core/shape.js.
 * @param {number} f */
export const shapeName = f => [
  f & ENGULF && `nhấn chìm ${f & UP ? 'tăng' : 'giảm'}`,
  f & INSIDE && 'nằm trong nến trước',
  f & TINY && 'doji',
  f & BIG ? 'thân rất lớn' : f & SOLID && 'thân lớn',
  f & HAMMER && 'râu dưới dài',
  f & STAR && 'râu trên dài',
].filter(Boolean).join(', ') || 'bình thường';

/** @param {number} v */
const formatWholePct = v => `${FMT_INT.format(100 * v)}%`;
/** @param {number} d */
const directionText = d => (d > 0 ? 'tăng' : d < 0 ? 'giảm' : 'đứng giá');
/** @param {number} v */
const ratioText = v => `${FMT_DEC2.format(v)} lần`;

/** Tạo bảng nhãn ánh xạ trực tiếp từ enum BreakoutSide (tránh lệch thứ tự ngầm với core/context.js).
 * @param {string} inside @param {string} [highTag] @param {string} [lowTag] @returns {Record<number, string>} */
const breakoutLabels = (inside, highTag = '', lowTag = '') => ({
  [BreakoutSide.INSIDE]: inside,
  [BreakoutSide.SWEEP_HIGH]: `quét đỉnh${highTag}`,
  [BreakoutSide.SWEEP_LOW]: `quét đáy${lowTag}`,
  [BreakoutSide.CLOSE_ABOVE]: `đóng trên đỉnh${highTag}`,
  [BreakoutSide.CLOSE_BELOW]: `đóng dưới đáy${lowTag}`,
});

const SESSION_LABELS = breakoutLabels('trong biên độ');
const DAY_LABELS = breakoutLabels('trong biên độ', ' (PDH)', ' (PDL)');
const DONCHIAN_LABELS = breakoutLabels('trong kênh');

/** Bảng nhãn ánh xạ trực tiếp từ enum RoundProximity. @type {Record<number, string>} */
const ROUND_LABELS = {
  [RoundProximity.FAR]: 'ở xa mốc',
  [RoundProximity.TOUCH_ABOVE]: 'chạm mốc, đóng bên trên',
  [RoundProximity.TOUCH_BELOW]: 'chạm mốc, đóng bên dưới',
  [RoundProximity.NEAR_ABOVE]: 'sát trên mốc',
  [RoundProximity.NEAR_BELOW]: 'sát dưới mốc',
};

/** @param {0 | 1} idx @returns {SignSpec} */
const upperSpec = idx => [
  tf => (UPPER[tf] ? `nến ${UPPER[tf][idx]}` : 'nến khung lớn'),
  null,
  v => {
    const { k, m, dir, at } = /** @type {UpperSignalValue} */ (v);
    return `${directionText(dir)}, xong ${k}/${m}, giá ở ${formatWholePct(at)}`;
  },
];

/** @type {Record<string, SignSpec>} */
const SIGNS = {
  up1: upperSpec(0),
  up2: upperSpec(1),
  sweep: ['Donchian 14', null, v => {
    const { side, at } = /** @type {SweepSignalValue} */ (v);
    return side ? (DONCHIAN_LABELS[side] ?? '') : `${DONCHIAN_LABELS[BreakoutSide.INSIDE]}, giá ở ${formatWholePct(at)}`;
  }],
  fvg: ['FVG', null, v => {
    const dir = /** @type {number} */ (v);
    return dir ? directionText(dir) : 'không có';
  }],
  atr: ['nến/ATR', 'Nến / ATR 14', v => ratioText(/** @type {number} */ (v))],
  streak: ['chuỗi nến', null, v => {
    const n = /** @type {number} */ (v);
    return n ? `${Math.abs(n) < 4 ? '' : 'từ '}${Math.abs(n)} nến ${directionText(n)}` : 'nến không thân';
  }],
  ibs: ['IBS và râu', 'IBS', v => {
    const { at, up, low } = /** @type {IbsSignalValue} */ (v);
    return `${FMT_DEC2.format(at)}, râu trên ${formatWholePct(up)}, dưới ${formatWholePct(low)}`;
  }],
  er: ['ER 14', null, v => {
    const n = /** @type {number} */ (v);
    return `${n <= -PCT_ZERO ? '−' : ''}${FMT_DEC2.format(Math.abs(n))}`;
  }],
  hour: ['giờ', 'Giờ đóng nến', (_, closed) => clock(closed)],
  day: ['hôm trước', null, v => DAY_LABELS[/** @type {number} */ (v)] ?? ''],
  session: ['phiên trước', null, v => SESSION_LABELS[/** @type {number} */ (v)] ?? ''],
  round: ['số tròn', null, v => ROUND_LABELS[/** @type {number} */ (v)] ?? ''],
  pace: ['ATR 14/100', 'ATR 14 / ATR 100', v => ratioText(/** @type {number} */ (v))],
};

/** @param {string} key @param {string} tf */
function signalInlineName(key, tf) {
  const spec = SIGNS[key];
  if (!spec) return key;
  const [name] = spec;
  return typeof name === 'string' ? name : name(tf);
}

/** Chuyển các tín hiệu bối cảnh đọc được thành cặp [nhãn, mô tả].
 * @param {ContextFacts} facts @param {string} tf @param {number} closed @returns {Array<[string, string]>} */
export const signs = (facts, tf, closed) => Object.keys(SIGNS)
  .filter(key => facts[key] != null)
  .map(key => {
    const [, heading, formatVal] = /** @type {SignSpec} */ (SIGNS[key]);
    const label = heading ?? signalInlineName(key, tf);
    const title = (label[0] ?? '').toUpperCase() + label.slice(1);
    return /** @type {[string, string]} */ ([title, formatVal(/** @type {SignalValue} */ (facts[key]), closed)]);
  });

/** Tên các tín hiệu bị lệch, ghép thành câu ngắn.
 * @param {readonly string[]} list @param {string} tf */
export const signNames = (list, tf) => (
  [...new Set(Object.keys(SIGNS).filter(k => list.includes(k)).map(k => signalInlineName(k, tf)))].join(', ')
);

/** @param {number} sec */
export function countdown(sec) {
  if (!Number.isFinite(sec)) return '';
  const total = Math.max(0, Math.round(sec));
  /** @param {number} v */
  const pad2 = v => String(v).padStart(2, '0');
  const days = total >= 86400 ? `${Math.floor(total / 86400)}d ` : '';
  const hours = total >= 3600 ? `${pad2(Math.floor(total / 3600) % 24)}:` : '';
  return `${days}${hours}${pad2(Math.floor(total / 60) % 60)}:${pad2(total % 60)}`;
}

/** @param {boolean | null} ok @param {boolean} hadLive @param {boolean} [stale] @param {boolean} [noData] @returns {[string, string]} */
export function liveStatus(ok, hadLive, stale = false, noData = false) {
  if (ok === true) return stale ? ['stale', 'Sàn tạm ngừng cập nhật nến mới'] : ['live', 'Trực tiếp'];
  if (ok === null) return ['init', 'Đang kết nối…'];
  if (hadLive) return ['retry', 'Mất kết nối, đang thử lại'];
  return ['offline', noData ? 'Không gọi được Binance và chưa tải được dữ liệu' : 'Không gọi được Binance, dùng dữ liệu có sẵn'];
}

/** Nhãn nút Tìm tuân chuẩn WCAG 2.5.3 (tên đọc lên chứa nguyên văn chữ trên nút).
 * @param {number} left @returns {[string, string, string]} */
export const findLabel = left => (
  left > 0 ? ['Tìm', mb(left), `Tìm ${mb(left)}: tải nến về rồi tìm đoạn giống`] : ['Tìm', '', 'Tìm đoạn giống']
);

/** @param {unknown} raw @param {number} min @param {number} [max] @returns {number | null} */
export function parseIntRange(raw, min, max = Infinity) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const val = Number(text);
  if (!Number.isSafeInteger(val)) return Number.isFinite(max) ? max : null;
  return Math.min(max, Math.max(min, val));
}

/** @param {readonly string[]} assets @param {readonly string[]} allAssets @param {readonly string[]} tfs @param {readonly ScopeSet[]} sets */
export function summarizeScope(assets, allAssets, tfs, sets) {
  if (!assets.length || !tfs.length) return 'Chưa chọn phạm vi';
  const assetText = assets.length === allAssets.length
    ? `${allAssets.length} đồng`
    : assets.length <= 2 ? assets.join(', ') : `${assets.length}/${allAssets.length} đồng`;
  const preset = sets.find(([, list]) => list.length === tfs.length && list.every(t => tfs.includes(t)));
  const tfText = preset ? (preset[2] ?? preset[0]) : (tfs.length === 1 ? tfs[0] : `${tfs.length} khung`);
  return `${assetText} · ${tfText}`;
}

/** @param {number} a @param {number} b @param {number} n */
export function summarizeSpan(a, b, n) {
  if (!n) return '';
  const k = b - a + 1;
  if (a === 0 && b === n - 1) return `${n} nến`;
  if (b === n - 1) return `${k}/${n} cuối`;
  return `${k} nến (#${a + 1}–${b + 1})`;
}

/** @param {string} sampleText @param {string} scopeText @param {number} [ahead] */
export function summarizeConfig(sampleText, scopeText, ahead = 0) {
  const lead = sampleText && ahead > 0 ? sampleText.replace(/ nến$/, `→${ahead} nến`) : sampleText;
  const tail = ahead > 0 && (!sampleText || lead === sampleText) ? `+${ahead}n` : '';
  return [lead, tail, scopeText].filter(Boolean).join(' · ') || 'Cấu hình tìm';
}

/** @param {StoreLike[]} stores @param {boolean | null} ok @param {boolean} stale */
export function summarizeStores(stores, ok, stale) {
  const total = stores.reduce((sum, s) => sum + TFS.reduce((n, tf) => n + s.count(tf), 0), 0);
  const first = Math.min(...stores.map(s => s.timeOf('1m', 0)));
  const last = Math.max(...stores.flatMap(s => TFS.slice(0, 6).map(tf => s.timeOf(tf, s.count(tf)))));
  const suffix = ok === false
    ? ' (chưa lấy được nến mới hơn)'
    : stale ? ' (sàn tạm ngừng cập nhật)' : '';
  const upto = ok && !stale ? 'nay' : `${day(last)} ${clock(last)}${suffix}`;
  return `${int(total)} nến · ${stores.length} đồng · ${day(first)}–${upto}`;
}

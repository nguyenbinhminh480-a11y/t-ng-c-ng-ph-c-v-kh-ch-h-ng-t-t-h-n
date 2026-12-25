// Nến từ API công khai của Binance: dùng chung cho kho nến và phần nến trực tiếp.
export const API = 'https://data-api.binance.vision/api/v3/';

const FETCH_TIMEOUT_MS = 8000; // mạng yếu có thể treo mãi
const SETTLE_MS = 1000; // chờ thêm 1 giây sau giờ đóng cho số của sàn kịp chốt
const SYNC_TTL_MS = 3_600_000; // so lại giờ máy chủ mỗi giờ
const CLOCK_DRIFT_MS = 2500; // phát hiện đồng hồ máy nhảy đột ngột (NTP, đổi giờ, máy ngủ)
const MIN_KLINE_FIELDS = 7;
const MAX_DIGITS = 12;

const mono = () => typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : null;

function parseDecimal(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

export function parseServerTime(data) {
  const t = data && typeof data === 'object' ? data.serverTime : NaN;
  if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0) {
    throw new Error('Giờ máy chủ Binance không hợp lệ');
  }
  return t;
}

export function parseKlines(rows, digits, clock) {
  if (!Number.isInteger(digits) || digits < 0 || digits > MAX_DIGITS) {
    throw new RangeError('Số chữ số thập phân không hợp lệ');
  }
  if (!Number.isFinite(clock)) {
    throw new RangeError('Mốc thời gian không hợp lệ');
  }
  if (!Array.isArray(rows)) {
    throw new Error('Dữ liệu nến từ Binance không hợp lệ');
  }
  const scale = 10 ** digits;
  const out = new Array(rows.length);
  let prevOpen = -1;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!Array.isArray(r) || r.length < MIN_KLINE_FIELDS) {
      throw new Error('Dữ liệu nến từ Binance không hợp lệ');
    }
    const openTime = r[0], closeTime = r[6];
    if (
      typeof openTime !== 'number' || !Number.isSafeInteger(openTime) || openTime < 0
      || typeof closeTime !== 'number' || !Number.isSafeInteger(closeTime) || closeTime < openTime
      || openTime <= prevOpen
    ) {
      throw new Error('Mốc thời gian nến từ Binance không hợp lệ');
    }
    const o = parseDecimal(r[1]), h = parseDecimal(r[2]), l = parseDecimal(r[3]), c = parseDecimal(r[4]);
    if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < Math.max(o, c) || l > Math.min(o, c)) {
      throw new Error('Giá nến từ Binance không hợp lệ');
    }
    const vol = parseDecimal(r[5]);
    if (!(vol >= 0)) {
      throw new Error('Khối lượng nến từ Binance không hợp lệ');
    }
    const px = [Math.round(o * scale), Math.round(h * scale), Math.round(l * scale), Math.round(c * scale)];
    if (!px.every(v => Number.isSafeInteger(v) && v > 0)) {
      throw new Error('Giá nến từ Binance không hợp lệ');
    }
    prevOpen = openTime;
    out[i] = { t: openTime, closed: closeTime + SETTLE_MS < clock, idle: vol === 0 ? 1 : 0, px };
  }
  return out;
}

async function get(path) {
  const res = await fetch(API + path, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw Object.assign(new Error(`Binance trả lời ${res.status}`), { status: res.status });
  try {
    return await res.json();
  } catch (e) {
    throw new Error('Phản hồi từ Binance không đọc được', { cause: e });
  }
}

// Đồng hồ máy người xem có thể chạy sai hoặc nhảy giờ, nên "nến đã đóng chưa" tính theo giờ máy chủ Binance.
let skew = 0, synced = 0, syncedMono = null, syncing = null;
export const now = () => Date.now() + skew;

export function sync() {
  if (synced) {
    const wallDelta = Date.now() - synced;
    const m = mono();
    const drifted = m !== null && syncedMono !== null && Math.abs(wallDelta - (m - syncedMono)) > CLOCK_DRIFT_MS;
    if (wallDelta >= 0 && wallDelta < SYNC_TTL_MS && !drifted) return Promise.resolve();
  }
  return syncing ??= (async () => {
    const m0 = mono(), t0 = Date.now();
    const serverTime = parseServerTime(await get('time'));
    const t1 = Date.now(), m1 = mono();
    const mid = m0 !== null && m1 !== null ? t1 - Math.max(0, m1 - m0) / 2 : (t0 + t1) / 2;
    skew = serverTime - mid;
    synced = t1;
    syncedMono = m1;
  })().finally(() => { syncing = null; });
}

// -> [{ t: giờ mở, closed, idle, px: [o, h, l, c] }], giá là số nguyên của 10^-digits USD. Nến cuối thường còn đang chạy.
export async function klines(asset, digits, tf, query) {
  await sync();
  const rows = await get(`klines?symbol=${asset}USDT&interval=${tf}&${query}`);
  return parseKlines(rows, digits, now());
}

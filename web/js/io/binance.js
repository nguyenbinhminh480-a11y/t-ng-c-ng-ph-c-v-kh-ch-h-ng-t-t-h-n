// Nến từ API công khai của Binance: dùng chung cho kho nến và phần nến trực tiếp.
export const API = 'https://data-api.binance.vision/api/v3/';

async function get(path) {
  const res = await fetch(API + path, { signal: AbortSignal.timeout(8000) }); // mạng yếu có thể treo mãi
  if (!res.ok) throw Object.assign(new Error(`Binance trả lời ${res.status}`), { status: res.status });
  return res.json();
}

// Đồng hồ máy người xem có thể chạy sai, nên "nến đã đóng chưa" tính theo giờ máy chủ Binance.
let skew = 0, synced = 0, syncing = null;
export const now = () => Date.now() + skew;
const SETTLE = 1000; // chờ thêm 1 giây sau giờ đóng cho số của sàn kịp chốt
export function sync() {
  if (synced && Math.abs(Date.now() - synced) < 36e5) return Promise.resolve();
  return syncing ??= (async () => {
    const t0 = Date.now(), { serverTime } = await get('time'), t1 = Date.now();
    skew = serverTime - (t0 + t1) / 2; synced = t1;
  })().finally(() => { syncing = null; });
}

// -> [{ t: giờ mở, closed, idle, px: [o, h, l, c] }], giá là số nguyên của 10^-digits USD. Nến cuối thường còn đang chạy.
export async function klines(asset, digits, tf, query) {
  await sync();
  const k = 10 ** digits, rows = await get(`klines?symbol=${asset}USDT&interval=${tf}&${query}`), clock = now();
  return rows.map(r => ({ t: r[0], closed: r[6] + SETTLE < clock, idle: +r[5] === 0 ? 1 : 0, px: [1, 2, 3, 4].map(j => Math.round(r[j] * k)) }));
}

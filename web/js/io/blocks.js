// Khối nến: tải, kiểm mã băm, giải nén, và giữ lại trong Cache Storage cho lần sau.
import { pull, stale } from './net.js';
import { decodeRaw } from '../core/candles.js';

export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export const decode = async (buf, unit) => decodeRaw(await gunzip(buf), unit);

// Nội dung phải đúng mã băm trong danh mục; trang không chạy trên https thì trình duyệt không cho băm, khi đó chỉ kiểm số nến.
async function genuine(buf, hash) {
  if (!globalThis.crypto?.subtle) return true;
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...sum.subarray(0, hash.length / 2)].map(b => b.toString(16).padStart(2, '0')).join('') === hash;
}

// Tải và giải một khối. Địa chỉ khối có mã băm nên nội dung không bao giờ cũ: giữ trong Cache Storage để các lần
// tìm sau (nhất là khi tự tìm lại theo nến trực tiếp) khỏi tải lại. Khung nào cấm lưu trữ thì tải thẳng.
// n: số nến phải có. Tệp thiếu nến mà vẫn dùng thì nến thiếu thành giá 0, thừa nến thì các đoạn bị ghi lệch ngày.
const box = (async () => { try { return await caches.open('nen'); } catch { return null; } })();
export async function block({ url, unit, hash, n }) {
  const c = await box, hit = await c?.match(url).catch(() => null);
  if (hit) {
    const out = await decode(await hit.arrayBuffer(), unit).catch(() => null);
    if (out?.n === n) return out;
    await c.delete(url); // bản lưu hỏng thì tải lại
  }
  for (const cache of ['default', 'reload']) { // reload: phòng khi trình duyệt hay trạm trung chuyển còn giữ bản cũ
    const buf = await pull(url, { cache });
    if (!await genuine(buf, hash)) continue;
    const out = await decode(buf, unit).catch(() => null);
    if (out?.n !== n) continue;
    c?.put(url, new Response(buf)).catch(() => {}); // hết chỗ thì thôi
    return out;
  }
  throw stale();
}
// Bỏ các bản lưu không còn trong danh mục hiện tại; trả về tập địa chỉ đang có sẵn.
export async function prune(urls) {
  const c = await box, keep = new Set(urls), have = new Set();
  if (!c) return null;
  for (const r of await c.keys()) if (keep.has(r.url)) have.add(r.url); else c.delete(r);
  return have;
}

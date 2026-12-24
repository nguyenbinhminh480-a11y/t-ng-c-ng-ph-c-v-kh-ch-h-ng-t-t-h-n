// Khối nến: tải, kiểm mã băm, giải nén, và giữ lại trong Cache Storage cho lần sau.
import { pull, stale } from './net.js';
import { after } from './tabs.js';
import { count, decodeRaw } from '../core/candles.js';

export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export const decode = async (buf, unit) => decodeRaw(await gunzip(buf), unit);
// Đúng số nến thì trả lại, không thì null. gzip tự kiểm nội dung, nên tệp hỏng giữa chừng cũng ra null.
const sound = async (buf, n) => { const raw = await gunzip(buf).catch(() => null); return raw && count(raw) === n ? raw : null; };

// Nội dung phải đúng mã băm trong danh mục; trang không chạy trên https thì trình duyệt không cho băm, khi đó chỉ kiểm số nến.
async function genuine(buf, hash) {
  if (!globalThis.crypto?.subtle) return true;
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...sum.subarray(0, hash.length / 2)].map(b => b.toString(16).padStart(2, '0')).join('') === hash;
}

const box = (async () => { try { return await caches.open('nen'); } catch { return null; } })();
// Địa chỉ khối có mã băm nên nội dung không bao giờ cũ: giữ lại để các lần tìm sau (nhất là khi tự tìm lại theo nến trực tiếp) khỏi tải.
async function kept(c, { url, n }) {
  const hit = await c?.match(url).catch(() => null);
  if (!hit) return null;
  const raw = await sound(await hit.arrayBuffer(), n);
  if (raw) return { raw, kept: true };
  await c.delete(url); // bản lưu hỏng thì tải lại
  return null;
}
const keep = (c, url, buf) => c ? c.put(url, new Response(buf)).then(() => true, e => e.name === 'QuotaExceededError' ? 'full' : false) : false;

// n: số nến phải có. Tệp thiếu nến mà vẫn dùng thì nến thiếu thành giá 0, thừa nến thì các đoạn bị ghi lệch ngày.
// -> { raw: khối đã giải nén, kept: đã giữ được trên máy chưa (true), hay máy hết chỗ ('full'), hay trình duyệt không cho lưu (false) }
export async function bytes(part) {
  const c = await box;
  return await kept(c, part) ?? after(part.url, 30000, async () => await kept(c, part) ?? fresh(c, part)); // tab khác đang tải đúng khối này thì chờ dùng chung
}
export async function block(part) { const { raw, kept: saved } = await bytes(part); return { ...decodeRaw(raw, part.unit), kept: saved }; }
async function fresh(c, { url, hash, n }) {
  for (const cache of ['default', 'reload']) { // reload: phòng khi trình duyệt hay trạm trung chuyển còn giữ bản cũ
    const buf = await pull(url, { cache });
    if (!await genuine(buf, hash)) continue;
    const raw = await sound(buf, n);
    if (raw) return { raw, kept: await keep(c, url, buf) };
  }
  throw stale();
}

// Những khối của kho đặt tại base đang có trên máy; khối nào không còn trong urls thì bỏ luôn. -> tập địa chỉ, null khi trình duyệt không cho lưu.
export async function prune(urls, base) {
  const c = await box, want = new Set(urls), have = new Set();
  if (!c) return null;
  for (const r of await c.keys()) if (want.has(r.url)) have.add(r.url); else if (r.url.startsWith(base)) await c.delete(r);
  return have;
}
export async function drop(urls) { const c = await box; for (const u of urls) await c?.delete(u); }

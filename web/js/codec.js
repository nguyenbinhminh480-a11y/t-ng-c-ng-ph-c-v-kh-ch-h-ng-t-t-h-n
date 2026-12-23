// Giải nén tệp nến do tools/codec.py tạo. Giá là số nguyên của 10^-n USD (n theo từng đồng), giữ đúng từng số lẻ.
// unit: bước giá của khối, vì giá trong tệp đã chia cho bước này để nén gọn hơn.
import { pull, stale } from './net.js';

// Float32 giữ đúng mọi số nguyên đến mức này (BTC: 167.772,16 USD) mà chỉ tốn nửa bộ nhớ. Khối có giá cao hơn dùng Float64.
const EXACT = 2 ** 24;

export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// -> { n, px: Float32Array | Float64Array [o,h,l,c, o,h,l,c, ...], idle: Uint8Array }
export function decodeRaw(raw, unit = 1) {
  const head = new DataView(raw.buffer, raw.byteOffset, 24);
  const n = head.getUint32(0, true), base = head.getInt32(4, true);
  let at = 24;
  const pos = [0, 1, 2, 3].map(k => { const p = at; at += head.getUint32(8 + 4 * k, true); return p; });
  if (at !== raw.length) throw new Error('Tệp nến bị hỏng');
  const col = k => {
    const out = new Uint32Array(n);
    let p = pos[k];
    for (let i = 0; i < n; i++) {
      let b = raw[p++], v = b & 127, s = 7;
      while (b > 127) { b = raw[p++]; v |= (b & 127) << s; s += 7; }
      out[i] = v;
    }
    return out;
  };
  const gap = col(0), body = col(1), up = col(2), down = col(3);
  const idle = new Uint8Array(n), fill = px => {
    let prev = base, most = 0;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const o = prev + ((gap[i] >>> 1) ^ -(gap[i] & 1));
      const c = o + ((body[i] >>> 1) ^ -(body[i] & 1));
      const h = (Math.max(o, c) + (up[i] >>> 1)) * unit;
      px[j] = o * unit;
      px[j + 1] = h;
      px[j + 2] = (Math.min(o, c) - down[i]) * unit;
      px[j + 3] = c * unit;
      idle[i] = up[i] & 1;
      prev = c;
      if (h > most) most = h;
    }
    return most;
  };
  let px = new Float32Array(n * 4);
  if (fill(px) > EXACT) fill(px = new Float64Array(n * 4));
  return { n, px, idle };
}

// Nối phần nến mới (giá Float64) vào sau một khối.
export function join(block, tail) {
  const n = block.n + tail.idle.length, Kind = tail.px.some(v => v > EXACT) ? Float64Array : block.px.constructor;
  const px = new Kind(4 * n), idle = new Uint8Array(n);
  px.set(block.px); px.set(tail.px, 4 * block.n);
  idle.set(block.idle); idle.set(tail.idle, block.n);
  return { n, px, idle };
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

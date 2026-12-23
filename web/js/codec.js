// Giải nén tệp nến do tools/codec.py tạo. Giá là số nguyên của 10^-n USD (n theo từng đồng), giữ đúng từng số lẻ.
// unit: bước giá của khối, vì giá trong tệp đã chia cho bước này để nén gọn hơn.

export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// -> { n, px: Float32Array [o,h,l,c, o,h,l,c, ...], idle: Uint8Array }
export function decodeRaw(raw, unit = 1) {
  const head = new DataView(raw.buffer, raw.byteOffset, 24);
  const n = head.getUint32(0, true);
  let prev = head.getInt32(4, true);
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
  const px = new Float32Array(n * 4), idle = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const o = prev + ((gap[i] >>> 1) ^ -(gap[i] & 1));
    const c = o + ((body[i] >>> 1) ^ -(body[i] & 1));
    px[j] = o * unit;
    px[j + 1] = (Math.max(o, c) + (up[i] >>> 1)) * unit;
    px[j + 2] = (Math.min(o, c) - down[i]) * unit;
    px[j + 3] = c * unit;
    idle[i] = up[i] & 1;
    prev = c;
  }
  return { n, px, idle };
}

export const decode = async (buf, unit) => decodeRaw(await gunzip(buf), unit);

// Tải và giải một khối. Địa chỉ khối có mã băm nên nội dung không bao giờ cũ: giữ trong Cache Storage để các lần
// tìm sau (nhất là khi tự tìm lại theo nến trực tiếp) khỏi tải lại. Khung nào cấm lưu trữ thì tải thẳng.
const box = (async () => { try { return await caches.open('nen'); } catch { return null; } })();
export async function block({ url, unit }) {
  const c = await box, hit = await c?.match(url).catch(() => null);
  if (hit) try { return await decode(await hit.arrayBuffer(), unit); } catch { await c.delete(url); } // bản lưu hỏng thì tải lại
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được dữ liệu nến (${res.status})`);
  const buf = await res.arrayBuffer(), out = await decode(buf, unit);
  c?.put(url, new Response(buf)).catch(() => {}); // hết chỗ thì thôi
  return out;
}
// Bỏ các bản lưu không còn trong danh mục hiện tại; trả về tập địa chỉ đang có sẵn.
export async function prune(urls) {
  const c = await box, keep = new Set(urls), have = new Set();
  if (!c) return null;
  for (const r of await c.keys()) if (keep.has(r.url)) have.add(r.url); else c.delete(r);
  return have;
}

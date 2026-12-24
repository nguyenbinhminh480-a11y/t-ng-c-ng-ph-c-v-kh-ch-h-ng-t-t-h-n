// Dãy nến trong bộ nhớ: giải mã tệp do tools/codec.py tạo, và nối hai dãy. Giá là số nguyên của 10^-n USD (n theo từng đồng).
// unit: bước giá của khối, vì giá trong tệp đã chia cho bước này để nén gọn hơn. Nhân WebAssembly làm lại hai việc này nhanh hơn, xem kernel.js.

export const MOST = 0x7fffffff; // giá lớn nhất, vì tệp nến lưu số nguyên 32 bit
// Bốn giá này có thể là một cây nến không. Viết xuôi để NaN cũng bị loại.
export const sane = (o, h, l, c) => l > 0 && h <= MOST && h >= o && h >= c && l <= o && l <= c;

// Số nến ghi ở đầu tệp. 0 khi tệp ngắn hơn mức tối thiểu cho từng ấy nến (mỗi nến ít nhất bốn byte), tức là tệp hỏng.
export function count(raw) {
  const n = raw.length < 24 ? 0 : new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, true);
  return raw.length < 24 + 4 * n ? 0 : n;
}

// -> { n, px: Int32Array [o,h,l,c, o,h,l,c, ...], idle: Uint8Array }
export function decodeRaw(raw, unit = 1) {
  const n = count(raw);
  if (!n) throw new Error('Tệp nến bị hỏng');
  const head = new DataView(raw.buffer, raw.byteOffset, 24), base = head.getInt32(4, true);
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
  const px = new Int32Array(n * 4), idle = new Uint8Array(n);
  let prev = base;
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

// Nối phần nến mới vào sau một khối.
export function join(block, tail) {
  const n = block.n + tail.idle.length, px = new Int32Array(4 * n), idle = new Uint8Array(n);
  px.set(block.px); px.set(tail.px, 4 * block.n);
  idle.set(block.idle); idle.set(tail.idle, block.n);
  return { n, px, idle };
}

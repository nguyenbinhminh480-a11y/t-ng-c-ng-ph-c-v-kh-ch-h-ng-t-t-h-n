// Dãy nến trong bộ nhớ: giải mã tệp do tools/codec.py tạo, và nối hai dãy. Giá là số nguyên của 10^-n USD (n theo từng đồng).
// unit: bước giá của khối, vì giá trong tệp đã chia cho bước này để nén gọn hơn.

export const MOST = 0x7fffffff; // giá lớn nhất, vì tệp nến lưu số nguyên 32 bit
// Bốn giá này có thể là một cây nến không. Viết xuôi để NaN cũng bị loại.
export const sane = (o, h, l, c) => l > 0 && h <= MOST && h >= o && h >= c && l <= o && l <= c;

// Float32 giữ đúng mọi số nguyên đến mức này (BTC: 167.772,16 USD) mà chỉ tốn nửa bộ nhớ. Khối có giá cao hơn dùng Float64.
const EXACT = 2 ** 24;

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

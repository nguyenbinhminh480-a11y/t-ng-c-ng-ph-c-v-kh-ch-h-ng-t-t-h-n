// Giải nén tệp nến do tools/codec.py tạo. Giá tính bằng cent, số nguyên, giữ đúng từng cent.

export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// -> { n, px: Float32Array [o,h,l,c, o,h,l,c, ...], idle: Uint8Array }
export function decodeRaw(raw) {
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
    px[j] = o;
    px[j + 1] = Math.max(o, c) + (up[i] >>> 1);
    px[j + 2] = Math.min(o, c) - down[i];
    px[j + 3] = c;
    idle[i] = up[i] & 1;
    prev = c;
  }
  return { n, px, idle };
}

export const decode = async buf => decodeRaw(await gunzip(buf));

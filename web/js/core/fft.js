// Biến đổi Fourier nhanh cơ số 4, hỗ trợ mọi kích thước luỹ thừa của 4 (mặc định 1024).
// forward trả kết quả theo thứ tự đảo chữ số và inverse nhận đúng thứ tự đó, nên không tốn bước xếp lại.
// inverse chưa chia cho size.
export const SIZE = 1024;
const PLANS = new Map();

const MAX_SIZE = 1 << 30;

export function sizeFor(n) {
  if (!Number.isFinite(n) || n < 0) throw new RangeError('Kích thước FFT không hợp lệ');
  let s = SIZE;
  while (s < 2 * n) {
    if (s >= MAX_SIZE) throw new RangeError('Mẫu quá lớn cho biến đổi FFT');
    s <<= 2;
  }
  return s;
}

export function plan(size) {
  let cached = PLANS.get(size);
  if (cached) return cached;
  const cos = new Float64Array(size), sin = new Float64Array(size), mirror = new Int32Array(size);
  for (let k = 0; k < size; k++) { cos[k] = Math.cos(2 * Math.PI * k / size); sin[k] = Math.sin(2 * Math.PI * k / size); }
  const place = k => { let r = 0; for (let j = 1; j < size; j *= 4) { r = r * 4 + k % 4; k = k >> 2; } return r; };
  for (let k = 0; k < size; k++) mirror[place(k)] = place((size - k) % size);

  const forward = (re, im) => {
    for (let len = size, step = 1; len > 1; len >>= 2, step <<= 2) {
      const q = len >> 2;
      for (let k = 0; k < q; k++) {
        const c1 = cos[k * step], s1 = sin[k * step], c2 = cos[2 * k * step], s2 = sin[2 * k * step], c3 = cos[3 * k * step], s3 = sin[3 * k * step];
        for (let a = k; a < size; a += len) {
          const b = a + q, c = b + q, d = c + q;
          const r0 = re[a] + re[c], i0 = im[a] + im[c], r1 = re[a] - re[c], i1 = im[a] - im[c], r2 = re[b] + re[d], i2 = im[b] + im[d], r3 = im[b] - im[d], i3 = re[d] - re[b];
          re[a] = r0 + r2; im[a] = i0 + i2;
          let x = r1 + r3, y = i1 + i3; re[b] = x * c1 + y * s1; im[b] = y * c1 - x * s1;
          x = r0 - r2; y = i0 - i2; re[c] = x * c2 + y * s2; im[c] = y * c2 - x * s2;
          x = r1 - r3; y = i1 - i3; re[d] = x * c3 + y * s3; im[d] = y * c3 - x * s3;
        }
      }
    }
  };

  const inverse = (re, im) => {
    for (let len = 4, step = size >> 2; len <= size; len <<= 2, step >>= 2) {
      const q = len >> 2;
      for (let k = 0; k < q; k++) {
        const c1 = cos[k * step], s1 = sin[k * step], c2 = cos[2 * k * step], s2 = sin[2 * k * step], c3 = cos[3 * k * step], s3 = sin[3 * k * step];
        for (let a = k; a < size; a += len) {
          const b = a + q, c = b + q, d = c + q;
          const xb = re[b] * c1 - im[b] * s1, yb = im[b] * c1 + re[b] * s1, xc = re[c] * c2 - im[c] * s2, yc = im[c] * c2 + re[c] * s2, xd = re[d] * c3 - im[d] * s3, yd = im[d] * c3 + re[d] * s3;
          const r0 = re[a] + xc, i0 = im[a] + yc, r1 = re[a] - xc, i1 = im[a] - yc, r2 = xb + xd, i2 = yb + yd, r3 = yd - yb, i3 = xb - xd;
          re[a] = r0 + r2; im[a] = i0 + i2; re[b] = r1 + r3; im[b] = i1 + i3;
          re[c] = r0 - r2; im[c] = i0 - i2; re[d] = r1 - r3; im[d] = i1 - i3;
        }
      }
    }
  };

  cached = { size, mirror, forward, inverse };
  PLANS.set(size, cached);
  return cached;
}

const BASE = plan(SIZE);
export const MIRROR = BASE.mirror;
export const forward = BASE.forward;
export const inverse = BASE.inverse;

// Biến đổi Fourier nhanh 1024 điểm, cơ số 4, tính ngay trên hai mảng phần thực và phần ảo.
// forward trả kết quả theo thứ tự đảo chữ số và inverse nhận đúng thứ tự đó, nên không tốn bước xếp lại.
// inverse chưa chia cho SIZE.
export const SIZE = 1024;
const COS = new Float64Array(SIZE), SIN = new Float64Array(SIZE);
export const MIRROR = new Int32Array(SIZE); // chỗ của tần số -f, ứng với chỗ của tần số f
for (let k = 0; k < SIZE; k++) { COS[k] = Math.cos(2 * Math.PI * k / SIZE); SIN[k] = Math.sin(2 * Math.PI * k / SIZE); }
const place = k => { let r = 0; for (let j = 1; j < SIZE; j *= 4) { r = r * 4 + k % 4; k = k >> 2; } return r; };
for (let k = 0; k < SIZE; k++) MIRROR[place(k)] = place((SIZE - k) % SIZE);

export function forward(re, im) {
  for (let len = SIZE, step = 1; len > 1; len >>= 2, step <<= 2) {
    const q = len >> 2;
    for (let k = 0; k < q; k++) {
      const c1 = COS[k * step], s1 = SIN[k * step], c2 = COS[2 * k * step], s2 = SIN[2 * k * step], c3 = COS[3 * k * step], s3 = SIN[3 * k * step];
      for (let a = k; a < SIZE; a += len) {
        const b = a + q, c = b + q, d = c + q;
        const r0 = re[a] + re[c], i0 = im[a] + im[c], r1 = re[a] - re[c], i1 = im[a] - im[c], r2 = re[b] + re[d], i2 = im[b] + im[d], r3 = im[b] - im[d], i3 = re[d] - re[b];
        re[a] = r0 + r2; im[a] = i0 + i2;
        let x = r1 + r3, y = i1 + i3; re[b] = x * c1 + y * s1; im[b] = y * c1 - x * s1;
        x = r0 - r2; y = i0 - i2; re[c] = x * c2 + y * s2; im[c] = y * c2 - x * s2;
        x = r1 - r3; y = i1 - i3; re[d] = x * c3 + y * s3; im[d] = y * c3 - x * s3;
      }
    }
  }
}

export function inverse(re, im) {
  for (let len = 4, step = SIZE >> 2; len <= SIZE; len <<= 2, step >>= 2) {
    const q = len >> 2;
    for (let k = 0; k < q; k++) {
      const c1 = COS[k * step], s1 = SIN[k * step], c2 = COS[2 * k * step], s2 = SIN[2 * k * step], c3 = COS[3 * k * step], s3 = SIN[3 * k * step];
      for (let a = k; a < SIZE; a += len) {
        const b = a + q, c = b + q, d = c + q;
        const xb = re[b] * c1 - im[b] * s1, yb = im[b] * c1 + re[b] * s1, xc = re[c] * c2 - im[c] * s2, yc = im[c] * c2 + re[c] * s2, xd = re[d] * c3 - im[d] * s3, yd = im[d] * c3 + re[d] * s3;
        const r0 = re[a] + xc, i0 = im[a] + yc, r1 = re[a] - xc, i1 = im[a] - yc, r2 = xb + xd, i2 = yb + yd, r3 = yd - yb, i3 = xb - xd;
        re[a] = r0 + r2; im[a] = i0 + i2; re[b] = r1 + r3; im[b] = i1 + i3;
        re[c] = r0 - r2; im[c] = i0 - i2; re[d] = r1 - r3; im[d] = i1 - i3;
      }
    }
  }
}

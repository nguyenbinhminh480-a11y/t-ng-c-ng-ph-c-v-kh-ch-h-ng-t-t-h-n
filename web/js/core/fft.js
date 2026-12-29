// Biến đổi Fourier nhanh cơ số 4, hỗ trợ mọi kích thước luỹ thừa của 4 (mặc định 1024).
// forward trả kết quả theo thứ tự đảo chữ số và inverse nhận đúng thứ tự đó, nên không tốn bước xếp lại.
// inverse chưa chia cho size.
const SIZE = 1024;
/** @typedef {{ size: number, bytes: number, mirror: Int32Array, forward: (re: Float64Array, im: Float64Array) => void, inverse: (re: Float64Array, im: Float64Array) => void }} FftPlan */
/** @type {Map<number, FftPlan>} */
const PLANS = new Map();
const MAX_SIZE = 1 << 30;
/** Ngân sách RAM tối đa cho bộ nhớ đệm kế hoạch FFT (8 MiB). */
export const MAX_PLAN_BYTES = 8 * 1024 * 1024;
let planBytes = 0;

/** @param {number} size */
const isPowerOfFour = size => Number.isInteger(size) && size >= 4 && size <= MAX_SIZE && (size & (size - 1)) === 0 && (size & 0x55555555) !== 0;

/** Giải phóng toàn bộ bộ nhớ đệm kế hoạch FFT. */
export function clearFftPlans() {
  PLANS.clear();
  planBytes = 0;
}

/** Dung lượng byte hiện giữ bởi bộ nhớ đệm kế hoạch FFT. */
export function fftCacheBytes() {
  return planBytes;
}

/** @param {number} n @returns {number} */
export function sizeFor(n) {
  if (!Number.isFinite(n) || n < 0) throw new RangeError('Kích thước FFT không hợp lệ');
  let s = SIZE;
  while (s < 2 * n) {
    if (s >= MAX_SIZE) throw new RangeError('Mẫu quá lớn cho biến đổi FFT');
    s <<= 2;
  }
  return s;
}

/** @param {number} size @returns {FftPlan} */
export function plan(size) {
  if (!isPowerOfFour(size)) throw new RangeError(`Kích thước FFT phải là lũy thừa của 4 (nhận ${size})`);
  let cached = PLANS.get(size);
  if (cached) {
    PLANS.delete(size);
    PLANS.set(size, cached);
    return cached;
  }
  const cos = new Float64Array(size), sin = new Float64Array(size), mirror = new Int32Array(size);
  for (let k = 0; k < size; k++) { cos[k] = Math.cos(2 * Math.PI * k / size); sin[k] = Math.sin(2 * Math.PI * k / size); }
  /** @param {number} k @returns {number} */
  const place = k => { let r = 0; for (let j = 1; j < size; j *= 4) { r = r * 4 + k % 4; k = k >> 2; } return r; };
  for (let k = 0; k < size; k++) mirror[place(k)] = place((size - k) % size);
  // Những tầng cuối của phép biến đổi lớn là nhiều phép SIZE điểm trên từng mảnh liền nhau. Làm xong từng mảnh thì dữ liệu nằm trọn trong bộ nhớ đệm.
  const part = size > SIZE ? plan(SIZE) : null, least = part ? SIZE : 1;

  /** @param {Float64Array} re @param {Float64Array} im */
  const forward = (re, im) => {
    for (let len = size, step = 1; len > least; len >>= 2, step <<= 2) {
      const q = len >> 2;
      for (let k = 0; k < q; k++) {
        const c1 = /** @type {number} */ (cos[k * step]), s1 = /** @type {number} */ (sin[k * step]);
        const c2 = /** @type {number} */ (cos[2 * k * step]), s2 = /** @type {number} */ (sin[2 * k * step]);
        const c3 = /** @type {number} */ (cos[3 * k * step]), s3 = /** @type {number} */ (sin[3 * k * step]);
        for (let a = k; a < size; a += len) {
          const b = a + q, c = b + q, d = c + q;
          const ra = /** @type {number} */ (re[a]), ia = /** @type {number} */ (im[a]);
          const rb = /** @type {number} */ (re[b]), ib = /** @type {number} */ (im[b]);
          const rc = /** @type {number} */ (re[c]), ic = /** @type {number} */ (im[c]);
          const rd = /** @type {number} */ (re[d]), id = /** @type {number} */ (im[d]);
          const r0 = ra + rc, i0 = ia + ic, r1 = ra - rc, i1 = ia - ic, r2 = rb + rd, i2 = ib + id, r3 = ib - id, i3 = rd - rb;
          re[a] = r0 + r2; im[a] = i0 + i2;
          let x = r1 + r3, y = i1 + i3; re[b] = x * c1 + y * s1; im[b] = y * c1 - x * s1;
          x = r0 - r2; y = i0 - i2; re[c] = x * c2 + y * s2; im[c] = y * c2 - x * s2;
          x = r1 - r3; y = i1 - i3; re[d] = x * c3 + y * s3; im[d] = y * c3 - x * s3;
        }
      }
    }
    if (part) for (let a = 0; a < size; a += SIZE) part.forward(re.subarray(a, a + SIZE), im.subarray(a, a + SIZE));
  };

  /** @param {Float64Array} re @param {Float64Array} im */
  const inverse = (re, im) => {
    if (part) for (let a = 0; a < size; a += SIZE) part.inverse(re.subarray(a, a + SIZE), im.subarray(a, a + SIZE));
    for (let len = 4 * least, step = size / len; len <= size; len <<= 2, step >>= 2) {
      const q = len >> 2;
      for (let k = 0; k < q; k++) {
        const c1 = /** @type {number} */ (cos[k * step]), s1 = /** @type {number} */ (sin[k * step]);
        const c2 = /** @type {number} */ (cos[2 * k * step]), s2 = /** @type {number} */ (sin[2 * k * step]);
        const c3 = /** @type {number} */ (cos[3 * k * step]), s3 = /** @type {number} */ (sin[3 * k * step]);
        for (let a = k; a < size; a += len) {
          const b = a + q, c = b + q, d = c + q;
          const ra = /** @type {number} */ (re[a]), ia = /** @type {number} */ (im[a]);
          const rb = /** @type {number} */ (re[b]), ib = /** @type {number} */ (im[b]);
          const rc = /** @type {number} */ (re[c]), ic = /** @type {number} */ (im[c]);
          const rd = /** @type {number} */ (re[d]), id = /** @type {number} */ (im[d]);
          const xb = rb * c1 - ib * s1, yb = ib * c1 + rb * s1, xc = rc * c2 - ic * s2, yc = ic * c2 + rc * s2, xd = rd * c3 - id * s3, yd = id * c3 + rd * s3;
          const r0 = ra + xc, i0 = ia + yc, r1 = ra - xc, i1 = ia - yc, r2 = xb + xd, i2 = yb + yd, r3 = yd - yb, i3 = xb - xd;
          re[a] = r0 + r2; im[a] = i0 + i2; re[b] = r1 + r3; im[b] = i1 + i3;
          re[c] = r0 - r2; im[c] = i0 - i2; re[d] = r1 - r3; im[d] = i1 - i3;
        }
      }
    }
  };

  const bytes = cos.byteLength + sin.byteLength + mirror.byteLength;
  cached = { size, bytes, mirror, forward, inverse };
  if (bytes <= MAX_PLAN_BYTES) {
    while (planBytes + bytes > MAX_PLAN_BYTES && PLANS.size > 0) {
      const oldestKey = PLANS.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = PLANS.get(oldestKey);
      PLANS.delete(oldestKey);
      if (oldest) planBytes -= oldest.bytes;
    }
    PLANS.set(size, cached);
    planBytes += bytes;
  }
  return cached;
}

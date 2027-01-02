// Số học dùng chung của bộ kiểm định 0/1: đuôi phân phối, đếm mẫu, tương quan theo khoảng cách, phổ công suất.

/** Phần tử chắc chắn nằm trong mảng: nơi duy nhất nói với bộ kiểm kiểu rằng chỉ số không vượt biên.
 * @param {ArrayLike<number>} a @param {number} i @returns {number} */
export const at = (a, i) => /** @type {number} */ (a[i]);
/** @param {Float64Array | Int32Array | number[]} a @param {number} i @param {number} [by] */
export const add = (a, i, by = 1) => { a[i] = at(a, i) + by; };
/** @param {Iterable<number>} a */
export const sum = a => { let s = 0; for (const x of a) s += x; return s; };

/** Đuôi hai phía của phân phối chuẩn (Numerical Recipes, sai số tương đối dưới 1,2e-7). @param {number} z */
export function tail(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.5 * x);
  return Math.min(1, t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))));
}
/** Đuôi trên một phía. @param {number} z */
export const above = z => (z > 0 ? tail(z) / 2 : 1 - tail(z) / 2);

/** Đuôi khi bình phương k bậc, công thức đóng cho bậc nguyên. @param {number} x @param {number} k */
export function chi(x, k) {
  if (x <= 0) return 1;
  const odd = k % 2;
  let s = odd ? tail(Math.sqrt(x)) : 0, term = Math.exp(-x / 2) * (odd ? Math.sqrt(2 * x / Math.PI) : 1);
  for (let j = odd ? 3 : 2; j <= k; j += 2) { s += term; term *= x / j; }
  return Math.min(1, s);
}

/** Nhị thức hai phía: xác suất đồng xu tung n lần mà hai mặt chênh nhau từ |s| lần trở lên. @param {number} s @param {number} n */
export function coin(s, n) {
  let term = 2 ** -n, p = 0;
  for (let i = 0; i <= (n - Math.abs(s)) / 2; i++) { p += term; term *= (n - i) / (i + 1); }
  return Math.min(1, 2 * p);
}

/** Đuôi Kolmogorov–Smirnov của độ lệch lớn nhất d trên n điểm. @param {number} d @param {number} n */
export function ks(d, n) {
  const q = (Math.sqrt(n) + 0.12 + 0.11 / Math.sqrt(n)) * d;
  let s = 0;
  for (let k = 1; k <= 64; k++) s += (k % 2 ? 2 : -2) * Math.exp(-2 * k * k * q * q);
  return q > 0 ? Math.min(1, Math.max(0, s)) : 1;
}

/** Xác suất có ít nhất một trong k lần thử rơi vào đuôi p. @param {number} p @param {number} k */
export const among = (p, k) => 1 - (1 - p) ** k;

/** Đếm các từ m nến: cách nhau m nến là rời nhau, cách 1 là chồng nhau; ring thì cuối chuỗi nối về đầu.
 * @param {Uint8Array} x @param {number} m @param {{ step?: number, from?: number, ring?: boolean }} [how] */
export function words(x, m, { step = m, from = 0, ring = false } = {}) {
  const n = x.length, last = ring ? n : n - m + 1, seen = new Float64Array(1 << m);
  for (let i = from; i < last; i += step) add(seen, word(x, i, m));
  return seen;
}
/** Từ m nến bắt đầu ở nến i, đọc như số nhị phân. @param {Uint8Array} x @param {number} i @param {number} m */
export function word(x, i, m) {
  let w = 0;
  for (let j = i; j < i + m; j++) w = (w << 1) | at(x, j % x.length);
  return w;
}

/** Khi bình phương của các ô đếm được so với xác suất odds; bỏ odds thì mọi ô như nhau.
 * @param {ArrayLike<number> & Iterable<number>} seen @param {ArrayLike<number>} [odds] */
export function misfit(seen, odds) {
  const n = sum(seen);
  let s = 0;
  for (let i = 0; i < seen.length; i++) { const want = n * (odds ? at(odds, i) : 1 / seen.length); s += (at(seen, i) - want) ** 2 / want; }
  return s;
}

/** Tỉ số hợp lý của bảng 2×2 [a, b, c, d]: hàng có giúp đoán cột không. @param {ArrayLike<number> & Iterable<number>} c */
export function linked(c) {
  const n = sum(c);
  let g = 0;
  for (let i = 0; i < 4; i++) { const k = at(c, i); if (k) g += 2 * k * Math.log(k * n / ((k + at(c, i ^ 1)) * (k + at(c, i ^ 2)))); }
  return g;
}

/** Tổng a[i]·b[i] trên cả chiều dài của a. @param {Float64Array} a @param {Float64Array} b */
export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += at(a, i) * at(b, i);
  return s;
}
/** Tổng a[t]·a[t - k]. @param {Float64Array} a @param {number} k */
export const echo = (a, k) => dot(a.subarray(k), a);
/** Tương quan ở mọi khoảng cách từ a tới b: độ lệch chuẩn hoá lớn nhất. @param {Float64Array} z @param {number} a @param {number} b */
export function loudest(z, a, b) {
  let top = 0;
  for (let k = a; k <= b; k++) top = Math.max(top, Math.abs(echo(z, k)) / Math.sqrt(z.length - k));
  return top;
}
/** Ljung–Box của chuỗi đã trừ trung bình, khoảng cách from tới to. @param {Float64Array} m @param {number} to @param {number} [from] */
export function ljung(m, to, from = 1) {
  const n = m.length, all = echo(m, 0);
  let q = 0;
  for (let k = from; k <= to; k++) q += (echo(m, k) / all) ** 2 / (n - k);
  return q * n * (n + 2);
}

/** Chẵn lẻ: tích chiều của nến này với các nến cách nó lags, chuẩn hoá. @param {Float64Array} z @param {readonly number[]} lags */
export function parity(z, lags) {
  const far = Math.max(...lags);
  let s = 0;
  for (let t = far; t < z.length; t++) { let p = at(z, t); for (const k of lags) p *= at(z, t - k); s += p; }
  return Math.abs(s) / Math.sqrt(z.length - far);
}

/** Độ dốc bình phương tối thiểu. @param {number[]} xs @param {number[]} ys */
export function slope(xs, ys) {
  const mx = sum(xs) / xs.length, my = sum(ys) / ys.length;
  let a = 0, b = 0;
  xs.forEach((x, i) => { a += (x - mx) * (at(ys, i) - my); b += (x - mx) ** 2; });
  return a / b;
}

/** Thứ hạng của từng số, trải đều từ -1 tới 1. @param {Float64Array} a */
export function ranks(a) {
  const n = a.length, out = new Float64Array(n);
  Array.from(a, (_, i) => i).sort((i, j) => at(a, i) - at(a, j)).forEach((i, k) => { out[i] = (2 * k + 1) / n - 1; });
  return out;
}
/** Chiều y có nghiêng theo trọng số w không: |Σwy| chuẩn hoá. @param {Float64Array} w @param {Float64Array} y */
export function pull(w, y) {
  let s = 0, v = 0;
  w.forEach((a, i) => { s += a * at(y, i); v += a * a; });
  return v ? Math.abs(s) / Math.sqrt(v) : 0;
}

/** Phổ công suất |X[k]|², k từ 0 tới n/2 - 1; n là luỹ thừa của 2, thiếu thì độn số 0 (Cooley–Tukey cơ số 2). @param {Float64Array} x @param {number} n */
export function power(x, n) {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0, j = 0; i < x.length; i++) { re[j] = at(x, i); let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; }
  for (let half = 1; half < n; half *= 2) for (let k = 0; k < half; k++) {
    const c = Math.cos(Math.PI * k / half), s = -Math.sin(Math.PI * k / half);
    for (let i = k; i < n; i += 2 * half) {
      const j = i + half, a = at(re, j) * c - at(im, j) * s, b = at(re, j) * s + at(im, j) * c, p = at(re, i), q = at(im, i);
      re[i] = p + a; im[i] = q + b; re[j] = p - a; im[j] = q - b;
    }
  }
  return re.subarray(0, n / 2).map((a, k) => a * a + at(im, k) ** 2);
}

// Khung nến: nến thứ mấy mở lúc nào, và gộp nến khung nhỏ thành nến khung lớn. Không phụ thuộc trình duyệt.
//
// Sàn dựng mọi khung từ cùng những giao dịch, nên nến 1 giờ đúng bằng 60 nến 1 phút gộp lại. Nhờ vậy ai đã tải khung nhỏ
// thì khỏi tải khung lớn. tests/data.test.js gộp lại cả kho để chắc rằng nến nào cũng đúng như thế.
//
// Khung là một mục của danh mục kho: { start: giờ mở nến đầu, step: độ dài nến, 0 nếu là khung tháng, end: giờ đóng nến cuối }.
// Dãy nến là { first: thứ tự của nến đầu trong khung, px: [o,h,l,c, ...], idle }.
const DAY = 864e5;
/** @param {number} ms @returns {number} */
const month = ms => { const d = new Date(ms); return (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth(); };

/** @param {FrameGrid} grid @param {number} i @returns {number} */
export const timeOf = ({ start, step }, i) => step ? start + i * step : Date.UTC(1970, month(start) + i, 1);
/** @param {FrameGrid} grid @param {number} ms @returns {number} */
export const slot = ({ start, step }, ms) => step ? Math.floor((ms - start) / step) : month(ms) - month(start);

/** Khung c có gộp được từ khung f không: nến của c phải gồm trọn những nến của f, và f phải phủ hết c.
 * @param {FrameGrid & { end: number }} f @param {FrameGrid & { end: number }} c @returns {boolean} */
export const nests = (f, c) => f.step > 0 && f.step !== c.step && (c.step || DAY) % f.step === 0 && (timeOf(c, 1) - f.start) % f.step === 0 && slot(c, f.start) === 0 && f.end >= c.end;

/** Gộp một dãy nến khung f thành nến khung c. Hai nến ở hai đầu có thể mới được một phần, weave sẽ ghép nốt với dãy bên cạnh.
 * kernel: có khi cả dãy là khối mà nhân WebAssembly đang giữ, khi đó nhân gộp nhanh gấp nhiều lần.
 * @param {FoldRun & { kernel?: KernelLike | null | undefined }} run @param {FrameGrid} f @param {FrameGrid} c @returns {FoldRun} */
export function fold({ first, px, idle, kernel }, f, c) {
  const n = idle.length, at = slot(c, timeOf(f, first)), m = slot(c, timeOf(f, first + n - 1)) - at + 1, many = c.step / f.step;
  /** @param {number} k */
  const after = k => (timeOf(c, at + k + 1) - f.start) / f.step - first; // nến khung f đầu tiên không còn thuộc nến ra thứ k
  if (kernel && many) return { first: at, ...kernel.fold(px, after(0), many, m) };
  const out = new Int32Array(4 * m), quiet = new Uint8Array(m);
  for (let k = 0, i = 0, next = 0; k < m; k++) {
    next = k && many ? next + many : after(k);
    const end = Math.min(n, next);
    while (i < end - 1 && idle[i]) i++; // giá mở là của giao dịch đầu tiên, nên bỏ những nến không giao dịch đứng trước nó
    let j = 4 * i, h = /** @type {number} */ (px[j + 1]), l = /** @type {number} */ (px[j + 2]);
    out[4 * k] = /** @type {number} */ (px[j]); quiet[k] = /** @type {number} */ (idle[i]);
    for (i = end; j < 4 * end - 4;) { // sau đó thì nến không giao dịch không đổi gì
      j += 4;
      const up = /** @type {number} */ (px[j + 1]) - h, down = /** @type {number} */ (px[j + 2]) - l;
      h += up & ~(up >> 31); l += down & down >> 31; // lấy số lớn, số nhỏ mà không rẽ nhánh: máy đoán sai nhánh thì tốn gấp ba
    }
    out[4 * k + 1] = h; out[4 * k + 2] = l; out[4 * k + 3] = /** @type {number} */ (px[j + 3]);
  }
  return { first: at, px: out, idle: quiet };
}

/** Ghép các dãy, theo thứ tự thời gian, thành đúng những nến [first, first + n). Nến nằm vắt qua hai dãy thì gộp hai phần; hai dãy chồng lên nhau cũng không sao.
 * seam: { at, px } nến phải lấy theo danh mục chứ không gộp, vì nó chứa lúc đổi sàn.
 * @param {readonly FoldRun[]} parts @param {number} first @param {number} n @param {SeamCandle | null} [seam] @returns {CandleBlock} */
export function weave(parts, first, n, seam) {
  const px = new Int32Array(4 * n), idle = new Uint8Array(n);
  let have = 0;
  for (const p of parts) {
    let i = Math.max(0, first - p.first), k = p.first + i - first, size = Math.min(p.idle.length - i, n - k);
    if (k > have) break;
    if (size <= 0) continue;
    if (k < have - 1) {
      // Nến trước biên cuối đã trọn vẹn: chỉ thay nếu trước đó là nến nghỉ mà đoạn sau có giao dịch.
      const stop = Math.min(have - 1, k + size);
      let upgraded = -1;
      for (; k < stop; i++, k++, size--) {
        if (idle[k] && !p.idle[i]) {
          px.set(p.px.subarray(4 * i, 4 * i + 4), 4 * k);
          idle[k] = 0;
          upgraded = px[4 * k + 3] ?? 0;
        } else if (upgraded >= 0 && idle[k]) {
          px.fill(upgraded, 4 * k, 4 * k + 4);
        } else {
          upgraded = -1;
        }
      }
      if (upgraded >= 0) for (let m = k; m < have && idle[m]; m++) px.fill(upgraded, 4 * m, 4 * m + 4);
      if (size <= 0) continue;
    }
    if (k < have && !idle[k]) {
      px[4 * k + 1] = Math.max(/** @type {number} */ (px[4 * k + 1]), /** @type {number} */ (p.px[4 * i + 1]));
      px[4 * k + 2] = Math.min(/** @type {number} */ (px[4 * k + 2]), /** @type {number} */ (p.px[4 * i + 2]));
      px[4 * k + 3] = /** @type {number} */ (p.px[4 * i + 3]);
      i++; k++; size--;
    }
    if (size > 0) {
      px.set(p.px.subarray(4 * i, 4 * (i + size)), 4 * k); idle.set(p.idle.subarray(i, i + size), k);
      have = Math.max(have, k + size);
    }
  }
  if (have < n) throw new Error('Thiếu nến để gộp thành khung lớn');
  if (seam && seam.at >= first && seam.at < first + n) { px.set(seam.px, 4 * (seam.at - first)); idle[seam.at - first] = 0; }
  return { n, px, idle };
}

// Khung thời gian: ánh xạ chỉ số <-> mốc giờ và gộp dãy nến khung nhỏ thành khung lớn.
import { OHLC } from './candles.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
const DAY_MS = 864e5;

/** @param {number} ms @returns {number} */
function monthIndex(ms) {
  const date = new Date(ms);
  return (date.getUTCFullYear() - 1970) * 12 + date.getUTCMonth();
}

/** Giờ mở (ms UTC) của cây nến thứ i trong lưới khung.
 * @param {FrameGrid} grid @param {number} i @returns {number} */
export const timeOf = ({ start, step }, i) => (
  step ? start + i * step : Date.UTC(1970, monthIndex(start) + i, 1)
);

/** Chỉ số cây nến chứa mốc giờ ms trong lưới khung.
 * @param {FrameGrid} grid @param {number} ms @returns {number} */
export const slot = ({ start, step }, ms) => (
  step ? Math.floor((ms - start) / step) : monthIndex(ms) - monthIndex(start)
);

/** Kiểm tra khung c có gộp trọn vẹn được từ khung nhỏ hơn f hay không.
 * @param {FrameGrid & { end: number }} fineGrid @param {FrameGrid & { end: number }} coarseGrid @returns {boolean} */
export const nests = (fineGrid, coarseGrid) => (
  fineGrid.step > 0
  && fineGrid.step !== coarseGrid.step
  && (coarseGrid.step || DAY_MS) % fineGrid.step === 0
  && (timeOf(coarseGrid, 1) - fineGrid.start) % fineGrid.step === 0
  && slot(coarseGrid, fineGrid.start) === 0
  && fineGrid.end >= coarseGrid.end
);

/** Gộp một dãy nến khung nhỏ thành dãy nến khung lớn (hai đầu có thể khuyết và sẽ được weave ghép tiếp).
 * kernel: có khi cả dãy là khối mà nhân WebAssembly đang giữ, khi đó nhân gộp nhanh gấp nhiều lần.
 * @param {FoldRun & { kernel?: KernelLike | null | undefined }} run @param {FrameGrid} fromGrid @param {FrameGrid} toGrid @returns {FoldRun} */
export function fold({ first, px, idle, kernel }, fromGrid, toGrid) {
  const count = idle.length;
  const firstCoarse = slot(toGrid, timeOf(fromGrid, first));
  const coarseCount = slot(toGrid, timeOf(fromGrid, first + count - 1)) - firstCoarse + 1;
  const many = toGrid.step / fromGrid.step;
  /** Nến khung nhỏ đầu tiên không còn thuộc nến ra thứ k. @param {number} k */
  const after = k => (timeOf(toGrid, firstCoarse + k + 1) - fromGrid.start) / fromGrid.step - first;
  if (kernel && many) return { first: firstCoarse, ...kernel.fold(px, after(0), many, coarseCount) };

  const outPx = new Int32Array(STRIDE * coarseCount);
  const outIdle = new Uint8Array(coarseCount);
  for (let k = 0, i = 0, next = 0; k < coarseCount; k++) {
    next = k && many ? next + many : after(k);
    const end = Math.min(count, next);
    // Giá mở là của giao dịch đầu tiên, nên bỏ những nến không giao dịch đứng trước nó; đứng sau thì chúng không đổi gì.
    while (i < end - 1 && idle[i]) i++;
    let j = STRIDE * i;
    let high = /** @type {number} */ (px[j + HIGH]);
    let low = /** @type {number} */ (px[j + LOW]);
    const dst = STRIDE * k;
    outPx[dst + OPEN] = /** @type {number} */ (px[j + OPEN]);
    outIdle[k] = /** @type {number} */ (idle[i]);
    // Lấy số lớn, số nhỏ mà không rẽ nhánh: máy đoán sai nhánh thì tốn gấp ba.
    for (i = end; j < STRIDE * (end - 1);) {
      j += STRIDE;
      const up = /** @type {number} */ (px[j + HIGH]) - high;
      const down = /** @type {number} */ (px[j + LOW]) - low;
      high += up & ~(up >> 31);
      low += down & (down >> 31);
    }
    outPx[dst + HIGH] = high;
    outPx[dst + LOW] = low;
    outPx[dst + CLOSE] = /** @type {number} */ (px[j + CLOSE]);
  }
  return { first: firstCoarse, px: outPx, idle: outIdle };
}

/** Ghép các dãy đã gộp theo thứ tự thời gian thành đủ n nến [first, first + n), xử lý cả biên nối và mốc đổi sàn.
 * @param {readonly FoldRun[]} parts @param {number} first @param {number} n @param {SeamCandle | null} [seam]
 * @returns {CandleBlock} */
export function weave(parts, first, n, seam) {
  const px = new Int32Array(STRIDE * n);
  const idle = new Uint8Array(n);
  let filled = 0;

  for (const part of parts) {
    let src = Math.max(0, first - part.first);
    let dst = part.first + src - first;
    let len = Math.min(part.idle.length - src, n - dst);
    if (dst > filled) break;
    if (len <= 0) continue;

    if (dst < filled - 1) {
      const stop = Math.min(filled - 1, dst + len);
      let upgradedClose = -1;
      for (; dst < stop; src++, dst++, len--) {
        if (idle[dst] && !part.idle[src]) {
          px.set(part.px.subarray(STRIDE * src, STRIDE * (src + 1)), STRIDE * dst);
          idle[dst] = 0;
          upgradedClose = px[STRIDE * dst + CLOSE] ?? 0;
        } else if (upgradedClose >= 0 && idle[dst]) {
          px.fill(upgradedClose, STRIDE * dst, STRIDE * (dst + 1));
        } else {
          upgradedClose = -1;
        }
      }
      if (upgradedClose >= 0) {
        for (let m = dst; m < filled && idle[m]; m++) {
          px.fill(upgradedClose, STRIDE * m, STRIDE * (m + 1));
        }
      }
      if (len <= 0) continue;
    }

    if (dst < filled && !idle[dst]) {
      const dstBase = STRIDE * dst;
      const srcBase = STRIDE * src;
      px[dstBase + HIGH] = Math.max(
        /** @type {number} */ (px[dstBase + HIGH]),
        /** @type {number} */ (part.px[srcBase + HIGH]),
      );
      px[dstBase + LOW] = Math.min(
        /** @type {number} */ (px[dstBase + LOW]),
        /** @type {number} */ (part.px[srcBase + LOW]),
      );
      px[dstBase + CLOSE] = /** @type {number} */ (part.px[srcBase + CLOSE]);
      src++;
      dst++;
      len--;
    }

    if (len > 0) {
      px.set(part.px.subarray(STRIDE * src, STRIDE * (src + len)), STRIDE * dst);
      idle.set(part.idle.subarray(src, src + len), dst);
      filled = Math.max(filled, dst + len);
    }
  }

  if (filled < n) throw new Error('Thiếu nến để gộp thành khung lớn');
  if (seam && seam.at >= first && seam.at < first + n) {
    const seamOffset = seam.at - first;
    px.set(seam.px, STRIDE * seamOffset);
    idle[seamOffset] = 0;
  }
  return { n, px, idle };
}

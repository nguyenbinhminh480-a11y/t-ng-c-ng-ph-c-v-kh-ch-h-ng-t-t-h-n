// Nền chuyển sắc từ trên xuống dưới: san về một màu, để mọi bước sau được coi nền là một màu.
import { median } from './color.js';

const ROWS = 64, LEAST = 5; // số hàng lấy mẫu; nền đổi ít hơn chừng này thì coi như một màu

/** Màu có nhiều điểm nhất trong hàng y: đếm theo ô 8 mức rồi lấy trung bình trong ô đông nhất.
 * @param {Pick<ReaderView, 'w' | 'd'>} view @param {number} y @returns {RgbTuple} */
function common({ w, d }, y) {
  /** @type {Map<number, [number, number, number, number]>} */
  const tally = new Map(), step = Math.max(1, Math.floor(w / 400));
  /** @type {[number, number, number, number]} */
  let most = [0, 0, 0, 0];
  for (let x = 0; x < w; x += step) {
    const p = 4 * (y * w + x), r = /** @type {number} */ (d[p]), g = /** @type {number} */ (d[p + 1]), b = /** @type {number} */ (d[p + 2]), key = (r >> 3) << 10 | (g >> 3) << 5 | b >> 3;
    let o = tally.get(key); if (!o) tally.set(key, o = [0, 0, 0, 0]);
    o[0]++; o[1] += r; o[2] += g; o[3] += b; if (o[0] > most[0]) most = o;
  }
  return [most[1] / most[0], most[2] / most[0], most[3] / most[0]];
}

/** Đường thẳng khớp với phần đông số điểm (trung vị của mọi độ dốc), nên hàng bị nến hay thanh nút che không kéo lệch được.
 * @param {ReadonlyArray<[number, number]>} points @returns {(y: number) => number} */
function line(points) {
  const slopes = points.flatMap(([y0, v0], i) => points.slice(i + 1).map(([y1, v1]) => (v1 - v0) / (y1 - y0)));
  const a = median(slopes), b = median(points.map(([y, v]) => v - a * y));
  return y => a * y + b;
}

/** @param {ReaderView} v @returns {ReaderView} */
export function flat(v) {
  const { w, h, d } = v, seen = [...new Set(Array.from({ length: ROWS }, (_, i) => Math.floor((i + 0.5) * h / ROWS)))].map(y => ({ y, c: common(v, y) }));
  const r = line(seen.map(({ y, c }) => [y, c[0]])), g = line(seen.map(({ y, c }) => [y, c[1]])), b = line(seen.map(({ y, c }) => [y, c[2]]));
  const fits = seen.filter(({ y, c }) => Math.abs(r(y) - c[0]) < 4 && Math.abs(g(y) - c[1]) < 4 && Math.abs(b(y) - c[2]) < 4).length;
  if (Math.max(...[r, g, b].map(f => Math.abs(f(h) - f(0)))) < LEAST || fits < ROWS / 2) return v;
  const out = new Uint8ClampedArray(d), mr = r(h / 2), mg = g(h / 2), mb = b(h / 2);
  for (let y = 0, p = 0; y < h; y++) {
    const r0 = r(y), g0 = g(y), b0 = b(y);
    for (let x = 0; x < w; x++, p += 4) {
      const pr = /** @type {number} */ (d[p]), pg = /** @type {number} */ (d[p + 1]), pb = /** @type {number} */ (d[p + 2]);
      const part = Math.max(0, 1 - Math.sqrt((pr - r0) ** 2 + (pg - g0) ** 2 + (pb - b0) ** 2) / 200); // điểm càng khác nền thì càng ít nền trong đó: nét vẽ đặc giữ nguyên màu
      out[p] = pr + (mr - r0) * part; out[p + 1] = pg + (mg - g0) * part; out[p + 2] = pb + (mb - b0) * part;
    }
  }
  return { ...v, d: out };
}

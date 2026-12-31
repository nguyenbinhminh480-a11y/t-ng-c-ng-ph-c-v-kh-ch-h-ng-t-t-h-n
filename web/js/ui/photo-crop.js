// Thao tác ảnh, tính khung cắt, lấy mẫu màu nến và kết xuất Canvas 2D cho Photo.
import { $ } from './dom.js';
import { fit } from './draw.js';
import { MARKS, outline } from './photo-marks.js';

const PICK_RADIUS_PX = 4;

/** @param {number} v @param {number} hi */
export const clip = (v, hi) => Math.max(0, Math.min(hi, v));

/** Khổ ảnh, xem từ phần đầu tệp chứ chưa mở hẳn: một tệp 25 KB có thể mở ra 200 triệu điểm, tốn 800 MB và làm chết trang trên điện thoại.
 * @param {Blob} blob @returns {Promise<[number, number]>} */
export async function readImageExtent(blob) {
  let url = '';
  try {
    const img = new Image();
    url = URL.createObjectURL(blob);
    await new Promise(ok => {
      img.onload = img.onerror = ok;
      img.src = url;
    });
    return [img.naturalWidth, img.naturalHeight];
  } catch {
    return [0, 0]; // không xem được thì để bước mở hẳn quyết định
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** Tính hình chữ nhật vùng khoanh từ góc đầu tới điểm hiện tại trong biên ảnh.
 * @param {[number, number]} from @param {[number, number]} pt @param {number} width @param {number} height @returns {CropRect} */
export function buildCropBox([a, b], [x, y], width, height) {
  const l = clip(Math.min(x, a), width);
  const r = clip(Math.max(x, a), width);
  const t = clip(Math.min(y, b), height);
  const u = clip(Math.max(y, b), height);
  return { x: l, y: t, w: r - l, h: u - t };
}

/** Lấy màu xuất hiện nhiều nhất quanh điểm chạm (có trọng số khoảng cách từ đúng pixel chạm).
 * @param {HTMLCanvasElement} image @param {number} x @param {number} y @returns {RgbTuple | null} */
export function sampleCandleColor(image, x, y) {
  const ctx = image.getContext('2d');
  if (!ctx) return null;
  const { width: W, height: H } = image;
  const cx = Math.round(clip(x, W - 1));
  const cy = Math.round(clip(y, H - 1));
  const x0 = Math.max(0, cx - PICK_RADIUS_PX);
  const y0 = Math.max(0, cy - PICK_RADIUS_PX);
  const w = Math.min(W, cx + PICK_RADIUS_PX + 1) - x0;
  const h = Math.min(H, cy + PICK_RADIUS_PX + 1) - y0;
  const d = ctx.getImageData(x0, y0, w, h).data;
  /** @type {Map<number, { n: number, c: RgbTuple }>} */
  const seen = new Map();
  const tx = cx - x0;
  const ty = cy - y0;
  for (let py = 0, i = 0; py < h; py++) {
    for (let px = 0; px < w; px++, i += 4) {
      if (d[i + 3] === 0) continue;
      /** @type {RgbTuple} */
      const c = [/** @type {number} */ (d[i]), /** @type {number} */ (d[i + 1]), /** @type {number} */ (d[i + 2])];
      const key = (c[0] >> 4) << 8 | (c[1] >> 4) << 4 | (c[2] >> 4);
      const s = seen.get(key) || { n: 0, c };
      s.n += 1 / (1 + Math.hypot(px - tx, py - ty));
      seen.set(key, s);
    }
  }
  const top = [...seen.values()].sort((a, b) => b.n - a.n)[0];
  return top ? top.c : null;
}

/** Kết xuất ảnh gốc, dấu cộng bàn phím, vùng khoanh, khung nến và vùng che ngoài mẫu lên Canvas 2D.
 * @param {HTMLCanvasElement} canvas
 * @param {{ image: HTMLCanvasElement, candles: readonly ReadChartCandle[], cursor: [number, number] | null, box: CropRect | null, width: number, pitch: number, span: [number, number] | null, selected: number }} state */
export function renderPhotoCanvas(canvas, { image, candles, cursor, box, width, pitch, span, selected }) {
  const cw = canvas.parentElement?.clientWidth ?? 0;
  if (!cw) return false;
  const cssH = cw * image.height / image.width;
  canvas.style.height = `${cssH}px`;
  const { g, w } = fit(canvas, cssH);
  const k = w / image.width;
  const H = image.height * k;
  g.drawImage(image, 0, 0, w, H);
  const aim = $('aim');
  aim.hidden = !cursor;
  if (cursor) {
    aim.style.left = `${cursor[0] * k}px`;
    aim.style.top = `${cursor[1] * k}px`;
  }
  if (box) {
    const { x, y, w: a, h: b } = box;
    g.fillStyle = MARKS.dim;
    g.beginPath();
    g.rect(0, 0, w, H);
    g.rect(x * k, y * k, a * k, b * k);
    g.fill('evenodd');
    g.strokeStyle = MARKS.text;
    g.lineWidth = 1.5;
    g.strokeRect(x * k, y * k, a * k, b * k);
  }
  if (!candles.length) return false;
  if (/** @type {HTMLInputElement} */ ($('show-marks')).checked) {
    candles.forEach((c, i) => outline(g, c, width, { k, line: i === selected ? 2.5 : 1 }));
  }
  const last = candles.length - 1;
  const [a, b] = span ?? [0, last];
  const half = pitch / 2;
  g.fillStyle = MARKS.dim;
  const leftC = candles[Math.min(a, last)];
  const rightC = candles[b];
  if (a > 0 && leftC) g.fillRect(0, 0, (leftC.x - half) * k, H);
  if (b < last && rightC) g.fillRect((rightC.x + half) * k, 0, w, H);
  return true;
}

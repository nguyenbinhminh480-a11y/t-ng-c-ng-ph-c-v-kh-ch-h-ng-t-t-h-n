// Thứ người dùng đặt đè lên nến: ô nhãn đặc màu (giá chốt lời, lệnh đang treo, Buy, Sell) che hẳn nến ở dưới, vạch đứng (mốc giờ, phiên) đi qua giữa cây nến. Chúng hay cùng màu nến nên bị đọc thành thân, thành râu.
// Tô chỗ ấy bằng một màu không giống nến nào thì bộ đọc hiểu là "có thứ khác che, dưới đó có gì thì không biết".
import { apart, dot, len2, median, minus, whole } from './color.js';

const STRONG = 6400; // khác nền từ chừng này (bình phương khoảng cách) mới đủ đậm để là ô nhãn
const FAINT = 400; // khác nền chưa tới chừng này thì không thể thuộc về một nhãn nào
const ALIKE = 3600; // hai điểm khác nhau dưới chừng này thì cùng một màu nhãn, kể cả sau khi nén JPEG
const LEAST = 14; // ô nhãn rộng ít nhất chừng này
/** Chữ trong nhãn trắng hoặc đen. @type {readonly RgbTuple[]} */ const INKS = [[255, 255, 255], [0, 0, 0]];

/** Thân và râu từng cây theo hàng, cột của vùng đang đọc. @param {ReaderView} v @param {ReadChartResult} seen @returns {LocalCandle[]} */
export const local = ({ x, y }, { candles }) => candles.map(c => ({ x: c.x - x, high: -c.h - y, top: -Math.max(c.o, c.c) - y, bottom: -Math.min(c.o, c.c) - y, low: -c.l - y, up: c.c >= c.o }));

/** Trong tám màu ở góc khối màu, màu khác hướng với cả hai màu nến nhất. @param {ReadChartResult['colors']} colors @returns {RgbTuple} */
function blank({ bg, up, down }) {
  const inks = [up, down].map(c => minus(c, bg)); let best = bg, most = -1;
  for (let i = 0; i < 8; i++) {
    const c = /** @type {RgbTuple} */ ([i & 1 ? 255 : 0, i & 2 ? 255 : 0, i & 4 ? 255 : 0]), z = minus(c, bg);
    const far = Math.min(...inks.map(u => { const l = len2(u); if (!l) return Infinity; const t = dot(z, u) / l; return len2([z[0] - t * u[0], z[1] - t * u[1], z[2] - t * u[2]]) / l; }));
    if (far > most) { most = far; best = c; }
  }
  return best;
}

/** Vạch đứng suốt chiều cao khung thì trông như râu dài tới hai mép: cột nào kín một màu từ mép này tới mép kia, và vượt hẳn ra ngoài mọi cây khác, là vạch chứ không phải râu.
 * @param {ReaderView} v @param {readonly LocalCandle[]} cs @param {ReadChartResult} seen @returns {[number, number, number][]} [cột, từ hàng, tới hàng], chừa thân nến */
function posts({ w, h, d }, cs, { width, colors: { bg, up, down } }) {
  const strong = 0.16 * Math.min(len2(minus(up, bg)), len2(minus(down, bg))), y0 = Math.max(0, Math.floor(Math.min(...cs.map(c => c.high)))), y1 = Math.min(h - 1, Math.ceil(Math.max(...cs.map(c => c.low))));
  /** @param {number} x @param {number} y */
  const on = (x, y) => y >= 0 && y < h && apart(d, 4 * (y * w + x), bg) > strong;
  /** Đi từ hàng y tới hết chỗ kín mực, cho qua lỗ một điểm. @param {number} x @param {number} y @param {1 | -1} step */
  const reach = (x, y, step) => { while (on(x, y + step) || on(x, y + 2 * step)) y += step; return y; };
  /** Hàng này là mép khung, hay một vạch ngang dài. @param {number} y */
  const rim = y => { if (y < 0 || y >= h) return true; let n = 0; for (let x = 0; x < w; x += 3) if (apart(d, 4 * (y * w + x), bg) > 100) n++; return n * 3 > w * 0.5; };
  /** Râu dài nối với cột khối lượng ở dưới thì có hai màu, vạch thì một màu. @param {number} x @param {number} a @param {number} top @param {number} bottom @param {number} b */
  const even = (x, a, top, bottom, b) => {
    /** @type {RgbTuple[]} */ const px = [];
    for (let y = a, p = 4 * (y * w + x); y <= b; y++, p += 4 * w) if (y < top || y > bottom) px.push([/** @type {number} */ (d[p]), /** @type {number} */ (d[p + 1]), /** @type {number} */ (d[p + 2])]);
    const mid = middle(px); return px.filter(c => len2(minus(c, mid)) < 2500).length >= px.length * 0.9;
  };
  /** @type {{ c: LocalCandle, x: number, a: number, b: number, top: number, bottom: number }[]} */ const found = [];
  for (const c of cs) {
    if (c.high > y0 + 3 && c.low < y1 - 3) continue;
    const r = Math.max(3, width / 2), top = Math.max(0, Math.min(h - 1, Math.round(c.top))), bottom = Math.max(0, Math.min(h - 1, Math.round(c.bottom)));
    for (let x = Math.max(0, Math.floor(c.x - r)); x < Math.min(w, c.x + r); x++) {
      if (!on(x, top) && !on(x, top - 1)) continue;
      const a = reach(x, top, -1), b = reach(x, bottom, 1);
      if (top - a > 3 && b - bottom > 3 && [a - 1, a, a + 1, a + 2].some(rim) && [b + 1, b, b - 1, b - 2].some(rim) && even(x, a, top, bottom, b)) found.push({ c, x, a, b, top, bottom });
    }
  }
  const held = new Set(found.map(o => o.c)), rest = cs.filter(c => !held.has(c)), high = Math.min(...rest.map(c => c.high)), low = Math.max(...rest.map(c => c.low)), far = 0.02 * (low - high);
  return found.flatMap(o => !rest.length || (o.a < high - far && o.b > low + far) ? [[o.x, o.a, o.top - 1], [o.x, o.bottom + 1, o.b]] : []);
}

/** Màu đứng giữa, từng kênh một. @param {readonly RgbTuple[]} px @returns {RgbTuple} */
export const middle = px => [median(px.map(c => c[0])), median(px.map(c => c[1])), median(px.map(c => c[2]))];

/** Những vệt cùng màu xếp chồng lên nhau thành một khối, có thể đứt quãng ở những hàng có chữ. @param {ReaderView} v @param {readonly LocalCandle[]} cs @param {ReadChartResult} seen @returns {CoverBox[]} */
function stacks({ w, h, d }, cs, { width, colors: { bg } }) {
  const head = /** @type {LocalCandle} */ (cs[0]), tail = /** @type {LocalCandle} */ (cs.at(-1)), x0 = Math.max(0, Math.floor(head.x - width / 2)), x1 = Math.min(w, Math.ceil(tail.x + width / 2));
  const y0 = Math.max(0, Math.floor(Math.min(...cs.map(c => c.high))) - 40), y1 = Math.min(h - 1, Math.ceil(Math.max(...cs.map(c => c.low))) + 40), px = whole(d); let quiet = -1; // màu vừa gặp mà đã biết là nền
  /** @type {CoverBox[]} */ const boxes = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x < x1 && x + LEAST <= w;) {
    const i = y * w + x; let k = LEAST - 1; // một vệt đủ rộng bắt đầu từ đây thì chừng ấy điểm kế tiếp đều đậm: nhìn từ điểm xa nhất về, gặp nền thì nhảy luôn qua nó
    for (; k >= 0; k--) { const c = /** @type {number} */ (px[i + k]); if (c === quiet) break; if (apart(d, 4 * (i + k), bg) < FAINT) { quiet = c; break; } }
    if (k >= 0) { x += k + 1; continue; }
    if (apart(d, 4 * i, bg) < STRONG) { x++; continue; }
    /** @type {RgbTuple} */ const tone = [/** @type {number} */ (d[4 * i]), /** @type {number} */ (d[4 * i + 1]), /** @type {number} */ (d[4 * i + 2])]; let b = x;
    for (let p = 4 * i + 4, n = 2; b + 1 < w && apart(d, p, tone) < ALIKE; p += 4, n++, b++) { const part = 1 / Math.min(n, 32); tone[0] += (/** @type {number} */ (d[p]) - tone[0]) * part; tone[1] += (/** @type {number} */ (d[p + 1]) - tone[1]) * part; tone[2] += (/** @type {number} */ (d[p + 2]) - tone[2]) * part; }
    const a = x; x = b + 1; if (b - a + 1 < LEAST || b - a > w / 2) continue;
    const slip = Math.max(4, (b - a) * 0.05), reach = Math.max(slip, width + 2); // hai bên xê dịch chút ít; nến cùng màu chạm vào thì một bên dài thêm tới cả thân nến
    const box = boxes.find(o => { const left = o.x0 - a, right = b - o.x1, least = Math.min(left, right); return Math.abs(least) <= slip && Math.max(left, right) <= reach && y - o.y1 <= 60 && len2(minus(o.tone, tone)) < 1200; });
    if (box) { box.foot = y === box.y1 + 1 ? box.foot + 1 : 1; if (box.foot === y - box.y0 + 1) box.head = box.foot; box.y1 = y; box.from.push(a); box.to.push(b); box.full.add(y); } else boxes.push({ tone, x0: a, x1: b, y0: y, y1: y, head: 1, foot: 1, from: [a], to: [b], full: new Set([y]) });
  }
  return boxes;
}

/** Ô nhãn thì bốn mép kín một màu mà bên trong có chữ. Thân nến bị vạch cắt ngang thì mép cũng đứt theo, nến rỗng thì bên trong không còn màu của mép.
 * @param {ReaderView} v @param {readonly LocalCandle[]} cs @param {ReadChartResult} seen @returns {CoverBox[]} */
function labels(v, cs, seen) {
  const { w, h, d } = v, { pitch, width } = seen, head = /** @type {LocalCandle} */ (cs[0]).x, tail = /** @type {LocalCandle} */ (cs.at(-1)).x;
  return stacks(v, cs, seen).filter(o => {
    const slip = Math.max(4, (o.x1 - o.x0) * 0.05), x0 = o.x0 = median(o.from.filter(x => x >= o.x0 - slip)), x1 = o.x1 = median(o.to.filter(x => x <= o.x1 + slip)), tall = o.y1 - o.y0 + 1, wide = x1 - x0 + 1; // nhãn bo góc nên lấy số giữa, bỏ những hàng bị nến kéo dài
    if (tall < 9 || wide < tall * 0.8 || o.head < 2 || o.foot < 2 || tall - o.full.size < tall * 0.25 || x0 > tail - pitch / 2 || x1 < head + pitch / 2) return false;
    /** Hàng y có gần kín màu của nhãn không. @param {number} y */
    const same = y => { if (y < 0 || y >= h) return false; let n = 0; for (let x = x0; x <= x1; x++) if (apart(d, 4 * (y * w + x), o.tone) < ALIKE) n++; return n > wide * 0.9; };
    // Nến sát nhau, hay ô nằm gọn trong lòng một thân nến to: rất dễ là chính thân nến bị đường kẻ cắt ngang. Ngay ngoài ô mà vẫn kín màu ấy thì đúng là thân nến; điểm khác màu mà không ngả về trắng hay đen thì là đường kẻ chứ không phải chữ, dù chữ có nhoè.
    const mid = head + Math.round(((x0 + x1 + 1) / 2 - head) / pitch) * pitch, strict = pitch - width < 1 || (x0 >= mid - width / 2 - 2 && x1 <= mid + width / 2 + 2); if (strict && (same(o.y0 - 3) || same(o.y1 + 3))) return false;
    /** Những điểm khác màu nhãn lệch về phía nào. @type {RgbTuple} */ const sum = [0, 0, 0]; let rows = 0, rim = 0, other = 0;
    for (let y = o.y0 + 4; y <= o.y1 - 4; y++) {
      if (o.full.has(y)) continue; const at = y * w; rows++;
      if ([x0 + 2, x0 + 3, x1 - 2, x1 - 3].every(x => apart(d, 4 * (at + x), o.tone) < ALIKE)) rim++;
      for (let p = 4 * (at + x0 + 3); p <= 4 * (at + x1 - 3); p += 4) if (apart(d, p, o.tone) >= ALIKE) { other++; sum[0] += /** @type {number} */ (d[p]) - o.tone[0]; sum[1] += /** @type {number} */ (d[p + 1]) - o.tone[1]; sum[2] += /** @type {number} */ (d[p + 2]) - o.tone[2]; }
    }
    const share = other / (rows * (wide - 6)); if (rows <= 3 || rim < rows * 0.9 || share <= 0.12 || share >= 0.65 || (strict && !INKS.some(g => { const z = minus(g, o.tone); return dot(sum, z) > 0.8 * Math.sqrt(len2(sum) * len2(z)); }))) return false;
    while (same(o.y0 - 1)) o.y0--; while (same(o.y1 + 1)) o.y1++; return true; // mấy hàng đầu, hàng cuối bị nến kéo dài thì đã thành một khối riêng: lấy nốt
  });
}

/** Che nhãn và vạch đứng đi. @param {ReaderView} v @param {ReadChartResult} seen bản đọc lần một @returns {ReaderView | null} null khi không có gì phải che */
export function blot(v, seen) {
  const cs = local(v, seen), boxes = labels(v, cs, seen), lines = posts(v, cs, seen); if (!boxes.length && !lines.length) return null;
  const { w, h } = v, d = new Uint8ClampedArray(v.d), [r, g, b] = blank(seen.colors);
  /** @param {number} x0 @param {number} x1 @param {number} y0 @param {number} y1 */
  const fill = (x0, x1, y0, y1) => { for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) { const p = 4 * (y * w + x); d[p] = r; d[p + 1] = g; d[p + 2] = b; } };
  for (const [x, y0, y1] of lines) fill(x, x, y0, y1);
  for (const o of boxes) fill(o.x0 - 1, o.x1 + 1, o.y0 - 1, o.y1 + 1);
  return { ...v, d };
}

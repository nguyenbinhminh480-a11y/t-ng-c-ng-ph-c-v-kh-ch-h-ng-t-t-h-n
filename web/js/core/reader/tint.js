// Mảng tô trong mờ (vùng giá, Fibonacci, kênh, công cụ vị thế người dùng kẻ; mây, hồ sơ khối lượng do chỉ báo vẽ) làm đổi cả màu nền lẫn màu nến ở đó: nến trong mảng bị đọc sai màu, sai râu hay mất hẳn.
// Đọc xong lần một thì đã biết khe giữa các nến ở đâu, mà khe thì chỉ có nền: màu của khe cho biết mảng nào phủ những hàng nào. Gỡ màu ấy ra khỏi ảnh rồi đọc lại.
import { apart, dot, len2, minus, whole } from './color.js';
import { local, middle } from './cover.js';

const SPOT = 144; // khác nền từ chừng này (bình phương khoảng cách) mới gọi là có màu
const PALE = 25600; // khác nền hơn chừng này là nét vẽ, không phải mảng trong mờ: mảng đậm nhất trong 624 ảnh thử là 21.852, đường trung bình thì hơn 60.000
const NEAR = 120; // hai màu cách nhau chưa tới chừng này là cùng một mảng
const RUN = 6; // ở một khe, mảng phải kín từ chừng này hàng liền nhau: vạch lưới dày tới 4 hàng
const MOST = 24; // nhiều nhất chừng này mảng trong một ảnh
const LIFT = 0.85; // mảng nằm trên nến mà không cây nào cho biết nến lộ ra bao nhiêu phần thì lấy chừng này

/** Khe giữa các cây, kể cả ở phía ngoài dãy nến. @param {ReaderView} v @param {readonly LocalCandle[]} cs @param {number} pitch @returns {GapGrid} */
function gapsOf({ w }, cs, pitch) {
  const head = /** @type {LocalCandle} */ (cs[0]).x, tail = /** @type {LocalCandle} */ (cs.at(-1)).x, last = Math.round((tail - head) / pitch), step = last ? (tail - head) / last : pitch;
  const from = -Math.ceil(head / step) - 1, to = Math.ceil((w - head) / step) + 1;
  return { from, last, gaps: Array.from({ length: to - from + 1 }, (_, i) => Math.max(0, Math.min(w, Math.floor(head + (from + i) * step + step / 2)))), cells: new Map(cs.map(c => [Math.round((c.x - head) / pitch), c])) };
}

/** Màu a, tính từ nền, lệch khỏi mọi màu pha giữa nền và những mực nến này bao nhiêu. @param {RgbTuple} a @param {readonly RgbTuple[]} inks */
const odd = (a, inks) => Math.min(...inks.map(u => { const d2 = len2(u), s = d2 ? Math.max(0, Math.min(1, dot(a, u) / d2)) : 0; return len2([a[0] - s * u[0], a[1] - s * u[1], a[2] - s * u[2]]); }));

/** Màu những mảng phủ lên khe, mảng rộng trước. @param {ReaderView} v @param {readonly LocalCandle[]} cs @param {GapGrid} grid @param {ReadChartResult['colors']} colors @returns {Shade[]} */
function shadesOf({ w, h, d }, cs, { from, last, gaps, cells }, { bg, up, down }) {
  const inks = [minus(up, bg), minus(down, bg)], pale = 0.36 * Math.min(...inks.map(len2)); // đậm hơn mức này mà lại cùng sắc với nến thì là thân nến, cột khối lượng, không phải mảng
  const y0 = Math.max(0, Math.floor(Math.min(...cs.map(c => c.high)))), y1 = Math.min(h - 1, Math.ceil(Math.max(...cs.map(c => c.low)))), px = whole(d);
  /** @type {Shade[]} */ const shades = [];
  gaps.forEach((g, i) => {
    const slot = from + i, next = Math.min(w - 1, gaps[i + 1] ?? w); if (g < 1 || g >= w - 1 || slot < -1 || slot > last) return;
    const beside = [cells.get(slot), cells.get(slot + 1)];
    /** Ngang thân của cây đứng cạnh thì khe hẹp dễ lấm màu nến. @param {number} y */
    const smudged = y => beside.some(c => c && y >= c.top - 2 && y <= c.bottom + 2);
    /** Một quãng n hàng kín màu c, hết ở hàng trước y. @param {RgbTuple} c @param {number} n @param {number} y */
    const add = (c, n, y) => {
      let wide = 0; for (let q = y - n; q < y; q++) { let x = g; while (x <= next && apart(d, 4 * (q * w + x), c) < NEAR) x++; if (x > next && next > g) wide++; } // hàng kín màu ấy sang tận khe kế: đúng là một mảng
      const old = shades.find(s => len2(minus(s.c, c)) < NEAR); if (!old) { shades.push({ c, n, wide, cols: new Set([g]) }); return; }
      const k = n / (old.n + n); old.c = [old.c[0] + (c[0] - old.c[0]) * k, old.c[1] + (c[1] - old.c[1]) * k, old.c[2] + (c[2] - old.c[2]) * k]; old.n += n; old.wide += wide; old.cols.add(g);
    };
    /** @type {RgbTuple} */ let c = [0, 0, 0]; let run = 0, quiet = -1; // quiet: màu vừa gặp mà đã biết là nền
    for (let y = y0; y <= y1; y++) {
      const at = y * w + g, p = 4 * at, bare = px[at] === quiet, far = bare ? 0 : apart(d, p, bg); if (far < SPOT) quiet = /** @type {number} */ (px[at]);
      const on = far >= SPOT && far <= PALE && !smudged(y) && (far <= pale || odd([/** @type {number} */ (d[p]) - bg[0], /** @type {number} */ (d[p + 1]) - bg[1], /** @type {number} */ (d[p + 2]) - bg[2]], inks) >= 900); if (run && (!on || apart(d, p, c) >= NEAR)) { if (run >= RUN) add(c, run, y); run = 0; }
      if (!on) continue; if (!run) c = [0, 0, 0];
      const k = 1 / ++run; c = [c[0] + (/** @type {number} */ (d[p]) - c[0]) * k, c[1] + (/** @type {number} */ (d[p + 1]) - c[1]) * k, c[2] + (/** @type {number} */ (d[p + 2]) - c[2]) * k];
    }
    if (run >= RUN) add(c, run, y1 + 1);
  });
  return shades.filter(s => s.cols.size >= 2 && s.wide >= 8).sort((a, b) => b.n - a.n).slice(0, MOST);
}

/** Ở khe g, từng hàng thuộc mảng nào của list. Hàng mang màu lạ (vạch, chữ cắt ngang) thì theo hàng gần nhất. @param {ReaderView} v @param {number} g @param {readonly RgbTuple[]} list @returns {Int8Array | null} */
function marksAt({ w, h, d }, g, list) {
  if (g <= 0 || g >= w) return null;
  const m = new Int8Array(h).fill(-1);
  for (let y = 0; y < h; y++) { let least = 400; list.forEach((c, j) => { const f = apart(d, 4 * (y * w + g), c); if (f < least) { least = f; m[y] = j; } }); }
  for (let y = 0; y < h;) {
    if (m[y] !== -1) { y++; continue; }
    let e = y; while (e < h && m[e] === -1) e++;
    const after = m[e], before = m[y - 1] ?? after ?? 0, mid = (y + e) >> 1; m.fill(before, y, mid); m.fill(after ?? before, mid, e); y = e;
  }
  return m;
}

/** Hỏi những cây nến nằm trong mảng xem mảng ở trên hay ở dưới chúng. plain: màu thân tăng, thân giảm, râu tăng, râu giảm ở chỗ không có mảng nào; layers: theo thứ tự của list.
 * @param {ReaderView} v @param {GapGrid} grid @param {readonly (Int8Array | null)[]} marks @param {readonly RgbTuple[]} list @param {ReadChartResult['colors']} colors @returns {{ plain: RgbTuple[], layers: ShadeLayer[] }} */
function layersOf({ w, h, d }, { from, gaps, cells }, marks, list, { bg, up, down }) {
  const tally = list.map(() => Array.from({ length: 4 }, () => /** @type {RgbTuple[]} */ ([])));
  for (const [slot, c] of cells) {
    const i = slot - from, A = marks[i - 1], B = marks[i], x0 = (gaps[i - 1] ?? 0) + 1, x1 = gaps[i] ?? 0; if (!A || !B) continue;
    for (let y = Math.max(0, Math.ceil(c.high)); y <= Math.min(h - 1, c.low); y++) {
      const j = /** @type {number} */ (A[y]), shade = /** @type {RgbTuple} */ (list[j]); if (j !== B[y] || Math.abs(y - c.top) < 2 || Math.abs(y - c.bottom) < 2) continue;
      let most = -1, at = 0; for (let x = x0; x < x1; x++) { const p = 4 * (y * w + x), f = apart(d, p, shade); if (f > most) { most = f; at = p; } } if (most < SPOT) continue; // điểm khác màu mảng nhất trong ô là mực nến; không điểm nào khác thì hàng này không có nến
      tally[j]?.[(c.up ? 0 : 1) + (y < c.top || y > c.bottom ? 2 : 0)]?.push([/** @type {number} */ (d[at]), /** @type {number} */ (d[at + 1]), /** @type {number} */ (d[at + 2])]);
    }
  }
  const inks = tally.map(kinds => kinds.map(px => px.length >= 3 ? middle(px) : null)), plain = [up, down, up, down].map((c, k) => inks[0]?.[k] ?? c);
  const layers = list.map((shade, j) => {
    /** @type {{ n: number, a: RgbTuple, b: RgbTuple }[]} */ const use = []; let sum = 0, all = 0, under = 0;
    inks[j]?.forEach((c, k) => {
      const ink = plain[k]; if (!c || !ink) return;
      const one = { n: Math.min(200, tally[j]?.[k]?.length ?? 0), a: minus(c, shade), b: minus(ink, bg) };
      use.push(one); sum += one.n * dot(one.a, one.b); all += one.n * len2(one.b); under += one.n * len2(minus(c, ink));
    });
    if (!all) return { over: true, rho: LIFT }; // không có cây nào ở trong
    const rho = Math.max(0.3, Math.min(1, sum / all)), over = use.reduce((t, { n, a, b }) => t + n * len2([a[0] - rho * b[0], a[1] - rho * b[1], a[2] - rho * b[2]]), 0); return { over: over < under, rho };
  });
  return { plain, layers };
}

/** Gỡ mọi mảng tô trong mờ ra khỏi ảnh. @param {ReaderView} v @param {ReadChartResult} seen bản đọc lần một @returns {ReaderView | null} null khi ảnh không có mảng nào */
export function untint(v, seen) {
  const { w, h, d } = v, { colors, pitch } = seen, { bg } = colors, cs = local(v, seen), grid = gapsOf(v, cs, pitch), { gaps } = grid;
  const shades = shadesOf(v, cs, grid, colors); if (!shades.length) return null;
  const list = [bg, ...shades.map(s => s.c)], marks = gaps.map(g => marksAt(v, g, list)), { plain, layers } = layersOf(v, grid, marks, list, colors), inks = plain.map(c => minus(c, bg)); // số 0 trong list là nền
  /** Gỡ mảng j ra thì điểm ở byte p khác nền bao nhiêu. @param {number} p @param {number} j @returns {RgbTuple} */
  const lift = (p, j) => {
    const c = /** @type {RgbTuple} */ (list[j]), { over, rho } = /** @type {ShadeLayer} */ (layers[j]);
    /** @type {RgbTuple} */ const a = [/** @type {number} */ (d[p]) - c[0], /** @type {number} */ (d[p + 1]) - c[1], /** @type {number} */ (d[p + 2]) - c[2]];
    if (!j) return a; if (over) return [a[0] / rho, a[1] / rho, a[2] / rho];
    let part = 0, least = Infinity; // mảng nằm dưới nến: điểm này pha giữa màu mảng và mực nến, chỉ gỡ phần của mảng
    for (const ink of plain) { const z = minus(ink, c), s = Math.max(0, Math.min(1, dot(a, z) / len2(z))), miss = len2([a[0] - s * z[0], a[1] - s * z[1], a[2] - s * z[2]]); if (miss < least) { least = miss; part = s; } }
    return [a[0] + part * (c[0] - bg[0]), a[1] + part * (c[1] - bg[1]), a[2] + part * (c[2] - bg[2])];
  };
  const out = new Uint8ClampedArray(d);
  gaps.forEach((x1, i) => {
    const B = marks[i] ?? marks[i - 1], A = marks[i - 1] ?? B; if (!A || !B) return;
    for (let y = 0; y < h; y++) {
      const a = /** @type {number} */ (A[y]), b = /** @type {number} */ (B[y]); if (!a && !b) continue;
      for (let x = gaps[i - 1] ?? 0; x < x1; x++) {
        const p = 4 * (y * w + x); let c = lift(p, a); if (a !== b) { const e = lift(p, b); if (odd(e, inks) < odd(c, inks)) c = e; } // mép mảng cắt ngang ô này: lấy bên nào ra giống nến hay nền hơn
        out[p] = bg[0] + c[0]; out[p + 1] = bg[1] + c[1]; out[p + 2] = bg[2] + c[2];
      }
    }
  });
  return { ...v, d: out };
}

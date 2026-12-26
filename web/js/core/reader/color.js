// Màu trong ảnh chart: phép đo màu, bảng màu của ảnh, và những cặp màu có thể là màu nến.
/** @param {readonly number[]} a @returns {number} */
export const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? /** @type {number} */ (s[s.length >> 1]) : 0; };
/** @param {RgbTuple} a @param {RgbTuple} b @returns {number} */
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** @param {RgbTuple} c @returns {number} */
export const chroma = c => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
/** @param {RgbTuple} u @returns {number} */
export const len2 = u => u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
/** @param {RgbTuple} u @param {RgbTuple} z @returns {number} */
export const dot = (u, z) => u[0] * z[0] + u[1] * z[1] + u[2] * z[2];
/** @param {RgbTuple} c @param {RgbTuple} bg @returns {RgbTuple} */
export const minus = (c, bg) => [c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]];
/** @param {RgbTuple} rgb @returns {number} */
export function hue([r, g, b]) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
/** @param {RgbTuple} a @param {RgbTuple} b */
const hueGap = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
const MIN_BG_DIST_RGB = 24; // lớn hơn ngưỡng nhiễu SPOT (12) và sai số nén JPEG, nhưng vẫn giữ được nến viền mảnh / bảng màu trầm
const MIN_PAIR_DIST_RGB = 24; // hai màu nến tăng và giảm phải tách biệt để không gộp chung về một chiều
/** @param {unknown} c @returns {c is RgbTuple} */
const isRgb = c => Array.isArray(c) && c.length === 3 && c.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 255);

/** Kiểm tra cặp màu nến [tăng, giảm] do người dùng chỉ so với nền bg. Trả về mã lỗi ('bad' | 'bg' | 'same') hoặc null nếu hợp lệ.
 * @param {unknown} colors @param {RgbTuple} bg @returns {'bad' | 'bg' | 'same' | null} */
export function checkColorPair(colors, bg) {
  if (!Array.isArray(colors) || colors.length !== 2 || !isRgb(colors[0]) || !isRgb(colors[1])) return 'bad';
  if (dist(colors[0], bg) < MIN_BG_DIST_RGB || dist(colors[1], bg) < MIN_BG_DIST_RGB) return 'bg';
  if (dist(colors[0], colors[1]) < MIN_PAIR_DIST_RGB) return 'same';
  return null;
}

/** Màu khác hẳn cả hai màu nến (đường MA...): điểm ảnh gần chúng hơn thì không phải nến.
 * @param {readonly RgbTuple[]} vivid @param {ColorPair} pair @returns {RgbTuple[]} */
export const others = (vivid, pair) => vivid.filter(c => pair.every(q => dist(q, c) > 70 && hueGap(q, c) > 14));

/** Các cụm màu trong ảnh, nhiều điểm ảnh trước. Gom theo 16 mức mỗi kênh rồi gộp những cụm sát nhau.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} view @returns {PaletteEntry[]} */
export function palette({ w, h, d }) {
  const n = new Uint32Array(4096), sum = new Float64Array(3 * 4096);
  /** @type {number[]} */
  const seen = [];
  for (let p = 0; p < w * h * 4; p += 4) {
    const r = /** @type {number} */ (d[p]), g = /** @type {number} */ (d[p + 1]), b = /** @type {number} */ (d[p + 2]);
    const key = (r >> 4) << 8 | (g >> 4) << 4 | b >> 4;
    const prev = /** @type {number} */ (n[key]);
    n[key] = prev + 1;
    if (!prev) seen.push(key);
    sum[3 * key] = /** @type {number} */ (sum[3 * key]) + r;
    sum[3 * key + 1] = /** @type {number} */ (sum[3 * key + 1]) + g;
    sum[3 * key + 2] = /** @type {number} */ (sum[3 * key + 2]) + b;
  }
  /** @type {PaletteEntry[]} */
  const out = [];
  for (const key of seen.sort((a, b) => /** @type {number} */ (n[b]) - /** @type {number} */ (n[a])).slice(0, 400)) {
    const cnt = /** @type {number} */ (n[key]);
    /** @type {RgbTuple} */
    const c = [/** @type {number} */ (sum[3 * key]) / cnt, /** @type {number} */ (sum[3 * key + 1]) / cnt, /** @type {number} */ (sum[3 * key + 2]) / cnt];
    const near = out.find(o => dist(o.c, c) < 34);
    if (near) near.n += cnt; else out.push({ c, n: cnt });
  }
  return out.sort((a, b) => b.n - a.n);
}

/** Những cặp màu có thể là màu nến, cặp hợp lý nhất trước.
 * @param {readonly PaletteEntry[]} pal @param {number} area @returns {ColorPairsResult} */
export function colorPairs(pal, area) {
  const bg = (/** @type {PaletteEntry} */ (pal[0])).c;
  const inks = pal.slice(1).filter(p => p.n > Math.max(12, area * 2e-5) && dist(p.c, bg) > 60);
  const vivid = inks.filter(p => chroma(p.c) >= 45).slice(0, 12);
  // Cùng một màu nhưng nhạt hơn thường là cột khối lượng trong suốt: gộp theo sắc độ, giữ bản đậm nhất còn đáng kể.
  /** @type {PaletteEntry[][]} */
  const hues = [];
  for (const p of vivid) {
    const g = hues.find(h => hueGap((/** @type {PaletteEntry} */ (h[0])).c, p.c) < 22);
    if (g) g.push(p); else hues.push([p]);
  }
  /** bản đậm nhất trong nhóm mà vẫn chiếm ít nhất share so với bản phổ biến nhất @param {readonly PaletteEntry[]} g @param {number} share @returns {PaletteEntry} */
  const strong = (g, share) => {
    const most = Math.max(...g.map(p => p.n));
    return /** @type {PaletteEntry} */ (g.filter(p => p.n >= most * share).sort((a, b) => dist(b.c, bg) - dist(a.c, bg))[0]);
  };
  const groups = hues.sort((a, b) => Math.max(...b.map(p => p.n)) - Math.max(...a.map(p => p.n))).slice(0, 4);
  const reps = groups.map(g => strong(g, 0.15));
  const gray = inks.filter(p => chroma(p.c) < 45 && dist(p.c, bg) > 110).slice(0, 2);
  /** @type {ColorPair[]} */
  const pairs = [];
  for (let i = 0; i < reps.length; i++) for (let j = i + 1; j < reps.length; j++) pairs.push([(/** @type {PaletteEntry} */ (reps[i])).c, (/** @type {PaletteEntry} */ (reps[j])).c]);
  for (const r of reps.slice(0, 2)) for (const g of gray) pairs.push([r.c, g.c]);
  // Nến rỗng chỉ có viền mảnh nên ít điểm ảnh hơn hẳn cột khối lượng cùng màu: thử thêm bản đậm hơn.
  const faint = groups.slice(0, 3).map(g => strong(g, 0.015));
  for (let i = 0; i < faint.length; i++) for (let j = i + 1; j < faint.length; j++)
    if (faint[i] !== reps[i] || faint[j] !== reps[j]) pairs.push([(/** @type {PaletteEntry} */ (faint[i])).c, (/** @type {PaletteEntry} */ (faint[j])).c]);
  if (gray.length === 2 && !reps.length) pairs.push([(/** @type {PaletteEntry} */ (gray[0])).c, (/** @type {PaletteEntry} */ (gray[1])).c]);
  // Viền nến rỗng quá mảnh nên màu đo được luôn nhạt hơn màu thật, và cột khối lượng (cũng là màu nến pha loãng) trông thành nến.
  // Cột thì rộng nên đo màu được chính xác, và cột của hai màu pha loãng như nhau: màu nào có nến đặc sẽ cho biết
  // độ pha loãng, từ đó suy ra màu thật của viền bên kia. Cột thật to không kém nến đặc; nhỏ hơn thì chỉ là rìa nhoè.
  /** @param {readonly PaletteEntry[]} g @returns {PaletteEntry} */
  const top = g => g.reduce((a, b) => b.n > a.n ? b : a);
  const most = Math.max(0, ...inks.map(p => p.n)), grays = inks.filter(p => chroma(minus(p.c, bg)) < dist(p.c, bg) * 0.25);
  /** @param {RgbTuple} c @param {number} t @returns {RgbTuple} */
  const toward = (c, t) => [bg[0] + (c[0] - bg[0]) * t, bg[1] + (c[1] - bg[1]) * t, bg[2] + (c[2] - bg[2]) * t];
  for (const g of groups) {
    const full = strong(g, 0.15), pale = g.filter(p => dist(p.c, bg) < dist(full.c, bg) * 0.8), vol = pale.length ? top(pale) : null;
    if (!vol || vol.n < Math.max(full.n * 0.8, most * 0.3)) continue;
    const share = dist(vol.c, bg) / dist(full.c, bg);
    if (share < 0.25 || dist(vol.c, toward(full.c, share)) > 20) continue;
    for (const other of [...groups.filter(q => q !== g), grays].filter(q => q.length).map(top)) {
      if (other.n < vol.n * 0.3 || other.n > vol.n * 3.3) continue;
      const c = toward(other.c, 1 / share);
      /** @type {RgbTuple} */
      const real = [Math.max(0, Math.min(255, c[0])), Math.max(0, Math.min(255, c[1])), Math.max(0, Math.min(255, c[2]))];
      if (dist(c, real) < 30 && !pairs.some(p => Math.min(dist(p[0], full.c) + dist(p[1], real), dist(p[1], full.c) + dist(p[0], real)) < 24)) pairs.push([full.c, real]);
    }
  }
  return { bg, pairs: pairs.slice(0, 24), vivid: vivid.map(p => p.c), gray: inks.filter(p => chroma(p.c) < 45).slice(0, 4).map(p => p.c) };
}

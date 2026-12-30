// Màu trong ảnh chart: phép đo màu, bảng màu của ảnh, và những cặp màu có thể là màu nến.
/** @param {readonly number[]} a @returns {number} */
export const median = a => { const s = a.toSorted((x, y) => x - y); return s.length ? /** @type {number} */ (s[s.length >> 1]) : 0; };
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
/** Mỗi điểm ảnh thành một số, để so hai điểm có cùng màu hay không bằng đúng một phép so. @param {Uint8ClampedArray} d */
export const whole = d => new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
/** Bình phương khoảng cách giữa màu c và điểm ảnh ở byte thứ p. @param {Uint8ClampedArray} d @param {number} p @param {RgbTuple} c */
export const apart = (d, p, c) => (/** @type {number} */ (d[p]) - c[0]) ** 2 + (/** @type {number} */ (d[p + 1]) - c[1]) ** 2 + (/** @type {number} */ (d[p + 2]) - c[2]) ** 2;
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
 * @param {Pixels} view @returns {PaletteEntry[]} */
export function palette({ w, h, d }) {
  const n = new Uint32Array(4096), sum = new Float64Array(3 * 4096), px = whole(d), size = w * h;
  /** @type {number[]} */
  const seen = [];
  for (let i = 0; i < size;) { // chín phần mười số điểm giống hệt điểm bên trái: cộng cả vệt một lần
    const from = i, c = px[i], p = 4 * i, r = /** @type {number} */ (d[p]), g = /** @type {number} */ (d[p + 1]), b = /** @type {number} */ (d[p + 2]); while (i < size && px[i] === c) i++;
    const key = (r >> 4) << 8 | (g >> 4) << 4 | b >> 4;
    const prev = /** @type {number} */ (n[key]);
    n[key] = prev + i - from;
    if (!prev) seen.push(key);
    sum[3 * key] = /** @type {number} */ (sum[3 * key]) + r * (i - from);
    sum[3 * key + 1] = /** @type {number} */ (sum[3 * key + 1]) + g * (i - from);
    sum[3 * key + 2] = /** @type {number} */ (sum[3 * key + 2]) + b * (i - from);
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

/** Viền đậm hơn ruột, hoặc là màu tươi quanh ruột trắng, đen (kiểu MT4). Màu nằm giữa ruột và nền thì chỉ là mép bị nhoè.
 * @param {RgbTuple} rim @param {RgbTuple} fill @param {RgbTuple} bg @returns {boolean} */
export function outlines(rim, fill, bg) {
  const u = minus(fill, bg), e = minus(rim, bg), l2 = len2(u), t = l2 ? dot(e, u) / l2 : 0;
  return (len2(e) > l2 || (chroma(rim) >= 45 && chroma(fill) < 45)) && (t > 1.15 || len2([e[0] - t * u[0], e[1] - t * u[1], e[2] - t * u[2]]) > 0.06 * l2);
}

/** Ruột nào có viền khác màu: đi ngang một vệt màu ruột thì gặp màu viền ở cả hai đầu. Cột khối lượng, chữ, nhãn thì gặp nền.
 * @param {Uint8ClampedArray} d @param {MaskState} m @param {RgbTuple} bg @param {readonly PaletteEntry[]} inks @returns {Map<PaletteEntry, RgbTuple>} màu ruột -> màu viền */
function frames(d, { w, h, at, tone, tints }, bg, inks) {
  const list = [bg, ...inks.map(p => p.c)], n = list.length, tally = new Uint32Array(n * n * n), total = new Uint32Array(n), row = new Int8Array(w), near = new Int8Array(tints.length); // tally[ruột][màu bên trái][màu bên phải]
  for (let t = 0; t < tints.length; t++) {
    const p = 4 * /** @type {number} */ (tints[t]), r = /** @type {number} */ (d[p]), g = /** @type {number} */ (d[p + 1]), b = /** @type {number} */ (d[p + 2]);
    let pick = -1, least = 2500; // màu gần nhất, không quá xa; điểm nhoè giữa hai màu thì bỏ trống
    for (let i = 0; i < n; i++) { const c = /** @type {RgbTuple} */ (list[i]), f = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (f < least) { least = f; pick = i; } }
    near[t] = pick;
  }
  /** màu đầu tiên gặp khi đi từ cột x về phía dir, bỏ qua tối đa hai điểm nhoè; -1 khi không rõ @param {number} x @param {number} dir */
  const beside = (x, dir) => { for (let t = 0; t < 3; t++, x += dir) { const f = row[x] ?? -2; if (f !== -1) return f; } return -1; };
  for (let y = 0, j = 0; y < h; y += 2) { // cách một hàng là đủ
    const s = y * w; row.fill(0);
    while (j < at.length && /** @type {number} */ (at[j]) < s) j++;
    for (; j < at.length && /** @type {number} */ (at[j]) < s + w; j++) row[/** @type {number} */ (at[j]) - s] = /** @type {number} */ (near[/** @type {number} */ (tone[j])]);
    for (let x = 0; x < w;) {
      const f = /** @type {number} */ (row[x]); let e = x; while (e < w && row[e] === f) e++;
      if (f > 0 && e - x >= 2 && e - x < w / 6) {
        const a = beside(x - 1, -1), b = beside(e, 1), idx = (f * n + a) * n + b; total[f] = /** @type {number} */ (total[f]) + 1;
        if (a >= 0 && b >= 0) tally[idx] = /** @type {number} */ (tally[idx]) + 1;
      }
      x = e;
    }
  }
  /** @type {Map<PaletteEntry, RgbTuple>} */
  const out = new Map();
  inks.forEach((p, i) => {
    /** bao nhiêu vệt có màu thứ a ở bên trái, màu thứ b ở bên phải @param {number} a @param {number} b */
    const met = (a, b) => /** @type {number} */ (tally[((i + 1) * n + a) * n + b]), runs = /** @type {number} */ (total[i + 1]);
    const both = list.map((_, a) => a === i + 1 ? 0 : met(a, a)), most = Math.max(...both), rim = inks[both.indexOf(most) - 1];
    if (rim && runs > 20 && most > runs * 0.5 && outlines(rim.c, p.c, bg)) { out.set(p, rim.c); return; }
    // Ruột trắng, đen, xám mà hai bên là cùng một sắc tươi thì chỉ có thể là nến kiểu MT4. Viền bị nhoè thành nhiều sắc độ, và cột khối lượng không viền cũng màu ấy, nên không đòi quá nửa.
    if (chroma(p.c) >= 45) return;
    const lively = inks.map((q, a) => ({ ...q, a: a + 1 })).filter(q => chroma(q.c) >= 45);
    for (const q of lively.toSorted((x, y) => chroma(y.c) - chroma(x.c))) {
      const kin = lively.filter(o => hueGap(o.c, q.c) < 22), sum = kin.reduce((s, x) => s + kin.reduce((t, y) => t + met(x.a, y.a), 0), 0);
      if (sum > 20 && sum > runs * 0.25) { out.set(p, q.c); return; }
    }
  });
  return out;
}

/** Những cặp màu có thể là màu nến, cặp hợp lý nhất trước.
 * @param {readonly PaletteEntry[]} pal @param {Uint8ClampedArray} d @param {MaskState} m những điểm khác nền @returns {ColorPairsResult} */
export function colorPairs(pal, d, m) {
  const bg = (/** @type {PaletteEntry} */ (pal[0])).c, area = m.w * m.h;
  const inks = pal.slice(1).filter(p => p.n > Math.max(12, area * 2e-5) && dist(p.c, bg) > 60);
  const vivid = inks.filter(p => chroma(p.c) >= 45).slice(0, 12), rims = frames(d, m, bg, inks.slice(0, 9));
  // Cùng một màu nhưng nhạt hơn thường là cột khối lượng trong suốt: gộp theo sắc độ, giữ bản đậm nhất còn đáng kể.
  /** @type {PaletteEntry[][]} */
  const hues = [];
  for (const p of vivid) {
    const g = hues.find(h => hueGap((/** @type {PaletteEntry} */ (h[0])).c, p.c) < 22);
    if (g) g.push(p); else hues.push([p]);
  }
  /** @param {readonly PaletteEntry[]} g @returns {PaletteEntry} */
  const top = g => g.reduce((a, b) => b.n > a.n ? b : a);
  /** bản đậm nhất trong nhóm mà vẫn chiếm ít nhất share so với bản phổ biến nhất @param {readonly PaletteEntry[]} g @param {number} share @returns {PaletteEntry} */
  const strong = (g, share) => {
    const most = Math.max(...g.map(p => p.n));
    return /** @type {PaletteEntry} */ (g.filter(p => p.n >= most * share).sort((a, b) => dist(b.c, bg) - dist(a.c, bg))[0]);
  };
  const groups = hues.sort((a, b) => Math.max(...b.map(p => p.n)) - Math.max(...a.map(p => p.n))).slice(0, 4);
  const reps = groups.map(g => { // màu đậm nhất chỉ là viền thì lấy màu ruột
    const s = strong(g, 0.15);
    return g.filter(p => { const rim = rims.get(p); return rim && dist(rim, s.c) < 60; }).sort((a, b) => b.n - a.n)[0] ?? s;
  });
  const gray = inks.filter(p => chroma(p.c) < 45 && dist(p.c, bg) > 110).slice(0, 3);
  /** @type {ColorPair[]} */
  const pairs = [];
  for (let i = 0; i < reps.length; i++) for (let j = i + 1; j < reps.length; j++) pairs.push([(/** @type {PaletteEntry} */ (reps[i])).c, (/** @type {PaletteEntry} */ (reps[j])).c]);
  for (const r of reps.slice(0, 2)) for (const g of gray.slice(0, 2)) pairs.push([r.c, g.c]);
  // Nến bé, hay nến rỗng chỉ có viền mảnh, thì ít điểm ảnh hơn hẳn cột khối lượng cùng màu: thử thêm bản đậm hơn.
  const faint = groups.slice(0, 3).map(g => strong(g, 0.015));
  // Bản đậm nhất có khi là màu khác hẳn mà sắc độ gần giống, như đường MA hồng cạnh nến đỏ: thử thêm bản đậm nhất trong những màu chỉ khác màu phổ biến nhất ở độ nhạt.
  const plain = groups.slice(0, 3).map(g => {
    const u = minus(top(g).c, bg), l = len2(u);
    return strong(g.filter(({ c }) => { const v = minus(c, bg), lv = len2(v); return Math.min(l, lv) - dot(u, v) ** 2 / Math.max(l, lv) < 40 ** 2; }), 0.15);
  });
  for (const list of [faint, plain]) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
    if (list[i] !== reps[i] || list[j] !== reps[j]) pairs.push([(/** @type {PaletteEntry} */ (list[i])).c, (/** @type {PaletteEntry} */ (list[j])).c]);
  for (const r of [...faint.slice(0, 2), ...plain.slice(0, 2)]) if (!reps.includes(r)) for (const g of gray.slice(0, 2)) pairs.push([r.c, g.c]);
  // Viền nến rỗng quá mảnh nên màu đo được luôn nhạt hơn màu thật, và cột khối lượng (cũng là màu nến pha loãng) trông thành nến.
  // Cột thì rộng nên đo màu được chính xác, và cột của hai màu pha loãng như nhau: màu nào có nến đặc sẽ cho biết
  // độ pha loãng, từ đó suy ra màu thật của viền bên kia. Cột thật to không kém nến đặc; nhỏ hơn thì chỉ là rìa nhoè.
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
  /** màu viền của loại nến có ruột màu c @param {RgbTuple} c @returns {RgbTuple | null} */
  const rimOf = c => [...rims].filter(([p]) => dist(p.c, c) < 60).sort((a, b) => dist(a[0].c, c) - dist(b[0].c, c))[0]?.[1] ?? null;
  // Nến đen trắng: hoặc là hai sắc xám, hoặc là hai loại nến chung một màu viền (shared), chỉ ruột rỗng hay đặc mới nói tăng hay giảm.
  // Cặp chung viền ghi [màu viền, màu ruột của nến đặc]; hai màu đó thường là một, riêng kiểu MT4 thì viền xanh mà ruột trắng.
  const [r0, r1] = reps;
  /** @type {ColorPair[]} */
  const shared = gray.map(p => [p.c, p.c]);
  if (r0 && r0.n > 3 * (r1?.n ?? 0)) shared.push([r0.c, r0.c]);
  for (const [p, rim] of rims) if (chroma(p.c) < 45 && chroma(rim) >= 45) shared.push([rim, p.c]);
  // Hai sắc xám sát nhau chỉ là một màu và rìa nhoè của nó, không nói được nến nào tăng.
  const grayPairs = gray.flatMap((a, i) => gray.slice(i + 1).filter(b => dist(a.c, b.c) > 70).map(b => /** @type {ColorPair} */ ([a.c, b.c])));
  /** @type {PairGuess[]} */
  const guesses = [...pairs.slice(0, 24), ...grayPairs].map(pair => ({ pair, edges: [rimOf(pair[0]), rimOf(pair[1])], shared: false }));
  for (const pair of shared) guesses.push({ pair, edges: [null, pair[0] === pair[1] ? null : pair[0]], shared: true });
  return { bg, pairs: guesses, vivid: vivid.map(p => p.c), gray: inks.filter(p => chroma(p.c) < 45).slice(0, 4).map(p => p.c) };
}

// Tô nhãn điểm ảnh theo một cặp màu nến, bỏ những thứ không phải nến (trục giá, vạch giá, cột khối lượng), rồi gom thành mảnh và dải.
import { len2, median, minus, others } from './color.js';

const MISS = 0.33; // độ lệch màu cho phép, so với độ tương phản của nến

const SPOT = 144; // khác nền từ mức này (bình phương khoảng cách màu) mới kể là có gì đó
const NEAR = 2500; // khác nhau dưới mức này (bình phương khoảng cách màu) thì kể là một màu

/** Những điểm khác màu nền. Nền chiếm phần lớn ảnh, nên mọi bước sau chỉ đi trên danh sách này.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} view @param {RgbTuple} bg @returns {MaskState} */
export function spots({ w, h, d }, bg) {
  const [r, g, b] = bg, at = new Int32Array(w * h); let n = 0;
  for (let i = 0, p = 0; i < at.length; i++, p += 4) if ((/** @type {number} */ (d[p]) - r) ** 2 + (/** @type {number} */ (d[p + 1]) - g) ** 2 + (/** @type {number} */ (d[p + 2]) - b) ** 2 >= SPOT) at[n++] = i;
  return { w, h, at: at.slice(0, n), lab: new Uint8Array(w * h), ink: new Uint8Array(w * h), run: new Uint16Array(w * h), stack: new Int32Array(n), blobs: null, drop: null, purity: 0, shared: false };
}

/** m.lab: 0 không phải nến, 1 hoặc 2 theo màu. m.ink: độ khác nền từ 0 đến 255, so với độ tương phản của nến. edges: màu viền của từng loại, khi khác màu ruột.
 * @param {MaskState} m @param {Uint8ClampedArray} d @param {RgbTuple} bg @param {ColorPair} pair @param {readonly RgbTuple[]} vivid @param {PairGuess['edges'] | undefined} [edges] */
export function label(m, d, bg, pair, vivid, edges) {
  const { at, lab, ink } = m, [br, bg_, bb] = bg, u = minus(pair[0], bg), z = minus(pair[1], bg), ul = len2(u), zl = len2(z);
  lab.fill(0); ink.fill(0); m.blobs = null; m.drop = null;
  if (!(ul > 0 && zl > 0)) { m.purity = 0; return; }
  const [ur, ug, ub] = u, [zr, zg, zb] = z, scale = 200 / Math.sqrt(Math.min(ul, zl));
  /** @type {Array<[number, number, number, number]>} */
  const rivals = others(vivid, pair).map(c => minus(c, bg)).map(x => [x[0], x[1], x[2], len2(x)]);
  let pure = 0, all = 0;
  for (const i of at) {
    const p = 4 * i, a = /** @type {number} */ (d[p]) - br, b = /** @type {number} */ (d[p + 1]) - bg_, c = /** @type {number} */ (d[p + 2]) - bb, f = a * a + b * b + c * c;
    ink[i] = Math.min(255, Math.sqrt(f) * scale);
    // t: đậm bằng bao nhiêu phần màu nến; r: lệch khỏi màu nến bao nhiêu, bình phương. Màu nào ít sai hơn thì nhận.
    const t1 = (a * ur + b * ug + c * ub) / ul, r1 = f / ul - t1 * t1, t2 = (a * zr + b * zg + c * zb) / zl, r2 = f / zl - t2 * t2;
    const s1 = t1 >= 0.6 && t1 <= 1.5 && r1 < MISS * MISS ? Math.sqrt(Math.max(0, r1)) / MISS + Math.max(0, t1 - 1.15) : 1;
    const s2 = t2 >= 0.6 && t2 <= 1.5 && r2 < MISS * MISS ? Math.sqrt(Math.max(0, r2)) / MISS + Math.max(0, t2 - 1.15) : 1;
    if (s1 >= 1 && s2 >= 1) continue;
    const first = s1 <= s2, l2 = first ? ul : zl, miss = first ? r1 : r2;
    if (miss > 0.02 && rivals.length && rivals.some(([x, y, v, l]) => { const t = (a * x + b * y + c * v) / l; return t > 0.35 && f - t * t * l < miss * l2 * 0.4; })) continue;
    lab[i] = first ? 1 : 2; all++;
    if (first ? Math.abs(a - ur) + Math.abs(b - ug) + Math.abs(c - ub) < 60 : Math.abs(a - zr) + Math.abs(b - zg) + Math.abs(c - zb) < 60) pure++;
  }
  m.purity = all ? pure / all : 0;
  // Viền khác màu ruột cũng là nến, miễn là mỗi loại một màu viền.
  const [e1, e2] = edges ?? [null, null];
  if (m.shared || (!e1 && !e2) || (e1 && e2 && len2(minus(e1, e2)) < NEAR)) return;
  /** @param {RgbTuple | null} e @param {number} p */
  const off = (e, p) => e ? (/** @type {number} */ (d[p]) - e[0]) ** 2 + (/** @type {number} */ (d[p + 1]) - e[1]) ** 2 + (/** @type {number} */ (d[p + 2]) - e[2]) ** 2 : Infinity;
  for (const i of at) if (!lab[i]) { const f1 = off(e1, 4 * i), f2 = off(e2, 4 * i); if (Math.min(f1, f2) < NEAR) lab[i] = f1 <= f2 ? 1 : 2; }
}

/** Trục giá bắt đầu ở cột nào: chỗ các vạch lưới ngang (liền hay đứt) cùng dừng lại, và đúng từng điểm thì là mép trái của nhãn giá.
 * Không có cả lưới lẫn nhãn thì tìm đường kẻ dọc ngăn trục. Từ cột này sang phải chỉ có số và nhãn. Không thấy gì thì trả về bề rộng ảnh.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} v @param {RgbTuple} bg @returns {number} */
export function axis(v, bg) {
  const x = gridEnd(v, bg), t = tag(v, bg);
  return x === v.w && t === v.w ? fence(v, bg) : x === v.w || (t < v.w && Math.abs(t - x) <= Math.max(32, v.w * 0.06)) ? t : x;
}

/** Đường kẻ dọc ngăn trục giá: cột duy nhất trong ảnh có mực gần suốt chiều cao, nằm ở phần bên phải. Hai cột như thế trở lên thì là lưới.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} v @param {RgbTuple} bg @returns {number} */
function fence({ w, h, d }, [r, g, b]) {
  const tall = new Uint32Array(w);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) if ((/** @type {number} */ (d[p]) - r) ** 2 + (/** @type {number} */ (d[p + 1]) - g) ** 2 + (/** @type {number} */ (d[p + 2]) - b) ** 2 >= SPOT) tall[i % w] = /** @type {number} */ (tall[i % w]) + 1;
  /** @type {number[]} */
  const at = []; tall.forEach((n, x) => { if (n >= h * 0.85 && !(x && /** @type {number} */ (tall[x - 1]) >= h * 0.85)) at.push(x); });
  const [x] = at;
  return at.length === 1 && x !== undefined && x > w * 0.6 ? x : w;
}

/** Chỗ lưới hết. Ở đó có kẻ vạch dọc đậm hơn lưới thì lấy đúng vạch ấy. Ảnh không có lưới thì trả về bề rộng ảnh.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} v @param {RgbTuple} bg @returns {number} */
function gridEnd(v, bg) {
  const { w, h, d } = v, [r, g, b] = bg, half = w >> 1, reach = Math.max(16, Math.round(w * 0.03)), far = new Float32Array(w * h), tall = new Uint32Array(w);
  /** @type {number[]} */ const rows = [];
  /** @type {number[]} */ const faint = [];
  const sum = new Float64Array(w + 1);
  for (let i = 0, p = 0; i < far.length; i++, p += 4) {
    const f = (/** @type {number} */ (d[p]) - r) ** 2 + (/** @type {number} */ (d[p + 1]) - g) ** 2 + (/** @type {number} */ (d[p + 2]) - b) ** 2;
    if (f >= SPOT) { far[i] = Math.sqrt(f); tall[i % w] = /** @type {number} */ (tall[i % w]) + 1; }
  }
  /** @param {number} y */
  const count = y => { let n = 0; for (let i = y * w; i < y * w + half; i++) if (/** @type {number} */ (far[i]) > 0) n++; return n; };
  for (let y = 4; y < h - 4; y++) if (count(y) - Math.max(count(y - 4), count(y + 4)) >= half * 0.2) rows.push(y); // hơn hẳn hàng trên và hàng dưới; thân nến, chữ và nhãn thì không
  if (rows.filter((y, i) => !i || y - /** @type {number} */ (rows[i - 1]) > 4).length < 3) return w; // một, hai vạch lẻ là vạch giá hay đường ngắm, không phải lưới
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (const y of rows) {
      const i = y * w + x, fi = /** @type {number} */ (far[i]), up = /** @type {number} */ (far[i - 4 * w]) > 0, down = /** @type {number} */ (far[i + 4 * w]) > 0;
      if (fi && !up && !down) { n++; if (x < half && !(x & 7)) faint.push(fi); } else if (!fi && (up || down)) n--;
    }
    sum[x + 1] = /** @type {number} */ (sum[x]) + n / rows.length;
  }
  /** @param {number} from @param {number} to */
  const mean = (from, to) => (/** @type {number} */ (sum[to]) - /** @type {number} */ (sum[from])) / (to - from);
  /** @param {number} x */
  const left = x => mean(x - reach, x);
  /** @param {number} x */
  const right = x => mean(x, Math.min(w, x + reach));
  let x = w - 8; while (x > half && !(left(x) >= 0.2 && right(x) <= left(x) * 0.5)) x--;
  if (x <= half) return w;
  for (let q = x, end = x - 2 * reach; q >= end; q--) if (left(q) - right(q) >= left(x) - right(x)) x = q;
  const grid = median(faint);
  /** @param {number} q */
  const line = q => {
    if (q < 0 || q >= w || /** @type {number} */ (tall[q]) < h * 0.85) return false;
    /** @type {number[]} */ const col = [];
    for (let i = q; i < far.length; i += 2 * w) col.push(/** @type {number} */ (far[i]));
    return median(col) > grid * 1.5;
  };
  for (let q = Math.min(w - 1, x + 4); q > x - Math.max(8, reach * 0.4); q--) if (line(q)) { while (line(q - 1)) q--; return q; }
  return x;
}

/** Nhãn giá: ô chữ nhật một màu ở sát mép phải, hàng trên và hàng dưới kín mít, ở giữa có chữ. Trả về mép trái của ô, hoặc bề rộng ảnh.
 * @param {Pick<ReaderView, 'w' | 'h' | 'd'>} view @param {RgbTuple} bg @returns {number} */
function tag({ w, h, d }, [r, g, b]) {
  /** @type {Array<{ p: number, x0: number, x1: number, y0: number, y1: number, rows: number, first: number, last: number }>} */
  const boxes = [];
  const least = Math.max(24, w * 0.025);
  /** @param {number} p @param {number} q @param {number} limit */
  const near = (p, q, limit) => (/** @type {number} */ (d[p]) - /** @type {number} */ (d[q])) ** 2 + (/** @type {number} */ (d[p + 1]) - /** @type {number} */ (d[q + 1])) ** 2 + (/** @type {number} */ (d[p + 2]) - /** @type {number} */ (d[q + 2])) ** 2 < limit;
  for (let y = 0; y < h; y++) for (let x = Math.floor(w * 0.6), from = x; x < w; from = ++x) {
    const p = 4 * (y * w + from); if ((/** @type {number} */ (d[p]) - r) ** 2 + (/** @type {number} */ (d[p + 1]) - g) ** 2 + (/** @type {number} */ (d[p + 2]) - b) ** 2 < 2500) continue; // khác nền nhiều hơn mức sai số ở dòng dưới, kẻo nền cũng thành ô
    while (x + 1 < w && near(p, 4 * (y * w + x + 1), 1600)) x++;
    if (x - from < least || x - from > w / 4 || w - x > (x - from) * 0.4) continue;
    const slip = Math.max(3, (x - from) * 0.04), rise = Math.max(least, (x - from) * 0.3); // góc bo tròn làm hàng trên và hàng dưới ngắn đi; chữ ở giữa cao tới rise
    const box = boxes.find(o => Math.abs(o.x0 - from) <= 3 && Math.abs(o.x1 - x) <= slip && y - o.y1 <= rise && near(p, o.p, 1600));
    if (box) { box.last = y === box.y1 + 1 ? box.last + 1 : 1; if (box.last === y - box.y0 + 1) box.first = box.last; box.y1 = y; box.rows++; } else boxes.push({ p, x0: from, x1: x, y0: y, y1: y, rows: 1, first: 1, last: 1 }); // first, last: số hàng kín liền nhau ở trên cùng và dưới cùng
  }
  const real = boxes.filter(o => { const tall = o.y1 - o.y0 + 1; return tall >= 7 && o.first >= 2 && o.last >= 2 && tall - o.rows >= tall * 0.25; });
  return real.length ? Math.min(...real.map(o => o.x0)) : w;
}

/** Xoá vạch giá hiện tại (nét đứt hoặc liền, cùng màu nến) để nó không nối các nến lại hay tạo nến giả.
 * Dấu hiệu: một hàng có nhiều mẩu mỏng nằm ở những cột vốn đã có nến ở độ cao khác.
 * @param {MaskState} m */
export function dropPriceLine({ w, h, at, lab, ink, run }) {
  const T = Math.max(4, Math.round(h / 250)), tall = new Uint8Array(w), thin = new Uint32Array(h), over = new Uint32Array(h);
  // run: chiều cao của mẩu dọc chứa điểm này. Đi xuống để đếm, đi lên để chia đều con số cuối cùng cho cả mẩu.
  for (const i of at) run[i] = lab[i] ? (i >= w && lab[i - w] ? /** @type {number} */ (run[i - w]) + 1 : 1) : 0;
  for (let j = at.length - 1; j >= 0; j--) {
    const i = /** @type {number} */ (at[j]);
    if (run[i] && i + w < lab.length && lab[i + w]) run[i] = /** @type {number} */ (run[i + w]);
    if (/** @type {number} */ (run[i]) > T) tall[i % w] = 1;
  }
  const busy = tall.reduce((a, b) => a + b, 0);
  /** @type {number[]} */
  const hit = [];
  for (const i of at) {
    const r = /** @type {number} */ (run[i]);
    if (r && r <= T) { const y = (i / w) | 0; thin[y] = /** @type {number} */ (thin[y]) + 1; over[y] = /** @type {number} */ (over[y]) + /** @type {number} */ (tall[i % w]); }
  }
  for (let y = 0; y < h; y++) {
    const ty = /** @type {number} */ (thin[y]), oy = /** @type {number} */ (over[y]);
    if (ty > w * 0.12 && oy > busy * 0.12 && oy > ty * 0.2) hit.push(y);
  }
  for (let i = 0; i < hit.length;) {
    let j = i; while (j + 1 < hit.length && /** @type {number} */ (hit[j + 1]) - /** @type {number} */ (hit[j]) <= 1) j++;
    const hi = /** @type {number} */ (hit[i]), hj = /** @type {number} */ (hit[j]);
    if (hj - hi < T + 1) // vạch thật chỉ dày vài điểm ảnh
      for (let q = Math.max(0, hi - 1) * w; q < Math.min(h, hj + 2) * w; q++) if (lab[q] && /** @type {number} */ (run[q]) <= T) lab[q] = ink[q] = 0;
    i = j + 1;
  }
}

/** Gom các điểm cùng nhãn dính nhau thành mảnh: m.blobs.
 * @param {MaskState} m */
export function gather(m) {
  const { w, h, at, lab, stack } = m, seen = new Uint8Array(w * h); m.blobs = [];
  for (const s of at) {
    if (!lab[s] || seen[s]) continue;
    const k = /** @type {number} */ (lab[s]); let top = 0, n = 0, x0 = w, x1 = -1, y1 = -1; const y0 = (s / w) | 0; // đi từ trên xuống nên điểm đầu tiên nằm ở hàng cao nhất
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = /** @type {number} */ (stack[--top]), x = i % w, y = (i / w) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y > y1) y1 = y;
      if (x && lab[i - 1] === k && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && lab[i + 1] === k && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y && lab[i - w] === k && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
      if (y < h - 1 && lab[i + w] === k && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    m.blobs.push({ k, n, x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
}

/** Dải ngang chứa nến: tách các ô của chart, bỏ ô khối lượng vì các cột của nó chung một đáy.
 * @param {MaskState} m @returns {(MaskBand & { others: MaskBand[] }) | undefined} */
export function candleBand(m) {
  const rows = new Int32Array(m.h);
  /** @type {MaskBand[]} */
  const bands = [];
  const gap = Math.max(2, Math.round(m.h * 0.006));
  for (const i of m.at) if (m.lab[i]) { const y = (i / m.w) | 0; rows[y] = /** @type {number} */ (rows[y]) + 1; }
  /** @type {MaskBand | null} */
  let cur = null;
  for (let y = 0, empty = gap; y < m.h; y++) {
    const ry = /** @type {number} */ (rows[y]);
    if (!ry) { empty++; continue; }
    if (empty >= gap || !cur) { cur = { y0: y, y1: y, n: 0, parts: 0, volume: false }; bands.push(cur); }
    cur.y1 = y; cur.n += ry; empty = 0;
  }
  const blobs = m.blobs ?? [];
  for (const b of bands) {
    const parts = blobs.filter(c => c.y0 >= b.y0 && c.y1 <= b.y1 && c.n >= 4);
    b.parts = parts.length;
    b.volume = parts.length >= 6 && parts.filter(c => b.y1 - c.y1 <= 2).length > parts.length * 0.7;
  }
  const pick = bands.filter(b => !b.volume && b.parts >= 3).sort((a, b) => b.n * (b.y1 - b.y0 + 1) - a.n * (a.y1 - a.y0 + 1))[0];
  return pick && { ...pick, others: bands.filter(b => b !== pick && b.n > pick.n * 0.02) };
}

/** Cột khối lượng sát ngay dưới nến: nhiều mảnh chung một đáy. Xoá chúng, nhớ đỉnh từng cột ở m.drop, rồi phải gom lại từ đầu.
 * @param {MaskState} m @param {MaskBand} band @returns {boolean} */
export function dropVolume(m, band) {
  const blobs = m.blobs ?? [];
  const feet = blobs.filter(b => b.y1 <= band.y1 && b.y0 >= band.y0 && b.n >= 4 && band.y1 - b.y1 <= 1), width = median(feet.map(b => b.w));
  if (feet.length < 8 || feet.reduce((a, b) => a + b.w, 0) < m.w * 0.2 || width < 2) return false;
  m.drop = new Int32Array(m.w).fill(m.h);
  for (const f of feet) for (let x = f.x0; x <= f.x1; x++)
    for (let y = band.y1, miss = 0; y >= 0 && miss < 2; y--) {
      const i = y * m.w + x;
      if (/** @type {number} */ (m.ink[i]) < 40) miss++; else miss = 0;
      m.lab[i] = 0; m.ink[i] = 0; if (!miss && y < /** @type {number} */ (m.drop[x])) m.drop[x] = y;
    }
  return true;
}

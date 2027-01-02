// Tô nhãn điểm ảnh theo một cặp màu nến, bỏ những thứ không phải nến (trục giá, vạch giá, cột khối lượng), rồi gom thành mảnh và dải.
import { apart, len2, median, minus, others, whole } from './color.js';

const MISS = 0.33; // độ lệch màu cho phép, so với độ tương phản của nến

const SPOT = 144; // khác nền từ mức này (bình phương khoảng cách màu) mới kể là có gì đó
const NEAR = 2500; // dưới mức này thì kể là một màu

/** Những điểm khác màu nền: mọi bước sau chỉ đi trên danh sách này. Cả trăm nghìn điểm cũng chỉ mang vài nghìn màu, nên các màu được đánh số để mỗi màu chỉ xét một lần:
 * tone là số màu của từng điểm, tints là nơi gặp mỗi màu lần đầu, many là số điểm của mỗi màu. @param {Pixels} view @param {RgbTuple} bg @returns {MaskState} */
export function spots({ w, h, d }, bg) {
  const px = whole(d), room = new Int32Array(w * h); let n = 0;
  for (let i = 0, last = -1, on = false; i < room.length; i++) {
    const c = /** @type {number} */ (px[i]);
    if (c !== last) { last = c; on = apart(d, 4 * i, bg) >= SPOT; }
    if (on) room[n++] = i;
  }
  const at = room.slice(0, n), tone = new Int32Array(n), tints = new Int32Array(n), many = new Uint32Array(n); let k = 0;
  // Bảng băm dò tuyến tính, rộng ít nhất gấp đôi số điểm nên không bao giờ đầy.
  const shift = Math.clz32(Math.max(8, n)) - 1, slots = new Int32Array(2 ** (32 - shift));
  for (let j = 0, last = -1, t = 0; j < n; j++) {
    const i = /** @type {number} */ (at[j]), c = /** @type {number} */ (px[i]);
    if (c !== last) {
      let q = Math.imul(c, 0x9e3779b1) >>> shift; last = c;
      while ((t = /** @type {number} */ (slots[q]) - 1) >= 0 && px[/** @type {number} */ (tints[t])] !== c) q = (q + 1) & (slots.length - 1);
      if (t < 0) { t = k++; tints[t] = i; slots[q] = k; }
    }
    tone[j] = t; many[t] = /** @type {number} */ (many[t]) + 1;
  }
  return { w, h, at, tone, tints: tints.slice(0, k), many: many.slice(0, k), on: tints, n: 0, lab: new Uint8Array(w * h), ink: new Uint8Array(w * h), run: new Uint16Array(w * h), rows: new Int32Array(h), head: new Int32Array(w), foot: new Int32Array(w), blobs: null, drop: null, purity: 0, shared: false };
}

/** m.lab: 0 không phải nến, 1 hoặc 2 theo màu; m.on: những điểm có nhãn. m.ink: độ khác nền từ 0 đến 255, so với độ tương phản của nến.
 * edges: màu viền của từng loại, khi khác màu ruột. enough: với chừng này điểm có nhãn, chừng này phần đúng hẳn màu nến thì có đáng tô không; không đáng thì trả về false.
 * @param {MaskState} m @param {Uint8ClampedArray} d @param {RgbTuple} bg @param {ColorPair} pair @param {readonly RgbTuple[]} vivid @param {PairGuess['edges'] | undefined} [edges] @param {(n: number, purity: number) => boolean} [enough] @returns {boolean} */
export function label(m, d, bg, pair, vivid, edges, enough = () => true) {
  const { tints, many } = m, u = minus(pair[0], bg), z = minus(pair[1], bg), kind = new Uint8Array(tints.length), shade = new Uint8Array(tints.length); // nhãn và mực của từng màu
  m.blobs = null; m.drop = null; m.purity = 0;
  if (len2(u) > 0 && len2(z) > 0) {
    const judged = judge(m, d, bg, u, z, others(vivid, pair).map(c => minus(c, bg)), kind, shade); let { all } = judged; m.purity = all ? judged.pure / all : 0;
    // Viền khác màu ruột cũng là nến, miễn là mỗi loại một màu viền.
    const [e1, e2] = edges ?? [null, null];
    if (!m.shared && (e1 || e2) && !(e1 && e2 && len2(minus(e1, e2)) < NEAR)) {
      /** @param {RgbTuple | null} e @param {number} p */
      const off = (e, p) => e ? apart(d, p, e) : Infinity;
      for (let t = 0; t < tints.length; t++) if (!kind[t]) { const p = 4 * /** @type {number} */ (tints[t]), f1 = off(e1, p), f2 = off(e2, p); if (Math.min(f1, f2) < NEAR) { kind[t] = f1 <= f2 ? 1 : 2; all += /** @type {number} */ (many[t]); } }
    }
    if (!enough(all, m.purity)) return false;
  }
  m.n = stamp(m, kind, shade); return true;
}

/** Xét từng màu trong ảnh: gần màu nến nào thì mang nhãn đó. u, z, rivals: hai màu nến và những màu khác, đã trừ nền. all, pure: số điểm có nhãn, và số điểm đúng hẳn màu nến.
 * @param {MaskState} m @param {Uint8ClampedArray} d @param {RgbTuple} bg @param {RgbTuple} u @param {RgbTuple} z @param {readonly RgbTuple[]} rivals @param {Uint8Array} kind @param {Uint8Array} shade @returns {{ all: number, pure: number }} */
function judge({ tints, many }, d, [br, bg, bb], u, z, rivals, kind, shade) {
  const [ur, ug, ub] = u, [zr, zg, zb] = z, ul = len2(u), zl = len2(z), scale = 200 / Math.sqrt(Math.min(ul, zl)); let pure = 0, all = 0;
  for (let t = 0; t < tints.length; t++) {
    const p = 4 * /** @type {number} */ (tints[t]), a = /** @type {number} */ (d[p]) - br, b = /** @type {number} */ (d[p + 1]) - bg, c = /** @type {number} */ (d[p + 2]) - bb, f = a * a + b * b + c * c;
    shade[t] = Math.min(255, Math.sqrt(f) * scale);
    // t: đậm bằng bao nhiêu phần màu nến; r: lệch khỏi màu nến bao nhiêu, bình phương. Màu nào ít sai hơn thì nhận.
    const t1 = (a * ur + b * ug + c * ub) / ul, r1 = f / ul - t1 * t1, t2 = (a * zr + b * zg + c * zb) / zl, r2 = f / zl - t2 * t2;
    const s1 = t1 >= 0.6 && t1 <= 1.5 && r1 < MISS * MISS ? Math.sqrt(Math.max(0, r1)) / MISS + Math.max(0, t1 - 1.15) : 1;
    const s2 = t2 >= 0.6 && t2 <= 1.5 && r2 < MISS * MISS ? Math.sqrt(Math.max(0, r2)) / MISS + Math.max(0, t2 - 1.15) : 1;
    if (s1 >= 1 && s2 >= 1) continue;
    const first = s1 <= s2, l2 = first ? ul : zl, miss = first ? r1 : r2, n = /** @type {number} */ (many[t]);
    if (miss > 0.02 && rivals.some(x => { const l = len2(x), s = (a * x[0] + b * x[1] + c * x[2]) / l; return s > 0.35 && f - s * s * l < miss * l2 * 0.4; })) continue;
    kind[t] = first ? 1 : 2; all += n;
    if (first ? Math.abs(a - ur) + Math.abs(b - ug) + Math.abs(c - ub) < 60 : Math.abs(a - zr) + Math.abs(b - zg) + Math.abs(c - zb) < 60) pure += n;
  }
  return { all, pure };
}

/** Điểm nào cũng nhận nhãn và mực của màu mình. Trả về số điểm có nhãn; chúng nằm ở đầu m.on.
 * @param {MaskState} m @param {Uint8Array} kind @param {Uint8Array} shade @returns {number} */
function stamp({ at, tone, on, lab, ink }, kind, shade) {
  let n = 0;
  for (let j = 0; j < at.length; j++) {
    const i = /** @type {number} */ (at[j]), t = /** @type {number} */ (tone[j]), k = /** @type {number} */ (kind[t]);
    ink[i] = /** @type {number} */ (shade[t]); lab[i] = k; if (k) on[n++] = i;
  }
  return n;
}

/** Trục giá bắt đầu ở cột nào: chỗ các vạch lưới ngang cùng dừng lại, đúng từng điểm thì là mép trái của nhãn giá; không có cả hai thì là đường kẻ dọc ngăn trục. Không thấy gì thì trả về bề rộng ảnh.
 * past: trước cột này chắc chắn là nến, nên trục giá không thể bắt đầu ở đó. @param {Pixels} v @param {RgbTuple} bg @param {number} [past] @returns {number} */
export function axis(v, bg, past = 0) {
  /** @param {number} x */
  const after = x => x < past ? v.w : x, x = after(gridEnd(v, bg)), t = tag(v, bg, past);
  return x === v.w && t === v.w ? after(fence(v, bg)) : x === v.w || (t < v.w && Math.abs(t - x) <= Math.max(32, v.w * 0.06)) ? t : x;
}

/** Đường kẻ dọc ngăn trục giá: cột duy nhất có mực gần suốt chiều cao, nằm ở phần bên phải. Hai cột như thế trở lên thì là lưới. @param {Pixels} v @param {RgbTuple} bg @returns {number} */
function fence({ w, h, d }, bg) {
  const tall = new Uint32Array(w);
  for (let i = 0; i < w * h; i++) if (apart(d, 4 * i, bg) >= SPOT) tall[i % w] = /** @type {number} */ (tall[i % w]) + 1;
  /** @type {number[]} */
  const at = []; tall.forEach((n, x) => { if (n >= h * 0.85 && !(x && /** @type {number} */ (tall[x - 1]) >= h * 0.85)) at.push(x); });
  const [x] = at;
  return at.length === 1 && x !== undefined && x > w * 0.6 ? x : w;
}

/** Chỗ lưới hết. Ở đó có kẻ vạch dọc đậm hơn lưới thì lấy đúng vạch ấy. Ảnh không có lưới thì trả về bề rộng ảnh. @param {Pixels} v @param {RgbTuple} bg @returns {number} */
function gridEnd(v, bg) {
  const { w, h, d } = v, half = w >> 1, reach = Math.max(16, Math.round(w * 0.03)), tall = new Uint32Array(w), dots = new Uint32Array(h), px = whole(d); // tall, dots: mỗi cột, mỗi nửa hàng bên trái có bao nhiêu điểm khác nền
  /** @type {number[]} */ const rows = [];
  /** @type {number[]} */ const faint = [];
  const sum = new Float64Array(w + 1);
  /** điểm này khác nền bao nhiêu, 0 khi coi như nền @param {number} i */
  const far = i => { const f = apart(d, 4 * i, bg); return f >= SPOT ? Math.sqrt(f) : 0; };
  for (let y = 0, i = 0, last = -1, on = false; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const c = /** @type {number} */ (px[i]); if (c !== last) { last = c; on = far(i) > 0; }
    if (on) { tall[x] = /** @type {number} */ (tall[x]) + 1; if (x < half) dots[y] = /** @type {number} */ (dots[y]) + 1; }
  }
  /** @param {number} y */
  const count = y => /** @type {number} */ (dots[y]);
  for (let y = 4; y < h - 4; y++) if (count(y) - Math.max(count(y - 4), count(y + 4)) >= half * 0.2) rows.push(y); // hơn hẳn hàng trên và hàng dưới; thân nến, chữ và nhãn thì không
  if (rows.filter((y, i) => !i || y - /** @type {number} */ (rows[i - 1]) > 4).length < 3) return w; // một, hai vạch lẻ là vạch giá hay đường ngắm, không phải lưới
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (const y of rows) {
      const i = y * w + x, fi = far(i), up = far(i - 4 * w) > 0, down = far(i + 4 * w) > 0;
      if (fi && !up && !down) { n++; if (x < half && !(x & 7)) faint.push(fi); } else if (!fi && (up || down)) n--;
    }
    sum[x + 1] = /** @type {number} */ (sum[x]) + n / rows.length;
  }
  /** @param {number} from @param {number} to */
  const mean = (from, to) => (/** @type {number} */ (sum[to]) - /** @type {number} */ (sum[from])) / (to - from);
  /** @param {number} x */
  const left = x => (x >= reach ? mean(x - reach, x) : Number.NaN);
  /** @param {number} x */
  const right = x => mean(x, Math.min(w, x + reach));
  let x = w - 8; while (x > half && !(left(x) >= 0.2 && Math.max(right(x), mean(x, w)) <= left(x) * 0.5)) x--; // hết hẳn tới mép phải: nến to che lưới một quãng thì sau đó lưới còn chạy tiếp
  if (x <= half) return w;
  for (let q = x, end = Math.max(reach, x - 2 * reach); q >= end; q--) if (left(q) - right(q) >= left(x) - right(x)) x = q;
  const grid = median(faint);
  /** @param {number} q */
  const line = q => {
    if (q < 0 || q >= w || /** @type {number} */ (tall[q]) < h * 0.85) return false;
    /** @type {number[]} */ const col = [];
    for (let i = q; i < px.length; i += 2 * w) col.push(far(i));
    return median(col) > grid * 1.5;
  };
  for (let q = Math.min(w - 1, x + 4); q > x - Math.max(8, reach * 0.4); q--) if (line(q)) { while (line(q - 1)) q--; return q; }
  return x;
}

/** Nhãn giá: ô chữ nhật một màu ở sát mép phải, hàng trên và hàng dưới kín mít, ở giữa có chữ. Trả về mép trái của ô, hoặc bề rộng ảnh. Ô nào bắt đầu trước cột past thì là thứ khác, như nút Mua, nút Bán.
 * @param {Pixels} view @param {RgbTuple} bg @param {number} past @returns {number} */
function tag({ w, h, d }, bg, past) {
  /** @type {Array<{ p: number, x0: number, x1: number, y0: number, y1: number, rows: number, first: number, last: number }>} */
  const boxes = [];
  const least = Math.max(24, w * 0.025), px = whole(d); let plain = -1; // màu vừa xét xong là gần nền
  /** @param {number} p @param {number} q */
  const near = (p, q) => (/** @type {number} */ (d[p]) - /** @type {number} */ (d[q])) ** 2 + (/** @type {number} */ (d[p + 1]) - /** @type {number} */ (d[q + 1])) ** 2 + (/** @type {number} */ (d[p + 2]) - /** @type {number} */ (d[q + 2])) ** 2 < 1600;
  for (let y = 0; y < h; y++) for (let x = Math.floor(w * 0.6), from = x; x < w; from = ++x) {
    const c = /** @type {number} */ (px[y * w + from]); if (c === plain) continue;
    const p = 4 * (y * w + from); if (apart(d, p, bg) < NEAR) { plain = c; continue; } // khác nền nhiều hơn mức sai số của near, kẻo nền cũng thành ô
    while (x + 1 < w && near(p, 4 * (y * w + x + 1))) x++;
    if (x - from < least || x - from > w / 4 || w - x > (x - from) * 0.4) continue;
    const slip = Math.max(3, (x - from) * 0.04), rise = Math.max(least, (x - from) * 0.3); // góc bo tròn làm hàng trên và hàng dưới ngắn đi; chữ ở giữa cao tới rise
    const box = boxes.find(o => Math.abs(o.x0 - from) <= 3 && Math.abs(o.x1 - x) <= slip && y - o.y1 <= rise && near(p, o.p));
    if (box) { box.last = y === box.y1 + 1 ? box.last + 1 : 1; if (box.last === y - box.y0 + 1) box.first = box.last; box.y1 = y; box.rows++; } else boxes.push({ p, x0: from, x1: x, y0: y, y1: y, rows: 1, first: 1, last: 1 }); // first, last: số hàng kín liền nhau ở trên cùng và dưới cùng
  }
  // Thân cây cuối cùng màu và dính liền vào nhãn thì nửa trên và nửa dưới của nhãn bắt đầu ở hai cột khác nhau: ghép lại, mép trái là mép nằm phía trong.
  const half = boxes.filter(o => o.first >= 2);
  /** ngay ngoài mép trái của nửa này là nền, không phải chữ trong nhãn @param {{ x0: number, y0: number, y1: number }} o */
  const clear = ({ x0, y0, y1 }) => { let n = 0; for (let y = y0; y <= y1; y++) if (apart(d, 4 * (y * w + x0 - 3), bg) < NEAR) n++; return n >= (y1 - y0 + 1) * 0.8; };
  for (const a of half) for (const b of half) {
    const size = Math.min(a.x1 - a.x0, b.x1 - b.x0), x0 = Math.max(a.x0, b.x0), free = a.x0 > b.x0 ? a : b;
    if (b.y0 > a.y1 && b.y0 - a.y1 <= Math.max(least, size * 0.3) && x0 - Math.min(a.x0, b.x0) > 3 && Math.abs(a.x1 - b.x1) <= Math.max(3, size * 0.04) && near(a.p, b.p) && clear(free)) boxes.push({ ...a, x0, y1: b.y1, rows: a.rows + b.rows, last: b.last });
  }
  const real = boxes.filter(o => { const tall = o.y1 - o.y0 + 1; return o.x0 >= past && tall >= 7 && o.first >= 2 && o.last >= 2 && tall - o.rows >= tall * 0.25; });
  return real.length ? Math.min(...real.map(o => o.x0)) : w;
}

/** Xoá vạch giá hiện tại: một hàng mực mỏng chạy suốt bề ngang, liền hay đứt nét, kẻo nó nối các nến lại hay mỗi nét đứt thành một cây nến.
 * Chart đi ngang cũng xếp thành hàng mỏng, nên phải đủ ba dấu hiệu: không hở quãng nào dài, các mẩu cùng một dáng, các nét cùng một màu.
 * @param {MaskState} m */
export function dropPriceLine({ w, h, on, n, lab, ink, run }) {
  const T = Math.max(4, Math.round(h / 250)), thin = new Uint32Array(h), form = new Uint16Array(w), span = T + 1, formCounts = new Uint32Array(span * span + 1); // mẩu dọc cao tới T điểm là mỏng; thin: mỗi hàng có bao nhiêu điểm thuộc mẩu mỏng
  // run: chiều cao của mẩu dọc chứa điểm này. Đi xuống để đếm, đi lên để chia đều con số cuối cùng cho cả mẩu.
  for (let j = 0; j < n; j++) { const i = /** @type {number} */ (on[j]); run[i] = i >= w && lab[i - w] ? /** @type {number} */ (run[i - w]) + 1 : 1; }
  for (let j = n - 1; j >= 0; j--) { const i = /** @type {number} */ (on[j]); if (i + w < lab.length && lab[i + w]) run[i] = /** @type {number} */ (run[i + w]); }
  for (let j = 0, y = 0; j < n; j++) { const i = /** @type {number} */ (on[j]); if (/** @type {number} */ (run[i]) <= T) { while (i >= (y + 1) * w) y++; thin[y] = /** @type {number} */ (thin[y]) + 1; } }
  for (let y = 0; y < h; y++) if (/** @type {number} */ (thin[y]) > w * 0.12) {
    formCounts.fill(0); let all = 0, blank = 0, gap = 0, wide = 0; // form: dáng của mẩu mỏng ở mỗi cột, tức là nó nhô lên trên và thò xuống dưới hàng này mấy điểm
    const maxGap = w / 12;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, tall = /** @type {number} */ (run[i]); form[x] = 0;
      if (!lab[i]) { blank++; wide = Math.max(wide, ++gap); if (wide > maxGap) break; continue; }
      gap = 0; if (tall > T) continue;
      let up = 0; while (i >= (up + 1) * w && lab[i - (up + 1) * w]) up++;
      const f = 1 + up * span + tall - 1 - up; form[x] = f; formCounts[f] = /** @type {number} */ (formCounts[f]) + 1; all++;
    }
    if (!all || wide > maxGap) continue;
    let bestF = 1, bestCount = 0;
    for (let f = 1; f < formCounts.length; f++) { const cnt = /** @type {number} */ (formCounts[f]); if (cnt > bestCount) { bestCount = cnt; bestF = f; } }
    const usual = bestF - 1, up = Math.floor(usual / span), down = usual % span;
    /** @param {number} f */
    const alike = f => f > 0 && Math.abs(Math.floor((f - 1) / span) - up) <= 1 && Math.abs((f - 1) % span - down) <= 1;
    let alikeCount = 0;
    for (let x = 0; x < w; x++) if (alike(/** @type {number} */ (form[x]))) alikeCount++;
    if (alikeCount < all * 0.75) continue;
    /** @type {Array<{ x: number, n: number, one: number }>} */
    const dashes = []; let last = -2; // từng nét liền: bắt đầu ở cột nào, dài mấy điểm, trong đó mấy điểm mang nhãn 1
    for (let x = 0; x < w; x++) if (alike(/** @type {number} */ (form[x]))) {
      if (last !== x - 1) dashes.push({ x, n: 0, one: 0 });
      const d = /** @type {{ x: number, n: number, one: number }} */ (dashes[dashes.length - 1]); d.n++; if (lab[y * w + x] === 1) d.one++; last = x;
    }
    const long = dashes.map(d => d.n).sort((a, b) => a - b)[Math.floor(dashes.length * 0.75)] ?? 0, full = dashes.filter(d => d.n >= long * 0.6); // nét cụt ở mép nến hay vụn của JPEG thì không xét màu
    if (long >= 3 && Math.min(full.filter(d => d.one >= d.n * 0.8).length, full.filter(d => d.one <= d.n * 0.2).length) > full.length * 0.2) continue;
    // Vạch chỉ có một màu. Vạch đứt nét thì nét nào dài hơn hẳn là thân một cây nến phẳng nằm đúng trên vạch.
    const tint = dashes.reduce((s, d) => s + 2 * d.one - d.n, 0) >= 0 ? 1 : 2, most = blank < w * 0.15 ? w : long * 1.5 + 1;
    for (const d of dashes) if (d.n <= most) for (let x = d.x; x < d.x + d.n; x++) if (lab[y * w + x] === tint)
      for (let q = Math.max(0, y - up - 1); q <= Math.min(h - 1, y + down + 1); q++) { const i = q * w + x; if (lab[i] && /** @type {number} */ (run[i]) <= T) lab[i] = ink[i] = 0; }
  }
}

/** Gom các điểm cùng nhãn dính nhau thành mảnh: m.blobs, mảnh nào có điểm cao nhất thì đứng trước. m.rows: số điểm mỗi hàng; m.head, m.foot: hàng đầu, hàng cuối có điểm ở mỗi cột.
 * Khi maxBlobs hữu hạn và chắc chắn số mảnh vượt quá maxBlobs, dừng sớm và đặt m.blobs = null.
 * @param {MaskState} m @param {number} [maxBlobs] */
export function gather(m, maxBlobs = Infinity) {
  const { w, h, on, n, lab, rows, head, foot } = m; rows.fill(0); head.fill(h); foot.fill(-1);
  // Vệt là các điểm cùng nhãn liền nhau trên một hàng. Hai vệt chạm nhau thì về chung một mảnh, mang số của vệt đứng trước.
  const from = new Int32Array(n), to = new Int32Array(n), own = new Int32Array(n);
  /** @param {number} r */
  const root = r => { while (own[r] !== r) r = own[r] = /** @type {number} */ (own[/** @type {number} */ (own[r])]); return r; };
  let runs = 0, merges = 0;
  for (let j = 0, y = -1, a = 0, b = 0; j < n;) { // [a, b): những vệt ở các hàng trên còn có thể chạm
    const s = /** @type {number} */ (on[j]), k = lab[s]; if (!k) { j++; continue; }
    if (s >= (y + 1) * w) {
      if (b - merges > maxBlobs) { m.blobs = null; return; }
      y = (s / w) | 0; b = runs;
    }
    const edge = (y + 1) * w; let e = s;
    for (; j < n && on[j] === e && e < edge && lab[e] === k; j++, e++) { const x = e - y * w; if (/** @type {number} */ (foot[x]) < 0) head[x] = y; foot[x] = y; }
    from[runs] = s; to[runs] = e; own[runs] = runs; rows[y] = /** @type {number} */ (rows[y]) + e - s;
    while (a < b && /** @type {number} */ (to[a]) <= s - w) a++;
    for (let q = a; q < b && /** @type {number} */ (from[q]) < e - w; q++) if (lab[/** @type {number} */ (from[q])] === k) {
      const f = root(q), g = root(runs);
      if (f !== g) { if (f < g) own[g] = f; else own[f] = g; merges++; }
    }
    runs++;
  }
  if (runs - merges > maxBlobs) { m.blobs = null; return; }
  /** @type {MaskBlob[]} */
  const blobs = [];
  const at = new Int32Array(runs); // vệt đứng đầu này là của mảnh thứ mấy
  for (let r = 0; r < runs; r++) {
    const s = /** @type {number} */ (from[r]), e = /** @type {number} */ (to[r]), y = (s / w) | 0, x0 = s - y * w, x1 = e - 1 - y * w, f = root(r);
    if (f === r) {
      if (blobs.length >= maxBlobs) { m.blobs = null; return; }
      at[r] = blobs.length; blobs.push({ k: /** @type {number} */ (lab[s]), n: e - s, x0, x1, y0: y, y1: y, w: 0, h: 0 }); continue;
    }
    const blob = /** @type {MaskBlob} */ (blobs[/** @type {number} */ (at[f])]); blob.n += e - s; blob.y1 = y; if (x0 < blob.x0) blob.x0 = x0; if (x1 > blob.x1) blob.x1 = x1;
  }
  for (const b of blobs) { b.w = b.x1 - b.x0 + 1; b.h = b.y1 - b.y0 + 1; }
  m.blobs = blobs;
}

/** Mảnh đứng ở đáy dải này là cột (khối lượng, biểu đồ cột): nó cao hẳn lên, hoặc phía trên còn cây nến của nó. Chart đi ngang cũng chung một đáy, nhưng nến lùn và phía trên trống trơn.
 * @param {MaskState} m @param {MaskBand} band @param {MaskBlob} b @returns {boolean} */
function column({ h, head }, { y0, y1 }, b) {
  if (b.h > Math.max(4, h / 250, (y1 - y0) * 0.05)) return true;
  for (let x = b.x0; x <= b.x1; x++) if (/** @type {number} */ (head[x]) < b.y0) return true;
  return false;
}

/** Dải ngang chứa nến: tách các ô của chart, bỏ ô khối lượng vì các cột của nó chung một đáy.
 * @param {MaskState} m @returns {(MaskBand & { others: MaskBand[] }) | undefined} */
export function candleBand(m) {
  const { rows } = m, own = new Int32Array(m.h), feet = new Uint32Array(m.h), sure = new Uint32Array(m.h), flush = new Uint32Array(m.h); // own: hàng này thuộc dải thứ mấy; feet, sure, flush: mỗi dải có bao nhiêu mảnh chạm đáy, trong đó bao nhiêu mảnh chắc là cột, bao nhiêu mảnh khít đúng hàng cuối
  /** @type {MaskBand[]} */
  const bands = [];
  const gap = Math.max(2, Math.round(m.h * 0.006));
  /** Mấy hàng [a, b) này không có màu nến chỉ vì bị một vạch ngang dày hay một ô nhãn che: có một hình bẹt, đều một màu, phủ trọn các hàng ấy, mà ngay trên và ngay dưới nó vẫn là nến.
   * Cột khối lượng thì đứng chứ không bẹt. @param {number} a @param {number} b */
  const veiled = (a, b) => {
    const { w, lab, ink } = m, mid = (a + b) >> 1;
    /** @param {number} x */
    const full = x => { for (let y = a; y < b; y++) if (/** @type {number} */ (ink[y * w + x]) < 80) return false; return true; };
    /** Hàng y, từ cột x tới cột e, phần lớn đậm đúng bằng tone. @param {number} x @param {number} e @param {number} y @param {number} tone */
    const same = (x, e, y, tone) => { let n = 0; if (y >= 0 && y < m.h) for (let q = x; q < e; q++) if (Math.abs(/** @type {number} */ (ink[y * w + q]) - tone) <= 16) n++; return n > (e - x) / 2; };
    /** Có nến ở hàng y và hai hàng kế theo chiều step, ngay trên hay dưới hình, hoặc lệch sang bên một chút. @param {number} x @param {number} e @param {number} y @param {number} step */
    const candle = (x, e, y, step) => { const near = (e - x) >> 1; for (let q = Math.max(0, x - near); q < Math.min(w, e + near); q++) if (lab[y * w + q] && lab[(y + step) * w + q] && lab[(y + 2 * step) * w + q]) return true; return false; };
    for (let next = 0; next < w;) {
      const x = next; let e = x; while (e < w && full(e)) e++;
      next = e + 1; if (e - x <= 3) continue;
      const tone = median(Array.from(ink.subarray(mid * w + x, mid * w + e))); let top = mid, foot = mid; while (same(x, e, top - 1, tone)) top--; while (same(x, e, foot + 1, tone)) foot++;
      if (top <= a + 1 && foot >= b - 2 && foot - top < e - x && candle(x, e, top - 2, -1) && candle(x, e, foot + 2, 1)) return true; // hàng sát mép hình thì nhoè, nên bỏ qua một hàng rồi mới nhìn
    }
    return false;
  };
  /** @type {MaskBand | null} */
  let cur = null;
  for (let y = 0, empty = gap; y < m.h; y++) {
    const ry = /** @type {number} */ (rows[y]);
    if (!ry) { empty++; continue; }
    if (!cur || (empty >= gap && !veiled(y - empty, y))) { cur = { y0: y, y1: y, n: 0, parts: 0, volume: false }; bands.push(cur); }
    cur.y1 = y; cur.n += ry; empty = 0; own[y] = bands.length - 1;
  }
  /** @param {Uint32Array} tally @param {number} q */
  const add = (tally, q) => { tally[q] = /** @type {number} */ (tally[q]) + 1; };
  for (const c of m.blobs ?? []) if (c.n >= 4) { // mảnh nào cũng nằm gọn trong một dải
    const q = /** @type {number} */ (own[c.y0]), b = /** @type {MaskBand} */ (bands[q]); b.parts++;
    if (b.y1 - c.y1 <= 2) { add(feet, q); if (column(m, b, c)) add(sure, q); if (b.y1 === c.y1) add(flush, q); }
  }
  bands.forEach((b, q) => { b.volume = b.parts >= 6 && /** @type {number} */ (feet[q]) > b.parts * 0.7 && (/** @type {number} */ (sure[q]) > b.parts * 0.5 || /** @type {number} */ (flush[q]) > b.parts * 0.6); });
  const pick = bands.filter(b => !b.volume && b.parts >= 3).sort((a, b) => b.n * (b.y1 - b.y0 + 1) - a.n * (a.y1 - a.y0 + 1))[0];
  return pick && { ...pick, others: bands.filter(b => b !== pick && b.n > pick.n * 0.02) };
}

/** Cột khối lượng sát ngay dưới nến: nhiều mảnh chung một đáy. Xoá chúng, nhớ đỉnh từng cột ở m.drop, rồi phải gom lại từ đầu.
 * @param {MaskState} m @param {MaskBand} band @returns {boolean} */
export function dropVolume(m, band) {
  const feet = (m.blobs ?? []).filter(b => b.y1 <= band.y1 && b.y0 >= band.y0 && b.n >= 4 && band.y1 - b.y1 <= 1), sure = feet.filter(b => column(m, band, b)), width = median(sure.map(b => b.w));
  if (sure.length < 8 || sure.reduce((a, b) => a + b.w, 0) < m.w * 0.2 || width < 2) return false;
  m.drop = new Int32Array(m.w).fill(m.h);
  for (const f of feet) for (let x = f.x0; x <= f.x1; x++)
    for (let y = band.y1, miss = 0; y >= 0 && miss < 2; y--) {
      const i = y * m.w + x;
      if (/** @type {number} */ (m.ink[i]) < 40) miss++; else miss = 0;
      m.lab[i] = 0; m.ink[i] = 0; if (!miss && y < /** @type {number} */ (m.drop[x])) m.drop[x] = y;
    }
  return true;
}

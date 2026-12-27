// Tìm nhịp đều của các nến theo chiều ngang rồi nhận sơ từng nến, để chọn cách đọc hợp lý nhất và để paint.js học màu. Số đo cuối cùng do fit.js làm lại từ điểm ảnh.
import { median } from './color.js';

/** @typedef {{ p: number, echo: number }} Echo */
const DARK = 40; // mực từ mức này (thang của m.ink) thì ở đó có nét vẽ

/** @typedef {{ y0: number, y1: number }} Run */
/** tâm của một mảnh @param {MaskBlob} b */
const mid = b => (b.x0 + b.x1 + 1) / 2;

/** Các mảnh cộng hưởng với từng nhịp mạnh tới đâu. Dò theo tần số 1/p với bước đều, nên mỗi bước góc của từng mảnh quay thêm đúng một góc: chỉ cần nhân, khỏi tính sin và cos.
 * @param {readonly number[]} turn góc của từng mảnh khi tần số là 1 @param {readonly number[]} ws @param {number} from @param {number} to @param {number} hop */
function echoes(turn, ws, from, to, hop) {
  const n = turn.length, sum = ws.reduce((a, b) => a + b, 0), re = new Float64Array(n), im = new Float64Array(n), cos = new Float64Array(n), sin = new Float64Array(n);
  for (let i = 0; i < n; i++) { const t = /** @type {number} */ (turn[i]), w = /** @type {number} */ (ws[i]); re[i] = w * Math.cos(t * from); im[i] = w * Math.sin(t * from); cos[i] = Math.cos(t * hop); sin[i] = -Math.sin(t * hop); }
  /** @type {Echo[]} */
  const out = [];
  for (let freq = from; freq > to; freq -= hop) {
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      const x = /** @type {number} */ (re[i]), y = /** @type {number} */ (im[i]), ci = /** @type {number} */ (cos[i]), si = /** @type {number} */ (sin[i]);
      a += x; b += y; re[i] = x * ci - y * si; im[i] = x * si + y * ci;
    }
    out.push({ p: 1 / freq, echo: Math.sqrt(a * a + b * b) / sum });
  }
  return out;
}

/** Nhịp ngang: tâm nến = x0 + p·k. Dò p cộng hưởng mạnh nhất với tâm các mảnh, mảnh lớn nặng ký hơn.
 * @param {MaskState} m @param {readonly MaskBlob[]} parts @returns {GridSpec[]} */
export function grids(m, parts) {
  /** @typedef {Map<number, number>} WidthTally */
  /** @type {WidthTally} */ const counts = new Map();
  /** @type {WidthTally} */ const broad = new Map(); // mảnh rộng hơn một phần sáu ảnh: là nến khi người dùng khoanh sát vài cây, còn ở ảnh thường thì là nhãn, là mảng khối lượng
  let slim = 0; // mực của những mảnh chỉ rộng một cột, là nến khi chart thu nhỏ hết cỡ trên màn hình thường
  for (const b of parts) if (b.w < 2) slim += b.n; else if (b.w < m.w / 3) { const t = b.w < m.w / 6 ? counts : broad; t.set(b.w, (t.get(b.w) || 0) + Math.min(b.n, b.w * 60)); }
  /** @param {number} w @param {WidthTally} [t] */
  const at = (w, t = counts) => (t.get(w - 1) || 0) + (t.get(w) || 0) * 1.5 + (t.get(w + 1) || 0);
  const wide = [...broad.keys()].sort((a, b) => at(b, broad) - at(a, broad))[0], widths = [...counts.keys()].sort((a, b) => at(b) - at(a)), firstWidth = widths[0] ?? wide ?? 1;
  // Nến chạm nhau thì mấy cây cùng màu dính thành một mảnh rộng gấp đôi, gấp ba: thử cả bề rộng của một cây, miễn là nhịp cũng đúng bằng ấy.
  const unit = widths.find(w => w <= firstWidth * 0.6 && at(w) >= at(firstWidth) * 0.5 && Math.abs(firstWidth - Math.round(firstWidth / w) * w) <= 1) ?? firstWidth;
  const usual = new Set([firstWidth, widths.find(w => Math.abs(w - firstWidth) > 2) ?? firstWidth, slim > at(firstWidth) ? 1 : firstWidth, wide ?? firstWidth]);
  /** @type {GridSpec[]} */
  const out = [];
  for (const bw of new Set([...usual, unit])) {
    const good = parts.filter(b => b.w >= bw * 0.7 && b.w <= bw * 1.3 + 1);
    if (good.length < 3) continue;
    const cs = good.map(mid), ws = good.map(b => Math.min(b.n, bw * 20)), sum = ws.reduce((a, b) => a + b, 0);
    const left = cs.reduce((a, b) => Math.min(a, b)), span = cs.reduce((a, b) => Math.max(a, b)) - left; // ảnh nhiều hạt có cả trăm nghìn mảnh, Math.min(...cs) sẽ tràn
    const gaps = Math.min(4, good.length - 1); if (span < bw * gaps) continue;
    /** @param {number} p @returns {[number, number]} */
    const wave = p => {
      let re = 0, im = 0;
      for (let i = 0; i < cs.length; i++) {
        const t = 2 * Math.PI * (/** @type {number} */ (cs[i]) - left) / p, w = /** @type {number} */ (ws[i]);
        re += w * Math.cos(t); im += w * Math.sin(t);
      }
      return [Math.hypot(re, im) / sum, Math.atan2(im, re)];
    };
    const tried = echoes(cs.map(c => -2 * Math.PI * (c - left)), ws, 1 / Math.max(2.5, bw * 0.95), 1 / Math.min(bw * 6 + 4, span / Math.min(3, gaps)), 0.12 / span);
    if (!tried.length) continue;
    const top = tried.reduce((a, t) => Math.max(a, t.echo), 0);
    let j = tried.findLastIndex(t => t.echo > top * 0.9); // nhịp lớn nhất; ước số của nó cũng cộng hưởng
    if (j < 0) continue;
    // Chart làm tròn chỗ đứng của nến thì giữa ảnh có một khoảng rộng hơn, nhịp thật vì thế vang kém đi, còn một điểm chart lúc nào cũng vang hết cỡ. Đủ nhiều mảnh thì bội số vang kém một chút vẫn là nhịp.
    /** @param {number} i */
    const tone = i => /** @type {Echo} */ (tried[i]);
    const near = tone(j).p * 1.5, far = good.length < 20 ? -1 : tried.findLastIndex(t => t.echo > top * 0.8 && t.p > near);
    if (far >= 0) j = far;
    while (j && tone(j - 1).echo > tone(j).echo) j--; // mới ở sườn thì leo lên tới đỉnh đã
    let { p } = tone(j);
    for (let d = 0.06 * p * p / span; d > 1e-6; d /= 2) for (const q of [p - d, p + d]) if (wave(q)[0] > wave(p)[0]) p = q;
    if (p - bw < 1 || usual.has(bw)) out.push({ p, x0: left + wave(p)[1] / (2 * Math.PI) * p, bw });
  }
  return out;
}

/** Mỗi hàng có bao nhiêu điểm mang nhãn 1, nhãn 2 ở các cột [L, R]. Hàng đầu là hàng from. @param {MaskState} m @param {number} L @param {number} R @param {number} from @param {number} to @returns {[null, Uint16Array, Uint16Array]} */
function tally({ w, lab }, L, R, from, to) {
  const one = new Uint16Array(Math.max(0, to - from + 1)), two = new Uint16Array(one.length);
  for (let y = from; y <= to; y++) {
    let a = 0, b = 0;
    for (let q = y * w + L; q <= y * w + R; q++) { const k = lab[q]; if (k === 1) a++; else if (k === 2) b++; }
    one[y - from] = a; two[y - from] = b;
  }
  return [null, one, two];
}

/** Râu dài tới hàng nào, đi từ hàng y theo hướng dir và bỏ qua vài hàng bị che. M0, M1: những cột ở giữa nến.
 * @param {MaskState} m @param {1 | 2} tint @param {number} y @param {number} dir @param {MaskBand} band @param {{ L: number, R: number, M0: number, M1: number }} cols @returns {number} */
function walk({ w, h, lab, ink }, tint, y, dir, { y0, y1 }, { L, R, M0, M1 }) {
  let end = y, miss = 0;
  for (let q = y + dir; q >= y0 - 3 && q <= y1 + 3 && q >= 0 && q < h; q += dir) {
    let mine = false, dark = 0;
    for (let i = q * w + M0; i <= q * w + M1; i++) { if (lab[i] === tint) mine = true; dark = Math.max(dark, /** @type {number} */ (ink[i])); }
    if (mine) { end = q; miss = 0; continue; }
    if (dark >= 66 && !(/** @type {number} */ (ink[q * w + L]) >= DARK && /** @type {number} */ (ink[q * w + R]) >= DARK)) { if (!miss) end = q; continue; } // nét mảnh nhạt màu (râu bị JPEG làm phai), không phải mảng rộng
    miss += dark >= DARK ? 1 : 2;
    if (miss > 5) break;
  }
  return end;
}

/** Đo sơ một nến trong ô nhịp có tâm cx. top, bottom: mép thân; high, low: đầu râu; sure = false khi chỉ thấy râu. at[x]: các mảnh có tâm ở cột x.
 * @param {MaskState} m @param {MaskBand} band @param {number} cx @param {number} bw @param {readonly MaskBlob[][]} at @returns {Omit<GridCandle, 'slot'> | null} */
function measure(m, band, cx, bw, at) {
  const { w, lab, ink, shared, head, foot } = m, near = bw * 0.45 + 0.6;
  /** @type {MaskBlob | null} */
  let own = null; // mảnh lớn nhất có tâm trong ô
  for (let x = Math.max(0, Math.floor(cx - near)); x <= Math.floor(cx + near); x++) for (const b of at[x] ?? []) if (Math.abs(mid(b) - cx) < near && (!own || b.n > own.n || (b.n === own.n && b.y0 < own.y0))) own = b;
  const exact = own && own.w >= bw * 0.7, x0 = own && exact ? own.x0 : Math.round(cx - bw / 2), L = Math.max(0, x0), R = Math.min(w - 1, own && exact ? own.x1 : x0 + bw - 1);
  const W = R - L + 1, { y0, y1 } = band; let from = y1 + 1, to = y0 - 1; // từ hàng from tới hàng to mới có điểm mang nhãn
  for (let x = L; x <= R; x++) { from = Math.min(from, Math.max(y0, /** @type {number} */ (head[x]))); to = Math.max(to, Math.min(y1, /** @type {number} */ (foot[x]))); }
  const rows = tally(m, L, R, from, to), one = rows[1].reduce((a, b) => a + b, 0), two = rows[2].reduce((a, b) => a + b, 0);
  /** @type {1 | 2} */
  const tint = shared || one >= two ? 1 : 2; // hai loại nến chung một màu viền thì ruột màu gì cũng là thân của cây mang viền ấy
  const count = shared ? rows[1].map((n, i) => n + /** @type {number} */ (rows[2][i])) : rows[tint], need = Math.max(Math.min(2, W), W * 0.62);
  if (Math.max(one, two) < Math.max(2, W * 0.6)) return null;
  /** @param {number} y @param {number} x */
  const inky = (y, x) => /** @type {number} */ (ink[y * w + x]) >= DARK;
  /** @param {number} y @param {number} x */
  const mine = (y, x) => lab[y * w + x] === tint;
  /** @type {Run[]} */
  const runs = []; // các đoạn dọc đủ rộng để là thân nến
  /** @type {Run | null} */
  let cur = null;
  for (let y = from; y <= to; y++)
    if (/** @type {number} */ (count[y - from]) < need) cur = null; else if (cur) cur.y1 = y; else { cur = { y0: y, y1: y }; runs.push(cur); }
  // Nối hai đoạn nếu ở giữa bị đường khác che, hoặc nến rỗng chỉ có viền.
  for (let r = 0; r + 1 < runs.length;) {
    const a = /** @type {Run} */ (runs[r]), b = /** @type {Run} */ (runs[r + 1]);
    let covered = true, hollow = W >= 5;
    for (let y = a.y1 + 1; y < b.y0; y++) {
      let n = 0;
      for (let x = L; x <= R; x++) if (inky(y, x)) n++;
      if (n < W * 0.6) covered = false;
      if (!((mine(y, L) || mine(y, L + 1)) && (mine(y, R) || mine(y, R - 1)))) hollow = false;
    }
    if ((covered && b.y0 - a.y1 <= Math.max(8, W)) || hollow) { a.y1 = b.y1; runs.splice(r + 1, 1); } else r++;
  }
  const third = Math.max(1, Math.round(W / 3)), M0 = L + Math.floor((W - third) / 2), cols = { L, R, M0, M1: M0 + third - 1 };
  let body = runs.sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0];
  let sure = !!body;
  if (body && body.y0 === body.y1 && runs.length > 1) { // nhiều vạch một hàng: chọn vạch nằm trên râu dài nhất
    let bestRun = body;
    let bestLen = -Infinity;
    for (const r of runs) {
      const len = walk(m, tint, r.y1, 1, band, cols) - walk(m, tint, r.y0, -1, band, cols);
      if (len > bestLen) {
        bestLen = len;
        bestRun = r;
      }
    }
    body = bestRun;
  }
  if (!body) {
    const y = from + count.indexOf(count.reduce((a, b) => Math.max(a, b), 0));
    body = { y0: y, y1: y };
  } // chỉ thấy râu: coi như thân phẳng ở hàng rộng nhất
  /** @type {1 | 2} */
  let k = tint;
  if (shared) { // hai loại nến chung một màu: ruột rỗng là loại 1, đặc là loại 2, không thấy ruột thì chưa biết
    let n = 0;
    let blank = 0;
    for (let y = body.y0 + 2; y <= body.y1 - 2; y++) {
      for (let x = L + 2; x <= R - 2; x++) {
        n++;
        if (!inky(y, x)) blank++;
      }
    }
    k = blank > n / 2 ? 1 : 2;
    if (n < 4) sure = false;
  }
  return { k, x: (L + R + 1) / 2, L, R, top: body.y0, bottom: body.y1 + 1, high: walk(m, tint, body.y0, -1, band, cols), low: walk(m, tint, body.y1, 1, band, cols) + 1, sure, y0: own?.y0 ?? body.y0, y1: own?.y1 ?? body.y1 };
}

/** Chuỗi nến dài nhất mà nến sau nối liền nến trước theo chiều dọc. Chữ, nhãn, nét lạc không nối được nên bị loại, kể cả khi nằm giữa chuỗi.
 * @param {readonly GridCandle[]} cs @returns {GridCandle[]} */
function chain(cs) {
  const span = median(cs.map(c => c.low - c.high)) + 2;
  const best = cs.map(() => 1);
  const from = cs.map(() => -1);
  for (let i = 1; i < cs.length; i++) {
    const b = /** @type {GridCandle} */ (cs[i]);
    for (let j = i - 1; j >= 0 && b.slot - /** @type {GridCandle} */ (cs[j]).slot <= 80; j--) {
      const a = /** @type {GridCandle} */ (cs[j]);
      const step = b.slot - a.slot;
      const room = 0.5 * (step - 1);
      const body = Math.max(0, b.top - a.bottom, a.top - b.bottom);
      const range = Math.max(b.high - a.low, a.high - b.low);
      // Sàn bảo trì: cả chục nến phẳng nằm lẫn dưới vạch ngang. Chỉ nối qua khoảng dài như vậy khi giá hai đầu khớp nhau.
      if (step > 9 && Math.min(Math.abs(a.top - b.top), Math.abs(a.top - b.bottom), Math.abs(a.bottom - b.top), Math.abs(a.bottom - b.bottom)) > 2) continue;
      if (range > span * (0.3 + room) + 2 || body > span * (1 + room) + 3) continue;
      const v = /** @type {number} */ (best[j]) + 1 - Math.min(4, room) - 0.5 * Math.min(1, body / span);
      if (v > /** @type {number} */ (best[i])) {
        best[i] = v;
        from[i] = j;
      }
    }
  }
  let bestIdx = 0;
  let bestVal = /** @type {number} */ (best[0]);
  for (let i = 1; i < best.length; i++) {
    const v = /** @type {number} */ (best[i]);
    if (v > bestVal) {
      bestVal = v;
      bestIdx = i;
    }
  }
  /** @type {GridCandle[]} */
  const out = [];
  for (let i = bestIdx; i >= 0; i = /** @type {number} */ (from[i])) {
    out.push(/** @type {GridCandle} */ (cs[i]));
  }
  return out.reverse();
}

/** Chuỗi có quá nhiều ô trống thật ra là hai chuỗi, vì chữ hay nhãn ở xa cũng bắc cầu sang được. Cắt ở quãng trống rộng nhất, giữ bên cao hơn cộng lại.
 * @param {GridCandle[]} cs @returns {GridCandle[]} */
function solid(cs) {
  /** @param {number} i */
  const slot = i => /** @type {GridCandle} */ (cs[i]).slot;
  while (cs.length >= 4 && cs.length < 0.6 * (slot(cs.length - 1) - slot(0) + 1)) {
    let cut = 1; for (let i = 2; i < cs.length; i++) if (slot(i) - slot(i - 1) > slot(cut) - slot(cut - 1)) cut = i;
    const [left, right] = [cs.slice(0, cut), cs.slice(cut)], [a, b] = [left, right].map(side => side.reduce((s, c) => s + c.low - c.high, 0));
    cs = /** @type {number} */ (a) > /** @type {number} */ (b) ? left : right;
  }
  return cs;
}

/** Bao nhiêu ô đầu dãy là chữ nằm ngay trước nến đầu. Chữ cùng dòng thì cùng đỉnh cùng chân, dấu chấm dấu phẩy nằm gọn trong dòng, còn dòng khác thì cách hẳn ra.
 * Nến thật gần như không bao giờ như vậy: trong 4.960 mép ảnh chỉ một mép có ba nến liền nhau cùng đỉnh cùng chân.
 * @param {readonly GridCandle[]} cs @returns {number} */
function letters(cs) {
  /** @param {GridCandle} a @param {GridCandle} b @param {number} slack */
  const twins = (a, b, slack) => Math.abs(a.y0 - b.y0) <= slack && Math.abs(a.y1 - b.y1) <= slack;
  let cut = 0;
  for (let n = 3; n <= Math.min(60, cs.length - 3); n++) {
    const some = cs.slice(0, n), last = /** @type {GridCandle} */ (some[n - 1]), row = some.filter(a => some.filter(b => twins(a, b, 1)).length >= 3);
    if (n >= 8 && !row.length) break;
    if (!row.includes(last) || row.length < n * 0.7 || (row.length === 3 && !row.every(c => twins(c, last, 0)))) continue;
    const tall = Math.max(...row.map(c => c.y1 - c.y0)), sink = Math.max(2, tall * 0.3); // chân chữ g, chữ y và dấu phẩy thò xuống dưới dòng
    if (tall < 4 || some.some(c => row.some(r => (c.y0 < r.y0 - 1 || c.y1 > r.y1 + sink) && c.y1 >= r.y0 && c.y0 <= r.y1))) continue;
    const rest = cs.slice(n); if (rest.filter(c => row.some(r => twins(c, r, 1))).length * 2 < rest.length) cut = n; // cả dãy đều vậy thì là nến của chart đi ngang
  }
  return cut;
}

/** Dãy nến sơ bộ theo một nhịp, hoặc null.
 * @param {MaskState} m @param {MaskBand} band @param {GridSpec} grid @returns {GridCandle[] | null} */
export function extract(m, band, grid) {
  /** @type {MaskBlob[][]} */
  const at = Array.from({ length: m.w }, () => []); // xếp mảnh theo cột trước, để mỗi ô nhịp khỏi phải dò qua mọi mảnh
  for (const b of m.blobs ?? []) if (b.y1 >= band.y0 && b.y0 <= band.y1 && b.w <= grid.bw * 1.35 + 1) at[Math.floor(mid(b))]?.push(b);
  const from = Math.ceil((grid.bw / 2 - grid.x0) / grid.p - 0.35), to = Math.floor((m.w - grid.bw / 2 - grid.x0) / grid.p + 0.35);
  if (to - from > 3000) return null;
  /** @type {GridCandle[]} */
  let cs = [];
  for (let k = from; k <= to; k++) {
    const c = measure(m, band, grid.x0 + k * grid.p, grid.bw, at);
    if (c && c.L > 0 && c.R < m.w - 1) cs.push({ ...c, slot: k });
  }
  if (cs.length < 3) return null;
  cs = solid(chain(cs));
  const end = cs[cs.length - 1];
  if (!end) return null;
  // Vạch giá chỉ kéo sang phải nến cuối: một dãy "nến" mỏng cùng một độ cao, cùng một màu. Xen hai màu thì là nến thật của chart đi ngang.
  /** @param {GridCandle} c */
  const flat = c => c.low - c.high <= Math.max(4, m.h / 250);
  let tail = 0;
  while (tail < cs.length - 3) {
    const cur = /** @type {GridCandle} */ (cs[cs.length - 1 - tail]);
    if (!flat(cur) || Math.abs(cur.top - end.top) > 1) break;
    if (cur.k !== end.k) { tail = 0; break; }
    tail++;
  }
  cs.length -= tail;
  while (cs.length > 5 && !(/** @type {GridCandle} */ (cs[cs.length - 1])).sure) cs.pop(); // chữ số trên trục giá
  cs = cs.slice(letters(cs));
  const least = 0.2 * median(cs.filter(c => c.sure).map(c => c.low - c.high)); // chữ và nhãn bên trái: bé hơn hẳn nến, lại không ra thân nến
  while (cs.length > 5 && cs[0] && !cs[0].sure && cs[0].low - cs[0].high < least) cs.shift();
  return cs;
}

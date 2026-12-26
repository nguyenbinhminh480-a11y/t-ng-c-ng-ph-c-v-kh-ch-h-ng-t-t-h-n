// Tìm nhịp đều của các nến theo chiều ngang rồi nhận từng nến một cách sơ bộ. Kết quả ở đây chỉ để chọn cách đọc hợp lý nhất
// và để paint.js học màu; số đo cuối cùng do fit.js làm lại từ điểm ảnh.
import { median } from './color.js';

/** tâm của một mảnh @param {MaskBlob} b */
const mid = b => (b.x0 + b.x1 + 1) / 2;

/** Nhịp ngang: tâm nến = x0 + p·k. Dò p cộng hưởng mạnh nhất với tâm các mảnh (mảnh lớn nặng ký hơn),
 * nên vài mảnh lạc hay nến thiếu không làm lệch pha.
 * @param {MaskState} m @param {readonly MaskBlob[]} parts @returns {GridSpec[]} */
export function grids(m, parts) {
  /** @type {Map<number, number>} */
  const tally = new Map();
  for (const b of parts) if (b.w >= 2 && b.w < m.w / 6) tally.set(b.w, (tally.get(b.w) || 0) + Math.min(b.n, b.w * 60));
  if (!tally.size) return [];
  /** @param {number} w */
  const at = w => (tally.get(w - 1) || 0) + (tally.get(w) || 0) * 1.5 + (tally.get(w + 1) || 0);
  const widths = [...tally.keys()].sort((a, b) => at(b) - at(a)), firstWidth = /** @type {number} */ (widths[0]);
  /** @type {GridSpec[]} */
  const out = [];
  for (const bw of new Set([firstWidth, widths.find(w => Math.abs(w - firstWidth) > 2) ?? firstWidth])) {
    const good = parts.filter(b => b.w >= bw * 0.7 && b.w <= bw * 1.3 + 1);
    if (good.length < 4) continue;
    const cs = good.map(mid), ws = good.map(b => Math.min(b.n, bw * 20)), sum = ws.reduce((a, b) => a + b, 0);
    const left = cs.reduce((a, b) => Math.min(a, b)), span = cs.reduce((a, b) => Math.max(a, b)) - left; // ảnh nhiều hạt có cả trăm nghìn mảnh, Math.min(...cs) sẽ tràn
    if (span < bw * 4) continue;
    /** @param {number} p @returns {[number, number]} */
    const wave = p => {
      let re = 0, im = 0;
      for (let i = 0; i < cs.length; i++) {
        const t = 2 * Math.PI * (/** @type {number} */ (cs[i]) - left) / p, w = /** @type {number} */ (ws[i]);
        re += w * Math.cos(t); im += w * Math.sin(t);
      }
      return [Math.hypot(re, im) / sum, Math.atan2(im, re)];
    };
    // Dò theo tần số 1/p với bước đều, nên góc của từng mảnh cứ mỗi bước lại quay thêm đúng một góc: chỉ cần nhân, khỏi tính sin và cos.
    /** @type {Array<{ p: number, echo: number }>} */
    const tried = [];
    const hop = 0.12 / span, from = 1 / Math.max(2.5, bw * 0.95), to = 1 / Math.min(bw * 6 + 4, span / 3), turn = cs.map(c => -2 * Math.PI * (c - left));
    const re = Float64Array.from(turn, (t, i) => /** @type {number} */ (ws[i]) * Math.cos(t * from)), im = Float64Array.from(turn, (t, i) => /** @type {number} */ (ws[i]) * Math.sin(t * from));
    const cos = Float64Array.from(turn, t => Math.cos(t * hop)), sin = Float64Array.from(turn, t => -Math.sin(t * hop));
    for (let freq = from; freq > to; freq -= hop) {
      let a = 0, b = 0;
      for (let i = 0; i < re.length; i++) {
        const x = /** @type {number} */ (re[i]), y = /** @type {number} */ (im[i]), ci = /** @type {number} */ (cos[i]), si = /** @type {number} */ (sin[i]);
        a += x; b += y; re[i] = x * ci - y * si; im[i] = x * si + y * ci;
      }
      tried.push({ p: 1 / freq, echo: Math.sqrt(a * a + b * b) / sum });
    }
    const top = Math.max(...tried.map(t => t.echo));
    let j = tried.findLastIndex(t => t.echo > top * 0.9); // nhịp lớn nhất; ước số của nó cũng cộng hưởng
    if (j < 0) continue;
    while (j && /** @type {{ p: number, echo: number }} */ (tried[j - 1]).echo > /** @type {{ p: number, echo: number }} */ (tried[j]).echo) j--; // mới ở sườn thì leo lên tới đỉnh đã
    let { p } = /** @type {{ p: number, echo: number }} */ (tried[j]);
    for (let d = 0.06 * p * p / span; d > 1e-6; d /= 2) for (const q of [p - d, p + d]) if (wave(q)[0] > wave(p)[0]) p = q;
    out.push({ p, x0: left + wave(p)[1] / (2 * Math.PI) * p, bw });
  }
  return out;
}

/** Đo sơ một nến trong ô nhịp có tâm cx. top, bottom: mép thân; high, low: đầu râu; sure = false khi chỉ thấy râu. at[x]: các mảnh có tâm ở cột x.
 * @param {MaskState} m @param {MaskBand} band @param {number} cx @param {number} bw @param {readonly MaskBlob[][]} at @returns {Omit<GridCandle, 'slot'> | null} */
function measure(m, band, cx, bw, at) {
  const { w, h, lab, ink, shared } = m, near = bw * 0.45 + 0.6;
  const own = at.slice(Math.max(0, Math.floor(cx - near)), Math.max(0, Math.floor(cx + near) + 1)).flat().filter(b => Math.abs(mid(b) - cx) < near).reduce(/** @param {MaskBlob | null} a @param {MaskBlob} b */ (a, b) => !a || b.n > a.n || (b.n === a.n && b.y0 < a.y0) ? b : a, null);
  const exact = own && own.w >= bw * 0.7, x0 = exact ? own.x0 : Math.round(cx - bw / 2), L = Math.max(0, x0), R = Math.min(w - 1, exact ? own.x1 : x0 + bw - 1);
  const W = R - L + 1, { y0, y1 } = band;
  /** @type {[null, Uint16Array, Uint16Array]} */
  const rows = [null, new Uint16Array(y1 - y0 + 1), new Uint16Array(y1 - y0 + 1)];
  /** @type {[number, number, number]} */
  const sum = [0, 0, 0];
  for (let y = y0; y <= y1; y++) for (let q = y * w + L; q <= y * w + R; q++) {
    const lk = /** @type {number} */ (lab[q]);
    if (lk === 1 || lk === 2) { const rk = rows[lk]; rk[y - y0] = /** @type {number} */ (rk[y - y0]) + 1; sum[lk]++; }
  }
  /** @type {1 | 2} */
  const tint = sum[1] >= sum[2] ? 1 : 2;
  const count = rows[tint], need = Math.max(2, W * 0.62);
  if (sum[tint] < Math.max(2, W * 0.6)) return null;
  /** @param {number} y @param {number} x @param {number} min */
  const inky = (y, x, min) => /** @type {number} */ (ink[y * w + x]) >= min;
  /** @param {number} y @param {number} x */
  const mine = (y, x) => lab[y * w + x] === tint;
  /** @type {Array<{ y0: number, y1: number }>} */
  const runs = []; // các đoạn dọc đủ rộng để là thân nến
  /** @type {{ y0: number, y1: number } | null} */
  let cur = null;
  for (let y = y0; y <= y1; y++)
    if (/** @type {number} */ (count[y - y0]) < need) cur = null; else if (cur) cur.y1 = y; else { cur = { y0: y, y1: y }; runs.push(cur); }
  // Nối hai đoạn nếu ở giữa bị đường khác che, hoặc nến rỗng chỉ có viền.
  for (let r = 0; r + 1 < runs.length;) {
    const a = /** @type {{ y0: number, y1: number }} */ (runs[r]), b = /** @type {{ y0: number, y1: number }} */ (runs[r + 1]);
    let covered = true, hollow = W >= 5;
    for (let y = a.y1 + 1; y < b.y0; y++) {
      let n = 0;
      for (let x = L; x <= R; x++) if (inky(y, x, 40)) n++;
      if (n < W * 0.6) covered = false;
      if (!((mine(y, L) || mine(y, L + 1)) && (mine(y, R) || mine(y, R - 1)))) hollow = false;
    }
    if ((covered && b.y0 - a.y1 <= Math.max(8, W)) || hollow) { a.y1 = b.y1; runs.splice(r + 1, 1); } else r++;
  }
  const third = Math.max(1, Math.round(W / 3)), M0 = L + Math.floor((W - third) / 2), M1 = M0 + third - 1;
  /** @param {(x: number) => boolean} f */
  const some = f => { for (let x = M0; x <= M1; x++) if (f(x)) return true; return false; };
  /** đi dọc theo râu, bỏ qua vài hàng bị che @param {number} y @param {number} dir */
  const walk = (y, dir) => {
    let end = y, miss = 0;
    for (let q = y + dir; q >= y0 - 3 && q <= y1 + 3 && q >= 0 && q < h; q += dir) {
      if (some(x => mine(q, x))) { end = q; miss = 0; continue; }
      if (some(x => inky(q, x, 66)) && !(inky(q, L, 40) && inky(q, R, 40))) { if (!miss) end = q; continue; } // nét mảnh nhạt màu (râu bị JPEG làm phai), không phải mảng rộng
      miss += some(x => inky(q, x, 40)) ? 1 : 2;
      if (miss > 5) break;
    }
    return end;
  };
  let body = runs.sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0], sure = !!body;
  if (body && body.y0 === body.y1 && runs.length > 1) // nhiều vạch một hàng: chọn vạch nằm trên râu dài nhất
    body = runs.map(r => ({ ...r, len: walk(r.y1, 1) - walk(r.y0, -1) })).sort((a, b) => b.len - a.len)[0];
  if (!body) { const y = y0 + count.indexOf(Math.max(...count)); body = { y0: y, y1: y }; } // chỉ thấy râu: coi như thân phẳng ở hàng rộng nhất
  /** @type {1 | 2} */
  let k = tint;
  if (shared) { // hai loại nến chung một màu: ruột rỗng là loại 1, đặc là loại 2, không thấy ruột thì chưa biết
    let n = 0, blank = 0;
    for (let y = body.y0 + 2; y <= body.y1 - 2; y++) for (let x = L + 2; x <= R - 2; x++) { n++; if (!inky(y, x, 40)) blank++; }
    k = blank > n / 2 ? 1 : 2; if (n < 4) sure = false;
  }
  return { k, x: (L + R + 1) / 2, L, R, top: body.y0, bottom: body.y1 + 1, high: walk(body.y0, -1), low: walk(body.y1, 1) + 1, sure };
}

/** Chuỗi nến dài nhất mà nến sau nối liền nến trước theo chiều dọc. Chữ, nhãn, nét lạc không nối được nên bị loại, kể cả khi nằm giữa chuỗi.
 * @param {readonly GridCandle[]} cs @returns {GridCandle[]} */
function chain(cs) {
  const span = median(cs.map(c => c.low - c.high)) + 2, best = cs.map(() => 1), from = cs.map(() => -1);
  for (let i = 1; i < cs.length; i++) {
    const b = /** @type {GridCandle} */ (cs[i]);
    for (let j = i - 1; j >= 0 && b.slot - /** @type {GridCandle} */ (cs[j]).slot <= 80; j--) {
      const a = /** @type {GridCandle} */ (cs[j]), step = b.slot - a.slot, room = 0.5 * (step - 1);
      const body = Math.max(0, b.top - a.bottom, a.top - b.bottom), range = Math.max(b.high - a.low, a.high - b.low);
      // Sàn bảo trì: cả chục nến phẳng nằm lẫn dưới vạch ngang. Chỉ nối qua khoảng dài như vậy khi giá hai đầu khớp nhau.
      if (step > 9 && Math.min(Math.abs(a.top - b.top), Math.abs(a.top - b.bottom), Math.abs(a.bottom - b.top), Math.abs(a.bottom - b.bottom)) > 2) continue;
      if (range > span * (0.3 + room) + 2 || body > span * (1 + room) + 3) continue;
      const v = /** @type {number} */ (best[j]) + 1 - Math.min(4, room) - 0.5 * Math.min(1, body / span);
      if (v > /** @type {number} */ (best[i])) { best[i] = v; from[i] = j; }
    }
  }
  /** @type {GridCandle[]} */
  const out = [];
  for (let i = best.indexOf(Math.max(...best)); i >= 0; i = /** @type {number} */ (from[i])) out.unshift(/** @type {GridCandle} */ (cs[i]));
  return out;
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
  cs = chain(cs);
  const end = cs[cs.length - 1];
  if (!end) return null;
  // Vạch giá chỉ kéo sang phải nến cuối: một dãy "nến" mỏng cùng một độ cao.
  /** @param {GridCandle} c */
  const flat = c => c.low - c.high <= Math.max(4, m.h / 250);
  let tail = 0;
  while (tail < cs.length - 3) {
    const cur = /** @type {GridCandle} */ (cs[cs.length - 1 - tail]);
    if (!flat(cur) || Math.abs(cur.top - end.top) > 1) break;
    tail++;
  }
  cs.length -= tail;
  while (cs.length > 5 && !(/** @type {GridCandle} */ (cs[cs.length - 1])).sure) cs.pop(); // chữ số trên trục giá
  return cs;
}

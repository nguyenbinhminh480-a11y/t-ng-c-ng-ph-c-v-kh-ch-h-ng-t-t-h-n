// So khớp hình dạng nến. Không phụ thuộc trình duyệt, chạy được trong worker và trong node.
//
// Điểm = 0,5 × tương quan chuỗi o/h/l/c (bỏ mức giá, bỏ biên độ)
//      + 0,5 × độ khớp thân / râu trên / râu dưới của từng nến.
import { SIZE, plan, sizeFor } from './fft.js';

export const MIN_LEN = 1;
export const CTX_LEN = 14;
const MAX_IDLE = 0.25;
// Trọng số độ khớp kích thước (biên độ % thật và tỷ lệ so với nến lân cận) cho mẫu ngắn 1–4 nến; từ 5 nến trở lên tương quan nội bộ đủ giữ tỷ lệ hình dáng.
const SIZE_WEIGHT = [0, 0.55, 0.35, 0.2, 0.1];

// Tính siêu dữ liệu kích thước mẫu từ các nến mẫu và tối đa CTX_LEN nến liền trước (nhân quả, không nhìn tương lai).
// realPrice = true (nến trực tiếp theo giá sàn dương): tính cả biên độ % thật lẫn tỷ lệ so với ATR cục bộ.
// realPrice = false (ảnh chụp tọa độ pixel): chỉ tính tỷ lệ so với biên độ nến lân cận (bất biến theo phép co giãn tuyến tính).
export function contextMeta(sample, beforePx = null, realPrice = false) {
  if (!sample) return null;
  const n = sample.length / 4;
  if (!Number.isInteger(n) || n < MIN_LEN) return null;
  let segRange = 0, segMid = 0;
  for (let k = 0; k < n; k++) {
    const h = sample[4 * k + 1], l = sample[4 * k + 2];
    segRange += h - l;
    segMid += (h + l) / 2;
  }
  segRange /= n;
  segMid /= n;
  if (!Number.isFinite(segRange) || !(segRange > 0)) return null;
  const amp = realPrice && Number.isFinite(segMid) && segMid > 0 ? segRange / segMid : 0;
  let rel = 0;
  if (beforePx && beforePx.length >= 4) {
    const bn = Math.min(CTX_LEN, Math.floor(beforePx.length / 4)), start = beforePx.length - 4 * bn;
    let ctxRange = 0;
    for (let j = start; j < beforePx.length; j += 4) ctxRange += beforePx[j + 1] - beforePx[j + 2];
    ctxRange /= bn;
    if (Number.isFinite(ctxRange) && ctxRange > 0) rel = segRange / ctxRange;
  }
  return amp > 0 || rel > 0 ? { amp, rel } : null;
}

// px: mảng [o,h,l,c,...] của mẫu, đơn vị nào cũng được (cent hay pixel lật ngược). Không giới hạn số nến (từ 1 trở lên).
export function prepare(px, meta = null) {
  const m = px.length, n = m / 4;
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu cần ít nhất ${MIN_LEN} nến`);
  let mean = 0;
  for (const v of px) mean += v;
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { path[i] = px[i] - mean; ss += path[i] ** 2; }
  if (!(ss > 0)) throw new RangeError('Mẫu phẳng, không có hình dạng để so');
  ss = Math.sqrt(ss);
  for (let i = 0; i < m; i++) path[i] /= ss;
  const shape = new Float64Array(n * 3);
  let st = 0;
  for (let k = 0; k < n; k++) {
    const [o, h, l, c] = [px[4 * k], px[4 * k + 1], px[4 * k + 2], px[4 * k + 3]];
    const top = o > c ? o : c, bot = o > c ? c : o;
    shape[3 * k] = c - o; shape[3 * k + 1] = h - top; shape[3 * k + 2] = bot - l;
    st += (c - o) ** 2 + (h - top) ** 2 + (bot - l) ** 2;
  }
  st = Math.sqrt(st) || 1;
  for (let k = 0; k < shape.length; k++) shape[k] /= st;
  let geo = null;
  if (n === 1) {
    const [o, h, l, c] = px, r = h - l;
    if (!Number.isFinite(r) || !(r > 0)) throw new RangeError('Mẫu phẳng, không có hình dạng để so');
    const top = o > c ? o : c, bot = o > c ? c : o;
    geo = [(c - o) / r, (h - top) / r, (bot - l) / r];
  }
  const amp = meta && Number.isFinite(meta.amp) && meta.amp > 0 ? meta.amp : 0;
  const rel = meta && Number.isFinite(meta.rel) && meta.rel > 0 ? meta.rel : 0;
  const wSize = n < SIZE_WEIGHT.length && (amp > 0 || rel > 0) ? SIZE_WEIGHT[n] : 0;
  return { n, path, shape, geo, amp, rel, wSize };
}

// Độ khớp kích thước của đoạn bắt đầu ở i (trong (0, 1]) khi mẫu ngắn (< 5 nến) có siêu dữ liệu biên độ / bối cảnh.
function sizeFidelity({ n, amp, rel }, px, i) {
  let segRange = 0, segMid = 0;
  for (let k = 0, j = 4 * i; k < n; k++, j += 4) {
    const h = px[j + 1], l = px[j + 2];
    segRange += h - l;
    segMid += (h + l) / 2;
  }
  segRange /= n;
  segMid /= n;
  if (!(segRange > 0)) return 0;
  let ampSim = 1;
  if (amp > 0) {
    if (!(segMid > 0)) return 0;
    const candAmp = segRange / segMid;
    ampSim = candAmp <= amp ? candAmp / amp : amp / candAmp;
  }
  let ctxSim = 1;
  if (rel > 0 && i > 0) {
    const k0 = Math.max(0, i - CTX_LEN), cnt = i - k0;
    let ctxRange = 0;
    for (let k = k0; k < i; k++) ctxRange += px[4 * k + 1] - px[4 * k + 2];
    ctxRange /= cnt;
    if (!(ctxRange > 0)) return 0;
    const candRel = segRange / ctxRange;
    ctxSim = candRel <= rel ? candRel / rel : rel / candRel;
  }
  if (amp > 0 && rel > 0) return (ampSim ** 0.55) * (ctxSim ** 0.45);
  return amp > 0 ? ampSim : ctxSim;
}

// Điểm hình dạng thuần (không tính hệ số kích thước) của đoạn bắt đầu ở nến i.
function baseScore({ n, path, shape, geo }, px, i) {
  const m = 4 * n, base = 4 * i, x0 = px[base];
  let s = 0, ss = 0, d = 0, e = 0, ee = 0;
  for (let j = 0; j < m; j++) { const v = px[base + j] - x0; s += v; ss += v * v; d += path[j] * v; }
  const spread = ss - s * s / m;
  if (spread <= 0) return -Infinity;
  for (let j = base, k = 0; k < 3 * n; j += 4, k += 3) {
    const o = px[j], c = px[j + 3], body = c - o;
    const up = px[j + 1] - (body > 0 ? c : o), down = (body > 0 ? o : c) - px[j + 2];
    e += shape[k] * body + shape[k + 1] * up + shape[k + 2] * down;
    ee += body * body + up * up + down * down;
  }
  const pathSim = d / Math.sqrt(spread), shapeSim = ee > 0 ? e / Math.sqrt(ee) : 0;
  if (!geo) return 0.5 * pathSim + 0.5 * shapeSim;
  // Mẫu 1 nến: thêm sai khác hình học tuyến tính L1 trên đơn hình (thân/biên độ, râu trên/biên độ, râu dưới/biên độ)
  // để tránh vùng phẳng bậc hai của cosine quanh 1,0 vốn ép mọi nến na ná nhau thành 99,9%.
  const o = px[base], h = px[base + 1], l = px[base + 2], c = px[base + 3], r = h - l;
  if (!Number.isFinite(r) || !(r > 0)) return -Infinity;
  const top = o > c ? o : c, bot = o > c ? c : o;
  const diff = Math.min(1, (Math.abs((c - o) / r - geo[0]) + Math.abs((h - top) / r - geo[1]) + Math.abs((bot - l) / r - geo[2])) / 2);
  return 0.25 * pathSim + 0.25 * shapeSim + 0.5 * (1 - 2 * diff);
}

// Điểm của đoạn bắt đầu ở nến i, tính thẳng theo định nghĩa. Giá không đổi suốt đoạn thì không có hình dạng để so.
function score(q, px, i, cut = -Infinity) {
  const b = baseScore(q, px, i);
  if (!q.wSize || b <= 0 || b <= cut) return b;
  const sf = sizeFidelity(q, px, i);
  return b * (1 - q.wSize + q.wSize * sf);
}

/* Tính thẳng cho mọi đoạn thì tốn 4n phép nhân mỗi đoạn. Tích của mẫu với mọi đoạn chính là một phép tích chập, nên
   biến đổi Fourier cho ra size - n + 1 đoạn một lượt với chi phí gần như không phụ thuộc n. Kết quả đó sai không quá
   vài phần tỷ, đủ để loại những đoạn chắc chắn không lọt danh sách; đoạn còn lại vẫn được tính thẳng.

   Thân = đóng - mở, râu trên = cao - đỉnh thân, râu dưới = mở + đóng - đỉnh thân - thấp, đều là tổ hợp của năm cột mở,
   cao, thấp, đóng, đỉnh thân. Hai cột thực ghép thành một dãy số phức. Tích với đường giá nằm ở phần thực, tích với
   thân và râu ở phần ảo. */
const pair = size => [new Float64Array(size), new Float64Array(size)];
const alloc = size => {
  const [Or, Hi] = pair(size), [Lr, Ci] = pair(size), [Tr, Ti] = pair(size), [Zr, Zi] = pair(size);
  return { size, Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi, SUM: new Float64Array(size + 1), SQ: new Float64Array(size + 1), EN: new Float64Array(size + 1), QUIET: new Int32Array(size + 1) };
};
const WORK = new Map([[SIZE, alloc(SIZE)]]);
const work = size => { let w = WORK.get(size); if (!w) { w = alloc(size); WORK.set(size, w); } return w; };

function kernel({ n, path, shape }, fft) {
  const { size, forward } = fft;
  const cols = Array.from({ length: 5 }, () => pair(size));
  for (let k = 0; k < n; k++) {
    const body = shape[3 * k], up = shape[3 * k + 1], down = shape[3 * k + 2];
    [down - body, up, -down, body + down, -up - down].forEach((v, j) => {
      cols[j][0][k] = j < 4 ? path[4 * k + j] / size : 0;
      cols[j][1][k] = -v / size;
    });
  }
  for (const [re, im] of cols) { forward(re, im); for (let f = 0; f < size; f++) im[f] = -im[f]; }
  const mix = ([ar, ai], [br, bi]) => [ar.map((v, f) => (v + bi[f]) / 2), ai.map((v, f) => (v - br[f]) / 2), ar.map((v, f) => (v - bi[f]) / 2), ai.map((v, f) => (v + br[f]) / 2)];
  return [...mix(cols[0], cols[1]), ...mix(cols[2], cols[3]), ...cols[4]];
}

// Nạp tối đa size nến từ nến from và cộng dồn: tổng giá, tổng bình phương giá, bình phương thân và râu, số nến im.
// Giá tính từ giá mở của nến đầu, nên các tổng là số nguyên đúng tuyệt đối với mọi mức giá đã từng có.
function fill({ px, idle }, from, len, W) {
  const { Or, Hi, Lr, Ci, Tr, Ti, SUM, SQ, EN, QUIET } = W, ref = px[4 * from];
  for (let k = 0, j = 4 * from; k < len; k++, j += 4) {
    const o = px[j] - ref, h = px[j + 1] - ref, l = px[j + 2] - ref, c = px[j + 3] - ref, top = o > c ? o : c, body = c - o, up = h - top, down = o + c - top - l;
    Or[k] = o; Hi[k] = h; Lr[k] = l; Ci[k] = c; Tr[k] = top;
    SUM[k + 1] = SUM[k] + (o + h + l + c);
    SQ[k + 1] = SQ[k] + (o * o + h * h + l * l + c * c);
    EN[k + 1] = EN[k] + (body * body + up * up + down * down);
    QUIET[k + 1] = QUIET[k] + idle[from + k];
  }
  for (const a of [Or, Hi, Lr, Ci, Tr]) a.fill(0, len);
  Ti.fill(0);
}

function convolve([aur, aui, avr, avi, bur, bui, bvr, bvi, tr, ti], fft, W) {
  const { size, mirror, forward, inverse } = fft, { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi } = W;
  forward(Or, Hi); forward(Lr, Ci); forward(Tr, Ti);
  for (let f = 0; f < size; f++) {
    const g = mirror[f], ar = Or[f], ai = Hi[f], ur = Or[g], ui = -Hi[g], br = Lr[f], bi = Ci[f], vr = Lr[g], vi = -Ci[g], cr = Tr[f], ci = Ti[f];
    Zr[f] = ar * aur[f] - ai * aui[f] + ur * avr[f] - ui * avi[f] + br * bur[f] - bi * bui[f] + vr * bvr[f] - vi * bvi[f] + cr * tr[f] - ci * ti[f];
    Zi[f] = ar * aui[f] + ai * aur[f] + ur * avi[f] + ui * avr[f] + br * bui[f] + bi * bur[f] + vr * bvi[f] + vi * bvr[f] + cr * ti[f] + ci * tr[f];
  }
  inverse(Zr, Zi);
}

const SLACK = 1e-6; // cộng thêm vào điểm ước lượng để thành chặn trên, lớn hơn sai số của phép biến đổi hàng trăm lần
const FEW = 32; // ít đoạn thì tính thẳng nhanh hơn
const maxKeep = k => k === Infinity ? Infinity : Number.isFinite(k) && k > 0 ? Math.floor(k) : 0;

// Quét mọi đoạn bắt đầu trong [begin, starts). Trả về tối đa keep đoạn tốt nhất có điểm trên floor, không đoạn nào chồng quá nửa đoạn khác.
// edges: mảng nhận thêm những đoạn sát hai đầu vùng quét, chưa bỏ đoạn chồng nhau. Giữ đoạn nào trong số đó còn tuỳ khối bên cạnh, xem Best.
export function scan(q, block, starts, keep = 40, floor = 0, edges, begin = 0) {
  const { px, n: total } = block, { n } = q, m = 4 * n, last = Math.min(starts, total - n + 1), first = Math.max(0, begin | 0), cap = maxKeep(keep);
  if (!cap || first >= last) return [];
  const fft = plan(sizeFor(n)), W = work(fft.size), { SUM, SQ, EN, QUIET, Zr, Zi } = W;
  const maxIdle = Math.floor(n * MAX_IDLE), apart = Math.ceil(n / 2), step = fft.size - n + 1;
  const top = []; // sắp giảm dần theo điểm
  let cut = floor, near = [], rim = []; // near: những đoạn sát nhau có thể lọt danh sách, most là chặn trên của điểm

  const push = hit => {
    if (top.length === cap && (hit.score < top[cap - 1].score || (hit.score === top[cap - 1].score && hit.i >= top[cap - 1].i))) return;
    let at = top.length;
    while (at && (top[at - 1].score < hit.score || (top[at - 1].score === hit.score && top[at - 1].i > hit.i))) at--;
    top.splice(at, 0, hit);
    if (top.length > cap) top.pop();
    if (top.length === cap) cut = Math.max(floor, top[cap - 1].score);
  };
  // Lấy dần từ cao xuống, mỗi lần bỏ những đoạn cách đoạn vừa lấy chưa tới nửa mẫu.
  // Chỉ phải tính đúng điểm của những đoạn có chặn trên không thua đoạn cao nhất đã biết.
  const settle = () => {
    if (edges && near.length && (near[0].i < first + apart || near.at(-1).i > last - apart)) rim = rim.concat(near);
    near.sort((a, b) => b.most - a.most);
    while (near.length) {
      let best = null;
      for (const h of near) {
        if (best && h.most < best.score) break;
        h.score ??= score(q, px, h.i);
        if (!best || h.score > best.score || (h.score === best.score && h.i < best.i)) best = h;
      }
      if (!(best.score > cut)) break;
      push({ i: best.i, score: best.score });
      near = near.filter(h => Math.abs(h.i - best.i) >= apart);
    }
    near = [];
  };

  // Mẫu 1–2 nến tính thẳng nhanh hơn FFT và tránh lọc thừa; với n = 3..4 chặn trên FFT của baseScore vẫn >= điểm sau nhân hệ số kích thước (<= 1).
  const conv = n > 2 && last - first > FEW ? kernel(q, fft) : null;
  for (let from = first; from < last; from += step) {
    const size = Math.min(fft.size, total - from), end = Math.min(step, last - from);
    fill(block, from, size, W);
    if (QUIET[size] > size - end + maxIdle) { // đủ nhiều nến im để cả khúc có thể bị bỏ
      let w = 0;
      while (w < end && QUIET[w + n] - QUIET[w] > maxIdle) w++;
      if (w === end) continue;
    }
    if (conv) convolve(conv, fft, W);
    const dust = 1e-14 * SQ[size]; // dưới mức này thì sai số làm tròn không còn nhỏ so với chính con số
    for (let w = 0; w < end; w++) {
      if (QUIET[w + n] - QUIET[w] > maxIdle) continue;
      const i = from + w, sum = SUM[w + n] - SUM[w], sq = SQ[w + n] - SQ[w], spread = sq - sum * sum / m, all = EN[w + n] - EN[w];
      const rough = conv && spread > dust && spread > 1e-9 * sq && all > dust;
      const most = rough ? 0.5 * Zr[w] / Math.sqrt(spread) + 0.5 * Zi[w] / Math.sqrt(all) + SLACK : score(q, px, i, cut);
      if (!(most > cut)) continue;
      if (near.length && i - near.at(-1).i >= apart) { settle(); if (!(most > cut)) continue; } // xa mọi đoạn đang chờ nên không đụng nhau
      near.push({ i, most, score: rough ? undefined : most });
    }
  }
  settle();
  for (const h of rim) if (h.most > cut && (h.score ??= score(q, px, h.i)) > cut) edges.push({ i: h.i, score: h.score });
  return top;
}

// Mốc để so cho phần diễn biến sau: trong mọi nến ở [0, starts), bao nhiêu nến mà ahead nến sau giá đóng cao hơn, bao nhiêu thấp hơn.
export function rises({ px, n }, starts, ahead) {
  let up = 0, down = 0;
  for (let a = 3, b = 3 + 4 * ahead, end = 4 * Math.min(starts, n - ahead); a < end; a += 4, b += 4) if (px[b] > px[a]) up++; else if (px[b] < px[a]) down++;
  return [up, down];
}

const assetOf = s => typeof s === 'string' ? s : (s?.asset ?? '');
const cmpText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const cmpHit = (a, b) => b.score - a.score || cmpText(assetOf(a.store), assetOf(b.store)) || cmpText(a.tf ?? '', b.tf ?? '') || a.i - b.i;
// Lùi sát dưới ngưỡng cắt để ứng viên bằng điểm từ khối về sau không bị loại sớm trước khi phá hoà tất định.
const below = s => s > 0 ? Math.max(0, s - Number.EPSILON * Math.max(1, Math.abs(s))) : 0;

// Gộp kết quả nhiều khối, nhiều khung, nhiều đồng: hits có {store, tf, i, score}. Bỏ đoạn chồng quá nửa trong cùng dãy nến.
export function merge(hits, n, keep = 20) {
  const cap = maxKeep(keep);
  if (!cap || !hits.length) return [];
  const out = [];
  for (const h of [...hits].sort(cmpHit)) {
    if (out.some(o => o.store === h.store && o.tf === h.tf && Math.abs(o.i - h.i) < n / 2)) continue;
    out.push(h);
    if (out.length === cap) break;
  }
  return out;
}

// Gom dần kết quả của các khối, theo thứ tự nào cũng được, thành đúng danh sách keep đoạn giống nhất.
// Ở ranh giới hai khối, đoạn của khối này có thể loại đoạn của khối kia, và đoạn bị loại lại nhường chỗ cho một đoạn khác.
// Vì vậy mọi đoạn khối gửi về đều được giữ tới lúc list(), khi đã đủ mặt, rồi mới chọn.
// floor: đoạn dưới mức này chắc chắn không lọt danh sách. Đã có 2·keep đoạn rời nhau đạt mức đó, mà mỗi đoạn được chọn
// chỉ loại nổi hai đoạn trong số ấy, nên danh sách cuối cùng có ít nhất keep đoạn từ mức đó trở lên.
export class Best {
  constructor(n, keep = 20) { Object.assign(this, { n, keep: maxKeep(keep), all: [], apart: [], floor: 0 }); }
  add(hits) {
    if (!this.keep) return;
    for (const h of hits) this.all.push(h);
    this.apart = merge([...this.apart, ...hits], this.n, 2 * this.keep);
    if (this.apart.length === 2 * this.keep) this.floor = below(this.apart.at(-1).score);
  }
  list() { return merge(this.all, this.n, this.keep); }
}

// Diễn biến sau đoạn khớp: after là các nến kế tiếp, close là giá đóng cuối đoạn.
export function outcome(close, after) {
  if (!Number.isFinite(close) || !(close > 0) || !after?.length || after.length % 4 !== 0) return null;
  let hi = -Infinity, lo = Infinity;
  for (let j = 0; j < after.length; j += 4) {
    const h = after[j + 1], l = after[j + 2];
    if (!Number.isFinite(h) || !Number.isFinite(l)) return null;
    if (h > hi) hi = h;
    if (l < lo) lo = l;
  }
  const end = after[after.length - 1];
  if (!Number.isFinite(end)) return null;
  const pct = v => (v / close - 1) * 100;
  const change = pct(end), high = pct(hi), low = pct(lo);
  if (!Number.isFinite(change) || !Number.isFinite(high) || !Number.isFinite(low)) return null;
  return { bars: after.length / 4, change, high, low };
}

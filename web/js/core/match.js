// So khớp hình dạng nến. Không phụ thuộc trình duyệt, chạy được trong worker và trong node.
//
// Điểm = 0,5 × tương quan chuỗi o/h/l/c (bỏ mức giá, bỏ biên độ)
//      + 0,5 × độ khớp thân / râu trên / râu dưới của từng nến
//      - mức trừ × số nến có dáng nói ngược với mẫu (doji với nến lớn, nhấn chìm với nằm trong, xem shape.js).
// Hai số hạng đầu là trung bình của cả đoạn, nên một cây nến sai hẳn dáng bị mấy chục cây khác che đi. Số hạng thứ ba là để không che được.
import { SIZE, MIRROR, forward, inverse } from './fft.js';
import { looks, banned, clashes, bodies } from './shape.js';

export const MIN_LEN = 5, MAX_LEN = 300;
const MAX_IDLE = 0.25;
// Trừ bao nhiêu điểm cho một nến sai dáng, đo bằng tests/bench/shape.mjs. Mẫu dài thì không đoạn nào khớp dáng hết được, trừ nặng sẽ chỉ làm hỏng đường giá.
export const fine = n => Math.min(0.1, 25 / n ** 1.5);

// px: mảng [o,h,l,c,...] của mẫu, đơn vị nào cũng được (cent hay pixel lật ngược).
export function prepare(px) {
  const m = px.length, n = m / 4;
  if (n < MIN_LEN || n > MAX_LEN) throw new RangeError(`Mẫu cần từ ${MIN_LEN} đến ${MAX_LEN} nến`);
  let mean = 0;
  for (const v of px) mean += v - px[0]; // giá có thể lớn gấp trăm triệu lần biến động, cộng thẳng thì mất độ chính xác
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { path[i] = px[i] - px[0] - mean; ss += path[i] ** 2; }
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
  const marks = looks(px, 0, n);
  return { n, path, shape, marks, ban: banned(marks), body: bodies(marks), fine: fine(n) };
}

// Điểm của đoạn bắt đầu ở nến i, tính thẳng theo định nghĩa. Giá không đổi suốt đoạn thì không có hình dạng để so.
function score({ n, path, shape, ban, fine: cost }, px, i) {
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
  return 0.5 * d / Math.sqrt(spread) + (ee > 0 ? 0.5 * e / Math.sqrt(ee) : 0) - cost * clashes(ban, px, i); // ee = 0: mọi nến đều phẳng, không có thân hay râu để so
}

/* Tính thẳng cho mọi đoạn thì tốn 4n phép nhân mỗi đoạn. Tích của mẫu với mọi đoạn chính là một phép tích chập, nên
   biến đổi Fourier cho ra 1024 - n + 1 đoạn một lượt với chi phí gần như không phụ thuộc n. Kết quả đó có sai số,
   nhưng sai số có chặn, đủ để loại những đoạn chắc chắn không lọt danh sách; đoạn còn lại vẫn được tính thẳng.

   Thân = đóng - mở, râu trên = cao - đỉnh thân, râu dưới = mở + đóng - đỉnh thân - thấp, đều là tổ hợp của năm cột mở,
   cao, thấp, đóng, đỉnh thân. Hai cột thực ghép thành một dãy số phức. Tích với đường giá nằm ở phần thực, tích với
   thân và râu ở phần ảo. */
const pair = () => [new Float64Array(SIZE), new Float64Array(SIZE)];
function kernel({ n, path, shape }) {
  const cols = Array.from({ length: 5 }, pair);
  for (let k = 0; k < n; k++) {
    const body = shape[3 * k], up = shape[3 * k + 1], down = shape[3 * k + 2];
    [down - body, up, -down, body + down, -up - down].forEach((v, j) => {
      cols[j][0][k] = j < 4 ? path[4 * k + j] / SIZE : 0;
      cols[j][1][k] = -v / SIZE;
    });
  }
  for (const [re, im] of cols) { forward(re, im); for (let f = 0; f < SIZE; f++) im[f] = -im[f]; }
  const mix = ([ar, ai], [br, bi]) => [ar.map((v, f) => (v + bi[f]) / 2), ai.map((v, f) => (v - br[f]) / 2), ar.map((v, f) => (v - bi[f]) / 2), ai.map((v, f) => (v + br[f]) / 2)];
  return [...mix(cols[0], cols[1]), ...mix(cols[2], cols[3]), ...cols[4]];
}
const [Or, Hi] = pair(), [Lr, Ci] = pair(), [Tr, Ti] = pair(), [Zr, Zi] = pair(); // mở + i cao, thấp + i đóng, đỉnh thân, kết quả
const SUM = new Float64Array(SIZE + 1), SQ = new Float64Array(SIZE + 1), EN = new Float64Array(SIZE + 1), RANGE = new Float64Array(SIZE + 1), QUIET = new Int32Array(SIZE + 1), BODY = new Float64Array(SIZE); // tổng dồn; thân nến

// Nạp tối đa SIZE nến từ nến from và cộng dồn: tổng giá, tổng bình phương giá, bình phương thân và râu, biên độ, số nến im.
// Giá tính từ giá mở của nến đầu, nên các tổng là số nguyên đúng tuyệt đối với mọi mức giá đã từng có.
function fill({ px, idle }, from, size) {
  const ref = px[4 * from];
  for (let k = 0, j = 4 * from; k < size; k++, j += 4) {
    const o = px[j] - ref, h = px[j + 1] - ref, l = px[j + 2] - ref, c = px[j + 3] - ref, top = o > c ? o : c, body = c - o, up = h - top, down = o + c - top - l;
    Or[k] = o; Hi[k] = h; Lr[k] = l; Ci[k] = c; Tr[k] = top; BODY[k] = body;
    SUM[k + 1] = SUM[k] + (o + h + l + c);
    SQ[k + 1] = SQ[k] + (o * o + h * h + l * l + c * c);
    EN[k + 1] = EN[k] + (body * body + up * up + down * down);
    RANGE[k + 1] = RANGE[k] + (h - l);
    QUIET[k + 1] = QUIET[k] + idle[from + k];
  }
  for (const a of [Or, Hi, Lr, Ci, Tr]) a.fill(0, size);
  Ti.fill(0);
}

function convolve([aur, aui, avr, avi, bur, bui, bvr, bvi, tr, ti]) {
  forward(Or, Hi); forward(Lr, Ci); forward(Tr, Ti);
  for (let f = 0; f < SIZE; f++) {
    const g = MIRROR[f], ar = Or[f], ai = Hi[f], ur = Or[g], ui = -Hi[g], br = Lr[f], bi = Ci[f], vr = Lr[g], vi = -Ci[g], cr = Tr[f], ci = Ti[f];
    Zr[f] = ar * aur[f] - ai * aui[f] + ur * avr[f] - ui * avi[f] + br * bur[f] - bi * bui[f] + vr * bvr[f] - vi * bvi[f] + cr * tr[f] - ci * ti[f];
    Zi[f] = ar * aui[f] + ai * aur[f] + ur * avi[f] + ui * avr[f] + br * bui[f] + bi * bur[f] + vr * bvi[f] + vi * bvr[f] + cr * ti[f] + ci * tr[f];
  }
  inverse(Zr, Zi);
}

// Cộng thêm vào điểm ước lượng để thành chặn trên. Lớn hơn tổng mọi sai số, miễn là đoạn không quá phẳng so với cả khúc quanh nó:
// - phép biến đổi sai không quá 1,2e-12 lần căn của tổng bình phương cả khúc (Higham, định lý 24.2, mẫu 300 nến);
// - tổng dồn là số nguyên đúng tuyệt đối tới 2^53, quá mức đó thì n + 3 phép cộng của một đoạn sai không quá (n + 3)·2^-53 phần của tổng.
// Dưới mức dust thì sai số không còn nhỏ so với chính con số, nên đoạn đó được tính thẳng.
const SLACK = 2e-6;
const dust = (n, sum, all = sum) => Math.max(2e-12 * all, sum < 2 ** 53 ? 0 : (n + 3) * 1.2e-10 * sum);
const FEW = 32; // ít đoạn thì tính thẳng nhanh hơn

// Đoạn ở chỗ w sai dáng ít nhất bao nhiêu nến, chỉ xét phần thân; đếm tới enough thì thôi. Đủ để bỏ phần lớn các đoạn mà không phải xét kỹ mọi dáng.
function off({ at, low, high, bare }, n, w, enough) {
  const u = (RANGE[w + n] - RANGE[w]) / n;
  let bad = 0;
  for (let k = 0; k < at.length; k++) { const b = BODY[w + at[k]]; if ((b <= low[k] * u || b >= high[k] * u || Math.abs(b) <= bare[k] * u) && ++bad >= enough) break; }
  return bad;
}

// Sàng: với mỗi đoạn bắt đầu trong [0, last) có thể vượt ngưỡng, gọi offer(vị trí, chặn trên của điểm). Infinity là chưa biết, phải tính thẳng.
// offer trả về ngưỡng mới nhất. Nhân WebAssembly có một hàm cùng tên làm đúng việc này nhanh hơn, xem kernel.js.
function sift(q, block, last, quiet, cut, offer) {
  const { n: total } = block, { n } = q, m = 4 * n, step = SIZE - n + 1, plan = last > FEW ? kernel(q) : null;
  for (let from = 0; from < last; from += step) {
    const size = Math.min(SIZE, total - from), end = Math.min(step, last - from);
    fill(block, from, size);
    if (QUIET[size] > size - end + quiet) { // đủ nhiều nến im để cả khúc có thể bị bỏ
      let w = 0;
      while (w < end && QUIET[w + n] - QUIET[w] > quiet) w++;
      if (w === end) continue;
    }
    if (plan) convolve(plan);
    const flat = dust(n, SQ[size]), bare = dust(n, EN[size], SQ[size]);
    for (let w = 0; w < end; w++) {
      if (QUIET[w + n] - QUIET[w] > quiet) continue;
      const sum = SUM[w + n] - SUM[w], sq = SQ[w + n] - SQ[w], spread = sq - sum * sum / m, all = EN[w + n] - EN[w];
      if (!(plan && spread > flat && spread > 1e-9 * sq && all > bare)) { cut = offer(from + w, Infinity); continue; }
      let most = 0.5 * Zr[w] / Math.sqrt(spread) + 0.5 * Zi[w] / Math.sqrt(all) + SLACK;
      if (most > cut) most -= q.fine * off(q.body, n, w, (most - cut) / q.fine);
      if (most > cut) cut = offer(from + w, most);
    }
  }
}

// Quét mọi đoạn bắt đầu trong [0, starts). Trả về tối đa keep đoạn tốt nhất có điểm trên floor, không đoạn nào chồng quá nửa đoạn khác.
// edges: mảng nhận thêm những đoạn sát hai đầu khối, chưa bỏ đoạn chồng nhau. Giữ đoạn nào trong số đó còn tuỳ khối bên cạnh, xem Best.
export function scan(q, block, starts, keep = 40, floor = 0, edges) {
  const { px } = block, { n } = q, last = Math.min(starts, block.n - n + 1), apart = Math.ceil(n / 2);
  const top = []; // sắp giảm dần theo điểm
  let cut = floor, near = [], rim = []; // near: những đoạn sát nhau có thể lọt danh sách, most là chặn trên của điểm

  const push = hit => {
    if (top.length === keep && hit.score <= top[keep - 1].score) return;
    let at = top.length;
    while (at && top[at - 1].score < hit.score) at--;
    top.splice(at, 0, hit);
    if (top.length > keep) top.pop();
    if (top.length === keep) cut = Math.max(floor, top[keep - 1].score);
  };
  // Lấy dần từ cao xuống, mỗi lần bỏ những đoạn cách đoạn vừa lấy chưa tới nửa mẫu.
  // Chỉ phải tính đúng điểm của những đoạn có chặn trên hơn ngưỡng và không thua đoạn cao nhất đã biết.
  const settle = () => {
    if (edges && near.length && (near[0].i < apart || near.at(-1).i > last - apart)) rim = rim.concat(near);
    near.sort((a, b) => b.most - a.most);
    while (near.length) {
      let best = null;
      for (const h of near) {
        if (h.most <= cut || (best && h.most < best.score)) break;
        h.score ??= score(q, px, h.i);
        if (!best || h.score > best.score || (h.score === best.score && h.i < best.i)) best = h;
      }
      if (!(best?.score > cut)) break;
      push({ i: best.i, score: best.score });
      near = near.filter(h => Math.abs(h.i - best.i) >= apart);
    }
    near = [];
  };
  const offer = (i, most) => {
    const exact = most === Infinity ? most = score(q, px, i) : undefined;
    if (most > cut && near.length && i - near.at(-1).i >= apart) settle(); // xa mọi đoạn đang chờ nên không đụng nhau; ngưỡng có thể vừa lên
    if (most > cut) near.push({ i, most, score: exact });
    return cut;
  };

  if (block.kernel) block.kernel.sift(q, block, last, Math.floor(n * MAX_IDLE), cut, offer); else sift(q, block, last, Math.floor(n * MAX_IDLE), cut, offer);
  settle();
  for (const h of rim) if (h.most > cut && (h.score ??= score(q, px, h.i)) > cut) edges.push({ i: h.i, score: h.score });
  return top;
}

// Mốc để so cho phần diễn biến sau: trong mọi nến ở [0, starts), bao nhiêu nến mà ahead nến sau giá đóng cao hơn, bao nhiêu thấp hơn.
export function rises(block, starts, ahead) {
  if (block.kernel) return block.kernel.rises(block, starts, ahead);
  const { px, n } = block;
  let up = 0, down = 0;
  for (let a = 3, b = 3 + 4 * ahead, end = 4 * Math.min(starts, n - ahead); a < end; a += 4, b += 4) if (px[b] > px[a]) up++; else if (px[b] < px[a]) down++;
  return [up, down];
}

// Gộp kết quả nhiều khối, nhiều khung, nhiều đồng: hits có {store, tf, i, score}. Bỏ đoạn chồng quá nửa trong cùng dãy nến.
export function merge(hits, n, keep = 20) {
  const out = [];
  for (const h of [...hits].sort((a, b) => b.score - a.score)) {
    if (out.some(o => o.store === h.store && o.tf === h.tf && Math.abs(o.i - h.i) < n / 2)) continue;
    out.push(h);
    if (out.length === keep) break;
  }
  return out;
}

// Gom dần kết quả của các khối, theo thứ tự nào cũng được, thành đúng danh sách keep đoạn giống nhất.
// Ở ranh giới hai khối, đoạn của khối này có thể loại đoạn của khối kia, và đoạn bị loại lại nhường chỗ cho một đoạn khác.
// Vì vậy mọi đoạn khối gửi về đều được giữ tới lúc list(), khi đã đủ mặt, rồi mới chọn.
// floor: đoạn không hơn mức này chắc chắn không lọt danh sách. Đã có 2·keep đoạn rời nhau đạt mức đó, mà mỗi đoạn được chọn
// chỉ loại nổi hai đoạn trong số ấy, nên danh sách cuối cùng có ít nhất keep đoạn từ mức đó trở lên.
export class Best {
  constructor(n, keep = 20) { Object.assign(this, { n, keep, all: [], apart: [], floor: 0 }); }
  add(hits) {
    for (const h of hits) this.all.push(h);
    this.apart = merge([...this.apart, ...hits], this.n, 2 * this.keep);
    if (this.apart.length === 2 * this.keep) this.floor = this.apart.at(-1).score;
  }
  list() { return merge(this.all, this.n, this.keep); }
}

// Diễn biến sau đoạn khớp: after là các nến kế tiếp, close là giá đóng cuối đoạn.
export function outcome(close, after) {
  if (!after.length) return null;
  let hi = -Infinity, lo = Infinity;
  for (let j = 0; j < after.length; j += 4) { hi = Math.max(hi, after[j + 1]); lo = Math.min(lo, after[j + 2]); }
  const pct = v => (v / close - 1) * 100;
  return { bars: after.length / 4, change: pct(after[after.length - 1]), high: pct(hi), low: pct(lo) };
}

// Tìm những đoạn giống mẫu nhất trong một dãy nến. Không phụ thuộc trình duyệt, chạy được trong worker và trong node.
// Thế nào là giống thì xem score.js. Ở đây là cách tìm cho nhanh mà vẫn ra đúng danh sách của lời giải vét cạn:
// với mỗi đoạn, tính nhanh một chặn trên của điểm; chặn trên không vượt ngưỡng thì bỏ, còn lại mới tính điểm thật.
import { plan, sizeFor } from './fft.js';
import { score } from './score.js';

const MAX_IDLE = 0.25; // đoạn có hơn chừng này nến không giao dịch thì bỏ

/* Tính thẳng cho mọi đoạn thì tốn 4n phép nhân mỗi đoạn. Tích của mẫu với mọi đoạn chính là một phép tích chập, nên
   biến đổi Fourier cho ra size - n + 1 đoạn một lượt với chi phí gần như không phụ thuộc n. Kết quả đó có sai số,
   nhưng sai số có chặn, đủ để loại những đoạn chắc chắn không lọt danh sách; đoạn còn lại vẫn được tính thẳng.

   Thân = đóng - mở, râu trên = cao - đỉnh thân, râu dưới = mở + đóng - đỉnh thân - thấp, đều là tổ hợp của năm cột mở,
   cao, thấp, đóng, đỉnh thân. Hai cột thực ghép thành một dãy số phức. Tích với đường giá nằm ở phần thực, tích với
   thân và râu ở phần ảo. */
const pair = size => [new Float64Array(size), new Float64Array(size)];
function room(size) {
  const [Or, Hi] = pair(size), [Lr, Ci] = pair(size), [Tr, Ti] = pair(size), [Zr, Zi] = pair(size), [SUM, SQ] = pair(size + 1), [EN, RANGE] = pair(size + 1); // mở + i cao, thấp + i đóng, đỉnh thân, kết quả; tổng dồn
  return { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi, SUM, SQ, EN, RANGE, QUIET: new Int32Array(size + 1), BODY: new Float64Array(size) };
}
const rooms = new Map(), roomOf = size => rooms.get(size) ?? rooms.set(size, room(size)).get(size);

// Phổ của mẫu.
function spectrum({ n, path, shape }, { size, forward }) {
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

// Nạp len nến từ nến from và cộng dồn: tổng giá, tổng bình phương giá, bình phương thân và râu, biên độ, số nến im.
// Giá tính từ giá mở của nến đầu, nên các tổng là số nguyên đúng tuyệt đối với mọi mức giá đã từng có.
function fill({ px, idle }, from, len, { Or, Hi, Lr, Ci, Tr, Ti, SUM, SQ, EN, RANGE, QUIET, BODY }) {
  const ref = px[4 * from];
  for (let k = 0, j = 4 * from; k < len; k++, j += 4) {
    const o = px[j] - ref, h = px[j + 1] - ref, l = px[j + 2] - ref, c = px[j + 3] - ref, top = o > c ? o : c, body = c - o, up = h - top, down = o + c - top - l;
    Or[k] = o; Hi[k] = h; Lr[k] = l; Ci[k] = c; Tr[k] = top; BODY[k] = body;
    SUM[k + 1] = SUM[k] + (o + h + l + c);
    SQ[k + 1] = SQ[k] + (o * o + h * h + l * l + c * c);
    EN[k + 1] = EN[k] + (body * body + up * up + down * down);
    RANGE[k + 1] = RANGE[k] + (h - l);
    QUIET[k + 1] = QUIET[k] + idle[from + k];
  }
  for (const a of [Or, Hi, Lr, Ci, Tr]) a.fill(0, len);
  Ti.fill(0);
}

function convolve([aur, aui, avr, avi, bur, bui, bvr, bvi, tr, ti], { size, mirror, forward, inverse }, { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi }) {
  forward(Or, Hi); forward(Lr, Ci); forward(Tr, Ti);
  for (let f = 0; f < size; f++) {
    const g = mirror[f], ar = Or[f], ai = Hi[f], ur = Or[g], ui = -Hi[g], br = Lr[f], bi = Ci[f], vr = Lr[g], vi = -Ci[g], cr = Tr[f], ci = Ti[f];
    Zr[f] = ar * aur[f] - ai * aui[f] + ur * avr[f] - ui * avi[f] + br * bur[f] - bi * bui[f] + vr * bvr[f] - vi * bvi[f] + cr * tr[f] - ci * ti[f];
    Zi[f] = ar * aui[f] + ai * aur[f] + ur * avi[f] + ui * avr[f] + br * bui[f] + bi * bur[f] + vr * bvi[f] + vi * bvr[f] + cr * ti[f] + ci * tr[f];
  }
  inverse(Zr, Zi);
}

// Cộng thêm vào điểm ước lượng để thành chặn trên. Lớn hơn tổng mọi sai số, miễn là đoạn không quá phẳng so với cả khúc quanh nó:
// - phép biến đổi 1024 điểm sai không quá 1,2e-12 lần căn của tổng bình phương cả khúc (Higham, định lý 24.2); mỗi lần khúc dài
//   gấp bốn thì thêm một phần năm, tới khúc 65.536 điểm (mẫu 32.768 nến) là 1,9e-12;
// - tổng dồn là số nguyên đúng tuyệt đối tới 2^53, quá mức đó thì n + 3 phép cộng của một đoạn sai không quá (n + 3)·2^-53 phần của tổng.
// Dưới mức dust thì sai số không còn nhỏ so với chính con số, nên đoạn đó được tính thẳng.
const SLACK = 2e-6;
const dust = (n, sum, all = sum) => Math.max(4e-12 * all, sum < 2 ** 53 ? 0 : (n + 3) * 1.2e-10 * sum);
const FEW = 32; // ít đoạn thì tính thẳng nhanh hơn

// Đoạn ở chỗ w sai dáng ít nhất bao nhiêu nến, chỉ xét phần thân; đếm tới enough thì thôi. Đủ để bỏ phần lớn các đoạn mà không phải xét kỹ mọi dáng.
function off({ at, low, high, bare }, n, w, enough, { RANGE, BODY }) {
  const u = (RANGE[w + n] - RANGE[w]) / n;
  let bad = 0;
  for (let k = 0; k < at.length; k++) { const b = BODY[w + at[k]]; if ((b <= low[k] * u || b >= high[k] * u || Math.abs(b) <= bare[k] * u) && ++bad >= enough) break; }
  return bad;
}

// Sàng: với mỗi đoạn bắt đầu trong [first, last) có thể vượt ngưỡng, gọi offer(vị trí, chặn trên của điểm). Infinity là chưa biết, phải tính thẳng.
// offer trả về ngưỡng mới nhất. Nhân WebAssembly có một hàm cùng tên làm đúng việc này nhanh hơn, xem kernel.js.
// Mẫu 1, 2 nến thì tính thẳng còn nhanh hơn cả biến đổi Fourier.
function sift(q, block, first, last, quiet, cut, offer) {
  const { n: total } = block, { n } = q, m = 4 * n, fft = plan(sizeFor(n)), R = roomOf(fft.size), { SUM, SQ, EN, QUIET, Zr, Zi } = R;
  const step = fft.size - n + 1, want = n > 2 && last - first > FEW ? spectrum(q, fft) : null;
  for (let from = first; from < last; from += step) {
    const size = Math.min(fft.size, total - from), end = Math.min(step, last - from);
    fill(block, from, size, R);
    if (QUIET[size] > size - end + quiet) { // đủ nhiều nến im để cả khúc có thể bị bỏ
      let w = 0;
      while (w < end && QUIET[w + n] - QUIET[w] > quiet) w++;
      if (w === end) continue;
    }
    if (want) convolve(want, fft, R);
    const flat = dust(n, SQ[size]), bare = dust(n, EN[size], SQ[size]);
    for (let w = 0; w < end; w++) {
      if (QUIET[w + n] - QUIET[w] > quiet) continue;
      const sum = SUM[w + n] - SUM[w], sq = SQ[w + n] - SQ[w], spread = sq - sum * sum / m, all = EN[w + n] - EN[w];
      if (!(want && spread > flat && spread > 1e-9 * sq && all > bare)) { cut = offer(from + w, Infinity); continue; }
      let most = 0.5 * Zr[w] / Math.sqrt(spread) + 0.5 * Zi[w] / Math.sqrt(all) + SLACK;
      if (most > cut && q.fine) most -= q.fine * off(q.body, n, w, (most - cut) / q.fine, R);
      if (most > cut) cut = offer(from + w, most); // độ khớp kích thước của mẫu 3, 4 nến chỉ làm điểm thấp đi, nên đây vẫn là chặn trên
    }
  }
}

// Quét mọi đoạn bắt đầu trong [begin, starts). Trả về tối đa keep đoạn tốt nhất có điểm trên floor, không đoạn nào chồng quá nửa đoạn khác.
// edges: mảng nhận thêm những đoạn mà việc giữ hay bỏ còn tuỳ khối bên cạnh, chưa bỏ đoạn chồng nhau, xem Best.
// open: phía nào có khối bên cạnh. Đoạn bắt đầu ở khối đó có thể loại đoạn của khối này, và đoạn bị loại lại nhường chỗ cho đoạn khác.
// block.where: chỗ đứng của khối, cần khi mẫu có tín hiệu bối cảnh. Chặn trên của điểm hình cũng là chặn trên của điểm, vì tín hiệu chỉ làm điểm thấp đi.
export const LEFT = 1, RIGHT = 2;
const most = k => k > 0 ? Math.floor(k) : 0; // số đoạn muốn giữ; số âm hay không phải số thì không giữ đoạn nào
export function scan(q, block, starts, keep = 40, floor = 0, edges, begin = 0, open = LEFT | RIGHT) {
  const { px, where } = block, { n } = q, first = Math.max(0, begin | 0), last = Math.min(starts, block.n - n + 1), apart = Math.ceil(n / 2);
  keep = most(keep);
  if (!keep || first >= last) return [];
  const top = []; // sắp giảm dần theo điểm; bằng điểm thì đoạn đứng trước xếp trên
  let cut = floor, near = []; // near: những đoạn sát nhau có thể lọt danh sách, most là chặn trên của điểm
  // Chỉ những đoạn trong khoảng này là khối bên cạnh không với tới được.
  const from = edges && open & LEFT ? first + apart : 0, to = edges && open & RIGHT ? last - apart : Infinity, rim = [];

  const push = hit => {
    if (top.length === keep && worse(hit, top[keep - 1])) return;
    let at = top.length;
    while (at && worse(top[at - 1], hit)) at--;
    top.splice(at, 0, hit);
    if (top.length > keep) top.pop();
    if (top.length === keep) cut = Math.max(floor, top[keep - 1].score);
  };
  // Lấy dần từ cao xuống, mỗi lần bỏ những đoạn cách đoạn vừa lấy chưa tới nửa mẫu.
  // Chỉ phải tính đúng điểm của những đoạn có chặn trên hơn ngưỡng và không thua đoạn cao nhất đã biết.
  const settle = () => {
    let left = near.length && (near[0].i < from || near.at(-1).i > to) ? near : null; // những đoạn mà khối bên cạnh có thể còn làm thay đổi
    const shaky = []; // những đoạn vừa lấy mà khối bên cạnh có thể loại mất, trực tiếp hay qua vài đoạn đứng giữa
    near.sort((a, b) => b.most - a.most);
    while (near.length) {
      let best = null;
      for (const h of near) {
        if (h.most <= cut || (best && h.most < best.score)) break;
        h.score ??= score(q, px, h.i, cut, where, h.most);
        if (!best || worse(best, h)) best = h;
      }
      if (!(best?.score > cut)) break;
      push({ i: best.i, score: best.score });
      near = near.filter(h => Math.abs(h.i - best.i) >= apart);
      // Đoạn này chắc chắn được lấy khi khối bên cạnh không với tới nó, và không đoạn nào cao hơn ở sát nó đang chờ một đoạn lung lay.
      // Khi đó mọi đoạn sát nó đều chắc chắn bị loại, khỏi phải gửi đi.
      if (left) if (best.i >= from && best.i <= to && shaky.every(i => Math.abs(i - best.i) >= 2 * apart)) left = left.filter(h => h === best || Math.abs(h.i - best.i) >= apart); else shaky.push(best.i);
    }
    if (left) for (const h of left) if (h.most > cut) rim.push(h);
    near = [];
  };
  const offer = (i, most) => {
    const exact = most === Infinity ? most = score(q, px, i, cut, where) : undefined;
    if (most > cut && near.length && i - near.at(-1).i >= apart) settle(); // xa mọi đoạn đang chờ nên không đụng nhau; ngưỡng có thể vừa lên
    if (most > cut) near.push({ i, most, score: exact });
    return cut;
  };

  const { kernel } = block, quiet = Math.floor(n * MAX_IDLE);
  if (kernel?.fits(n)) kernel.sift(q, block, first, last, quiet, cut, offer); else sift(q, block, first, last, quiet, cut, offer);
  settle();
  for (const h of rim) if (h.most > cut && (h.score ??= score(q, px, h.i, cut, where, h.most)) > cut) edges.push({ i: h.i, score: h.score });
  return top;
}
const worse = (a, b) => a.score < b.score || (a.score === b.score && a.i > b.i);

// Mốc để so cho phần diễn biến sau: trong mọi nến ở [0, starts), bao nhiêu nến mà ahead nến sau giá đóng cao hơn, bao nhiêu thấp hơn.
export function rises({ px, n }, starts, ahead) {
  let up = 0, down = 0;
  for (let a = 3, b = 3 + 4 * ahead, end = 4 * Math.min(starts, n - ahead); a < end; a += 4, b += 4) if (px[b] > px[a]) up++; else if (px[b] < px[a]) down++;
  return [up, down];
}

// Thứ tự của danh sách kết quả. Bằng điểm thì xếp theo tên đồng, khung, rồi vị trí, nên khối nào về trước cũng ra một danh sách.
const text = (a = '', b = '') => a < b ? -1 : a > b ? 1 : 0, asset = ({ store: s }) => s?.asset ?? s;
const order = (a, b) => b.score - a.score || text(asset(a), asset(b)) || text(a.tf, b.tf) || a.i - b.i;

// Gộp kết quả nhiều khối, nhiều khung, nhiều đồng: hits có {store, tf, i, score}. Bỏ đoạn chồng quá nửa trong cùng dãy nến.
export function merge(hits, n, keep = 20) {
  const out = [];
  keep = most(keep);
  for (const h of [...hits].sort(order)) {
    if (out.length === keep) break;
    if (!out.some(o => o.store === h.store && o.tf === h.tf && Math.abs(o.i - h.i) < n / 2)) out.push(h);
  }
  return out;
}

// Gom dần kết quả của các khối, theo thứ tự nào cũng được, thành đúng danh sách keep đoạn giống nhất.
// Ở ranh giới hai khối, đoạn của khối này có thể loại đoạn của khối kia, và đoạn bị loại lại nhường chỗ cho một đoạn khác.
// Vì vậy mọi đoạn khối gửi về đều được giữ tới lúc list(), khi đã đủ mặt, rồi mới chọn.
// floor: đoạn không hơn mức này chắc chắn không lọt danh sách. Đã có 2·keep đoạn rời nhau đạt mức đó, mà mỗi đoạn được chọn
// chỉ loại nổi hai đoạn trong số ấy, nên danh sách cuối cùng có ít nhất keep đoạn từ mức đó trở lên. Đặt thấp hơn đúng một nấc
// của số thực, để đoạn bằng điểm ở khối về sau vẫn được đem ra xếp thứ tự.
const below = s => s > 0 ? Math.max(0, s - Number.EPSILON * Math.max(1, s)) : 0;
export class Best {
  constructor(n, keep = 20) { Object.assign(this, { n, keep: most(keep), all: [], apart: [], floor: 0 }); }
  add(hits) {
    if (!this.keep) return;
    for (const h of hits) this.all.push(h);
    this.apart = merge([...this.apart, ...hits], this.n, 2 * this.keep);
    if (this.apart.length === 2 * this.keep) this.floor = below(this.apart.at(-1).score);
  }
  list() { return merge(this.all, this.n, this.keep); }
}

// Diễn biến sau đoạn khớp: after là các nến kế tiếp, close là giá đóng cuối đoạn.
// Chưa có nến nào, hay có số vô lý thì là null: thà không ghi gì còn hơn ghi NaN hay vô cực.
export function outcome(close, after) {
  if (!(Number.isFinite(close) && close > 0) || !after?.length || after.length % 4) return null;
  let hi = -Infinity, lo = Infinity;
  for (let j = 0; j < after.length; j += 4) { hi = Math.max(hi, after[j + 1]); lo = Math.min(lo, after[j + 2]); }
  const [change, high, low] = [after.at(-1), hi, lo].map(v => (v / close - 1) * 100);
  return [change, high, low].every(Number.isFinite) ? { bars: after.length / 4, change, high, low } : null;
}

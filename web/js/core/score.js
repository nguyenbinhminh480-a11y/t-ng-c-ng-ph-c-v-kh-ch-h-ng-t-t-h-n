// Điểm giống nhau giữa mẫu và một đoạn nến, tính thẳng theo định nghĩa.
//
// Điểm gốc = 0,5 × tương quan chuỗi mở/cao/thấp/đóng (bỏ mức giá, bỏ biên độ)
//          + 0,5 × độ khớp thân / râu trên / râu dưới của từng nến
//          - mức trừ × số nến có dáng nói ngược với mẫu (doji với nến lớn, nhấn chìm với nằm trong, xem shape.js).
// Hai số hạng đầu là trung bình của cả đoạn, nên một cây nến sai hẳn dáng bị mấy chục cây khác che đi. Số hạng thứ ba là để không che được.
// Mẫu 1 nến: một nửa điểm là độ lệch tỉ lệ thân, râu trên, râu dưới, vì hai số hạng đầu gần như bằng 1 với mọi nến na ná nhau.
// Mẫu 1 đến 4 nến: điểm gốc còn nhân với độ khớp kích thước. Từ 5 nến trở lên thì tương quan trong đoạn đã giữ tỉ lệ giữa các nến.
// Đó là điểm hình. Mẫu là nến đang chạy thì biết thêm bối cảnh (context.js): điểm hình nhân với 1 - AROUND × phần tín hiệu bị lệch.
import { aim, misses } from './context.js';
import { looks, banned, clashes, bodies } from './shape.js';

export const MIN_LEN = 1, CTX_LEN = 14; // CTX_LEN: số nến liền trước dùng làm thước đo to nhỏ
const SIZE_WEIGHT = [0, 0.55, 0.35, 0.2, 0.1]; // theo số nến của mẫu
// Trừ bao nhiêu điểm cho một nến sai dáng, đo bằng tests/bench/shape.mjs. Mẫu dài thì không đoạn nào khớp dáng hết được, trừ nặng sẽ chỉ làm hỏng đường giá;
// quá 300 nến thì cả đoạn mới là hình cần so, từng cây không còn đáng kể.
export const fine = n => n > 300 ? 0 : Math.min(0.1, 25 / n ** 1.5);
// Lệch hết mọi tín hiệu thì mất nửa điểm. Đo bằng tests/bench/context.mjs: nặng tay hơn thì hình xấu đi nhiều hơn phần tín hiệu khớp thêm.
export const AROUND = 0.5;

// Kích thước thật của mẫu. before: các nến liền trước mẫu. real: giá là giá sàn thật (ảnh thì chỉ có toạ độ điểm ảnh, không biết biên độ là mấy phần trăm).
// -> { amp: biên độ trung bình chia mức giá, rel: biên độ trung bình so với CTX_LEN nến liền trước }, số nào không biết thì là 0; null khi không biết gì
export function contextMeta(sample, before = null, real = false) {
  const n = sample?.length / 4;
  if (!Number.isInteger(n) || n < MIN_LEN) return null;
  let range = 0, mid = 0;
  for (let j = 0; j < 4 * n; j += 4) { range += sample[j + 1] - sample[j + 2]; mid += (sample[j + 1] + sample[j + 2]) / 2; }
  range /= n; mid /= n;
  if (!Number.isFinite(range) || !(range > 0)) return null;
  const amp = real && Number.isFinite(mid) && mid > 0 ? range / mid : 0, k = Math.min(CTX_LEN, Math.floor((before?.length ?? 0) / 4));
  let near = 0;
  for (let j = 4 * k; j; j -= 4) near += before.at(1 - j) - before.at(2 - j);
  const rel = near > 0 && Number.isFinite(near) ? range / (near / k) : 0;
  return amp || rel ? { amp, rel } : null;
}

// px: mảng [mở, cao, thấp, đóng, ...] của mẫu, đơn vị nào cũng được (cent hay pixel lật ngược), từ 1 nến trở lên. meta: như contextMeta trả về.
// facts: tín hiệu bối cảnh của mẫu, như read trong context.js trả về; không có thì chỉ so hình.
export function prepare(px, meta = null, facts = null) {
  const m = px.length, n = m / 4, flat = () => new RangeError('Mẫu phẳng, không có hình dạng để so');
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu cần ít nhất ${MIN_LEN} nến`);
  let mean = 0;
  for (const v of px) mean += v - px[0]; // giá có thể lớn gấp trăm triệu lần biến động, cộng thẳng thì mất độ chính xác
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { path[i] = px[i] - px[0] - mean; ss += path[i] ** 2; }
  if (!(ss > 0) || (n === 1 && !(px[1] > px[2]))) throw flat();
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
  const geo = n === 1 ? Array.from(shape, v => v / (px[1] - px[2])) : null; // tỉ lệ thân, râu trên, râu dưới trong biên độ của mẫu 1 nến
  st = Math.sqrt(st) || 1;
  for (let k = 0; k < shape.length; k++) shape[k] /= st;
  const marks = looks(px, 0, n), sure = v => Number.isFinite(v) && v > 0 ? v : 0, amp = sure(meta?.amp), rel = sure(meta?.rel);
  return { n, path, shape, geo, amp, rel, weight: amp || rel ? SIZE_WEIGHT[n] ?? 0 : 0, marks, ban: banned(marks), body: bodies(marks), fine: fine(n), aim: aim(facts), blame: AROUND };
}

// Độ khớp kích thước của đoạn bắt đầu ở nến i, từ 0 đến 1: biên độ tính theo phần trăm giá, và biên độ so với các nến liền trước.
function fit({ n, amp, rel }, px, i) {
  let range = 0, mid = 0;
  for (let j = 4 * i, e = j + 4 * n; j < e; j += 4) { range += px[j + 1] - px[j + 2]; mid += (px[j + 1] + px[j + 2]) / 2; }
  if (!(range > 0)) return 0;
  const like = (a, b) => a <= b ? a / b : b / a;
  let size = 1, around = 1;
  if (amp) { if (!(mid > 0)) return 0; size = like(range / mid, amp); }
  if (rel && i > 0) { // nến đầu tiên của cả dãy thì không có gì phía trước để so
    const from = Math.max(0, i - CTX_LEN);
    let near = 0;
    for (let k = from; k < i; k++) near += px[4 * k + 1] - px[4 * k + 2];
    if (!(near > 0)) return 0;
    around = like(range / n / (near / (i - from)), rel);
  }
  return amp && rel ? size ** 0.55 * around ** 0.45 : amp ? size : around;
}

// Điểm của đoạn bắt đầu ở nến i. Giá không đổi suốt đoạn thì không có hình dạng để so: -Infinity.
// cut: chỉ cần đúng tuyệt đối khi điểm trên mức này; biết chắc là không trên thì trả về ngay một số không trên nó.
// where: chỗ đứng của dãy nến (place trong context.js), cần khi mẫu có tín hiệu bối cảnh. most: chặn trên đã biết của điểm hình.
// Xét tín hiệu trước vì mẫu dài tới đâu cũng chỉ tốn chừng đó, mà phần lớn các đoạn lệch quá nhiều nên khỏi phải tính điểm hình.
export function score(q, px, i, cut = -Infinity, where, most = 1 + 1e-9) {
  const { aim: use, blame, n } = q;
  if (!use) return form(q, px, i, cut);
  const all = use.length, spare = cut > 0 ? (1 - cut / most) * all / blame + 1e-9 : all, bad = misses(use, px, i + n - 1, where, spare); // 1e-9, 1e-12: sai số làm tròn
  if (bad > spare) return -Infinity;
  const left = 1 - blame * bad / all, s = form(q, px, i, cut / left - 1e-12);
  return s > 0 ? s * left : s; // điểm hình không dương thì để nguyên, nhân nhỏ lại sẽ thành cao hơn
}

function form(q, px, i, cut) {
  const { n, path, shape, geo, ban, weight } = q, m = 4 * n, base = 4 * i, x0 = px[base];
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
  const line = d / Math.sqrt(spread), form = ee > 0 ? e / Math.sqrt(ee) : 0; // ee = 0: mọi nến đều phẳng, không có thân hay râu để so
  let sum = 0.5 * line + 0.5 * form;
  if (geo) {
    const [o, h, l, c] = [x0, px[base + 1], px[base + 2], px[base + 3]], top = o > c ? o : c, bot = o > c ? c : o, r = h - l;
    sum = 0.5 * sum + 0.5 - Math.min(1, (Math.abs((c - o) / r - geo[0]) + Math.abs((h - top) / r - geo[1]) + Math.abs((bot - l) / r - geo[2])) / 2);
  }
  if (sum <= cut) return sum; // hai bước dưới chỉ làm điểm thấp đi
  if (q.fine) sum -= q.fine * clashes(ban, px, i, (sum - cut) / q.fine);
  return weight && sum > 0 ? sum * (1 - weight + weight * fit(q, px, i)) : sum;
}

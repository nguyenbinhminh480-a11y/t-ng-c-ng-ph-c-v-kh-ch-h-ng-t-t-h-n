// Hai nhóm bài xem màu nến: tỉ lệ tăng giảm và nhịp đổi màu. Mỗi bài trả một số, càng nhỏ càng lạ.
import { add, among, at, chi, coin, linked, loudest, misfit, parity, sum, tail, words } from './num.js';

/** Số mảnh mới khi đọc chuỗi theo Lempel–Ziv 1976. @param {Uint8Array} x */
function pieces(x) {
  const n = x.length;
  let count = 1, from = 0, size = 1, next = 1, best = 1;
  for (;;) {
    if (at(x, from + size - 1) === at(x, next + size - 1)) { size++; if (next + size > n) return count + 1; continue; }
    best = Math.max(best, size); size = 1; from++;
    if (from < next) continue;
    count++; next += best; from = 0; best = 1;
    if (next + 1 > n) return count;
  }
}
/** @param {BitView} v */
function balance({ x, z, n }) {
  const richness = pieces(x) * Math.log2(n) / n;
  return Math.min(tail(sum(z) / Math.sqrt(n)), richness >= 0.95 ? 0.5 + (richness - 0.95) * 2 : Math.max(1e-4, 0.04 * Math.exp(-12 * (0.95 - richness))));
}

/** Đường đi xa nhất, tính từ đầu tới và tính từ cuối về. @param {BitView} v */
function furthest({ z }) {
  const all = sum(z);
  let s = 0, top = Math.abs(all);
  for (const a of z) { s += a; top = Math.max(top, Math.abs(s), Math.abs(all - s)); }
  return -top;
}

// Xác suất ghé mốc cách x bước 0, 1, 2, 3, 4, từ 5 lần trong một vòng (NIST SP 800-22, mục 3.14).
const VISITS = [[0.5, 0.25, 0.125, 0.0625, 0.0312, 0.0312], [0.75, 0.0625, 0.0469, 0.0352, 0.0264, 0.0791], [0.8333, 0.0278, 0.0231, 0.0193, 0.0161, 0.0804], [0.875, 0.0156, 0.0137, 0.012, 0.0105, 0.0733]];
const FAR = 9;
/** Đường đi cắt thành từng vòng ở mỗi lần về 0: số vòng, tổng lần ghé từng mốc, và số vòng ghé mốc gần 0 tới 5 lần. @param {Float64Array} z */
function loops(z) {
  const all = new Float64Array(2 * FAR + 1), here = new Float64Array(2 * FAR + 1), per = Array.from({ length: 2 * FAR + 1 }, () => new Float64Array(6));
  let s = 0, count = 0;
  const close = () => { per.forEach((seen, i) => add(seen, Math.min(5, at(here, i)))); here.fill(0); count++; };
  for (const a of z) { s += a; if (Math.abs(s) <= FAR) { add(all, s + FAR); add(here, s + FAR); } if (!s) close(); }
  if (s) close();
  return { count, all, per };
}
/** Quá ít vòng thì chính số vòng là bằng chứng. @param {number} count @param {number} n */
const fewLoops = (count, n) => 1 - tail(count / Math.sqrt(n));
/** @param {BitView} v */
function excursions({ z, n }) {
  const { count, per } = loops(z), far = count >= 40 ? 4 : 1;
  if (count < 8) return fewLoops(count, n);
  let p = 1;
  for (let x = 1; x <= far; x++) for (const side of [-x, x]) p = Math.min(p, chi(misfit(per[side + FAR] ?? [], VISITS[x - 1]), 5));
  return among(p, 2 * far);
}
/** @param {BitView} v */
function visits({ z, n }) {
  const { count, all } = loops(z), far = count >= 30 ? FAR : 4;
  if (count < 6) return fewLoops(count, n);
  let p = 1;
  for (let x = 1; x <= far; x++) for (const side of [-x, x]) p = Math.min(p, tail((at(all, side + FAR) - count) / Math.sqrt(count * (4 * x - 2))));
  return among(p, 2 * far);
}

/** Đoán màu hay gặp nhất trong 7, 15, 31, 63 nến gần đây, luôn nghe cửa sổ đang đúng nhiều nhất. @param {BitView} v */
function popular({ x, n }) {
  const up = new Float64Array(n + 1), right = [0, 0, 0, 0];
  x.forEach((b, i) => { up[i + 1] = at(up, i) + b; });
  let hits = 0;
  for (let t = 10; t < n; t++) {
    const guess = [7, 15, 31, 63].map(w => { const from = Math.max(0, t - w); return (at(up, t) - at(up, from)) * 2 >= t - from ? 1 : 0; });
    if (guess[right.lastIndexOf(Math.max(...right))] === at(x, t)) hits++;
    guess.forEach((g, i) => { if (g === at(x, t)) add(right, i); });
  }
  return -hits;
}

/** Số khối nghiêng về tăng so với số khối nghiêng về giảm. @param {BitView} v */
function nested({ z, n }) {
  let top = 0;
  for (const size of [2, 4, 8, 16]) {
    let more = 0, count = 0;
    for (let i = 0; i + size <= n; i += size) { const way = Math.sign(sum(z.subarray(i, i + size))); more += way; count += Math.abs(way); }
    if (count) top = Math.max(top, Math.abs(more) / Math.sqrt(count));
  }
  return -top;
}

/** @type {BitGroup} */
export const RATE = {
  name: 'Tỉ lệ tăng giảm',
  tests: [
    { id: 24, name: 'Tỉ lệ nến tăng và độ phức tạp Lempel–Ziv', run: balance },
    { id: 28, name: 'Tổng dồn đi quá xa (CUSUM)', run: furthest },
    { id: 39, name: 'Số lần ghé mốc gần trong từng vòng', run: excursions },
    { id: 41, name: 'Tổng số lần ghé từng mốc', run: visits },
    { id: 43, name: 'Đoán theo màu hay gặp gần đây', run: popular },
    { id: 50, name: 'Khối 2, 4, 8, 16 nến nghiêng về một màu', run: nested },
  ],
};

/** Số đoạn cùng màu: phép thử Wald–Wolfowitz và phép thử của NIST, lấy bên lệch hơn. @param {BitView} v */
function runs({ x, n, rate }) {
  const ones = rate * n, mix = 2 * ones * (n - ones) / n;
  if (Math.abs(rate - 0.5) >= 2 / Math.sqrt(n)) return -Infinity; // NIST: màu lệch tới mức này thì đếm đoạn không còn nghĩa
  let count = 1;
  for (let i = 1; i < n; i++) if (at(x, i) !== at(x, i - 1)) count++;
  return -Math.max((Math.abs(count - mix - 1) - 0.5) / Math.sqrt(mix * (mix - 1) / (n - 1)), Math.abs(count - mix) * Math.sqrt(n) / mix);
}
/** Hệ số hạng của Chatterjee giữa nến này và nến cách nó lag nến. @param {Uint8Array} x @param {number} lag */
function ranked(x, lag) {
  const m = x.length - lag;
  let turns = 0, zeros = 0, last = -1;
  for (const side of [0, 1]) for (let i = 0; i < m; i++) if (at(x, i) === side) { const y = at(x, i + lag); if (last >= 0 && y !== last) turns++; if (!y) zeros++; last = y; }
  const mix = 2 * zeros * (m - zeros), q = mix / m / m;
  return (1 - m * turns / mix) * Math.sqrt(m / Math.max(0.25, 4 * q * (1 - q) + 0.4));
}
/** Nến này có giúp đoán nến cách nó lag nến không. @param {Uint8Array} x @param {number} lag */
function paired(x, lag) {
  const seen = new Float64Array(4);
  for (let i = lag; i < x.length; i++) add(seen, 2 * at(x, i - lag) + at(x, i));
  return linked(seen);
}
/** @param {BitView} v */
function longestUps({ x, n }) {
  const seen = new Float64Array(4);
  for (let i = 0; i + 8 <= n; i += 8) { let run = 0, top = 0; for (let j = i; j < i + 8; j++) { run = at(x, j) ? run + 1 : 0; top = Math.max(top, run); } add(seen, Math.min(3, Math.max(0, top - 1))); }
  return -misfit(seen, [0.2148, 0.3672, 0.2305, 0.1875]);
}
/** Ba điểm liền nhau của đường đi xếp thứ tự ra sao, ở bước 1 và bước 2. @param {BitView} v */
function order({ x }) {
  const moves = x.subarray(1), nine = new Float64Array(9), odds = [1, 2, 1, 2, 4, 2, 1, 2, 1].map(k => k / 16), ups = [0, 1, 1, 2];
  words(moves, 4).forEach((k, w) => add(nine, 3 * at(ups, w >> 2) + at(ups, w & 3), k));
  return Math.min(chi(misfit(words(moves, 2)), 3), chi(misfit(nine, odds), 8));
}
/** Chuỗi cùng màu dài nhất, so với xác suất đúng của đồng xu: dài quá hay ngắn quá đều lạ. @param {BitView} v */
function longest({ x, n }) {
  let run = 1, top = 1;
  for (let i = 1; i < n; i++) { run = at(x, i) === at(x, i - 1) ? run + 1 : 1; top = Math.max(top, run); }
  /** @param {number} most */
  const within = most => { // xác suất không chuỗi nào dài quá most
    const p = new Float64Array(n + 1).fill(1), full = 2 ** -(most + 1); p[0] = 2;
    for (let i = most + 1; i <= n; i++) p[i] = at(p, i - 1) - at(p, i - most - 1) * full;
    return at(p, n);
  };
  return Math.min(1 - within(top - 1), within(top));
}
/** @param {BitView} v */
function afterRun({ d, n }) {
  let run = 1, s = 0, count = 0;
  for (let i = 1; i < n; i++) { if (run >= 5) { s += at(d, i); count++; } run = at(d, i) > 0 ? run + 1 : 1; }
  return coin(s, count);
}

/** @type {BitGroup} */
export const RHYTHM = {
  name: 'Nhịp đổi màu',
  tests: [
    { id: 3, name: 'Số lần đổi màu (Wald–Wolfowitz, NIST)', run: runs },
    { id: 11, name: 'Nến trước xếp hạng nến sau (Chatterjee)', run: ({ x }) => -Math.max(ranked(x, 1), ranked(x, 2)) },
    { id: 15, name: 'Nến trước giúp đoán nến sau (G-test)', run: ({ x }) => -Math.max(paired(x, 1), paired(x, 2)) },
    { id: 29, name: 'Chuỗi tăng dài nhất trong mỗi 8 nến', run: longestUps },
    { id: 53, name: 'Thứ tự ba điểm của đường đi (Bandt–Pompe)', run: order },
    { id: 59, name: 'Đổi màu cách 1 và 2 nến (XOR)', run: ({ z }) => -Math.max(loudest(z, 1, 2), parity(z, [1, 2, 3])) },
    { id: 73, name: 'Chuỗi cùng màu dài nhất cả đoạn', run: longest },
    { id: 74, name: 'Nến ngay sau 5 nến cùng màu', run: afterRun },
  ],
};

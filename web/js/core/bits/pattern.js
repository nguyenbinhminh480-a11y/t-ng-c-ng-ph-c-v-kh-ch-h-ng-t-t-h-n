// Hai nhóm bài xem chữ viết bằng 0 và 1: mẫu ngắn lặp nhiều hay ít hơn mức ngẫu nhiên, và cả chuỗi nén lại được tới đâu.
import { add, at, chi, misfit, sum, word, words } from './num.js';

/** Tỉ số hợp lý so với mọi mẫu như nhau. @param {Float64Array} seen */
function uneven(seen) {
  const want = sum(seen) / seen.length;
  let g = 0;
  for (const k of seen) if (k) g += 2 * k * Math.log(k / want);
  return g;
}
/** Mẫu m nến gối nhau, cuối chuỗi nối về đầu: tổng bình phương chuẩn hoá của NIST. @param {Uint8Array} x @param {number} m */
function psi(x, m) {
  let s = 0;
  for (const k of words(x, m, { step: 1, ring: true })) s += k * k;
  return s * 2 ** m / x.length - x.length;
}
/** @param {BitView} v */
function serial({ x }) {
  const three = psi(x, 3), two = psi(x, 2), one = psi(x, 1);
  return Math.min(chi(three - two, 4), chi(three - 2 * two + one, 2));
}
/** @param {BitView} v */
function approximate({ x, n }) {
  /** @param {number} m */
  const phi = m => { let s = 0; for (const k of words(x, m, { step: 1, ring: true })) if (k) s += k / n * Math.log(k / n); return s; };
  return -2 * n * (Math.LN2 - phi(3) + phi(4));
}
const PIECE = 120; // hai bài tìm mẫu chia chuỗi thành 8 khối 120 nến
/** Bốn mẫu không tự gối nhau, đếm rời trong từng khối. @param {BitView} v */
function templates({ x, n }) {
  const mean = (PIECE - 3) / 16, spread = PIECE * (1 / 16 - 7 / 256);
  let top = 0;
  for (const want of [0b0001, 0b0111, 0b1000, 0b1110]) {
    let s = 0;
    for (let from = 0; from < n; from += PIECE) { let count = 0; for (let i = from; i <= from + PIECE - 4; i++) if (word(x, i, 4) === want) { count++; i += 3; } s += (count - mean) ** 2 / spread; }
    top = Math.max(top, s);
  }
  return -top;
}
// Xác suất một khối 120 nến có 0, 1, 2, 3, 4, từ 5 lần gặp 1111 gối nhau (NIST SP 800-22, mục 3.8).
const ETA = (PIECE - 3) / 32, FEW_UPS = [1, ETA / 2, ETA * (ETA + 2) / 8, ETA * (ETA * ETA / 6 + ETA + 1) / 8, ETA * (ETA ** 3 / 24 + ETA * ETA / 2 + 1.5 * ETA + 1) / 16].map(a => a * Math.exp(-ETA));
const FOUR_UPS = [...FEW_UPS, 1 - sum(FEW_UPS)];
/** @param {BitView} v */
function fourUps({ x, n }) {
  const seen = new Float64Array(6);
  for (let from = 0; from < n; from += PIECE) { let count = 0; for (let i = from; i <= from + PIECE - 4; i++) if (word(x, i, 4) === 15) count++; add(seen, Math.min(5, count)); }
  return -misfit(seen, FOUR_UPS);
}
/** 64 ngày sinh 15 bit: bao nhiêu khoảng cách trùng nhau. @param {BitView} v */
function birthdays({ x }) {
  const days = Float64Array.from({ length: 64 }, (_, i) => word(x, 15 * i, 15)).sort(), gaps = days.subarray(1).map((d, i) => d - at(days, i));
  return new Set(gaps).size - gaps.length;
}
/** Chờ bao lâu thì cặp 11 (hoặc 00) quay lại. @param {BitView} v */
function waits({ x, n }) {
  let top = 0;
  for (const want of [0, 3]) {
    const seen = new Float64Array(4);
    for (let i = 0, last = -1; i < n / 2; i++) if (word(x, 2 * i, 2) === want) { if (last >= 0) { const gap = i - last - 1; add(seen, gap > 3 ? 3 : gap > 1 ? 2 : gap); } last = i; }
    top = Math.max(top, misfit(seen, [0.25, 0.1875, 0.24609375, 0.31640625]));
  }
  return -top;
}
/** @param {BitView} v */
function coupons({ x, n }) {
  let have = 0, count = 0, done = 0;
  for (let i = 0; i < n; i += 2) { have |= 1 << word(x, i, 2); if (have === 15) { done = i / 2 + 1; count++; have = 0; } }
  return -Math.abs(done / count - 25 / 3) * Math.sqrt(count);
}
/** @param {BitView} v */
function sorting({ x, n }) {
  const seen = new Float64Array(6);
  for (let i = 0; i + 9 <= n; i += 9) { const a = word(x, i, 3), b = word(x, i + 3, 3), c = word(x, i + 6, 3); add(seen, a <= b ? (b <= c ? 0 : a <= c ? 1 : 2) : a <= c ? 3 : b <= c ? 4 : 5); }
  return -misfit(seen, [120, 84, 84, 84, 84, 56].map(k => k / 512));
}
/** 96 từ 6 nến rơi vào 64 ô: bao nhiêu từ rơi trúng ô đã có. @param {BitView} v */
function collisions({ x }) {
  const empty = words(x.subarray(0, 576), 6).filter(k => !k).length;
  return -Math.abs(empty - 64 * (63 / 64) ** 96);
}
/** @param {BitView} v */
function returns({ x, n }) {
  const last = new Float64Array(16).fill(-1), seen = new Float64Array(3), soon = 1 - (15 / 16) ** 8, late = (15 / 16) ** 21;
  for (let i = 0; i < n / 4; i++) { const w = word(x, 4 * i, 4), gap = i - at(last, w) - 1; if (at(last, w) >= 0) add(seen, gap > 20 ? 2 : gap > 7 ? 1 : 0); last[w] = i; }
  return -misfit(seen, [soon, 1 - soon - late, late]);
}
/** @param {BitView} v */
function missing({ x, n }) {
  return -Math.abs(words(x, 9, { step: 1 }).filter(k => !k).length - 512 * (511 / 512) ** (n - 8));
}

/** @type {BitGroup} */
export const WORDS = {
  name: 'Mẫu ngắn',
  tests: [
    { id: 9, name: 'Khối 3 và 4 nến rời nhau (entropy)', run: ({ x }) => Math.min(chi(uneven(words(x, 3)), 7), chi(uneven(words(x, 4)), 15)) },
    { id: 30, name: 'Mẫu 3 nến gối nhau (NIST Serial)', run: serial },
    { id: 31, name: 'Mẫu 4 nến khi đã biết 3 nến (ApEn)', run: approximate },
    { id: 33, name: 'Bốn mẫu 0001, 0111, 1000, 1110', run: templates },
    { id: 34, name: 'Mẫu 4 nến rời nhau (poker)', run: ({ x }) => -misfit(words(x, 4)) },
    { id: 40, name: 'Mẫu 1111 gối nhau', run: fourUps },
    { id: 45, name: 'Khoảng cách ngày sinh (TestU01)', run: birthdays },
    { id: 46, name: 'Chờ cặp 11 và cặp 00 quay lại', run: waits },
    { id: 47, name: 'Gom đủ bốn cặp 00, 01, 10, 11', run: coupons },
    { id: 48, name: 'Thứ tự ba số 3 bit (Knuth)', run: sorting },
    { id: 49, name: 'Từ 6 nến rơi trùng ô (Marsaglia)', run: collisions },
    { id: 51, name: 'Chờ mẫu 4 nến quay lại (PractRand)', run: returns },
    { id: 56, name: 'Mẫu 9 nến còn vắng mặt (monkey)', run: missing },
    { id: 60, name: 'Lưới 4×4 từ mẫu lệch 2 nến', run: ({ x }) => -misfit(words(x, 4, { from: 2 })) },
  ],
};

/** Hạng của ma trận vuông 0/1 cạnh 4 (khử trên trường hai phần tử). @param {number[]} rows */
function rank(rows) {
  let count = 0;
  for (let bit = 8; bit; bit >>= 1) {
    const lead = rows.find(r => r & bit);
    if (!lead) continue;
    count++; rows = rows.map(r => (r & bit ? r ^ lead : r));
  }
  return count;
}
/** @param {BitView} v */
function matrices({ x, n }) {
  const seen = new Float64Array(3);
  for (let i = 0; i < n; i += 16) add(seen, Math.min(2, 4 - rank([0, 4, 8, 12].map(j => word(x, i + j, 4)))));
  return -misfit(seen, [2520, 4725, 947].map(k => k / 8192)); // ma trận đủ hạng, thiếu một, thiếu nhiều hơn
}
/** @param {BitView} v */
function universal({ x, n }) {
  const last = new Float64Array(8), warm = 80, all = n / 3;
  let s = 0;
  for (let i = 1; i <= all; i++) { const w = word(x, 3 * i - 3, 3); if (i > warm) s += Math.log2(i - at(last, w)); last[w] = i; }
  return -Math.abs(s / (all - warm) - 2.4016068);
}
/** Thanh ghi dịch ngắn nhất sinh ra được đoạn này (Berlekamp–Massey). @param {Uint8Array} x */
function register(x) {
  let now = [1], old = [1], size = 0, since = 1;
  for (let i = 0; i < x.length; i++) {
    let wrong = 0;
    for (let j = 0; j <= size; j++) wrong ^= (now[j] ?? 0) & at(x, i - j);
    if (wrong) {
      const was = now, fix = [...new Array(since).fill(0), ...old];
      now = Array.from({ length: Math.max(was.length, fix.length) }, (_, j) => (was[j] ?? 0) ^ (fix[j] ?? 0));
      if (2 * size <= i) { size = i + 1 - size; old = was; since = 0; }
    }
    since++;
  }
  return size;
}
/** @param {BitView} v */
function linear({ x, n }) {
  const seen = new Float64Array(7); // khối 64 nến thường cần thanh ghi dài 32
  for (let i = 0; i < n; i += 64) add(seen, Math.min(6, Math.max(0, register(x.subarray(i, i + 64)) - 29)));
  return -misfit(seen, [0.010417, 0.03125, 0.125, 0.5, 0.25, 0.0625, 0.020833]);
}
/** Đoạn dài nhất xuất hiện từ hai lần: xếp mọi đuôi chuỗi theo thứ tự rồi so hai đuôi kề nhau. @param {BitView} v */
function repeated({ x, n }) {
  const ends = Array.from(x, (_, i) => i);
  /** @param {number} a @param {number} b */
  const shared = (a, b) => { let k = 0; while (Math.max(a, b) + k < n && at(x, a + k) === at(x, b + k)) k++; return k; };
  ends.sort((a, b) => { const k = shared(a, b); return Math.max(a, b) + k < n ? at(x, a + k) - at(x, b + k) : b - a; });
  return -ends.reduce((top, a, i) => (i ? Math.max(top, shared(a, at(ends, i - 1))) : 0), 0);
}
/** Số bit cần để ghi lại chuỗi bằng cây ngữ cảnh sâu 4 nến. @param {BitView} v */
function contexts({ x, n }) {
  const DEEP = 4, zero = new Float64Array(31), one = new Float64Array(31), own = new Float64Array(31), mixed = new Float64Array(31);
  for (let t = DEEP; t < n; t++) {
    const mine = at(x, t) ? one : zero;
    let node = 0;
    for (let k = 1; k <= DEEP; k++) node = 2 * node + 1 + at(x, t - k);
    for (; node >= 0; node = node ? (node - 1) >> 1 : -1) { // từ lá về gốc
      const kid = 2 * node + 1;
      add(own, node, Math.log2((at(mine, node) + 0.5) / (at(zero, node) + at(one, node) + 1))); add(mine, node);
      if (kid >= 31) { mixed[node] = at(own, node); continue; }
      const a = at(own, node), c = at(mixed, kid) + at(mixed, kid + 1);
      mixed[node] = Math.max(a, c) + Math.log2(1 + 2 ** -Math.abs(a - c)) - 1;
    }
  }
  return -at(mixed, 0);
}
/** Xếp 192 nến cuối theo 16 nến đi sau, rồi xem nến đi trước có tụ màu không (Burrows–Wheeler). @param {BitView} v */
function sorted({ x, n }) {
  const size = 192, last = x.subarray(n - size), rate = sum(last) / size, same = rate * rate + (1 - rate) ** 2;
  const column = Array.from(last, (_, i) => ({ i, key: word(last, i, 16) })).sort((a, b) => a.key - b.key || a.i - b.i).map(({ i }) => at(last, (i + size - 1) % size));
  let kept = 0;
  column.forEach((b, i) => { if (i && b === column[i - 1]) kept++; });
  return -(kept / (size - 1) - same) / Math.sqrt(same * (1 - same) / (size - 1));
}
/** Thay cặp hay gặp nhất bằng một chữ mới, lặp tới khi hết cặp trùng: 96 nến cuối viết gọn lại còn bao nhiêu chữ (Re-Pair). @param {BitView} v */
function grammar({ x, n }) {
  let text = Array.from(x.subarray(n - 96)), rules = 0;
  for (; rules < 40; rules++) {
    const seen = new Map();
    let most = 1, pair = -1;
    for (let i = 1; i < text.length; i++) { const key = 64 * at(text, i - 1) + at(text, i), k = (seen.get(key) ?? 0) + 1; seen.set(key, k); if (k > most) { most = k; pair = key; } }
    if (most < 2) break;
    /** @type {number[]} */
    const next = [];
    for (let i = 0; i < text.length; i++) { const hit = i + 1 < text.length && 64 * at(text, i) + at(text, i + 1) === pair; next.push(hit ? rules + 2 : at(text, i)); if (hit) i++; }
    text = next;
  }
  return text.length + 2 * rules;
}

/** @type {BitGroup} */
export const SQUEEZE = {
  name: 'Độ nén',
  tests: [
    { id: 36, name: 'Hạng của ma trận 4×4 (NIST)', run: matrices },
    { id: 37, name: 'Khoảng lặp của mẫu 3 nến (Maurer)', run: universal },
    { id: 38, name: 'Độ phức tạp tuyến tính (Berlekamp–Massey)', run: linear },
    { id: 42, name: 'Đoạn dài nhất xuất hiện hai lần (NIST 90B)', run: repeated },
    { id: 52, name: 'Nén bằng cây ngữ cảnh (CTW)', run: contexts },
    { id: 58, name: 'Xếp theo ngữ cảnh rồi xem tụ màu (BWT)', run: sorted },
    { id: 71, name: 'Nén bằng ngữ pháp 96 nến cuối (Re-Pair)', run: grammar },
  ],
};

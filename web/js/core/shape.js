// Dáng của từng cây nến trong một đoạn: thân đặc, doji, nhấn chìm, nằm trong, búa, sao băng.
//
// Lớn hay bé là so với biên độ trung bình (cao - thấp) của chính đoạn đó, nên đoạn nào cũng tự có thước đo riêng và đổi mức giá
// hay đơn vị thì dáng không đổi. Mọi phép so viết dưới dạng nhân, vì giá là số nguyên thì tích cũng là số nguyên, không có làm tròn.
export const TINY = 1, BIG = 2, UP = 4, DOWN = 8, SOLID = 16, ENGULF = 32, INSIDE = 64, HAMMER = 128, STAR = 256;

// Dáng của nến đứng ở vị trí j trong px. each: số nến của đoạn; sum: tổng biên độ của cả đoạn; first: nến đầu đoạn, không xét nến trước nó.
// only: chỉ cần biết những dáng này.
function look(px, j, each, sum, first, only = ~0) {
  const o = px[j], h = px[j + 1], l = px[j + 2], c = px[j + 3], top = o > c ? o : c, bot = o > c ? c : o;
  const body = each * (top - bot);
  if (!sum) return 0; // cả đoạn toàn nến phẳng thì không có thước đo
  let f = c > o ? UP : c < o ? DOWN : 0;
  if (10 * body <= sum) f |= TINY;
  if (5 * body >= 3 * sum) f |= 5 * body >= 4 * sum ? SOLID | BIG : SOLID;
  if (only & (HAMMER | STAR)) {
    const up = each * (h - top), low = each * (bot - l);
    if (5 * low >= 3 * sum && 5 * up <= sum) f |= HAMMER;
    if (5 * up >= 3 * sum && 5 * low <= sum) f |= STAR;
  }
  if (first || !(only & (ENGULF | INSIDE))) return f;
  const O = px[j - 4], H = px[j - 3], L = px[j - 2], C = px[j - 1], T = O > C ? O : C, B = O > C ? C : O, was = each * (T - B);
  const over = (c > o ? C < O : c < o && C > O) && 4 * was >= sum && 5 * body >= 6 * was && 10 * each * (T - top) <= sum && 10 * each * (bot - B) <= sum;
  const within = h <= H && l >= L;
  if (over !== within) { if (over) f |= ENGULF; else if (5 * each * (H - L) >= 3 * sum) f |= INSIDE; } // vừa nhấn chìm thân vừa nằm trong râu nến trước thì không gọi tên
  return f;
}
const ranges = (px, i, n) => { let s = 0; for (let j = 4 * i, e = j + 4 * n; j < e; j += 4) s += px[j + 1] - px[j + 2]; return s; };

// Dáng của n nến từ nến i.
export function looks(px, i, n) {
  const sum = ranges(px, i, n);
  return Uint16Array.from({ length: n }, (_, k) => look(px, 4 * (i + k), n, sum, !k));
}

// Hai dáng nói ngược nhau: doji với nến lớn, thân đặc trái màu, nhấn chìm với nằm trong, búa với sao băng.
const FOES = [[TINY, BIG], [ENGULF, INSIDE], [HAMMER, STAR], [SOLID | UP, SOLID | DOWN]];
export const against = (a, b) => FOES.some(([x, y]) => ((a & x) === x && (b & y) === y) || ((a & y) === y && (b & x) === x));

// Hai đoạn cùng n nến: những vị trí mà nến bên này và nến bên kia có dáng nói ngược nhau.
export const unlike = (a, b, n) => { const x = looks(a, 0, n), y = looks(b, 0, n); return [...x.keys()].filter(k => against(x[k], y[k])); };

// Với mỗi nến của mẫu: gộp những dáng nói ngược với nó.
export const banned = marks => Uint16Array.from(marks, f => FOES.reduce((s, [x, y]) => s | ((f & x) === x ? y : 0) | ((f & y) === y ? x : 0), 0));
const LONE = TINY | BIG | ENGULF | INSIDE | HAMMER | STAR; // những dáng chỉ cần một cờ

// Riêng phần thân nến thì xét được bằng ba phép so. Thân có dấu b, biên độ trung bình u: sai dáng khi b <= low·u, b >= high·u hay |b| <= bare·u.
// Chỉ ghi những nến có thân bị cấm, loại dễ sai nhất đứng đầu; at là vị trí của chúng trong mẫu.
export function bodies(marks) {
  const rank = f => f & BIG ? 0 : f & SOLID ? 1 : 2, at = Int32Array.from([...marks.keys()].filter(k => marks[k] & (TINY | SOLID)).sort((a, b) => rank(marks[a]) - rank(marks[b])));
  const each = f => Float64Array.from(at, k => f(marks[k]));
  return { at, low: each(f => f & TINY ? -0.8 : f & UP ? -0.6 : -Infinity), high: each(f => f & TINY ? 0.8 : f & DOWN ? 0.6 : Infinity), bare: each(f => f & BIG ? 0.1 : -1) };
}

// Trong n nến từ nến i, bao nhiêu nến có dáng nói ngược với mẫu. enough: đếm tới chừng này là đủ biết.
export function clashes(ban, px, i, enough = Infinity) {
  const n = ban.length, sum = ranges(px, i, n);
  let bad = 0;
  for (let k = 0; k < n && bad < enough; k++) {
    const b = ban[k];
    if (!b) continue;
    const f = look(px, 4 * (i + k), n, sum, !k, b) & b;
    if (f & LONE || (f & SOLID && f & (UP | DOWN))) bad++;
  }
  return bad;
}

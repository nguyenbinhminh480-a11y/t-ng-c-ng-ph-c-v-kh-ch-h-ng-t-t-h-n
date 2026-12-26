// Trọng tài: tính đúng theo định nghĩa trong README, chậm và không dùng lại dòng nào của web/js/core/score.js và match.js.
const parts = (a, at, n) => Array.from({ length: n }, (_, k) => { const [o, h, l, c] = a.slice(at + 4 * k, at + 4 * k + 4); return [c - o, h - Math.max(o, c), Math.min(o, c) - l]; }).flat();
const cosine = (a, b) => { let x = 0, aa = 0, bb = 0; for (let j = 0; j < a.length; j++) { x += a[j] * b[j]; aa += a[j] ** 2; bb += b[j] ** 2; } return aa > 0 && bb > 0 ? x / Math.sqrt(aa * bb) : 0; };
const centred = a => { const low = Math.min(...a), mean = a.reduce((s, v) => s + (v - low), 0) / a.length; return a.map(v => v - low - mean); }; // trừ giá thấp nhất trước, để giá rất lớn mà biến động nhỏ vẫn tính đúng

// Mỗi nến của mẫu: có dáng nào, và đoạn đem so có dáng ngược lại không. Lớn bé đo bằng biên độ trung bình của từng đoạn.
export function shapes(a) {
  const c = Array.from({ length: a.length / 4 }, (_, k) => { const [o, h, l, e] = a.slice(4 * k, 4 * k + 4); return { h, l, range: h - l, top: Math.max(o, e), bottom: Math.min(o, e), body: Math.abs(e - o), side: Math.sign(e - o) }; });
  const total = c.reduce((s, x) => s + x.range, 0), n = c.length, atLeast = (v, part, whole) => v * n * whole >= part * total, atMost = (v, part, whole) => v * n * whole <= part * total; // so v với part/whole của biên độ trung bình
  if (!total) return c.map(() => ({ solid: 0 })); // toàn nến phẳng thì không có gì để đo lớn bé
  return c.map((x, k) => {
    const p = c[k - 1], head = x.h - x.top, foot = x.bottom - x.l, inside = !!p && x.h <= p.h && x.l >= p.l;
    const engulf = !!p && x.side * p.side === -1 && atLeast(p.body, 1, 4) && x.body * 5 >= p.body * 6 && atMost(p.top - x.top, 1, 10) && atMost(x.bottom - p.bottom, 1, 10);
    return { side: x.side, doji: atMost(x.body, 1, 10), big: atLeast(x.body, 4, 5), solid: atLeast(x.body, 3, 5) ? x.side : 0, engulf: engulf && !inside, inside: inside && !engulf && atLeast(p.range, 3, 5),
      hammer: atLeast(foot, 3, 5) && atMost(head, 1, 5), star: atLeast(head, 3, 5) && atMost(foot, 1, 5) };
  });
}
// Tên phải hiện trên trang cho một nến, tính từ chính bốn giá của nó và của các nến quanh nó.
export const named = x => [x.engulf && (x.side > 0 ? 'nhấn chìm tăng' : 'nhấn chìm giảm'), x.inside && 'nằm trong nến trước', x.doji && 'doji', x.big ? 'thân rất lớn' : x.solid && 'thân lớn', x.hammer && 'râu dưới dài', x.star && 'râu trên dài'].filter(Boolean).join(', ') || 'bình thường';
const clash = (a, b) => [['doji', 'big'], ['engulf', 'inside'], ['hammer', 'star']].some(([x, y]) => (a[x] && b[y]) || (a[y] && b[x])) || a.solid * b.solid === -1;
export const clashes = (sample, part) => { const b = shapes(part); return shapes(sample).filter((x, k) => clash(x, b[k])).length; };

// Kích thước: mẫu 1 đến 4 nến còn phải to nhỏ giống nhau, đo bằng phần trăm giá và bằng 14 nến đứng trước.
const WEIGHT = { 1: 0.55, 2: 0.35, 3: 0.2, 4: 0.1 };
const mean = a => a.reduce((s, v) => s + v, 0) / a.length, near = (x, y) => Math.max(x, y) > 0 ? Math.min(x, y) / Math.max(x, y) : 0;
const candles = a => Array.from({ length: a.length / 4 }, (_, k) => a.slice(4 * k, 4 * k + 4)), height = a => mean(candles(a).map(([, h, l]) => h - l)), level = a => mean(candles(a).map(([, h, l]) => (h + l) / 2));
function sized(part, before, { amp, rel }) {
  const size = height(part), a = near(size / level(part), amp), c = before.length ? height(before) > 0 ? near(size / height(before), rel) : 0 : 1; // đầu dãy không có gì đứng trước để so
  return size > 0 ? amp && rel ? a ** 0.55 * c ** 0.45 : amp ? a : c : 0;
}
const simplex = ([o, h, l, c]) => [c - o, h - Math.max(o, c), Math.min(o, c) - l].map(v => v / (h - l));

/* Mười ba tín hiệu bối cảnh, viết lại từ mô tả trong README chứ không theo mã của trang: nến là đối tượng có giờ mở, giờ giấc tính bằng lịch.
   world: { tf, time(i): giờ mở của nến i, sessions: [{ t, h, l }] các phiên 8 giờ đã biết }. Tín hiệu nào không đọc được thì là null. */
const M = 6e4, LENGTH = { '1m': M, '3m': 3 * M, '5m': 5 * M, '15m': 15 * M, '30m': 30 * M, '1h': 60 * M, '2h': 120 * M, '4h': 240 * M, '6h': 360 * M, '8h': 480 * M, '12h': 720 * M, '1d': 1440 * M };
const midnight = t => new Date(t).setUTCHours(0, 0, 0, 0), sod = { '15m': t => new Date(t).setUTCMinutes(Math.floor(new Date(t).getUTCMinutes() / 15) * 15, 0, 0), '5m': t => new Date(t).setUTCMinutes(Math.floor(new Date(t).getUTCMinutes() / 5) * 5, 0, 0), '1h': t => new Date(t).setUTCMinutes(0, 0, 0), '4h': t => new Date(t).setUTCHours(Math.floor(new Date(t).getUTCHours() / 4) * 4, 0, 0, 0), '8h': t => new Date(t).setUTCHours(Math.floor(new Date(t).getUTCHours() / 8) * 8, 0, 0, 0), '1d': midnight, '1w': t => midnight(t) - (new Date(t).getUTCDay() + 6) % 7 * 1440 * M, '1M': t => Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), 1) };
const longest = { '5m': 5 * M, '15m': 15 * M, '1h': 60 * M, '4h': 240 * M, '8h': 480 * M, '1d': 1440 * M, '1w': 7 * 1440 * M, '1M': 31 * 1440 * M };
const ABOVE = { '1m': '5m 15m', '3m': '15m 1h', '5m': '15m 1h', '15m': '1h 4h', '30m': '1h 4h', '1h': '4h 1d', '2h': '8h 1d', '4h': '1d 1w', '6h': '1d 1w', '8h': '1d 1w', '12h': '1d 1w', '1d': '1w 1M' };
const place = (c, tops, bottoms) => { const H = Math.max(...tops), L = Math.min(...bottoms), at = H > L ? (c.c - L) / (H - L) : 0.5; return { at, side: c.c > H ? 'đóng trên' : c.c < L ? 'đóng dưới' : c.h > H && (c.l >= L || c.c - L <= H - c.c) ? 'quét đỉnh' : c.l < L ? 'quét đáy' : 'trong' }; };
export function signals({ px }, e, { tf, time, sessions = [] }) {
  const get = i => ({ t: time(i), o: px[4 * i], h: px[4 * i + 1], l: px[4 * i + 2], c: px[4 * i + 3] }), back = k => e < k ? null : Array.from({ length: k }, (_, j) => get(e - k + j)), c = get(e), step = LENGTH[tf] ?? 0, tall = c.h - c.l;
  const parent = up => {
    if (!up) return null;
    const from = sod[up](c.t), until = sod[up](from + longest[up] + (up === '1M' ? 864e5 : 0)), kids = [];
    for (let i = e; i >= 0 && time(i) >= from; i--) kids.unshift(get(i));
    if (kids[0].t !== from) return null; // dãy nến bắt đầu giữa chừng nến lớn
    return { part: [(c.t - from) / step + 1, (until - from) / step], way: Math.sign(c.c - kids[0].o), at: place(c, kids.map(k => k.h), kids.map(k => k.l)).at };
  };
  const total = a => a.reduce((s, k) => s + (k.h - k.l), 0), last = back(14), long = back(100), atr = last && total(last), sessionsIn = (from, to) => { const a = sessions.filter(s => s.t >= from && s.t < to); return a.length === (to - from) / (480 * M) ? a : null; };
  const level = a => a && place(c, a.map(s => s.h), a.map(s => s.l)).side, [near, far] = (ABOVE[tf] ?? '').split(' ');
  const same = []; for (let i = e; i >= 0 && same.length < 4 && Math.sign(get(i).c - get(i).o) === Math.sign(c.c - c.o); i--) same.push(i);
  let round = null;
  if (atr) {
    const wide = [...Array(12)].flatMap((_, k) => [10 ** k, 5 * 10 ** k]).find(v => v * 14 >= 5 * atr), mark = Math.floor(c.c / wide + 0.5) * wide, up = c.c >= mark;
    round = c.l <= mark && mark <= c.h ? `chạm, đóng ${up ? 'trên' : 'dưới'}` : Math.abs(c.c - mark) * 14 <= atr ? `sát, đứng ${up ? 'trên' : 'dưới'}` : 'xa';
  }
  return {
    up1: parent(near), up2: parent(far), sweep: last && place(c, last.map(k => k.h), last.map(k => k.l)), fvg: e < 2 ? null : c.l > get(e - 2).h ? 'tăng' : c.h < get(e - 2).l ? 'giảm' : 'không',
    atr: atr ? tall * 14 / atr : null, pace: long && total(long) ? atr * 100 / (total(long) * 14) : null, streak: Math.sign(c.c - c.o) * same.length,
    ibs: tall ? [c.c - c.l, c.h - Math.max(c.o, c.c), Math.min(c.o, c.c) - c.l].map(v => v / tall) : [0.5, 0, 0],
    er: last && ((all, path) => path ? (c.c - all[0].c) / path : 0)([...last, c], [...last, c].reduce((s, k, j, a) => s + (j ? Math.abs(k.c - a[j - 1].c) : 0), 0)),
    hour: step && step <= 240 * M ? new Date(c.t + step).getUTCHours() * 60 + new Date(c.t + step).getUTCMinutes() : null,
    day: step && step < 1440 * M ? level(sessionsIn(midnight(c.t) - 1440 * M, midnight(c.t))) : null, session: step && step <= 240 * M ? level(sessionsIn(sod['8h'](c.t) - 480 * M, sod['8h'](c.t))) : null, round,
  };
}
const apart = (a, b) => Math.abs(a - b), times = (a, b, k) => Math.max(a, b) <= k * Math.min(a, b);
const AGREE = {
  up1: (a, b) => apart(a.part[0] * b.part[1], b.part[0] * a.part[1]) * 6 <= a.part[1] * b.part[1] && a.way === b.way && apart(a.at, b.at) <= 0.25, sweep: (a, b) => a.side === b.side && (a.side !== 'trong' || apart(a.at, b.at) <= 0.2),
  atr: (a, b) => times(a, b, 1.3), pace: (a, b) => times(a, b, 1.25), ibs: (a, b) => a.every((v, k) => apart(v, b[k]) <= 0.15), er: (a, b) => apart(a, b) <= 0.15, hour: (a, b) => Math.min(apart(a, b), 1440 - apart(a, b)) <= 120,
};
AGREE.up2 = AGREE.up1;
// Những tín hiệu mà mẫu có, còn đoạn đem so thì lệch hoặc không đọc được.
export const unlike = (want, got) => Object.keys(want).filter(k => want[k] !== null && (got[k] === null || !(AGREE[k] ?? Object.is)(want[k], got[k])));

const told = new WeakMap(), hear = (series, e, world) => (told.get(world) ?? told.set(world, []).get(world))[e] ??= signals(series, e, world); // một dãy so với nhiều mẫu thì chỉ đọc một lần

// Điểm của mọi đoạn dài n; đoạn phẳng hoặc có hơn 25% nến không giao dịch là -Infinity. meta: { amp, rel } của mẫu, 0 là không biết.
// around: { want: tín hiệu của mẫu, world } khi so cả bối cảnh: lệch hết thì điểm còn một nửa.
export function allScores(sample, series, meta, around) {
  const shape = formScores(sample, series, meta), n = sample.length / 4, known = around ? Object.values(around.want).filter(v => v !== null).length : 0;
  return known ? shape.map((s, i) => s > 0 ? s * (1 - unlike(around.want, hear(series, i + n - 1, around.world)).length / known / 2) : s) : shape;
}
function formScores(sample, { px, idle, n: total }, meta) {
  const n = sample.length / 4, data = Array.from(px), want = centred(sample), shape = parts(sample, 0, n), amp = meta?.amp || 0, rel = meta?.rel || 0, w = amp || rel ? WEIGHT[n] ?? 0 : 0;
  return Array.from({ length: Math.max(0, total - n + 1) }, (_, i) => {
    if (idle.slice(i, i + n).reduce((s, v) => s + v, 0) > n / 4) return -Infinity;
    const part = data.slice(4 * i, 4 * (i + n)), x = centred(part);
    if (x.every(v => Math.abs(v) < 1e-9)) return -Infinity;
    let s = 0.5 * cosine(want, x) + 0.5 * cosine(shape, parts(data, 4 * i, n));
    if (n === 1) { const a = simplex(sample), b = simplex(part); s = s / 2 + 0.5 * (1 - a.reduce((t, v, k) => t + Math.abs(v - b[k]), 0)); }
    if (n <= 300) s -= Math.min(0.1, 25 / n ** 1.5) * clashes(sample, part);
    return s > 0 && w ? s * (1 - w + w * sized(part, data.slice(4 * Math.max(0, i - 14), 4 * i), { amp, rel })) : s;
  });
}

// Lấy từ cao xuống, bỏ đoạn cách một đoạn đã lấy chưa tới nửa mẫu.
export function best(scores, n, keep, floor = 0) {
  const out = [];
  for (const i of scores.keys().toArray().filter(i => scores[i] > floor).sort((a, b) => scores[b] - scores[a] || a - b)) {
    if (out.every(o => Math.abs(o.i - i) >= n / 2)) out.push({ i, score: scores[i] });
    if (out.length === keep) break;
  }
  return out;
}

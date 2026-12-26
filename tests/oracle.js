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

// Điểm của mọi đoạn dài n; đoạn phẳng hoặc có hơn 25% nến không giao dịch là -Infinity. meta: { amp, rel } của mẫu, 0 là không biết.
export function allScores(sample, { px, idle, n: total }, meta) {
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

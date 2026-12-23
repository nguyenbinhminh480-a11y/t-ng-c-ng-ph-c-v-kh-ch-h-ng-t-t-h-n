// Trọng tài: tính đúng theo định nghĩa trong README, chậm và không dùng lại dòng nào của web/js/core/match.js.
const parts = (a, at, n) => Array.from({ length: n }, (_, k) => { const [o, h, l, c] = a.slice(at + 4 * k, at + 4 * k + 4); return [c - o, h - Math.max(o, c), Math.min(o, c) - l]; }).flat();
const cosine = (a, b) => { let x = 0, aa = 0, bb = 0; for (let j = 0; j < a.length; j++) { x += a[j] * b[j]; aa += a[j] ** 2; bb += b[j] ** 2; } return aa > 0 && bb > 0 ? x / Math.sqrt(aa * bb) : 0; };
const centred = a => { const mean = a.reduce((s, v) => s + v, 0) / a.length; return a.map(v => v - mean); };

// Điểm của mọi đoạn dài n; đoạn phẳng hoặc có hơn 25% nến không giao dịch là -Infinity.
export function allScores(sample, { px, idle, n: total }) {
  const n = sample.length / 4, data = Array.from(px), want = centred(sample), shape = parts(sample, 0, n);
  return Array.from({ length: Math.max(0, total - n + 1) }, (_, i) => {
    if (idle.slice(i, i + n).reduce((s, v) => s + v, 0) > n / 4) return -Infinity;
    const x = centred(data.slice(4 * i, 4 * (i + n)));
    return x.every(v => Math.abs(v) < 1e-9) ? -Infinity : 0.5 * cosine(want, x) + 0.5 * cosine(shape, parts(data, 4 * i, n));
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

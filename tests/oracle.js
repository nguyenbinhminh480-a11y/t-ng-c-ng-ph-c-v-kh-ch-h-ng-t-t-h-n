// Trọng tài: tính đúng theo định nghĩa trong README, chậm và không dùng lại dòng nào của web/js/match.js.
const parts = (a, at, n) => Array.from({ length: n }, (_, k) => { const [o, h, l, c] = a.slice(at + 4 * k, at + 4 * k + 4); return [c - o, h - Math.max(o, c), Math.min(o, c) - l]; }).flat();
const cosine = (a, b) => { let x = 0, aa = 0, bb = 0; for (let j = 0; j < a.length; j++) { x += a[j] * b[j]; aa += a[j] ** 2; bb += b[j] ** 2; } return aa > 0 && bb > 0 ? x / Math.sqrt(aa * bb) : 0; };
const centred = a => { const mean = a.reduce((s, v) => s + v, 0) / a.length; return a.map(v => v - mean); };

const SIZE_W = [0, 0.55, 0.35, 0.2, 0.1], CTX = 14;
const simplex = ([o, h, l, c]) => { const r = h - l; return r > 0 ? [(c - o) / r, (h - Math.max(o, c)) / r, (Math.min(o, c) - l) / r] : null; };

// Điểm của mọi đoạn dài n; đoạn phẳng hoặc có hơn 25% nến không giao dịch là -Infinity.
export function allScores(sample, { px, idle, n: total }, meta = null) {
  const n = sample.length / 4, data = Array.from(px), want = centred(sample), shape = parts(sample, 0, n);
  const qGeo = n === 1 ? simplex(sample) : null;
  const amp = meta?.amp > 0 ? meta.amp : 0, rel = meta?.rel > 0 ? meta.rel : 0;
  const wSize = n < SIZE_W.length && (amp > 0 || rel > 0) ? SIZE_W[n] : 0;
  return Array.from({ length: Math.max(0, total - n + 1) }, (_, i) => {
    if (idle.slice(i, i + n).reduce((s, v) => s + v, 0) > n / 4) return -Infinity;
    const seg = data.slice(4 * i, 4 * (i + n)), x = centred(seg);
    if (x.every(v => Math.abs(v) < 1e-9)) return -Infinity;
    const pSim = cosine(want, x), sSim = cosine(shape, parts(data, 4 * i, n));
    let b;
    if (qGeo) {
      const cGeo = simplex(seg);
      if (!cGeo) return -Infinity;
      const diff = (Math.abs(cGeo[0] - qGeo[0]) + Math.abs(cGeo[1] - qGeo[1]) + Math.abs(cGeo[2] - qGeo[2])) / 2;
      b = 0.25 * pSim + 0.25 * sSim + 0.5 * (1 - 2 * diff);
    } else {
      b = 0.5 * pSim + 0.5 * sSim;
    }
    if (!wSize || b <= 0) return b;
    let segR = 0, segM = 0;
    for (let k = 0; k < n; k++) { segR += seg[4 * k + 1] - seg[4 * k + 2]; segM += (seg[4 * k + 1] + seg[4 * k + 2]) / 2; }
    segR /= n; segM /= n;
    if (!(segR > 0)) return b * (1 - wSize);
    let aSim = 1;
    if (amp > 0) { if (!(segM > 0)) return b * (1 - wSize); const ca = segR / segM; aSim = Math.min(ca, amp) / Math.max(ca, amp); }
    let cSim = 1;
    if (rel > 0 && i > 0) {
      const k0 = Math.max(0, i - CTX);
      let ctxR = 0;
      for (let k = k0; k < i; k++) ctxR += data[4 * k + 1] - data[4 * k + 2];
      ctxR /= i - k0;
      if (!(ctxR > 0)) return b * (1 - wSize);
      const cr = segR / ctxR;
      cSim = Math.min(cr, rel) / Math.max(cr, rel);
    }
    const sf = amp > 0 && rel > 0 ? (aSim ** 0.55) * (cSim ** 0.45) : amp > 0 ? aSim : cSim;
    return b * (1 - wSize + wSize * sf);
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

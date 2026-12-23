// So khớp hình dạng nến. Không phụ thuộc trình duyệt, chạy được trong worker và trong node.
//
// Điểm = 0,5 × tương quan chuỗi o/h/l/c (bỏ mức giá, bỏ biên độ)
//      + 0,5 × độ khớp thân / râu trên / râu dưới của từng nến.

export const MIN_LEN = 5, MAX_LEN = 300;
const MAX_IDLE = 0.25;

// px: mảng [o,h,l,c,...] của mẫu, đơn vị nào cũng được (cent hay pixel lật ngược).
export function prepare(px) {
  const m = px.length, n = m / 4;
  if (n < MIN_LEN || n > MAX_LEN) throw new RangeError(`Mẫu cần từ ${MIN_LEN} đến ${MAX_LEN} nến`);
  let mean = 0;
  for (const v of px) mean += v;
  mean /= m;
  let ss = 0;
  const path = new Float64Array(m);
  for (let i = 0; i < m; i++) { path[i] = px[i] - mean; ss += path[i] ** 2; }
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
  return { n, path, shape };
}

// Quét mọi đoạn bắt đầu trong [0, starts). Trả về tối đa keep đoạn, đã gộp các đoạn chồng quá nửa.
export function scan(q, { px, idle, n: total }, starts, keep = 40, floor = 0) {
  const { n, path, shape } = q, m = 4 * n;
  const last = Math.min(starts, total - n + 1);
  const maxIdle = Math.floor(n * MAX_IDLE), apart = Math.ceil(n / 2);
  const top = []; // sắp giảm dần theo điểm
  let cut = floor, best = null, quiet = 0;
  for (let i = 0; i < n - 1 && i < total; i++) quiet += idle[i];

  const push = hit => {
    if (top.length === keep && hit.score <= top[keep - 1].score) return;
    let at = top.length;
    while (at && top[at - 1].score < hit.score) at--;
    top.splice(at, 0, hit);
    if (top.length > keep) top.pop();
    if (top.length === keep) cut = Math.max(floor, top[keep - 1].score);
  };

  for (let i = 0; i < last; i++) {
    quiet += idle[i + n - 1];
    const skip = quiet > maxIdle;
    quiet -= idle[i];
    if (skip) continue;
    const base = 4 * i, x0 = px[base];
    let s = 0, ss = 0, d = 0;
    for (let j = 0; j < m; j++) { const v = px[base + j] - x0; s += v; ss += v * v; d += path[j] * v; }
    const spread = ss - s * s / m;
    if (spread <= 0) continue;
    const corr = d / Math.sqrt(spread);
    if (0.5 * corr + 0.5 <= cut) continue;
    let e = 0, ee = 0;
    for (let j = base, k = 0; k < 3 * n; j += 4, k += 3) {
      const o = px[j], c = px[j + 3], body = c - o;
      const up = px[j + 1] - (body > 0 ? c : o), down = (body > 0 ? o : c) - px[j + 2];
      e += shape[k] * body + shape[k + 1] * up + shape[k + 2] * down;
      ee += body * body + up * up + down * down;
    }
    const score = 0.5 * corr + (ee > 0 ? 0.5 * e / Math.sqrt(ee) : 0); // ee = 0: mọi nến đều phẳng, không có thân hay râu để so
    if (score <= cut) continue;
    if (best && i - best.i < apart) { if (score > best.score) best = { i, score }; continue; }
    if (best) push(best);
    best = { i, score };
  }
  if (best) push(best);
  return top;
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

// Diễn biến sau đoạn khớp: after là các nến kế tiếp, close là giá đóng cuối đoạn.
export function outcome(close, after) {
  if (!after.length) return null;
  let hi = -Infinity, lo = Infinity;
  for (let j = 0; j < after.length; j += 4) { hi = Math.max(hi, after[j + 1]); lo = Math.min(lo, after[j + 2]); }
  const pct = v => (v / close - 1) * 100;
  return { bars: after.length / 4, change: pct(after[after.length - 1]), high: pct(hi), low: pct(lo) };
}

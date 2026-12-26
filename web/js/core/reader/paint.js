// Học xem chính ảnh này vẽ nến thế nào, từ những nến đã nhận ra chắc chắn: thân rộng bao nhiêu cột, râu nằm ở cột nào, màu thật
// của thân và của râu, nến đặc hay chỉ có viền, hàng nào có vạch giá chạy ngang, cột khối lượng phía sau nhạt tới đâu.
// JPEG và phóng to thu nhỏ làm nét mảnh phai và lệch màu, nên màu ghi trong bảng màu của ảnh chưa đủ để đọc râu.
import { dot, len2, median, minus, others } from './color.js';

const unit = x => Math.max(0, Math.min(1, x));
const LOOSE = 0.45, STRICT = 0.3; // độ lệch màu cho phép của râu (tối đa) và của thân

export class Paint {
  constructor({ w, h, d }, { bg, vivid, gray }, { band, cs, grid, pair, drop }) {
    const real = cs.filter(c => c.sure), first = cs[0].slot, last = cs[cs.length - 1].slot, room = Math.round((band.y1 - band.y0) * 0.35) + 4;
    // Nến có thể vươn ra ngoài dải đã thấy (bị che, bị phai) nhưng không lấn sang ô khác của chart.
    const y0 = Math.max(0, band.y0 - room, ...band.others.filter(b => b.y1 < band.y0).map(b => b.y1 + 1));
    const y1 = Math.min(h - 1, band.y1 + room, ...band.others.filter(b => b.y0 > band.y1).map(b => b.y0 - 1));
    Object.assign(this, { w, d, bg, drop, y0, rows: y1 - y0 + 1, first, last, p: grid.p, x0: grid.x0, bw: grid.bw, q: 0.5 - grid.bw / 2, off: 0 });
    this.#width(real, pair);
    this.#colors(real, pair);
    this.#lines();
    // Thứ khác có thể che lên nến: đường màu, chữ và đường ngắm màu xám. Chỉ kể những màu thật sự phân biệt được với chính màu nến đó.
    // JPEG làm râu mảnh xám đi, nên ảnh đã nén thì không dám coi màu xám là thứ khác.
    for (const k of [1, 2]) this.body[k].rivals = this.wick[k].rivals = [...others(vivid, pair), ...this.loose[k] < 0.17 ? gray : []].map(c => minus(c, bg)).filter(q => this.#apart(q, this.body[k], 0.03) && this.#apart(q, this.wick[k], 0.06)).map(u => ({ u, l2: len2(u) }));
    this.#blanks();
    const seen = new Map(real.map(c => [c.slot, c])), [a, b] = [1, 2].map(k => this.#volume(k, seen)), near = (x, list) => list.some(y => Math.abs(x - y) < 0.08);
    const both = [a.filter(x => near(x, b)), b.filter(x => near(x, a))]; this.pale = [[], ...both[0].length ? both : [a.slice(0, 1), b.slice(0, 1)]]; // hai màu luôn được pha loãng như nhau
  }

  left(slot) { return Math.floor(this.x0 + slot * this.p + this.q); } // cột đầu tiên của thân
  // Màu của điểm q (vị trí trong ảnh, chưa nhân 4) trừ đi nền; và bình phương độ khác nền.
  diff(q) { const { d, bg } = this, p = 4 * q; return [d[p] - bg[0], d[p + 1] - bg[1], d[p + 2] - bg[2]]; }
  far(q) { const { d, bg } = this, p = 4 * q; return (d[p] - bg[0]) ** 2 + (d[p + 1] - bg[1]) ** 2 + (d[p + 2] - bg[2]) ** 2; }

  // Mực của một màu tại điểm q: 0 là nền, 1 là đúng màu đó, -1 là thứ khác che lên. this.off là độ lệch màu của lần đo gần nhất.
  ink(q, { u, l2, rivals }, rho2 = STRICT * STRICT) {
    if (!(l2 > 0)) return 0;
    const { d, bg } = this, p = 4 * q, a = d[p] - bg[0], b = d[p + 1] - bg[1], c = d[p + 2] - bg[2], f = a * a + b * b + c * c;
    if (f < l2 * 0.04) return 0;
    const t = (a * u[0] + b * u[1] + c * u[2]) / l2, r = f - t * t * l2; this.off = r / l2;
    if (r > rho2 * l2 || t > 1.4) return -1;
    if (r > l2 * 0.01) for (const { u: z, l2: zl } of rivals) { const s = (a * z[0] + b * z[1] + c * z[2]) / zl; if (s > 0.35 && f - s * s * zl < r * 0.3) return -1; }
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }

  // Màu q có thật sự khác phương với màu x không: phần lệch khỏi x phải đủ lớn.
  #apart(q, { u, l2 }, share) { if (!(l2 > 0)) return true; const t = dot(q, u) / l2; return len2(q.map((x, i) => x - t * u[i])) > l2 * share; }

  // Thân nến thứ s chiếm bw cột kể từ cột floor(x0 + s·p + q). Chọn bw và q sao cho hai cột mép có mực còn hai cột sát bên ngoài thì không;
  // chỉ xét mép nên nến rỗng cũng đo được.
  #width(real, pair) {
    const { w, p, x0, bw } = this, J = Math.ceil(Math.max(p, bw) / 2 + bw * 0.3) + 4, cols = [];
    for (const c of real) {
      if (c.bottom - c.top < 3) continue;
      const u = minus(pair[c.k - 1], this.bg), l2 = len2(u), X = Math.floor(x0 + c.slot * p), step = Math.max(1, Math.floor((c.bottom - c.top) / 24)), col = new Float64Array(2 * J + 1); let n = 0;
      for (let y = c.top + 1; y < c.bottom - 1; y += step, n++) for (let j = Math.max(-J, -X); j <= J && X + j < w; j++) col[j + J] += unit(dot(this.diff(y * w + X + j), u) / l2);
      cols.push({ shift: x0 + c.slot * p - X, col: col.map(v => v / n) });
    }
    if (cols.length < 3) return;
    let most = -Infinity;
    for (let wide = Math.max(1, Math.floor(bw * 0.7)); wide <= Math.min(Math.ceil(bw * 1.3) + 1, Math.max(bw, p * 1.02)); wide++) for (let q = -wide / 2 - 1; q <= -wide / 2 + 2; q += 0.1) {
      let sum = 0;
      for (const { shift, col } of cols) { const a = J + Math.floor(shift + q), b = a + wide - 1; sum += col[a] + col[b] - col[a - 1] - col[b + 1]; }
      if (sum > most + 1e-9) { most = sum; this.bw = wide; this.q = q; }
    }
  }

  #colors(real, pair) {
    const { w, bw, bg, d } = this, mid = Math.floor(bw / 2), reach = Math.max(1, Math.round(bw / 6)) + 1, lo = Math.max(0, mid - reach), hi = Math.min(bw - 1, mid + reach);
    const prof = new Float64Array(bw); // mực của râu trên từng cột trong bề rộng thân
    this.body = []; this.wick = []; this.loose = []; this.hollow = [];
    for (const k of [1, 2]) {
      const base = minus(pair[k - 1], bg), l2 = len2(base), tally = [0, 1, 2].map(() => new Uint32Array(256)), thin = [[], [], []]; let full = 0, inside = 0, blank = 0;
      for (const c of real) {
        const L = this.left(c.slot), R = L + bw - 1;
        if (c.k !== k || L < 0 || R >= w) continue;
        for (let y = c.top + 1; y < c.bottom - 1; y++) for (let x = L; x <= R; x++) {
          const q = y * w + x, f = this.far(q);
          if (x > L + 1 && x < R - 1 && y > c.top + 2 && y < c.bottom - 3) { inside++; if (f < l2 * 0.06) blank++; }
          if (f > l2 * 0.4 && x > L && x < R) { full++; for (let i = 0; i < 3; i++) tally[i][d[4 * q + i]]++; }
        }
        // Râu: vài hàng sát trên và sát dưới thân, nơi hai bên là nền.
        for (const [from, dir] of [[c.top - 2, -1], [c.bottom + 1, 1]]) for (let y = from, t = 0; t < 5 && y >= this.y0 && y < this.y0 + this.rows; y += dir, t++) {
          if (this.far(y * w + L) > l2 * 0.05 || this.far(y * w + R) > l2 * 0.05) break;
          let most = 0, on = 0;
          for (let j = lo; j <= hi; j++) { const f = this.far(y * w + L + j); if (f > most) { most = f; on = y * w + L + j; } }
          if (most < l2 * 0.05) break;
          for (let j = lo; j <= hi; j++) prof[j] += Math.min(1, this.far(y * w + L + j) / most);
          this.diff(on).forEach((x, i) => thin[i].push(x));
        }
      }
      const middle = i => { let v = 0; for (let n = tally[i][0]; n <= full >> 1; n += tally[i][v]) v++; return v - bg[i]; }; // trung vị, đếm thay cho xếp
      const hollow = inside > 20 && blank > inside * 0.5;
      let body = full > 20 && !hollow ? [0, 1, 2].map(middle) : base, wick = thin[0].length > 12 ? thin.map(median) : body;
      if (len2(wick) < len2(body) * 0.1) wick = body;
      const bl = len2(body), wl = len2(wick);
      if (bl > 0 && wl > 0 && dot(body, wick) / Math.sqrt(bl * wl) > 0.9 && wl > bl * 1.3) body = wick;
      const zl = len2(wick), res = zl > 0 ? thin[0].map((_, i) => { const a = [thin[0][i], thin[1][i], thin[2][i]], t = dot(a, wick) / zl; return Math.sqrt(Math.max(0, len2(a) - t * t * zl) / zl); }).sort((a, b) => a - b) : [];
      this.body[k] = { u: body, l2: len2(body) }; this.wick[k] = { u: wick, l2: zl }; this.hollow[k] = hollow;
      this.loose[k] = res.length > 12 ? Math.max(0.16, Math.min(LOOSE, res[Math.floor(res.length * 0.8)] * 1.6)) : LOOSE;
    }
    const most = Math.max(...prof); this.w0 = Math.floor((bw - 1) / 2); this.w1 = Math.ceil((bw - 1) / 2); // cột của râu: như nhau ở mọi nến
    if (most > 0) {
      this.w0 = this.w1 = prof.indexOf(most);
      while (this.w0 > 0 && prof[this.w0 - 1] > most * 0.5) this.w0--;
      while (this.w1 < bw - 1 && prof[this.w1 + 1] > most * 0.5) this.w1++;
    }
  }

  // Hàng có vạch ngang chạy suốt (vạch giá, đường ngắm): khe giữa các nến cũng có mực.
  #lines() {
    const { w, y0, rows } = this, cols = [], least = Math.min(this.body[1].l2, this.body[2].l2) * 0.12; this.line = new Uint8Array(rows);
    for (let s = this.first; s < this.last; s++) { const a = this.left(s) + this.bw, b = this.left(s + 1) - 1, m = (a + b) >> 1; if (b >= a && m > 0 && m < w - 1) cols.push(m); }
    for (let i = 0; i < rows && cols.length > 4; i++) this.line[i] = +(cols.reduce((n, x) => n + (this.far((y0 + i) * w + x) > least), 0) > cols.length * 0.25);
  }

  // gap: từ điểm này sang phải có bao nhiêu điểm liền nhau chỉ là nền. Phần lớn ô nhịp là nền, nên nhờ nó mà bỏ qua được cả hàng.
  #blanks() {
    const { w, y0, rows } = this, least = 0.04 * Math.min(...[1, 2].flatMap(k => [this.body[k].l2, this.wick[k].l2])); this.gap = new Uint16Array(w * rows);
    for (let i = 0; i < rows; i++) for (let x = w - 1, n = 0; x >= 0; x--) this.gap[i * w + x] = n = this.far((y0 + i) * w + x) < least ? n + 1 : 0;
  }

  // Cột khối lượng nằm sau nến là màu nến pha loãng: mức mực hai bên râu tụ ở một giá trị giữa 0 và 1. Trả về mức đó, 0 nếu không có.
  // Chỉ tính những mảng cao từ bốn hàng: mép thân nến bị nhoè cũng nhạt nhưng chỉ dày một, hai hàng.
  #volume(k, seen) {
    const { w, y0, rows, bw, first, last, gap } = this, body = this.body[k], hist = new Float64Array(41); let sum = 0;
    if (bw >= 4) for (let s = first; s <= last; s++) {
      const L = this.left(s), c = seen.get(s); if (L + 1 < 0 || L + bw - 2 >= w) continue;
      for (let i = 0, run = 0, was = 0; i < rows; i++) {
        const q = (y0 + i) * w + L, own = c && y0 + i >= c.top - 1 && y0 + i <= c.bottom, a = own || gap[i * w + L + 1] ? 0 : this.ink(q + 1, body); if (a <= 0.15 || a >= 0.85) { run = 0; continue; }
        const b = this.ink(q + bw - 2, body);
        if (Math.abs(a - b) >= 0.06 || Math.abs(a - this.ink(q + 2, body)) >= 0.06 || (run && Math.abs(a - was) >= 0.06)) { run = 0; continue; }
        was = a; if (++run >= 4) { hist[Math.round((a + b) * 20)]++; sum++; }
      }
    }
    const out = [];
    for (let j = 7; j < 34; j++) if (hist[j] >= hist[j - 1] && hist[j] > hist[j + 1] && hist[j - 1] + hist[j] + hist[j + 1] > Math.max(16, (last - first) * 0.5, sum * 0.15)) out.push(j);
    return out.sort((a, b) => hist[b] - hist[a]).map(j => j / 40);
  }
}

// Học xem chính ảnh này vẽ nến thế nào, từ những nến đã nhận ra chắc chắn: thân rộng bao nhiêu cột, râu nằm ở cột nào, màu thật
// của thân và của râu, nến đặc hay chỉ có viền, hàng nào có vạch giá chạy ngang, cột khối lượng phía sau nhạt tới đâu.
// JPEG và phóng to thu nhỏ làm nét mảnh phai và lệch màu, nên màu ghi trong bảng màu của ảnh chưa đủ để đọc râu.
import { apart, dot, len2, median, minus, others, outlines, whole } from './color.js';

/** @param {number} x */
const unit = x => Math.max(0, Math.min(1, x));
const LOOSE = 0.45, STRICT = 0.3; // độ lệch màu cho phép của râu (tối đa) và của thân
const SEATS = 4096, SEAT = 20; // số ô nhớ của Memo, và 32 trừ số bit của nó

/** Trung vị của nhiều màu, từng kênh một: đếm thay cho xếp. */
class Shades {
  n = 0;
  /** @type {[Uint32Array, Uint32Array, Uint32Array]} */
  #tally = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  /** @param {Uint8ClampedArray} d @param {number} q */
  add(d, q) { this.n++; for (const i of /** @type {const} */ ([0, 1, 2])) { const v = /** @type {number} */ (d[4 * q + i]); this.#tally[i][v] = /** @type {number} */ (this.#tally[i][v]) + 1; } }
  /** @returns {RgbTuple} */
  get middle() {
    /** @param {Uint32Array} t */
    const of = t => { if (!this.n) return 0; let v = 0; for (let n = /** @type {number} */ (t[0]); n <= this.n >> 1 && v < 255;) n += /** @type {number} */ (t[++v]); return v; };
    return [of(this.#tally[0]), of(this.#tally[1]), of(this.#tally[2])];
  }
}

/** Nhớ mực theo màu: cả trăm nghìn điểm được hỏi đi hỏi lại nhưng chỉ mang vài nghìn màu. Mỗi ô giữ một màu, màu mới đẩy màu cũ ra. */
class Memo { key = new Float64Array(SEATS).fill(-1); ink = new Float64Array(SEATS); off = new Float64Array(SEATS); }

export class Paint {
  /** @type {[null, Memo, Memo]} */ #solid = [null, new Memo(), new Memo()];
  /** @type {[null, Memo, Memo]} */ #stem = [null, new Memo(), new Memo()];
  /** @param {ReaderView} v @param {ColorPairsResult} colors @param {ReadingCandidate} reading */
  constructor({ w, h, d }, { bg, vivid, gray }, { band, cs, grid, pair, drop, edges, shared }) {
    const real = cs.filter(c => c.sure), first = (/** @type {GridCandle} */ (cs[0])).slot, last = (/** @type {GridCandle} */ (cs[cs.length - 1])).slot, room = Math.round((band.y1 - band.y0) * 0.35) + 4;
    // Nến có thể vươn ra ngoài dải đã thấy (bị che, bị phai) nhưng không lấn sang ô khác của chart.
    const least = Math.max(0, ...band.others.filter(b => b.y1 < band.y0).map(b => b.y1 + 1)), most = Math.min(h - 1, ...band.others.filter(b => b.y0 > band.y1).map(b => b.y0 - 1));
    const y0 = Math.max(least, band.y0 - room), y1 = Math.min(most, band.y1 + room);
    this.w = w; this.d = d; this.px = whole(d); this.bg = bg; this.drop = drop; this.shared = !!shared; this.y0 = y0; this.rows = y1 - y0 + 1;
    this.first = first; this.last = last; this.p = grid.p; this.x0 = grid.x0; this.bw = grid.bw; this.q = 0.5 - grid.bw / 2; this.off = 0;
    /** @type {[null, InkSpec, InkSpec]} */ this.body = [null, { u: [0, 0, 0], l2: 0 }, { u: [0, 0, 0], l2: 0 }];
    /** @type {[null, InkSpec, InkSpec]} */ this.wick = [null, { u: [0, 0, 0], l2: 0 }, { u: [0, 0, 0], l2: 0 }];
    /** màu viền thân, khi khác màu ruột @param {RgbTuple | null | undefined} c @returns {InkSpec | null} */
    const rim = c => { if (!c) return null; const u = minus(c, bg); return { u, l2: len2(u) }; };
    /** @type {[null, InkSpec | null, InkSpec | null]} */ this.edge = [null, rim(edges?.[0]), rim(edges?.[1])];
    /** @type {[number, number, number]} */ this.loose = [0, LOOSE, LOOSE];
    /** @type {[boolean, boolean, boolean]} */ this.hollow = [false, false, false];
    /** @type {[boolean, boolean, boolean]} */ this.crisp = [false, false, false]; // ảnh không bị nén: râu của màu này chỉ có đúng một màu, đậm hay nhạt
    this.exact = false; // lưới đã khớp tới từng cột, nến không lệch cột nào
    /** @type {Veil | null} */ this.veil = null;
    this.w0 = 0; this.w1 = 0; this.thick = 1; // cột của râu trong thân, và một nét râu thật ra dày mấy cột: vài nến lệch một cột thì w0..w1 rộng hơn nét
    this.line = new Uint8Array(this.rows);
    /** @type {Uint16Array} */ this.gap = new Uint16Array(0);
    this.#width(real, pair);
    this.#colors(real, pair);
    this.#stretch(cs, least, most);
    this.#lines();
    // Thứ khác có thể che lên nến: đường màu, chữ và đường ngắm màu xám. Chỉ kể những màu thật sự phân biệt được với chính màu nến đó.
    // JPEG làm râu mảnh xám đi, nên ảnh đã nén thì không dám coi màu xám là thứ khác.
    for (const k of /** @type {const} */ ([1, 2])) {
      const bk = this.body[k], wk = this.wick[k];
      /** @param {readonly RgbTuple[]} list @param {boolean} dim @returns {RivalInk[]} */
      const rivals = (list, dim) => list.map(c => minus(c, bg)).filter(u => this.#apart(u, bk, 0.03) && this.#apart(u, wk, 0.06)).map(u => ({ u, l2: len2(u), dim }));
      const r = [...rivals(others(vivid, pair), false), ...rivals(this.loose[k] < 0.17 ? gray : [], true)];
      const ek = this.edge[k]; bk.rivals = wk.rivals = r; if (ek) ek.rivals = r.filter(({ u }) => this.#apart(u, ek, 0.03));
    }
    this.#blanks(); this.#snap(); this.veil = this.#cross(h, 0.15) ?? this.#cross(h, 0.05); if (this.veil) this.#sheer(this.veil); // nét đậm trước, không thấy mới tìm nét mờ: chữ và vệt nén cũng mờ như thế
    const seen = new Map(real.map(c => [c.slot, c])), a = this.#volume(1, seen), b = this.#volume(2, seen);
    /** @param {number} x @param {readonly number[]} list */
    const near = (x, list) => list.some(y => Math.abs(x - y) < 0.08);
    /** @type {[number[], number[]]} */
    const both = [a.filter(x => near(x, b)), b.filter(x => near(x, a))];
    /** @type {[number[], number[], number[]]} */
    this.pale = both[0].length ? [[], both[0], both[1]] : [[], a.slice(0, 1), b.slice(0, 1)]; // hai màu luôn được pha loãng như nhau
  }

  /** Nhìn sang ảnh khác, cùng gốc và cùng chiều cao: ảnh chưa cắt trục giá. Điều đã học về cách vẽ nến thì giữ nguyên. Chỉ được hỏi những nến từ ô slot trở đi. @param {ReaderView} v @param {number} slot */
  over({ w, d }, slot) { this.w = w; this.d = d; this.px = whole(d); this.drop = null; this.#blanks(Math.max(0, this.left(slot) - 8)); }
  /** cột đầu tiên của thân @param {number} slot */
  left(slot) { return Math.floor(this.x0 + slot * this.p + this.q); }
  /** Màu của điểm q (vị trí trong ảnh, chưa nhân 4) trừ đi nền; và bình phương độ khác nền. @param {number} q @returns {RgbTuple} */
  diff(q) { const { d, bg } = this, p = 4 * q; return [/** @type {number} */ (d[p]) - bg[0], /** @type {number} */ (d[p + 1]) - bg[1], /** @type {number} */ (d[p + 2]) - bg[2]]; }
  /** @param {number} q @returns {number} */
  far(q) { return apart(this.d, 4 * q, this.bg); }

  /** Mực của một màu tại điểm q: 0 là nền, 1 là đúng màu đó, -1 là thứ khác che lên. this.off là độ lệch màu của lần đo gần nhất.
   * @param {number} q @param {InkSpec} spec @param {number} [rho2] @returns {number} */
  ink(q, { u, l2, rivals = [] }, rho2 = STRICT * STRICT) {
    if (!(l2 > 0)) return 0;
    const { d, bg } = this, p = 4 * q, a = /** @type {number} */ (d[p]) - bg[0], b = /** @type {number} */ (d[p + 1]) - bg[1], c = /** @type {number} */ (d[p + 2]) - bg[2], f = a * a + b * b + c * c;
    if (f < l2 * 0.04) return 0;
    const t = (a * u[0] + b * u[1] + c * u[2]) / l2, r = f - t * t * l2; this.off = r / l2;
    if (r > rho2 * l2 || t > 1.4) return -1;
    if (r > l2 * 0.01) for (const { u: z, l2: zl } of rivals) { const s = (a * z[0] + b * z[1] + c * z[2]) / zl; if (s > 0.35 && f - s * s * zl < r * 0.3) return -1; }
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }

  /** Điểm q có đúng sắc của nến loại k không: sắc của ruột hay của viền, đậm hay nhạt cũng được. @param {number} q @param {1 | 2} k @returns {boolean} */
  own(q, k) {
    const e = this.edge[k]; this.off = 0; this.ink(q, this.body[k]); if (this.off <= 0.02 || !e) return this.off <= 0.02;
    this.off = 0; this.ink(q, e); return this.off <= 0.02;
  }

  /** Như blend(q, k), nhớ theo màu. @param {number} q @param {1 | 2} k @returns {number} */
  solid(q, k) { return this.#recall(this.#solid[k], q, k, false); }
  /** Mực của râu nến loại k, nhớ theo màu. @param {number} q @param {1 | 2} k @returns {number} */
  stem(q, k) { return this.#recall(this.#stem[k], q, k, true); }
  /** @param {Memo} memo @param {number} q @param {1 | 2} k @param {boolean} wick @returns {number} */
  #recall({ key, ink, off }, q, k, wick) {
    const c = /** @type {number} */ (this.px[q]), s = Math.imul(c, 0x9e3779b1) >>> SEAT;
    if (key[s] !== c) { const was = this.off; this.off = Number.NaN; ink[s] = wick ? this.ink(q, this.wick[k], this.loose[k] ** 2) : this.blend(q, k); off[s] = this.off; key[s] = c; this.off = was; }
    const o = /** @type {number} */ (off[s]);
    if (!Number.isNaN(o)) this.off = o;
    return /** @type {number} */ (ink[s]);
  }

  /** Mực của thân nến loại k: màu ruột, màu viền, hoặc màu pha giữa hai màu đó ở chỗ viền giáp ruột. @param {number} q @param {1 | 2} k @returns {number} */
  blend(q, k) {
    const { u, l2 } = this.body[k], e = this.edge[k], a = this.ink(q, this.body[k]); if (!e || a === 1) return a;
    const b = Math.max(a, this.ink(q, e)); if (b === 1) return b;
    const { d, bg } = this, p = 4 * q, x = u[0] - e.u[0], y = u[1] - e.u[1], z = u[2] - e.u[2];
    const r = /** @type {number} */ (d[p]) - bg[0] - e.u[0], g = /** @type {number} */ (d[p + 1]) - bg[1] - e.u[1], v = /** @type {number} */ (d[p + 2]) - bg[2] - e.u[2], s = unit((r * x + g * y + v * z) / (x * x + y * y + z * z || 1));
    if ((r - s * x) ** 2 + (g - s * y) ** 2 + (v - s * z) ** 2 > Math.min(l2, e.l2) * 0.02) return b;
    this.off = 0; return 1;
  }

  /** Màu q có thật sự khác phương với màu x không: phần lệch khỏi x phải đủ lớn. @param {RgbTuple} q @param {InkSpec} spec @param {number} share */
  #apart(q, { u, l2 }, share) { if (!(l2 > 0)) return true; const t = dot(q, u) / l2; return len2([q[0] - t * u[0], q[1] - t * u[1], q[2] - t * u[2]]) > l2 * share; }

  /** Thân nến thứ s chiếm bw cột kể từ cột floor(x0 + s·p + q). Chọn bw và q sao cho hai cột mép có mực còn hai cột sát bên ngoài thì không, nên nến rỗng cũng đo được.
   * Dò rộng ra hai bên, vì nhịp có khi tìm ra từ râu hay từ chữ đứng cạnh nến, tâm lệch hẳn tâm thân.
   * @param {readonly GridCandle[]} real @param {ColorPair} pair */
  #width(real, pair) {
    const { w, p, x0, bw } = this, J = Math.ceil(Math.max(p, bw) * 0.82) + 4;
    /** @type {Array<{ shift: number, col: Float64Array }>} */
    const cols = [];
    for (const c of real) {
      if (c.bottom - c.top < 3) continue;
      const u = minus(/** @type {RgbTuple} */ (pair[c.k - 1]), this.bg), l2 = len2(u), e = this.edge[c.k], X = Math.floor(x0 + c.slot * p), step = Math.max(1, Math.floor((c.bottom - c.top) / 24)), col = new Float64Array(2 * J + 1); let n = 0;
      for (let y = c.top + 1; y < c.bottom - 1; y += step, n++) for (let j = Math.max(-J, -X); j <= J && X + j < w; j++) {
        const q = this.diff(y * w + X + j);
        col[j + J] = /** @type {number} */ (col[j + J]) + Math.max(l2 ? unit(dot(q, u) / l2) : 0, e?.l2 ? unit(dot(q, e.u) / e.l2) : 0);
      }
      cols.push({ shift: x0 + c.slot * p - X, col: col.map(v => v / n) });
    }
    if (cols.length < 3) return;
    let most = -Infinity;
    for (let wide = Math.max(1, Math.floor(bw * 0.7)); wide <= Math.min(Math.max(Math.ceil(bw * 1.3) + 1, p * 0.9), Math.max(bw, p * 1.02)); wide++) for (let i = -Math.round(3 * p); i <= 3 * p + 10; i++) {
      const q = i / 10 - 1 - wide / 2; let sum = 0;
      for (const { shift, col } of cols) {
        const a = J + Math.floor(shift + q), b = a + wide - 1;
        sum += /** @type {number} */ (col[a]) + /** @type {number} */ (col[b]) - /** @type {number} */ (col[a - 1]) - /** @type {number} */ (col[b + 1]);
      }
      if (sum > most + 1e-9) { most = sum; this.bw = wide; this.q = q; }
    }
  }

  /** @param {readonly GridCandle[]} real @param {ColorPair} pair */
  #colors(real, pair) {
    const { w, bw, bg, d } = this, mid = Math.floor(bw / 2), reach = Math.max(1, Math.round(bw / 6)) + 1, lo = Math.max(0, mid - reach), hi = Math.min(bw - 1, mid + reach);
    /** @type {number[]} */
    const across = []; // từng hàng râu dày mấy cột
    const prof = new Float64Array(bw); // mực của râu trên từng cột trong bề rộng thân
    for (const k of /** @type {const} */ ([1, 2])) {
      const base = minus(/** @type {RgbTuple} */ (pair[k - 1]), bg), l2 = len2(base);
      const core = new Shades(), side = new Shades(); // màu ruột, và màu hai cột mép thân
      /** @type {[number[], number[], number[]]} */
      const thin = [[], [], []];
      let inside = 0, blank = 0;
      for (const c of real) {
        const L = this.left(c.slot), R = L + bw - 1;
        if (c.k !== k || L < 0 || R >= w) continue;
        for (let y = c.top + 1; y < c.bottom - 1; y++) for (let x = L; x <= R; x++) {
          const q = y * w + x, f = this.far(q);
          if (x > L + 1 && x < R - 1 && y > c.top + 2 && y < c.bottom - 3) { inside++; if (f < l2 * 0.06) blank++; }
          if (x === L || x === R) side.add(d, q); else if (f > l2 * 0.4) core.add(d, q);
        }
        // Râu: vài hàng sát trên và sát dưới thân, nơi hai bên là nền. Thân có viền khác màu thì đi qua hết viền đã.
        for (const [from, dir] of /** @type {const} */ ([[c.top - 2, -1], [c.bottom + 1, 1]])) for (let y = from, t = 0, rim = Math.ceil(bw / 5); t < 5 && y >= this.y0 && y < this.y0 + this.rows; y += dir, t++) {
          if (this.far(y * w + L) > l2 * 0.05 || this.far(y * w + R) > l2 * 0.05) { if (t || --rim < 0) break; t--; continue; }
          let most = 0, on = 0;
          for (let j = lo; j <= hi; j++) { const f = this.far(y * w + L + j); if (f > most) { most = f; on = y * w + L + j; } }
          if (most < l2 * 0.05) break;
          let wide = 0;
          for (let j = lo; j <= hi; j++) { const f = this.far(y * w + L + j) / most; prof[j] = /** @type {number} */ (prof[j]) + Math.min(1, f); if (f > 0.25) wide++; }
          across.push(wide);
          const diffOn = this.diff(on);
          thin[0].push(diffOn[0]); thin[1].push(diffOn[1]); thin[2].push(diffOn[2]);
        }
      }
      const hollow = inside > 20 && blank > inside * 0.5, solid = core.n > 20 && !hollow;
      let body = solid ? minus(core.middle, bg) : base;
      if (solid && !this.shared && bw >= 4 && side.n > 20 && outlines(side.middle, core.middle, bg)) { const u = minus(side.middle, bg); this.edge[k] = { u, l2: len2(u) }; }
      /** @type {RgbTuple} */
      let wick = thin[0].length > 4 ? [median(thin[0]), median(thin[1]), median(thin[2])] : body; // có đủ một bên râu là học được: ít nến mà lấy tạm màu ruột thì sai ở chart râu khác màu ruột
      if (len2(wick) < len2(body) * 0.1) wick = body;
      const bl = len2(body), wl = len2(wick);
      if (!this.edge[k] && bl > 0 && wl > 0 && dot(body, wick) / Math.sqrt(bl * wl) > 0.9 && wl > bl * 1.3) body = wick;
      const zl = len2(wick), res = zl > 0 ? thin[0].map((_, i) => {
        /** @type {RgbTuple} */
        const a = [/** @type {number} */ (thin[0][i]), /** @type {number} */ (thin[1][i]), /** @type {number} */ (thin[2][i])];
        const t = dot(a, wick) / zl; return Math.sqrt(Math.max(0, len2(a) - t * t * zl) / zl);
      }).sort((a, b) => a - b) : [];
      this.body[k] = { u: body, l2: len2(body) }; this.wick[k] = { u: wick, l2: zl }; this.hollow[k] = hollow;
      const most8 = res.length > 12 ? /** @type {number} */ (res[Math.floor(res.length * 0.8)]) : 1; // tám phần mười điểm râu lệch màu không quá mức này
      this.loose[k] = Math.max(0.16, Math.min(LOOSE, most8 * 1.6)); this.crisp[k] = most8 < 0.02;
    }
    if (across.length) this.thick = median(across);
    const most = Math.max(...prof); this.w0 = Math.floor((bw - 1) / 2); this.w1 = Math.ceil((bw - 1) / 2); // cột của râu: như nhau ở mọi nến
    if (most > 0) {
      this.w0 = this.w1 = prof.indexOf(most);
      while (this.w0 > 0 && /** @type {number} */ (prof[this.w0 - 1]) > most * 0.5) this.w0--;
      while (this.w1 < bw - 1 && /** @type {number} */ (prof[this.w1 + 1]) > most * 0.5) this.w1++;
    }
  }

  /** Râu khác màu thân, như râu xám hay râu bị JPEG làm xám đi, không nằm trong dải đã thấy. Tới mép vùng đang xét mà cột râu của nến nào còn mực thì nới vùng tới chỗ hết mực.
   * @param {readonly GridCandle[]} cs @param {number} least @param {number} most */
  #stretch(cs, least, most) {
    const { w, bw, w0, w1, y0 } = this, y1 = y0 + this.rows - 1, ink = 0.25 * Math.min(this.wick[1].l2, this.wick[2].l2); let a = y0, b = y1;
    /** @param {number} q */
    const on = q => { for (let j = w0; j <= w1; j++) if (this.far(q + j) > ink) return true; return false; };
    for (const { slot } of cs) {
      const L = this.left(slot); if (L < 0 || L + bw > w) continue;
      let y = y0; while (y > least && on(y * w + L)) y--; a = Math.min(a, y);
      y = y1; while (y < most && on(y * w + L)) y++; b = Math.max(b, y);
    }
    this.y0 = a; this.rows = b - a + 1;
  }

  // Hàng có vạch ngang chạy suốt (vạch giá, đường ngắm): khe giữa các nến cũng có mực. Mép thân nhoè và cột khối lượng rộng hơn thân cũng để lại mực trong khe,
  // nhưng là màu nến pha nhạt và chạy dọc rất dài, còn vạch ngang chỉ dày vài hàng.
  #lines() {
    const { w, y0, rows } = this, least = Math.min(this.body[1].l2, this.body[2].l2) * 0.12, most = 2 * this.thick + 3, hits = new Uint16Array(rows); let gaps = 0;
    for (let s = this.first; s < this.last; s++) {
      const a = this.left(s) + this.bw, b = this.left(s + 1) - 1, m = (a + b) >> 1; if (b < a || m <= 0 || m >= w - 1) continue;
      gaps++;
      for (let i = 0, pale = 0; i < rows; i++) { // pale: vệt mực nhạt tính tới hàng này đã dài mấy hàng
        const q = (y0 + i) * w + m; if (this.far(q) <= least) { pale = 0; continue; }
        const t = Math.max(this.blend(q, 1), this.blend(q, 2)); pale = t > 0 && t <= 0.9 ? pale + 1 : 0; // chưa biết những màu khác trong ảnh nên chưa được hỏi qua solid
        if (pale <= most) hits[i] = /** @type {number} */ (hits[i]) + 1;
        if (pale === most + 1) for (let y = i - most; y < i; y++) hits[y] = /** @type {number} */ (hits[y]) - 1;
      }
    }
    this.line = Uint8Array.from(hits, n => gaps > 4 && n > gaps * 0.25 ? 1 : 0);
  }

  /** gap: từ điểm này sang phải có bao nhiêu điểm liền nhau chỉ là nền. Phần lớn ô nhịp là nền, nên nhờ nó mà bỏ qua được cả hàng. @param {number} [from] cột đầu tiên cần biết */
  #blanks(from = 0) {
    const { w, y0, rows, px } = this, least = 0.04 * Math.min(this.body[1].l2, this.wick[1].l2, this.body[2].l2, this.wick[2].l2), gap = this.gap = new Uint16Array(w * rows);
    for (let i = 0, last = -1, blank = false; i < rows; i++) for (let x = w - 1, n = 0; x >= from; x--) {
      const q = (y0 + i) * w + x, c = /** @type {number} */ (px[q]); if (c !== last) { last = c; blank = this.far(q) < least; }
      gap[i * w + x] = n = blank ? n + 1 : 0;
    }
  }

  /** Nến chạm nhau thì mực của nến bên cạnh kéo lệch chỗ đứng của từng nến. Nhưng râu nào đứng riêng cũng cho biết đúng cột của nó, mà chart làm tròn mọi cột từ một nhịp đều:
   * dời hai đầu lưới tới một điểm ảnh, tìm chỗ khớp nhiều râu nhất. Khớp gần hết thì từ đó cứ tin lưới. */
  #snap() {
    const { w, rows, gap, w0, w1, bw, first, last, p, x0, q } = this, n = last - first, votes = new Float64Array(w); if (p - bw >= 1 || n < 8) return;
    for (let i = 0; i < rows; i++) for (let x = 1, from = -1; x < w; x++) { // râu đứng riêng: vệt mực rộng đúng một nét, bắt đầu ở cột from
      if (gap[i * w + x]) { if (from >= 0 && x - from === w1 - w0 + 1) votes[from] = Math.min(8, /** @type {number} */ (votes[from]) + 1); from = -1; } else if (from < 0 && gap[i * w + x - 1]) from = x;
    }
    const all = votes.reduce((a, b) => a + b, 0), a0 = x0 + first * p, b0 = x0 + last * p; let top = 0, A = 0, B = 0, ties = 0; // nhiều chỗ khớp như nhau thì lấy trung bình
    for (let a = -1; a <= 1; a += 0.025) for (let b = -1; b <= 1; b += 0.025) {
      const step = (b0 + b - a0 - a) / n; let sum = 0;
      for (let s = 0; s <= n; s++) sum += votes[Math.floor(a0 + a + s * step + q) + w0] ?? 0;
      if (sum > top) { top = sum; A = B = ties = 0; }
      if (sum === top) { A += a; B += b; ties++; }
    }
    if (!all || top < 0.9 * all) return;
    this.p = (b0 + B / ties - a0 - A / ties) / n; this.x0 = a0 + A / ties - first * this.p; this.exact = true;
  }

  /** Vạch con trỏ dọc đi đúng giữa một nến: những nét đứt dài bằng nhau, cách đều nhau. @param {number} h ảnh cao mấy hàng @param {number} dark nét đậm ít nhất bằng chừng này phần màu nến @returns {Veil | null} */
  #cross(h, dark) {
    const { w, y0, rows, w0, p, x0 } = this, least = dark * Math.min(this.body[1].l2, this.wick[1].l2, this.body[2].l2, this.wick[2].l2), blur = this.crisp[1] ? 0 : 0.6;
    /** @type {Veil | null} */ let veil = null;
    for (let slot = Math.ceil(-x0 / p), most = 3; slot * p + x0 < w; slot++) {
      const x = this.left(slot) + w0; if (x < 0 || x >= w) continue;
      let from = -1, was = 0, long = 0, step = 0, n = 0, one = 0; // nét này bắt đầu ở hàng from; nét trước ở hàng was, dài long hàng, cách nét trước nữa step hàng; đã có n nét đều nhau kể từ hàng one
      for (let y = 0; y <= h; y++) {
        if (y < h && this.far(y * w + x) >= least) { if (from < 0) from = y; continue; }
        if (from < 0) continue;
        const size = y - from, far = from - was;
        if (Math.abs(size - long) < 2 && Math.abs(far - step) < 2 && size > 1 && far > size + 1 && far < size * 4) n++; else { n = 0; one = was; }
        if (n > most) {
          most = n; const each = (from - one) / (n + 1), on = new Uint8Array(rows);
          for (let i = 0; i < rows; i++) { const t = (i + y0 - one + 0.5 + blur) / each; on[i] = +((t - Math.floor(t)) * each < size + 2 * blur); }
          veil = { slot, on, ink: new Float64Array(rows).fill(0.5) };
        }
        was = from; long = size; step = far; from = -1;
      }
    }
    return veil;
  }

  /** Nét đứt che kín thì không biết dưới đó có râu không. Nhưng ở ảnh bị thu phóng, bị nén thì nét đè lên râu khác màu nét đè lên nền: học hai màu ấy ở những nét mà khe ngay trên
   * và khe ngay dưới cùng là râu, hay cùng là nền. Hai nhóm tách hẳn nhau thì biết được từng hàng. @param {Veil} veil */
  #sheer({ slot, on, ink }) {
    const { w, d, y0, rows, w0, w1, gap, bg } = this, x = this.left(slot) + ((w0 + w1) >> 1), side = w1 - w0 + 2; if (x < side || x + side >= w) return;
    /** @param {number} i */
    const at = i => (y0 + i) * w + x;
    /** khe ở hàng i là râu (0), là nền (1) hay thứ khác (-1) @param {number} i */
    const what = i => gap[i * w + x] ? 1 : Math.max(this.stem(at(i), 1), this.stem(at(i), 2)) > 0.7 && (gap[i * w + x - side] || gap[i * w + x + side]) ? 0 : -1;
    /** @type {[number[], number[]]} */ const seen = [[], []]; // những điểm ở giữa nét đứt đè lên râu, đè lên nền
    for (let a = 0, before = 0; a < rows; a++) { // nét đứt từ hàng a tới trước hàng b, khe trên bắt đầu ở hàng before, khe dưới hết ở hàng after
      if (!on[a]) continue;
      let b = a; while (on[b]) b++;
      let after = b; while (after < rows && !on[after]) after++;
      const kind = before && after < rows ? what((before + a - 1) >> 1) : -1;
      if (kind !== -1 && kind === what((b + after - 1) >> 1)) for (let i = a + 2; i < b - 2; i++) seen[kind].push(at(i));
      before = b; a = b;
    }
    const [over, bare] = seen; if (Math.min(over.length, bare.length) < 4) return;
    /** @param {readonly number[]} list */
    const tint = list => { const s = new Shades(); for (const q of list) s.add(d, q); return minus(s.middle, bg); };
    const from = tint(bare), u = minus(tint(over), from), l2 = len2(u);
    /** @param {number} q */
    const share = q => dot(minus(this.diff(q), from), u) / l2;
    if (l2 < 20 ** 2 || over.filter(q => share(q) < 0.7).length > over.length * 0.1 || bare.filter(q => share(q) > 0.3).length > bare.length * 0.1) return;
    for (let i = 0; i < rows; i++) ink[i] = unit(share(at(i)));
  }

  /** Cột khối lượng nằm sau nến là màu nến pha loãng: mức mực hai bên râu tụ ở một giá trị giữa 0 và 1. Trả về mức đó, 0 nếu không có.
   * Chỉ tính những mảng cao từ bốn hàng: mép thân nến bị nhoè cũng nhạt nhưng chỉ dày một, hai hàng.
   * @param {1 | 2} k @param {Map<number, GridCandle>} seen @returns {number[]} */
  #volume(k, seen) {
    const { w, y0, rows, bw, first, last, gap } = this, body = this.body[k], hist = new Float64Array(41); let sum = 0;
    if (bw >= 3) for (let s = first; s <= last; s++) {
      const L = this.left(s), c = seen.get(s); if (L + 1 < 0 || L + Math.max(2, bw - 2) >= w) continue;
      for (let i = 0, run = 0, was = 0; i < rows; i++) {
        const q = (y0 + i) * w + L, own = c && y0 + i >= c.top - 1 && y0 + i <= c.bottom, a = own || gap[i * w + L + 1] ? 0 : this.ink(q + 1, body); if (a <= 0.15 || a >= 0.85) { run = 0; continue; }
        const b = this.ink(q + bw - 2, body);
        if (Math.abs(a - b) >= 0.06 || Math.abs(a - this.ink(q + 2, body)) >= 0.06 || (run && Math.abs(a - was) >= 0.06)) { run = 0; continue; }
        was = a; if (++run >= 4) { const bin = Math.round((a + b) * 20); hist[bin] = /** @type {number} */ (hist[bin]) + 1; sum++; }
      }
    }
    /** @type {number[]} */
    const out = [];
    for (let j = 7; j < 34; j++) {
      const hj = /** @type {number} */ (hist[j]), prev = /** @type {number} */ (hist[j - 1]), next = /** @type {number} */ (hist[j + 1]);
      if (hj >= prev && hj > next && prev + hj + next > Math.max(16, (last - first) * 0.5, sum * 0.15)) out.push(j);
    }
    return out.sort((a, b) => /** @type {number} */ (hist[b]) - /** @type {number} */ (hist[a])).map(j => j / 40);
  }
}

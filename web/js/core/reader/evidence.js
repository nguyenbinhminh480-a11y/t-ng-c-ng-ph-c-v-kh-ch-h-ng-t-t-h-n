// Bằng chứng của một ô nhịp. Mỗi hàng cho điểm cho ba khả năng: ngoài nến, râu, thân. Điểm ảnh của thứ khác (đường MA, chữ, vạch giá)
// không cho điểm bên nào. Nến là cách chia "ngoài, râu, thân, râu, ngoài" có tổng điểm cao nhất.
/** @typedef {ReturnType<Evidence['peak']>} PeakCandle */
/** @typedef {{ out: Float64Array, wick: Float64Array, body: Float64Array, up: Float64Array, down: Float64Array, high: Int32Array, low: Int32Array }} ChannelEvidence */
/** @typedef {{
 *   w: number, y0: number, rows: number, bw: number, w0: number, w1: number, p: number,
 *   first: number, last: number, drop: Int32Array | null, off: number,
 *   body: [null, { u: RgbTuple, l2: number, rivals?: Array<{ u: RgbTuple, l2: number }> }, { u: RgbTuple, l2: number, rivals?: Array<{ u: RgbTuple, l2: number }> }],
 *   wick: [null, { u: RgbTuple, l2: number, rivals?: Array<{ u: RgbTuple, l2: number }> }, { u: RgbTuple, l2: number, rivals?: Array<{ u: RgbTuple, l2: number }> }],
 *   loose: [number, number, number], hollow: [boolean, boolean, boolean], pale: [number[], number[], number[]],
 *   line: Uint8Array, gap: Uint16Array,
 *   left(slot: number): number,
 *   ink(q: number, spec: { u: RgbTuple, l2: number, rivals?: Array<{ u: RgbTuple, l2: number }> }, rho2?: number): number,
 * }} PaintLike */

const BODY = 1.4; // hai bên râu có mực hay không nói rõ hơn chính cột râu
export const IDLE = 0.03; // hoà nhau thì coi là ngoài nến, không phải râu
/** mức mực 0..1 thành điểm -1..1 @param {number} x */
const sure = x => Math.max(-1, Math.min(1, (x - 0.5) * 3));

export class Evidence {
  /** @param {PaintLike} paint */
  constructor(paint) {
    const n = paint.rows + 1;
    /** @returns {ChannelEvidence} */
    const make = () => ({ out: new Float64Array(n), wick: new Float64Array(n), body: new Float64Array(n), up: new Float64Array(n), down: new Float64Array(n), high: new Int32Array(n), low: new Int32Array(n) });
    this.paint = paint; this.hollow = paint.hollow;
    // Theo từng màu. out, wick, body: tổng điểm cộng dồn tới từng hàng. up[b], high[b]: râu trên tốt nhất và đầu râu nếu thân bắt đầu ở hàng b.
    // down[c], low[c]: râu dưới tốt nhất và đầu râu nếu thân hết trước hàng c. Mỗi lần weigh() ghi đè lên lần trước.
    /** @type {[null, ChannelEvidence, ChannelEvidence]} */
    this.k = [null, make(), make()];
  }

  /** Nến được làm tròn theo điểm ảnh nên có thể lệch một, hai cột so với nhịp đều: chọn chỗ mực nằm trong nhiều nhất, tràn ra ngoài ít nhất.
   * @param {number} slot @param {number} high @param {number} low @returns {number} */
  align(slot, high, low) {
    const { w, y0, rows, bw, body, pale, line, gap, p } = this.paint, L = this.paint.left(slot), r = Math.max(1, Math.min(2, Math.round(p * 0.12)));
    const from = Math.max(0, high - y0), to = Math.min(rows, low - y0 + 1), least = Math.max(0, ...pale[1], ...pale[2]) + 0.15;
    /** @type {number[]} */
    const sum = [];
    for (let x = L - r - 1; x <= L + bw + r; x++) {
      let t = 0;
      if (x >= 0 && x < w) for (let i = from; i < to; i++) if (!line[i] && !gap[i * w + x]) { const q = (y0 + i) * w + x, a = Math.max(this.paint.ink(q, body[1]), this.paint.ink(q, body[2])); if (a > least) t += a; }
      sum.push(t);
    }
    let pick = L, top = -Infinity;
    for (const shift of [0, -1, 1, -2, 2]) {
      if (Math.abs(shift) > r) break;
      const at = r + 1 + shift, t = sum.slice(at, at + bw).reduce((a, b) => a + b, 0) - (/** @type {number} */ (sum[at - 1]) + /** @type {number} */ (sum[at + bw]));
      if (t > top + 0.5) { top = t; pick = L + shift; }
    }
    return pick;
  }

  /** @param {number} slot @param {number} L @returns {[null, ChannelEvidence, ChannelEvidence]} */
  weigh(slot, L) { for (const k of /** @type {const} */ ([1, 2])) this.#weigh(k, slot, L); return this.k; }

  /** @param {1 | 2} k @param {number} slot @param {number} L */
  #weigh(k, slot, L) {
    const { paint } = this, { out, wick, body, up, down, high, low } = this.k[k], { w, y0, rows, bw, w0, w1, gap, line } = paint, hollow = this.hollow[k];
    const main = paint.body[k], thin = paint.wick[k], loose = paint.loose[k] ** 2, pale = paint.pale[k], floor = this.#floor(slot), inside = L >= 0 && L + bw <= w;
    const slack = bw > 6 ? 1 : 0;
    /** @param {number} j */
    const side = j => (j < w0 || j > w1) && (hollow ? j <= 1 || j >= bw - 2 : j < w0 - slack || j > w1 + slack);
    /** @type {number[]} */ const sides = [];
    /** @type {number[]} */ const spine = []; // cột nói về thân, và cột của râu
    for (let j = 0; j < bw; j++) if (L + j >= 0 && L + j < w) { if (side(j)) sides.push(L + j); else if (j >= w0 && j <= w1) spine.push(L + j); }
    const all = sides.length, bare = hollow || all ? -1 : 0;
    /** mực của viền trái hay viền phải nến rỗng, NaN khi bị che @param {number} a @param {number} b @param {number} at */
    const edge = (a, b, at) => {
      let m = -1, dark = false;
      for (let x = L + a; x <= L + b; x++) if (x >= 0 && x < w) { const t = paint.ink(at + x, main); if (t < 0) dark = true; else if (t > m) m = t; }
      return m < 0 || (dark && m < 0.5) ? NaN : m;
    };
    let po = 0, pw = 0, pb = 0;
    for (let i = 0; i < rows; i++) {
      let W = -1, B = bare; // hàng chỉ có nền: chắc chắn ở ngoài nến
      if (!inside || /** @type {number} */ (gap[i * w + L]) < bw) {
        const at = (y0 + i) * w; let ink = -1, clean = false, dark = false, sum = 0, n = 0;
        for (const x of spine) {
          const a = paint.ink(at + x, main), off = paint.off, b = paint.ink(at + x, thin, loose), t = Math.max(a, b);
          if (t < 0) dark = true; else if (t > ink) { ink = t; clean = (a >= b ? off : paint.off) < 0.02; }
        }
        for (const x of sides) { const t = paint.ink(at + x, main); if (t >= 0) { n++; sum += t; } }
        W = ink < 0 || (dark && ink < 0.5) ? 0 : sure(ink);
        const mean = hollow ? Math.min(edge(0, 1, at), edge(bw - 2, bw - 1, at)) : sum / n, share = hollow ? 1 : n / all; // nến rỗng: viền trái và viền phải cùng phải có mực
        if (Number.isNaN(mean)) B = 0;
        else if (pale.some(p => Math.abs(mean - p) < 0.13)) { B = -share; if (ink >= 0) W = sure((ink - mean) / (1 - mean)); } // cột khối lượng phía sau
        else B = sure(mean) * share;
        if (W > 0 && !clean && all && all - n >= all * 0.3) W = 0; // một đường khác cắt ngang hàng này: không chắc điểm giữa là râu
        if (i >= floor && B > 0) { W = 0; B = -1; } // cột khối lượng đặc màu
        if (line[i]) { if (W > 0) W = 0; if (B > 0) B = 0; }
      }
      const b = BODY * B; po += -W - b; pw += W - b - IDLE; pb += hollow ? b + Math.abs(B) : W + b;
      out[i + 1] = po; wick[i + 1] = pw; body[i + 1] = pb;
    }
    for (let b = 0, top = -Infinity, at = 0; b <= rows; b++) { const ob = /** @type {number} */ (out[b]), wb = /** @type {number} */ (wick[b]), t = ob - wb; if (t > top) { top = t; at = b; } up[b] = wb + top - /** @type {number} */ (body[b]); high[b] = at; }
    for (let c = rows, top = -Infinity, at = rows; c >= 0; c--) { const oc = /** @type {number} */ (out[c]), wc = /** @type {number} */ (wick[c]), t = wc - oc; if (t > top) { top = t; at = c; } down[c] = top - wc + /** @type {number} */ (body[c]); low[c] = at; }
  }

  /** Cột khối lượng đặc màu ở ô riêng bên dưới không bao giờ là thân nến: từ hàng này trở xuống thì bỏ. @param {number} slot */
  #floor(slot) {
    const { drop, w, bw, y0, rows } = this.paint; if (!drop) return rows;
    const x = Math.min(w - 1, Math.max(0, this.paint.left(slot) + (bw >> 1)));
    return Math.min(/** @type {number} */ (drop[x]), /** @type {number} */ (drop[Math.max(0, x - 1)]), /** @type {number} */ (drop[Math.min(w - 1, x + 1)])) - y0;
  }

  /** Nến hợp lý nhất của màu k trong ô vừa cân: t là điểm, thân ở các hàng [b, c), đầu râu ở a và d.
   * @param {1 | 2} k @returns {{ t: number, k: 1 | 2, b: number, c: number, a: number, d: number }} */
  peak(k) {
    const { up, down, high, low } = this.k[k], { rows } = this.paint; let most = -Infinity, arg = 0;
    /** @type {{ t: number, k: 1 | 2, b: number, c: number, a: number, d: number }} */
    let pick = { t: -Infinity, k, b: 0, c: 0, a: 0, d: 0 };
    for (let b = rows - 1; b >= 0; b--) {
      const db1 = /** @type {number} */ (down[b + 1]);
      if (db1 > most) { most = db1; arg = b + 1; }
      const score = /** @type {number} */ (up[b]) + most;
      if (score > pick.t) pick = { t: score, k, b, c: arg, a: /** @type {number} */ (high[b]), d: /** @type {number} */ (low[arg]) };
    }
    return pick;
  }
  strongest() { const a = this.peak(1), b = this.peak(2); return a.t >= b.t ? a : b; }
}

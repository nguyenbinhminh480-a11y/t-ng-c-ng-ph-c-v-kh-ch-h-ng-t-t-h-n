// Bằng chứng của một ô nhịp. Mỗi hàng cho điểm cho ba khả năng: ngoài nến, râu, thân. Điểm ảnh của thứ khác (đường MA, chữ, vạch giá)
// không cho điểm bên nào. Nến là cách chia "ngoài, râu, thân, râu, ngoài" có tổng điểm cao nhất.
import { median } from './color.js';

/** @typedef {ReturnType<Evidence['peak']>} PeakCandle */
/** @typedef {{ out: Float64Array, wick: Float64Array, body: Float64Array, up: Float64Array, down: Float64Array, slimUp: Float64Array, slimDown: Float64Array, high: Int32Array, low: Int32Array }} ChannelEvidence */
/** @typedef {import('./paint.js').Paint} Paint */

const BODY = 1.4; // hai bên râu có mực hay không nói rõ hơn chính cột râu
export const IDLE = 0.03; // hoà nhau thì coi là ngoài nến, không phải râu
const ROWS = 3; // ít hàng hơn thế thì không đủ để nói râu lệch
const VOID = 30; // nến không đứt quãng: gặp hàng trống là hết nến, thứ ở bên kia là mũi tên hay chữ. Nét vẽ càng dày thì hàng trống càng nặng ký
/** mức mực 0..1 thành điểm -1..1 @param {number} x */
const sure = x => Math.max(-1, Math.min(1, (x - 0.5) * 3));

/** Từ điểm cộng dồn ra râu trên và râu dưới tốt nhất cho mọi chỗ thân có thể bắt đầu hay kết thúc. @param {ChannelEvidence} e @param {number} rows */
function reach({ out, wick, body, up, down, high, low }, rows) {
  for (let b = 0, top = -Infinity, at = 0; b <= rows; b++) { const ob = /** @type {number} */ (out[b]), wb = /** @type {number} */ (wick[b]), t = ob - wb; if (t > top) { top = t; at = b; } up[b] = wb + top - /** @type {number} */ (body[b]); high[b] = at; }
  for (let c = rows, top = -Infinity, at = rows; c >= 0; c--) { const oc = /** @type {number} */ (out[c]), wc = /** @type {number} */ (wick[c]), t = wc - oc; if (t > top) { top = t; at = c; } down[c] = top - wc + /** @type {number} */ (body[c]); low[c] = at; }
}

export class Evidence {
  /** @param {Paint} paint */
  constructor(paint) {
    const n = paint.rows + 1;
    /** @returns {ChannelEvidence} */
    const make = () => ({ out: new Float64Array(n), wick: new Float64Array(n), body: new Float64Array(n), up: new Float64Array(n), down: new Float64Array(n), slimUp: new Float64Array(n), slimDown: new Float64Array(n), high: new Int32Array(n), low: new Int32Array(n) });
    this.paint = paint; this.hollow = paint.hollow; this.rim = paint.w1 - paint.w0 + 1; this.full = new Float64Array(n); this.ring = new Float64Array(n); // rim: viền dày bằng nét râu
    // Theo từng màu. out, wick, body: tổng điểm cộng dồn tới từng hàng. up[b], high[b]: râu trên tốt nhất và đầu râu nếu thân bắt đầu ở hàng b.
    // down[c], low[c]: râu dưới tốt nhất và đầu râu nếu thân hết trước hàng c. slimUp, slimDown: như up, down, cho nến rỗng mà thân thấp hơn tall(k). Mỗi lần weigh() ghi đè lên lần trước.
    /** @type {[null, ChannelEvidence, ChannelEvidence]} */
    this.k = [null, make(), make()];
  }

  /** nến có thể lệch mấy cột so với nhịp đều @returns {number} */
  #slack() { const { p, bw } = this.paint; return Math.max(1, Math.min(2, Math.max(Math.round(p * 0.12), Math.floor((p - bw) / 3)))); }

  /** Nến được làm tròn theo điểm ảnh nên có thể lệch một, hai cột so với nhịp đều: chọn chỗ mực nằm trong nhiều nhất, tràn ra ngoài ít nhất.
   * says: bằng chứng ở từng độ lệch, để phân xử khi mực hoà nhau. @param {number} slot @param {number} high @param {number} low @param {Map<number, number>} [says] @returns {number} */
  align(slot, high, low, says) {
    const { w, y0, rows, bw, pale, line, gap } = this.paint, L = this.paint.left(slot), r = this.#slack();
    const from = Math.max(0, high - y0), to = Math.min(rows, low - y0 + 1), least = Math.max(0, ...pale[1], ...pale[2]) + 0.15;
    /** @type {number[]} */
    const sum = [];
    for (let x = L - r - 1; x <= L + bw + r; x++) {
      let t = 0;
      if (x >= 0 && x < w) for (let i = from; i < to; i++) if (!line[i] && !gap[i * w + x]) { const q = (y0 + i) * w + x, a = Math.max(this.paint.solid(q, 1), this.paint.solid(q, 2)); if (a > least) t += a; }
      sum.push(t);
    }
    let pick = L, top = -Infinity, said = 0;
    for (const shift of [0, -1, 1, -2, 2]) {
      if (Math.abs(shift) > r) break;
      const at = r + 1 + shift, t = sum.slice(at, at + bw).reduce((a, b) => a + b, 0) - (/** @type {number} */ (sum[at - 1]) + /** @type {number} */ (sum[at + bw])), say = says?.get(shift) ?? 0;
      if (t > top + 0.5 || (t > top - 0.5 && say > said + 0.5)) { top = t; pick = L + shift; said = say; }
    }
    return pick;
  }

  /** Ô chưa đọc ra nến, như nến bị mép ảnh cắt: chưa biết nến cao từ đâu tới đâu, mà đếm mực trên cả cột thì chữ và nhãn cũng thành mực của nến.
   * Nên cân thử trước để biết nến ở những hàng nào, rồi mới chọn chỗ theo mực của đúng những hàng đó. Nến bị cắt thì nhích qua lại một cột vẫn đủ mực như nhau: khi đó chỗ nào thấy râu thì theo. @param {number} slot @returns {number} */
  settle(slot) {
    const { w, y0, bw } = this.paint, L = this.paint.left(slot), r = this.#slack(), says = new Map(); this.weigh(slot, L); let best = this.strongest(); says.set(0, best.t);
    for (const shift of [-1, 1, -2, 2]) { if (Math.abs(shift) > r) break; this.weigh(slot, L + shift); const q = this.strongest(); says.set(shift, q.t); if (q.t > best.t + 0.5) best = q; }
    return this.align(slot, y0 + best.a, y0 + best.d - 1, L < r || L + bw + r > w ? says : undefined);
  }

  /** only: chỉ cần một màu thì khỏi cân màu kia. @param {number} slot @param {number} L @param {1 | 2} [only] @returns {[null, ChannelEvidence, ChannelEvidence]} */
  weigh(slot, L, only) {
    const lean = this.#lean(L);
    for (const k of /** @type {const} */ ([1, 2])) if (!only || k === only || this.paint.shared) { this.#weigh(k, slot, L, lean); reach(this.k[k], this.paint.rows); if (this.hollow[k]) this.#slim(k); }
    return this.k;
  }

  /** Nến rỗng chỉ rỗng ở giữa. Thân thấp hơn mức này thì viền trên dính viền dưới, trông y như nến đặc. @param {1 | 2} k */
  tall(k) { return this.hollow[k] ? 2 * this.rim : 1; }
  /** Điểm của nến có thân ở các hàng [b, c). Hai loại nến chung một màu thì nến rỗng thân thấp được chấm y như nến đặc: tăng hay giảm là do hai nến bên cạnh nói.
   * @param {1 | 2} k @param {number} b @param {number} c @returns {number} */
  score(k, b, c) {
    const slim = c - b < this.tall(k), same = slim && this.paint.shared, e = this.k[same ? k === 1 ? 2 : 1 : k], own = slim && !same;
    return /** @type {number} */ ((own ? e.slimUp : e.up)[b]) + /** @type {number} */ ((own ? e.slimDown : e.down)[c]);
  }

  /** Toạ độ lẻ thì có nến râu lệch một cột so với thân, hoặc nét râu vắt giữa hai cột. Đo trên những hàng chỉ có râu, cần ít nhất ROWS hàng.
   * @param {number} L @returns {[number, number]} râu lệch mấy cột, và cột bên cạnh giữ phần mực còn lại: -1, 1 hoặc 0 */
  #lean(L) {
    const { paint } = this, { w, y0, rows, bw, w0, w1, gap } = paint, pad = bw > 9 ? 3 : 1;
    if (w0 < 1 + pad || w1 > bw - 2 - pad || L < 0 || L + bw > w) return [0, 0];
    /** @type {[number, number, number]} */
    const sum = [0, 0, 0]; let n = 0; // mực trong nét râu nếu nét lệch trái một cột, không lệch, lệch phải một cột
    for (let i = 0; i < rows; i++) {
      const at = i * w + L, blank = /** @type {number} */ (gap[at]); // hai bên râu phải là nền
      if (blank < w0 - pad || blank >= bw || /** @type {number} */ (gap[at + w1 + 1 + pad]) < bw - w1 - 1 - pad) continue;
      let on = false;
      for (let j = w0 - 1; j <= w1 + 1; j++) {
        const q = (y0 + i) * w + L + j, t = Math.max(paint.stem(q, 1), paint.stem(q, 2));
        if (t > 0.3) on = true;
        if (t > 0) { if (j < w1) sum[0] += t; if (j >= w0 && j <= w1) sum[1] += t; if (j > w0) sum[2] += t; }
      }
      if (on) n++;
    }
    if (n < ROWS) return [0, 0];
    const [left, mid, right] = sum, lean = left > mid * 1.2 && left > right ? -1 : right > mid * 1.2 ? 1 : 0;
    if (w0 !== w1) return [lean, 0];
    const main = lean < 0 ? left : lean ? right : mid, before = lean < 0 ? 0 : lean ? mid : left, after = lean > 0 ? 0 : lean ? mid : right;
    return [lean, main < 0.8 * n && Math.max(before, after) > 0.4 * main ? before > after ? -1 : 1 : 0];
  }

  /** Điểm của từng hàng, cộng dồn. @param {1 | 2} k @param {number} slot @param {number} L @param {[number, number]} lean */
  #weigh(k, slot, L, [lean, next]) {
    const { paint, full, ring } = this, { out, wick, body } = this.k[k], { w, y0, rows, bw, gap, line, thick } = paint, w0 = paint.w0 + lean, w1 = paint.w1 + lean, hollow = this.hollow[k];
    const blank = hollow && paint.shared; // loại nến kia đặc và cùng màu viền: ruột có mực của loại nào thì cũng không phải nến rỗng
    const pale = paint.pale[k], floor = this.#floor(slot), inside = L >= 0 && L + bw <= w;
    const slack = bw > 6 ? 1 : 0;
    /** @param {number} j */
    const side = j => (j < w0 || j > w1) && (hollow ? j <= 1 || j >= bw - 2 : j < w0 - slack || j > w1 + slack);
    /** @type {number[]} */ const sides = [];
    /** @type {number[]} */ const spine = []; // cột nói về thân, và cột của râu
    for (let j = 0; j < bw; j++) if (L + j >= 0 && L + j < w) { if (side(j)) sides.push(L + j); else if (j >= w0 && j <= w1) spine.push(L + j); }
    const all = sides.length, bare = hollow || all ? -1 : 0, core = hollow && inside && w0 > 3 ? L + 2 : -1; // core: một cột trong ruột nến rỗng, không dính viền hay râu
    let po = 0, pw = 0, pb = 0;
    for (let i = 0; i < rows; i++) {
      let W = -1, B = bare; // hàng chỉ có nền: chắc chắn ở ngoài nến
      if (inside && /** @type {number} */ (gap[i * w + L]) >= bw) {
        let end = i + 1; while (end < rows && /** @type {number} */ (gap[end * w + L]) >= bw) end++;
        const none = this.#pierced(k, L, i, end) ? 0 : VOID * thick, b = BODY * B, o = -W - b, v = W - b - IDLE - none, t = (hollow ? b - W : W + b) - none;
        for (; i < end; i++) { out[i + 1] = po += o; wick[i + 1] = pw += v; body[i + 1] = pb += t; if (hollow) { full[i + 1] = /** @type {number} */ (full[i]) + W + b - none; ring[i + 1] = /** @type {number} */ (ring[i]); } }
        i--; continue;
      }
      const at = (y0 + i) * w; let ink = -1, clean = false, dark = false, sum = 0, n = 0;
      for (let j = 0; j < spine.length; j++) {
        const x = at + /** @type {number} */ (spine[j]), a = blank ? Math.max(paint.solid(x, 1), paint.solid(x, 2)) : paint.solid(x, k), off = paint.off, b = paint.stem(x, k);
        let t = Math.max(a, b);
        if (next && t >= 0) t = Math.min(1, t + Math.max(0, paint.solid(x + next, k), paint.stem(x + next, k)));
        if (t < 0) dark = true; else if (t > ink) { ink = t; clean = (a >= b ? off : paint.off) < 0.02; }
      }
      for (let j = 0; j < all; j++) { const t = paint.solid(at + /** @type {number} */ (sides[j]), k); if (t >= 0) { n++; sum += t; } }
      W = ink < 0 || (dark && ink < 0.5) ? 0 : sure(ink);
      const mean = hollow ? Math.min(this.#edge(k, at, L, L + 1), this.#edge(k, at, L + bw - 2, L + bw - 1)) : sum / n, share = hollow ? 1 : n / all; // nến rỗng: viền trái và viền phải cùng phải có mực
      if (Number.isNaN(mean)) B = 0;
      else if (pale.some(p => Math.abs(mean - p) < 0.13) && !(core >= 0 && paint.solid(at + core, k) < mean * 0.4)) { B = -share; if (ink >= 0) W = sure((ink - mean) / (1 - mean)); } // cột khối lượng phía sau
      else B = sure(mean) * share;
      if (W > 0 && !clean && all && all - n >= all * 0.3) W = 0; // một đường khác cắt ngang hàng này: không chắc điểm giữa là râu
      if (i >= floor && B > 0) { W = 0; B = -1; } // cột khối lượng đặc màu
      if (line[i]) { if (W > 0) W = 0; if (B > 0) B = 0; }
      const b = BODY * B; po += -W - b; pw += W - b - IDLE; pb += hollow ? b - W : W + b; // nến rỗng thì ruột phải trống
      out[i + 1] = po; wick[i + 1] = pw; body[i + 1] = pb;
      if (hollow) { full[i + 1] = /** @type {number} */ (full[i]) + W + b; ring[i + 1] = /** @type {number} */ (ring[i]) + (W > 0 && B > 0 ? 2 * W : 0); } // hàng này là viền trên, viền dưới, kín mực như nến đặc
    }
  }

  /** Nến rỗng tô ruột bằng màu nền thì có khe mà vẫn là một cây: vạch giá cùng màu nền cắt ngang nến, hay thân mỏng quá nên không được vẽ. Khe đó không dày hơn nét râu, và ngay trên, ngay dưới nó vẫn là màu râu.
   * @param {1 | 2} k @param {number} L @param {number} from @param {number} to */
  #pierced(k, L, from, to) {
    const { paint, hollow } = this, { w, w0, w1, bw, y0, rows } = paint, most = w1 - w0 + 1; if (to - from > most || !(hollow[1] || hollow[2])) return false;
    /** @param {number} a @param {number} b */
    const inked = (a, b) => { for (let i = Math.max(0, a); i < b && i < rows; i++) for (let x = L; x < L + bw; x++) if (paint.stem((y0 + i) * w + x, k) > 0.9) return true; return false; };
    return inked(from - most, from) && inked(to, to + most);
  }

  /** Mực của viền trái hay viền phải nến rỗng trên một hàng, NaN khi bị che. @param {1 | 2} k @param {number} at @param {number} from @param {number} to */
  #edge(k, at, from, to) {
    let m = -1, dark = false;
    for (let x = Math.max(0, from); x <= to && x < this.paint.w; x++) { const t = this.paint.solid(at + x, k); if (t < 0) dark = true; else if (t > m) m = t; }
    return m < 0 || (dark && m < 0.5) ? NaN : m;
  }

  /** Nến rỗng: thân cao thì được cộng viền trên và viền dưới, thân thấp hơn tall(k) thì chấm như nến đặc. @param {1 | 2} k */
  #slim(k) {
    const { rim, full, ring } = this, { body, up, down, slimUp, slimDown } = this.k[k], { rows } = this.paint;
    for (let i = 0; i <= rows; i++) {
      const u = /** @type {number} */ (up[i]), v = /** @type {number} */ (down[i]), more = /** @type {number} */ (full[i]) - /** @type {number} */ (body[i]), r = /** @type {number} */ (ring[i]);
      slimUp[i] = u - more; slimDown[i] = v + more; up[i] = u + /** @type {number} */ (ring[Math.min(rows, i + rim)]) - r; down[i] = v + r - /** @type {number} */ (ring[Math.max(0, i - rim)]);
    }
  }

  /** Cột khối lượng đặc màu ở ô riêng bên dưới không bao giờ là thân nến: từ hàng này trở xuống thì bỏ. Râu chạm vào cột thì mực chạy liền tới tận đỉnh nến, nên đỉnh cột đo ở hai bên râu. @param {number} slot */
  #floor(slot) {
    const { drop, w, bw, w0, w1, y0, rows } = this.paint; if (!drop) return rows;
    const L = this.paint.left(slot), tops = [];
    for (let j = 0; j < bw; j++) if (j < w0 || j > w1 || bw <= w1 - w0 + 1) tops.push(/** @type {number} */ (drop[Math.min(w - 1, Math.max(0, L + j))]));
    return median(tops) - y0;
  }

  /** Nến hợp lý nhất của màu k trong ô vừa cân: t là điểm, thân ở các hàng [b, c), đầu râu ở a và d.
   * @param {1 | 2} k @returns {{ t: number, k: 1 | 2, b: number, c: number, a: number, d: number }} */
  peak(k) {
    const { up, down, high, low } = this.k[k], { rows } = this.paint, tall = this.tall(k); let most = -Infinity, arg = 0;
    /** @type {{ t: number, k: 1 | 2, b: number, c: number, a: number, d: number }} */
    let pick = { t: -Infinity, k, b: 0, c: 0, a: 0, d: 0 };
    for (let h = 1; h < tall; h++) for (let b = 0; b + h <= rows; b++) { const t = this.score(k, b, b + h); if (t > pick.t) pick = { t, k, b, c: b + h, a: /** @type {number} */ (high[b]), d: /** @type {number} */ (low[b + h]) }; }
    for (let b = rows - tall; b >= 0; b--) {
      const db1 = /** @type {number} */ (down[b + tall]);
      if (db1 > most) { most = db1; arg = b + tall; }
      const score = /** @type {number} */ (up[b]) + most;
      if (score > pick.t) pick = { t: score, k, b, c: arg, a: /** @type {number} */ (high[b]), d: /** @type {number} */ (low[arg]) };
    }
    return pick;
  }
  strongest() { const a = this.peak(1), b = this.peak(2); return a.t >= b.t ? a : b; }
  /** Nến hợp lý nhất trong ô vừa cân mà có một mép thân cách mép thân của nến by bên cạnh không quá near hàng. Để nhận ô sát mép khi cây mạnh nhất của ô hở giá một quãng, hay khi cùng cột còn thứ to và đậm hơn
   * như nút Bán dưới chart. Nhận ô rồi thì thân nằm đâu vẫn do thread() trong fit.js nói.
   * @param {PeakCandle} by @param {number} near @returns {PeakCandle} */
  beside(by, near) {
    const { rows } = this.paint;
    /** @type {PeakCandle} */ let pick = { t: -Infinity, k: 1, b: 0, c: 0, a: 0, d: 0 };
    for (const k of /** @type {const} */ ([1, 2])) {
      const { high, low } = this.k[k];
      /** @param {number} b @param {number} c */
      const ask = (b, c) => { const t = this.score(k, b, c); if (t > pick.t) pick = { t, k, b, c, a: /** @type {number} */ (high[b]), d: /** @type {number} */ (low[c]) }; };
      for (const edge of [by.b, by.c]) for (let r = Math.max(0, edge - near); r <= Math.min(rows, edge + near); r++) {
        for (let c = r + 1; c <= rows; c++) ask(r, c);
        for (let b = 0; b < r; b++) ask(b, r);
      }
    }
    return pick;
  }
}

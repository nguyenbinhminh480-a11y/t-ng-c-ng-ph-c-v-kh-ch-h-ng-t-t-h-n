// Bằng chứng của một ô nhịp. Mỗi hàng cho điểm cho ba khả năng: ngoài nến, râu, thân. Điểm ảnh của thứ khác (đường MA, chữ, vạch giá)
// không cho điểm bên nào. Nến là cách chia "ngoài, râu, thân, râu, ngoài" có tổng điểm cao nhất.
import { dot, len2, median, minus } from './color.js';

/** @typedef {import('./paint.js').Paint} Paint */

const BODY = 1.4; // hai bên râu có mực hay không nói rõ hơn chính cột râu
export const IDLE = 0.03; // hoà nhau thì coi là ngoài nến, không phải râu
const ROWS = 3; // ít hàng hơn thế thì không đủ để nói râu lệch
const VOID = 30; // gặp hàng trống là hết nến, thứ ở bên kia là mũi tên hay chữ. Nét vẽ càng dày thì hàng trống càng nặng ký
/** mức mực 0..1 thành điểm -1..1 @param {number} x */
const sure = x => Math.max(-1, Math.min(1, (x - 0.5) * 3));

/** Từ điểm cộng dồn ra râu trên và râu dưới tốt nhất cho mọi chỗ thân có thể bắt đầu hay kết thúc. @param {ChannelEvidence} e @param {number} rows */
function reach({ out, wick, body, up, down, high, low }, rows) {
  for (let b = 0, top = -Infinity, at = 0; b <= rows; b++) { const ob = /** @type {number} */ (out[b]), wb = /** @type {number} */ (wick[b]), t = ob - wb; if (t > top) { top = t; at = b; } up[b] = wb + top - /** @type {number} */ (body[b]); high[b] = at; }
  for (let c = rows, top = -Infinity, at = rows; c >= 0; c--) { const oc = /** @type {number} */ (out[c]), wc = /** @type {number} */ (wick[c]), t = wc - oc; if (t > top) { top = t; at = c; } down[c] = top - wc + /** @type {number} */ (body[c]); low[c] = at; }
}

export class Evidence {
  /** @type {[null, Map<number, [number, number]>, Map<number, [number, number]>]} */ #mix = [null, new Map(), new Map()]; // #unmix nhớ theo màu
  /** @param {Paint} paint */
  constructor(paint) {
    const n = paint.rows + 1;
    /** @returns {ChannelEvidence} */
    const make = () => ({ out: new Float64Array(n), wick: new Float64Array(n), body: new Float64Array(n), up: new Float64Array(n), down: new Float64Array(n), slimUp: new Float64Array(n), slimDown: new Float64Array(n), high: new Int32Array(n), low: new Int32Array(n) });
    this.paint = paint; this.hollow = paint.hollow; this.rim = paint.w1 - paint.w0 + 1; this.full = new Float64Array(n); this.ring = new Float64Array(n); // rim: viền dày bằng nét râu
    /** @type {[null, ChannelEvidence, ChannelEvidence]} */
    this.k = [null, make(), make()]; // theo từng màu; mỗi lần weigh() ghi đè lên lần trước
  }

  /** nến có thể lệch mấy cột so với nhịp đều @returns {number} */
  #slack() { const { p, bw, exact } = this.paint; return exact ? 0 : Math.max(1, Math.min(2, Math.max(Math.round(p * 0.12), Math.floor((p - bw) / 3)))); }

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

  /** Ô chưa đọc ra nến, như nến bị mép ảnh cắt: cân thử để biết nến ở những hàng nào rồi mới chọn chỗ theo mực của đúng những hàng đó, kẻo chữ và nhãn cũng thành mực của nến.
   * Nến bị cắt thì nhích một cột vẫn đủ mực như nhau: khi đó chỗ nào thấy râu thì theo. @param {number} slot @returns {number} */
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
  /** Điểm của nến có thân ở các hàng [b, c). Hai loại nến chung một màu thì nến rỗng thân thấp được chấm như nến đặc: tăng hay giảm là do hai nến bên cạnh nói.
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
      if (blank < Math.max(1, w0 - pad - 1) || blank >= bw || /** @type {number} */ (gap[at + w1 + 1 + pad]) < bw - w1 - 1 - pad) continue;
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
    const from = Math.max(0, L), wide = L + w0 >= 0 && L + w1 < w ? Math.min(w, L + bw) - from : Infinity; // phần nhìn thấy của cây; mép ảnh cắt mất cả cột râu thì không nói được hàng nào trống
    const slack = bw > 6 ? 1 : 0, crisp = paint.crisp[k], veil = paint.veil?.slot === slot ? paint.veil : null;
    /** @param {number} j */
    const side = j => (j < w0 || j > w1) && (hollow ? j <= 1 || j >= bw - 2 : j < w0 - slack || j > w1 + slack);
    /** @type {number[]} */ const sides = [];
    /** @type {number[]} */ const spine = []; // cột nói về thân, và cột của râu
    for (let j = 0; j < bw; j++) if (L + j >= 0 && L + j < w) { if (side(j)) sides.push(L + j); else if (j >= w0 && j <= w1) spine.push(L + j); }
    const cracks = paint.p - bw < 2 ? [] : [L - 2, L - 1, L + bw, L + bw + 1].filter(x => x >= 0 && x < w); // khe hai bên cây
    const all = sides.length, bare = hollow || all ? -1 : 0, core = hollow && inside && w0 > 3 ? L + 2 : -1; // core: một cột trong ruột nến rỗng, không dính viền hay râu
    let po = 0, pw = 0, pb = 0;
    for (let i = 0; i < rows; i++) {
      let W = -1, B = bare; // hàng chỉ có nền: chắc chắn ở ngoài nến
      if (/** @type {number} */ (gap[i * w + from]) >= wide) {
        let end = i + 1; while (end < rows && /** @type {number} */ (gap[end * w + from]) >= wide) end++;
        const none = inside && this.#pierced(k, L, i, end) ? 0 : VOID * thick, b = BODY * B, o = -W - b, v = W - b - IDLE - none, t = (hollow ? b - W : W + b) - none;
        for (; i < end; i++) { out[i + 1] = po += o; wick[i + 1] = pw += v; body[i + 1] = pb += t; if (hollow) { full[i + 1] = /** @type {number} */ (full[i]) + W + b - none; ring[i + 1] = /** @type {number} */ (ring[i]); } }
        i--; continue;
      }
      const at = (y0 + i) * w; let ink = -1, clean = false, dark = false, sum = 0, n = 0, least = 1, most = 0;
      for (let j = 0; j < spine.length; j++) {
        const x = at + /** @type {number} */ (spine[j]); let a = paint.solid(x, blank ? 1 : k), off = paint.off; if (blank) { const a2 = paint.solid(x, 2); if (a2 > a || (a2 === a && paint.off < off)) { a = a2; off = paint.off; } } const b = paint.stem(x, k);
        let t = Math.max(a, b);
        if (next && t >= 0) { const was = paint.off; t = Math.min(1, t + Math.max(0, paint.solid(x + next, blank ? 1 : k), blank ? paint.solid(x + next, 2) : -1, paint.stem(x + next, k))); paint.off = was; }
        if (t < 0) dark = true; else if (t > ink) { ink = t; clean = (a > b ? off : a < b ? paint.off : Math.min(off, paint.off)) < 0.02; }
      }
      for (let j = 0; j < all; j++) { const t = paint.solid(at + /** @type {number} */ (sides[j]), k); if (t >= 0) { n++; sum += t; if (t < least) least = t; if (t > most) most = t; } }
      W = ink < 0 || (dark && ink < 0.5) ? 0 : sure(ink);
      const mean = hollow ? Math.min(this.#edge(k, at, L, L + 1), this.#edge(k, at, L + bw - 2, L + bw - 1)) : sum / n, share = hollow ? 1 : n / all; // nến rỗng: viền trái và viền phải cùng phải có mực
      const behind = most - least < 0.3 && pale.some(p => Math.abs(mean - p) < 0.13) && !(core >= 0 && paint.solid(at + core, k) < mean * 0.4) && (!crisp || sides.every(x => paint.solid(at + x, k) < 0 || paint.own(at + x, k))); // hàng này có cột khối lượng: hai bên râu đúng sắc của nến, nhạt đều
      B = Number.isNaN(mean) ? 0 : behind ? -share : sure(mean) * share;
      if (behind) W = this.#over(k, at, spine, sides, mean);
      if (W > 0 && !clean && all && all - n >= all * 0.3) W = 0; // một đường khác cắt ngang hàng này: không chắc điểm giữa là râu
      if (crisp && !behind && (dark || (ink > 0.17 && !clean))) W = this.#beneath(k, at, spine);
      if (i >= floor && B > 0) { W = 0; B = -1; } // cột khối lượng đặc màu
      if (veil?.on[i]) W = behind ? 0 : sure(/** @type {number} */ (veil.ink[i])); // nét đứt che râu; màu của nét đã học trên nền trống nên có cột khối lượng thì không biết
      if (B > 0 && cracks.length && cracks.every(x => paint.solid(at + x, k) > 0.7)) W = B = 0; // mực kín cả hai khe thì là nhãn, logo hay mảng màu, không phải thân nến
      if (line[i] && !(paint.p - bw >= 2 && L > 0 && L + bw < w && gap[i * w + L - 1] && gap[i * w + L + bw])) { if (W > 0) W = 0; if (B > 0) B = 0; } // hai bên cây trống thì vạch ngang không đi qua cây này
      const b = BODY * B; po += -W - b; pw += W - b - IDLE; pb += hollow ? b - W : W + b; // nến rỗng thì ruột phải trống
      out[i + 1] = po; wick[i + 1] = pw; body[i + 1] = pb;
      if (hollow) { full[i + 1] = /** @type {number} */ (full[i]) + W + b; ring[i + 1] = /** @type {number} */ (ring[i]) + (W > 0 && B > 0 ? 2 * W : 0); } // hàng này là viền trên, viền dưới, kín mực như nến đặc
    }
  }

  /** Đường khác đi qua râu trong ảnh không bị nén: màu của mỗi điểm là phép pha đúng giữa nền, râu và đường ấy, nên giải ngược được đường ấy phủ bao nhiêu và phần còn hở là râu hay là nền.
   * @param {1 | 2} k @param {number} at @param {readonly number[]} spine @returns {number} điểm của râu, 0 khi bị phủ kín */
  #beneath(k, at, spine) {
    const { px } = this.paint, known = this.#mix[k]; let sum = 0, all = 0;
    for (const x of spine) {
      const c = /** @type {number} */ (px[at + x]); let mix = known.get(c); if (!mix) known.set(c, mix = this.#unmix(k, at + x));
      const [free, ink] = mix, t = ink / free; if (free < 0.2 || (t > 0.1 && t < 0.5)) continue;
      sum += free * sure(t); all += free;
    }
    return all ? sum / all * Math.min(1, all) : 0;
  }

  /** Một điểm là bao nhiêu phần không bị đường khác phủ, bao nhiêu phần râu. Cách pha nào lệch ít nhất thì đúng; cách nào cũng lệch quá một phần trăm thì coi như bị phủ kín.
   * @param {1 | 2} k @param {number} q @returns {[number, number]} */
  #unmix(k, q) {
    const { u, l2, rivals = [] } = this.paint.wick[k], s = this.paint.diff(q), us = dot(u, s); let least = 0.01 * l2, cover = 1, ink = 0;
    if (us < 1.2 * l2) { const r = len2(s) - us * us / l2; if (r < least) { least = r; cover = 0; ink = us / l2; } }
    for (const { u: z, l2: zl, dim } of rivals) { // s = a·z + b·u
      const zu = dot(z, u), zs = dot(z, s), det = zl * l2 - zu * zu; if (det < 0.03 * zl * l2) continue;
      const a = (zs * l2 - us * zu) / det, b = (us * zl - zs * zu) / det; if (a < 0.03 || a > 1.1 || b < -0.1 || b > 1.1) continue;
      const r = len2(s) - 2 * (a * zs + b * us) + a * a * zl + 2 * a * b * zu + b * b * l2; if (r < least - 1e-9) { least = r; cover = dim ? 1 : Math.min(1, a); ink = b; }
    }
    return [1 - cover, ink];
  }

  /** Cột khối lượng nhạt cỡ pale phủ lên râu: có râu thì cột râu ngả về màu râu hơn hai bên, đúng bằng phần mà màu nhạt còn để lại.
   * @param {1 | 2} k @param {number} at @param {readonly number[]} spine @param {readonly number[]} sides @param {number} pale @returns {number} điểm của râu */
  #over(k, at, spine, sides, pale) {
    const { u, l2 } = this.paint.wick[k];
    if (!spine.length || !sides.length || !(l2 > 0) || !(pale < 0.98)) return 0;
    /** @param {number | undefined} x */
    const ink = x => dot(this.paint.diff(at + /** @type {number} */ (x)), u);
    return sure((Math.max(...spine.map(ink)) - (ink(sides[0]) + ink(sides[sides.length - 1])) / 2) / (l2 * (1 - pale)));
  }

  /** Nến rỗng tô ruột bằng màu nền thì có khe mà vẫn là một cây: vạch giá cùng màu nền cắt ngang, hay thân mỏng quá nên không được vẽ. Ngay trên và ngay dưới khe vẫn là cùng một màu râu,
   * còn mũi tên chỉ giá cao nhất, thấp nhất ở sát đầu râu đen thì xanh đen.
   * Khe dày hơn nét râu, tới hai nét, thì phải là của thân không được vẽ: cây đã có thân ngay trên hay ngay dưới khe thì đó là khe của mũi tên chỉ giá cao nhất, thấp nhất.
   * @param {1 | 2} k @param {number} L @param {number} from @param {number} to */
  #pierced(k, L, from, to) {
    const { paint, hollow } = this, { w, w0, w1, bw, y0, rows, gap } = paint, most = w1 - w0 + 1; if (to - from > 2 * most || !(hollow[1] || hollow[2])) return false;
    /** đi từ hàng i theo hướng step tới hết mực có gặp thân không @param {number} i @param {number} step */
    const body = (i, step) => { for (; i >= 0 && i < rows; i += step) { const blank = /** @type {number} */ (gap[i * w + L]); if (blank >= bw) return false; if (blank < w0 - 1) return true; } return false; };
    if (to - from > most && (body(from - 1, -1) || body(to, 1))) return false;
    /** những màu đậm như râu ở các hàng [a, b) @param {number} a @param {number} b */
    const inks = (a, b) => {
      /** @type {Map<number, RgbTuple>} */ const seen = new Map();
      for (let i = Math.max(0, a); i < b && i < rows; i++) for (let q = (y0 + i) * w + L; q < (y0 + i) * w + L + bw; q++) if (paint.stem(q, k) > 0.9) seen.set(/** @type {number} */ (paint.px[q]), paint.diff(q));
      return [...seen.values()];
    };
    const below = inks(to, to + most), near = 0.008 * paint.wick[k].l2; return inks(from - most, from).some(a => below.some(b => len2(minus(a, b)) < near));
  }

  /** Mực của viền trái hay viền phải nến rỗng trên một hàng, NaN khi bị che. @param {1 | 2} k @param {number} at @param {number} from @param {number} to */
  #edge(k, at, from, to) {
    let m = -1, dark = false;
    for (let x = Math.max(0, from); x <= to && x < this.paint.w; x++) { const t = this.paint.solid(at + x, k); if (t < 0) dark = true; else if (t > m) m = t; }
    return m < 0 || (dark && m < 0.5) ? Number.NaN : m;
  }

  /** Nến rỗng: thân cao thì được cộng viền trên và viền dưới, thân thấp hơn tall(k) thì chấm như nến đặc. @param {1 | 2} k */
  #slim(k) {
    const { rim, full, ring } = this, { body, up, down, slimUp, slimDown } = this.k[k], { rows } = this.paint;
    for (let i = 0; i <= rows; i++) {
      const u = /** @type {number} */ (up[i]), v = /** @type {number} */ (down[i]), more = /** @type {number} */ (full[i]) - /** @type {number} */ (body[i]), r = /** @type {number} */ (ring[i]);
      slimUp[i] = u - more; slimDown[i] = v + more; up[i] = u + /** @type {number} */ (ring[Math.min(rows, i + rim)]) - r; down[i] = v + r - /** @type {number} */ (ring[Math.max(0, i - rim)]);
    }
  }

  /** Từ hàng này trở xuống là cột khối lượng đặc màu, không phải thân nến. Râu chạm vào cột thì mực chạy liền tới tận đỉnh nến, nên đỉnh cột đo ở hai bên râu. @param {number} slot */
  #floor(slot) {
    const { drop, w, bw, w0, w1, y0, rows } = this.paint; if (!drop) return rows;
    const L = this.paint.left(slot), tops = [];
    for (let j = 0; j < bw; j++) if (j < w0 || j > w1 || bw <= w1 - w0 + 1) tops.push(/** @type {number} */ (drop[Math.min(w - 1, Math.max(0, L + j))]));
    return median(tops) - y0;
  }

  /** Nến hợp lý nhất của màu k trong ô vừa cân. @param {1 | 2} k @returns {PeakCandle} */
  peak(k) {
    const { up, down, high, low } = this.k[k], { rows } = this.paint, tall = this.tall(k); let most = -Infinity, arg = 0;
    /** @type {PeakCandle} */ let pick = { t: -Infinity, k, b: 0, c: 0, a: 0, d: 0 };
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
  /** Nến hợp lý nhất trong ô vừa cân mà có mép thân cách mép thân của nến by bên cạnh không quá near hàng. Để nhận ô sát mép khi cây mạnh nhất ở đó hở giá một quãng, hay cùng cột còn thứ to và đậm hơn
   * như nút Bán dưới chart; nhận rồi thì thân nằm đâu vẫn do thread() trong fit.js nói. @param {PeakCandle} by @param {number} near @returns {PeakCandle} */
  beside(by, near) {
    const { rows } = this.paint;
    /** @type {PeakCandle} */ let pick = { t: -Infinity, k: 1, b: 0, c: 0, a: 0, d: 0 };
    /** @param {1 | 2} k @param {number} b @param {number} c */
    const ask = (k, b, c) => { const t = this.score(k, b, c); if (t > pick.t) pick = { t, k, b, c, a: /** @type {number} */ (this.k[k].high[b]), d: /** @type {number} */ (this.k[k].low[c]) }; };
    for (const k of /** @type {const} */ ([1, 2])) {
      for (const edge of [by.b, by.c]) for (let r = Math.max(0, edge - near); r <= Math.min(rows, edge + near); r++) {
        for (let c = r + 1; c <= rows; c++) ask(k, r, c);
        for (let b = 0; b < r; b++) ask(k, b, r);
      }
    }
    return pick;
  }
}

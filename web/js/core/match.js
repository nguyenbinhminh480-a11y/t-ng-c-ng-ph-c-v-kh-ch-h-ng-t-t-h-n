// Tìm những đoạn giống mẫu nhất trong một dãy nến. Không phụ thuộc trình duyệt, chạy được trong worker và trong node.
// Thế nào là giống thì xem score.js. Với mỗi đoạn, tính chặn trên của điểm; không vượt ngưỡng thì bỏ, còn lại mới tính điểm thật.
import { plan, sizeFor } from './fft.js';
import { score, share } from './score.js';

const MAX_IDLE = 0.25; // đoạn có hơn chừng này nến không giao dịch thì bỏ

/** @param {number} size @returns {ComplexPair} */
const pair = size => [new Float64Array(size), new Float64Array(size)];
/** @param {number} size @returns {ScratchRoom} */
function room(size) {
  const [Or, Hi] = pair(size), [Lr, Ci] = pair(size), [Tr, Ti] = pair(size), [Zr, Zi] = pair(size), [SUM, SQ] = pair(size + 1), [EN, RANGE] = pair(size + 1);
  return { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi, SUM, SQ, EN, RANGE, QUIET: new Int32Array(size + 1), BODY: new Float64Array(size) };
}
/** @type {Map<number, ScratchRoom>} */
const rooms = new Map();
/** @param {number} size */
const roomOf = size => { let r = rooms.get(size); if (!r) { r = room(size); rooms.set(size, r); } return r; };

/** Phổ của từng mẫu: quét khối nào cũng cần, mà cả lượt tìm chỉ có một mẫu. @type {WeakMap<PreparedQuery, MixedSpectrum>} */
const spectra = new WeakMap();
/** @param {PreparedQuery} q @param {ReturnType<typeof plan>} fft @returns {MixedSpectrum} */
function spectrum(q, { size, forward }) {
  const known = spectra.get(q), { n, path, shape } = q;
  if (known) return known;
  /** @type {[ComplexPair, ComplexPair, ComplexPair, ComplexPair, ComplexPair]} */
  const cols = [pair(size), pair(size), pair(size), pair(size), pair(size)];
  for (let k = 0; k < n; k++) {
    const body = shape[3 * k] ?? 0, up = shape[3 * k + 1] ?? 0, down = shape[3 * k + 2] ?? 0;
    const vals = [down - body, up, -down, body + down, -up - down];
    for (let j = 0; j < 5; j++) {
      const col = /** @type {ComplexPair} */ (cols[j]);
      col[0][k] = j < 4 ? (path[4 * k + j] ?? 0) / size : 0;
      col[1][k] = -(vals[j] ?? 0) / size;
    }
  }
  for (const [re, im] of cols) { forward(re, im); for (let f = 0; f < size; f++) im[f] = -(im[f] ?? 0); }
  /** @param {ComplexPair} a @param {ComplexPair} b @returns {[F64, F64, F64, F64]} */
  const mix = ([ar, ai], [br, bi]) => [
    ar.map((v, f) => (v + (bi[f] ?? 0)) / 2),
    ai.map((v, f) => (v - (br[f] ?? 0)) / 2),
    ar.map((v, f) => (v - (bi[f] ?? 0)) / 2),
    ai.map((v, f) => (v + (br[f] ?? 0)) / 2),
  ];
  /** @type {MixedSpectrum} */
  const all = [...mix(cols[0], cols[1]), ...mix(cols[2], cols[3]), ...cols[4]];
  spectra.set(q, all);
  return all;
}

/** @param {CandleBlock} block @param {number} from @param {number} len @param {ScratchRoom} R */
function fill({ px, idle }, from, len, { Or, Hi, Lr, Ci, Tr, Ti, SUM, SQ, EN, RANGE, QUIET, BODY }) {
  const ref = px[4 * from] ?? 0;
  for (let k = 0, j = 4 * from; k < len; k++, j += 4) {
    const o = (px[j] ?? 0) - ref, h = (px[j + 1] ?? 0) - ref, l = (px[j + 2] ?? 0) - ref, c = (px[j + 3] ?? 0) - ref;
    const top = o > c ? o : c, body = c - o, up = h - top, down = o + c - top - l;
    Or[k] = o; Hi[k] = h; Lr[k] = l; Ci[k] = c; Tr[k] = top; BODY[k] = body;
    SUM[k + 1] = (SUM[k] ?? 0) + (o + h + l + c);
    SQ[k + 1] = (SQ[k] ?? 0) + (o * o + h * h + l * l + c * c);
    EN[k + 1] = (EN[k] ?? 0) + (body * body + up * up + down * down);
    RANGE[k + 1] = (RANGE[k] ?? 0) + (h - l);
    QUIET[k + 1] = (QUIET[k] ?? 0) + (idle[from + k] ?? 0);
  }
  for (const a of [Or, Hi, Lr, Ci, Tr]) a.fill(0, len);
  Ti.fill(0);
}

/** @param {MixedSpectrum} spec @param {ReturnType<typeof plan>} fft @param {ScratchRoom} R */
function convolve([aur, aui, avr, avi, bur, bui, bvr, bvi, tr, ti], { size, mirror, forward, inverse }, { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi }) {
  forward(Or, Hi); forward(Lr, Ci); forward(Tr, Ti);
  for (let f = 0; f < size; f++) {
    const g = mirror[f] ?? 0;
    const ar = Or[f] ?? 0, ai = Hi[f] ?? 0, ur = Or[g] ?? 0, ui = -(Hi[g] ?? 0);
    const br = Lr[f] ?? 0, bi = Ci[f] ?? 0, vr = Lr[g] ?? 0, vi = -(Ci[g] ?? 0);
    const cr = Tr[f] ?? 0, ci = Ti[f] ?? 0;
    const aurf = aur[f] ?? 0, auif = aui[f] ?? 0, avrf = avr[f] ?? 0, avif = avi[f] ?? 0;
    const burf = bur[f] ?? 0, buif = bui[f] ?? 0, bvrf = bvr[f] ?? 0, bvif = bvi[f] ?? 0;
    const trf = tr[f] ?? 0, tif = ti[f] ?? 0;
    Zr[f] = ar * aurf - ai * auif + ur * avrf - ui * avif + br * burf - bi * buif + vr * bvrf - vi * bvif + cr * trf - ci * tif;
    Zi[f] = ar * auif + ai * aurf + ur * avif + ui * avrf + br * buif + bi * burf + vr * bvif + vi * bvrf + cr * tif + ci * trf;
  }
  inverse(Zr, Zi);
}

const SLACK = 2e-6;
/** @param {number} n @param {number} sum @param {number} [all] */
const dust = (n, sum, all = sum) => Math.max(4e-12 * all, sum < 2 ** 53 ? 0 : (n + 3) * 1.2e-10 * sum);
const FEW = 32;

/** @param {BodyRules} body @param {number} n @param {number} w @param {number} enough @param {ScratchRoom} R */
function off({ at, low, high, bare }, n, w, enough, { RANGE, BODY }) {
  const u = ((RANGE[w + n] ?? 0) - (RANGE[w] ?? 0)) / n;
  let bad = 0;
  for (let k = 0; k < at.length; k++) {
    const b = BODY[w + (at[k] ?? 0)] ?? 0;
    if ((b <= (low[k] ?? 0) * u || b >= (high[k] ?? 0) * u || Math.abs(b) <= (bare[k] ?? 0) * u) && ++bad >= enough) break;
  }
  return bad;
}

/** @param {PreparedQuery} q @param {CandleBlock} block @param {number} first @param {number} last @param {number} quiet @param {number} cut @param {(i: number, most: number) => number} offer */
function sift(q, block, first, last, quiet, cut, offer) {
  const { n: total } = block, { n } = q, m = 4 * n, fft = plan(sizeFor(n)), R = roomOf(fft.size), { SUM, SQ, EN, QUIET, Zr, Zi } = R;
  const step = fft.size - n + 1, want = n > 2 && last - first > FEW ? spectrum(q, fft) : null;
  for (let from = first; from < last; from += step) {
    const size = Math.min(fft.size, total - from), end = Math.min(step, last - from);
    fill(block, from, size, R);
    if ((QUIET[size] ?? 0) > size - end + quiet) {
      let w = 0;
      while (w < end && (QUIET[w + n] ?? 0) - (QUIET[w] ?? 0) > quiet) w++;
      if (w === end) continue;
    }
    if (want) convolve(want, fft, R);
    const sqSize = SQ[size] ?? 0, flat = dust(n, sqSize), bare = dust(n, EN[size] ?? 0, sqSize);
    for (let w = 0; w < end; w++) {
      if ((QUIET[w + n] ?? 0) - (QUIET[w] ?? 0) > quiet) continue;
      const sum = (SUM[w + n] ?? 0) - (SUM[w] ?? 0), sq = (SQ[w + n] ?? 0) - (SQ[w] ?? 0);
      const spread = sq - sum * sum / m, all = (EN[w + n] ?? 0) - (EN[w] ?? 0);
      if (!(want && spread > flat && spread > 1e-9 * sq && all > bare)) { cut = offer(from + w, Infinity); continue; }
      let most = 0.5 * (Zr[w] ?? 0) / Math.sqrt(spread) + 0.5 * (Zi[w] ?? 0) / Math.sqrt(all) + SLACK;
      if (most > cut && q.fine) most -= q.fine * off(q.body, n, w, (most - cut) / q.fine, R);
      if (most > cut) cut = offer(from + w, most);
    }
  }
}

export const LEFT = 1, RIGHT = 2;
/** @param {number} k */
const most = k => k > 0 ? Math.floor(k) : 0;
/** Quét mọi đoạn bắt đầu trong [begin, starts), trả về tối đa keep đoạn tốt nhất trên floor.
 * @param {PreparedQuery} q @param {CandleBlock} block @param {number} starts @param {number} [keep] @param {number} [floor] @param {ScanHit[]} [edges] @param {number} [begin] @param {number} [open] */
export function scan(q, block, starts, keep = 40, floor = 0, edges, begin = 0, open = LEFT | RIGHT) {
  const { px, where } = block, { n } = q, first = Math.max(0, begin | 0), last = Math.min(starts, block.n - n + 1), apart = Math.ceil(n / 2);
  keep = most(keep);
  if (!keep || first >= last) return [];
  /** @type {ScanHit[]} */
  const top = [];
  let cut = floor;
  /** @type {CandidateHit[]} */
  let near = [];
  const from = edges && open & LEFT ? first + apart : 0, to = edges && open & RIGHT ? last - apart : Infinity;
  /** @type {CandidateHit[]} */
  const rim = [];

  /** @param {ScanHit} hit */
  const push = hit => {
    const tail = top[keep - 1];
    if (top.length === keep && tail && worse(hit, tail)) return;
    let at = top.length;
    while (at && worse(/** @type {ScanHit} */ (top[at - 1]), hit)) at--;
    top.splice(at, 0, hit);
    if (top.length > keep) top.pop();
    const lastTop = top[keep - 1];
    if (top.length === keep && lastTop) cut = Math.max(floor, lastTop.score);
  };
  /** Tính cả phần điểm mất vì lệch tín hiệu bối cảnh vào chặn trên. Tốn như nhau với mẫu dài hay ngắn, còn điểm thật của mẫu dài thì rất tốn: nhờ xét
   * trước mà đoạn đứng đầu hàng gần như luôn là đoạn thắng, chỉ phải tính điểm thật cho nó và vài đoạn sát nó.
   * @param {CandidateHit} h */
  const hope = h => {
    if (h.score !== undefined) return true;
    h.left = share(q, px, h.i, cut, where, h.most);
    return h.left > 0 && (h.most *= h.left) > cut;
  };
  /** @param {CandidateHit} h */
  const real = h => h.score ??= score(q, px, h.i, cut, where, h.left);
  const settle = () => {
    if (q.aim && where) near = near.filter(hope);
    const head = near[0], tail = near.at(-1);
    let left = head && tail && (head.i < from || tail.i > to) ? near : null;
    /** @type {number[]} */
    const shaky = [];
    near.sort((a, b) => b.most - a.most);
    while (near.length) {
      /** @type {(CandidateHit & { score: number }) | null} */
      let best = null;
      for (const h of near) {
        if (h.most <= cut || (best && h.most < best.score)) break;
        const sc = real(h), scored = /** @type {CandidateHit & { score: number }} */ (h);
        if (!best || worse(best, { i: h.i, score: sc })) best = scored;
      }
      if (!best || !(best.score > cut)) break;
      const chosen = best;
      push({ i: chosen.i, score: chosen.score });
      near = near.filter(h => Math.abs(h.i - chosen.i) >= apart);
      if (left) if (chosen.i >= from && chosen.i <= to && shaky.every(i => Math.abs(i - chosen.i) >= 2 * apart)) left = left.filter(h => h === chosen || Math.abs(h.i - chosen.i) >= apart); else shaky.push(chosen.i);
    }
    if (left) for (const h of left) if (h.most > cut) rim.push(h);
    near = [];
  };
  /** @param {number} i @param {number} m */
  const offer = (i, m) => {
    const exact = m === Infinity ? (m = score(q, px, i, cut, where)) : undefined;
    const prev = near.at(-1);
    if (m > cut && prev && i - prev.i >= apart) settle();
    if (m > cut) near.push({ i, most: m, score: exact });
    return cut;
  };

  const { kernel } = block, quiet = Math.floor(n * MAX_IDLE);
  if (kernel?.fits(n)) kernel.sift(q, block, first, last, quiet, cut, offer); else sift(q, block, first, last, quiet, cut, offer);
  settle();
  if (edges) for (const h of rim) if (h.most > cut && real(h) > cut) edges.push({ i: h.i, score: real(h) });
  return top;
}
/** @param {ScanHit} a @param {ScanHit} b */
const worse = (a, b) => a.score < b.score || (a.score === b.score && a.i > b.i);

/** @param {{ px: PriceSeries, n: number }} block @param {number} starts @param {number} ahead @returns {[number, number]} */
export function rises({ px, n }, starts, ahead) {
  let up = 0, down = 0;
  for (let a = 3, b = 3 + 4 * ahead, end = 4 * Math.min(starts, n - ahead); a < end; a += 4, b += 4) {
    const move = (px[b] ?? 0) - (px[a] ?? 0);
    up += -move >>> 31; down += move >>> 31; // giá dưới 2^30 nên hiệu nằm gọn trong 32 bit: đếm bằng bit dấu, khỏi rẽ nhánh
  }
  return [up, down];
}

/** @param {string} [a] @param {string} [b] */
const text = (a = '', b = '') => a < b ? -1 : a > b ? 1 : 0;
/** @param {MergeableHit} hit */
const asset = ({ store: s }) => typeof s === 'string' ? s : s?.asset ?? '';
/** @param {MergeableHit} a @param {MergeableHit} b */
const order = (a, b) => b.score - a.score || text(asset(a), asset(b)) || text(a.tf, b.tf) || a.i - b.i;

/** @template {MergeableHit} T @param {readonly T[]} hits @param {number} n @param {number} [keep] */
export function merge(hits, n, keep = 20) {
  /** @type {T[]} */
  const out = [];
  keep = most(keep);
  for (const h of [...hits].sort(order)) {
    if (out.length === keep) break;
    if (!out.some(o => o.store === h.store && o.tf === h.tf && Math.abs(o.i - h.i) < n / 2)) out.push(h);
  }
  return out;
}

/** @param {number} s */
const below = s => s > 0 ? Math.max(0, s - Number.EPSILON * Math.max(1, s)) : 0;
/** @template {MergeableHit} [T=SearchHit] */
export class Best {
  /** @param {number} n @param {number} [keep] */
  constructor(n, keep = 20) {
    this.n = n; this.keep = most(keep);
    /** @type {T[]} */ this.all = [];
    /** @type {T[]} */ this.apart = [];
    this.floor = 0;
  }
  /** @param {readonly T[]} hits */
  add(hits) {
    if (!this.keep) return;
    for (const h of hits) this.all.push(h);
    this.apart = merge([...this.apart, ...hits], this.n, 2 * this.keep);
    const tail = this.apart.at(-1);
    if (this.apart.length === 2 * this.keep && tail) this.floor = below(tail.score);
  }
  list() { return merge(this.all, this.n, this.keep); }
}

/** @param {number} close @param {PriceSeries | null | undefined} after @returns {OutcomeSummary | null} */
export function outcome(close, after) {
  if (!(Number.isFinite(close) && close > 0) || !after?.length || after.length % 4) return null;
  let hi = -Infinity, lo = Infinity;
  for (let j = 0; j < after.length; j += 4) { hi = Math.max(hi, after[j + 1] ?? 0); lo = Math.min(lo, after[j + 2] ?? 0); }
  const endClose = after[after.length - 1] ?? 0;
  const change = (endClose / close - 1) * 100, high = (hi / close - 1) * 100, low = (lo / close - 1) * 100;
  return Number.isFinite(change) && Number.isFinite(high) && Number.isFinite(low) ? { bars: after.length / 4, change, high, low } : null;
}

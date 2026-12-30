// Quét và gộp đoạn giống mẫu nhất (chạy độc lập trình duyệt trong worker/Node).
// @scar SCAR-MATCH-01 | Đau: sót hạng 3 ở top 20 do lọc ranh giới | Bẫy: chỉ đối chứng từng khối
// @reflex So khớp tuyệt đối 20 đoạn với tests/oracle.js | Canh: tests/match.test.js
// @scar SCAR-MATCH-02 | Đau: mẫu 9999 nến chậm 7–23s vì gửi thừa biên | Bẫy: gửi mọi đoạn mép
// @reflex Chỉ gửi đoạn biên thực sự có thể đổi hạng | Canh: tests/match.test.js
// @scar SCAR-MATCH-03 | Đau: ôm 39 MB nến kèm kết quả thừa | Bẫy: giữ nến cho mọi ứng viên
// @reflex Chỉ giữ nến cho đoạn còn cơ hội lọt top | Canh: tests/match.test.js
import { OHLC, assertSlice } from './candles.js';
import { SpacingFilter, TopKHeap } from './ds.js';
import { clearFftPlans, plan, sizeFor } from './fft.js';
import { score, share } from './score.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
export const LEFT = 1;
export const RIGHT = 2;

const MAX_IDLE = 0.25;
const SLACK = 2e-6;
const FEW = 32;

/** @param {number} size @returns {ComplexPair} */
const pair = size => [new Float64Array(size), new Float64Array(size)];

/** @param {number} size @returns {ScratchRoom} */
function createRoom(size) {
  const [Or, Hi] = pair(size);
  const [Lr, Ci] = pair(size);
  const [Tr, Ti] = pair(size);
  const [Zr, Zi] = pair(size);
  const [SUM, SQ] = pair(size + 1);
  const [EN, RANGE] = pair(size + 1);
  return { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi, SUM, SQ, EN, RANGE, QUIET: new Int32Array(size + 1), BODY: new Float64Array(size) };
}

/** Ngân sách RAM tối đa cho bộ đệm nháp FFT (16 MiB). */
export const MAX_ROOM_BYTES = 16 * 1024 * 1024;
/** @type {Map<number, { room: ScratchRoom, bytes: number }>} */
const rooms = new Map();
let roomBytes = 0;

/** @param {ScratchRoom} r */
const bytesOfRoom = r => (
  r.Or.byteLength + r.Hi.byteLength + r.Lr.byteLength + r.Ci.byteLength
  + r.Tr.byteLength + r.Ti.byteLength + r.Zr.byteLength + r.Zi.byteLength
  + r.SUM.byteLength + r.SQ.byteLength + r.EN.byteLength + r.RANGE.byteLength
  + r.QUIET.byteLength + r.BODY.byteLength
);

/** Giải phóng toàn bộ bộ đệm nháp FFT và kế hoạch FFT (gọi khi khoá phiên hoặc worker nhàn rỗi). */
export function clearScratchCaches() {
  rooms.clear();
  roomBytes = 0;
  clearFftPlans();
}

/** Dung lượng byte hiện giữ bởi bộ đệm nháp rooms. */
export function scratchCacheBytes() {
  return roomBytes;
}

/** @param {number} size */
const roomOf = size => {
  const hit = rooms.get(size);
  if (hit) {
    rooms.delete(size);
    rooms.set(size, hit);
    return hit.room;
  }
  const room = createRoom(size);
  const bytes = bytesOfRoom(room);
  if (bytes <= MAX_ROOM_BYTES) {
    while (roomBytes + bytes > MAX_ROOM_BYTES && rooms.size > 0) {
      const oldestKey = rooms.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = rooms.get(oldestKey);
      rooms.delete(oldestKey);
      if (oldest) roomBytes -= oldest.bytes;
    }
    rooms.set(size, { room, bytes });
    roomBytes += bytes;
  }
  return room;
};

/** Phổ của từng mẫu: quét khối nào cũng cần, mà cả lượt tìm chỉ có một mẫu. @type {WeakMap<PreparedQuery, MixedSpectrum>} */
const spectra = new WeakMap();
/** @param {PreparedQuery} q @param {ReturnType<typeof plan>} fft @returns {MixedSpectrum} */
function spectrum(q, { size, forward }) {
  const known = spectra.get(q);
  if (known) return known;
  const { n, path, shape } = q;
  assertSlice(shape, 0, 3 * n);
  assertSlice(path, 0, STRIDE * n);
  /** @type {[ComplexPair, ComplexPair, ComplexPair, ComplexPair, ComplexPair]} */
  const cols = [pair(size), pair(size), pair(size), pair(size), pair(size)];
  for (let k = 0; k < n; k++) {
    const body = /** @type {number} */ (shape[3 * k]);
    const up = /** @type {number} */ (shape[3 * k + 1]);
    const down = /** @type {number} */ (shape[3 * k + 2]);
    const vals = [down - body, up, -down, body + down, -up - down];
    for (let j = 0; j < 5; j++) {
      const col = /** @type {ComplexPair} */ (cols[j]);
      col[0][k] = j < 4 ? /** @type {number} */ (path[STRIDE * k + j]) / size : 0;
      col[1][k] = -/** @type {number} */ (vals[j]) / size;
    }
  }
  for (const [re, im] of cols) {
    forward(re, im);
    for (let f = 0; f < size; f++) im[f] = -/** @type {number} */ (im[f]);
  }
  /** @param {ComplexPair} a @param {ComplexPair} b @returns {[F64, F64, F64, F64]} */
  const mix = ([ar, ai], [br, bi]) => [
    ar.map((v, f) => (v + /** @type {number} */ (bi[f])) / 2),
    ai.map((v, f) => (v - /** @type {number} */ (br[f])) / 2),
    ar.map((v, f) => (v - /** @type {number} */ (bi[f])) / 2),
    ai.map((v, f) => (v + /** @type {number} */ (br[f])) / 2),
  ];
  /** @type {MixedSpectrum} */
  const all = [...mix(cols[0], cols[1]), ...mix(cols[2], cols[3]), ...cols[4]];
  spectra.set(q, all);
  return all;
}

/** @param {CandleBlock} block @param {number} from @param {number} len @param {ScratchRoom} R */
function fill({ px, idle }, from, len, { Or, Hi, Lr, Ci, Tr, Ti, SUM, SQ, EN, RANGE, QUIET, BODY }) {
  assertSlice(px, STRIDE * from, STRIDE * len);
  assertSlice(idle, from, len);
  const ref = len > 0 ? /** @type {number} */ (px[STRIDE * from]) : 0;
  for (let k = 0, j = STRIDE * from; k < len; k++, j += STRIDE) {
    const o = /** @type {number} */ (px[j + OPEN]) - ref;
    const h = /** @type {number} */ (px[j + HIGH]) - ref;
    const l = /** @type {number} */ (px[j + LOW]) - ref;
    const c = /** @type {number} */ (px[j + CLOSE]) - ref;
    const top = o > c ? o : c;
    const body = c - o;
    const up = h - top;
    const down = o + c - top - l;
    Or[k] = o;
    Hi[k] = h;
    Lr[k] = l;
    Ci[k] = c;
    Tr[k] = top;
    BODY[k] = body;
    SUM[k + 1] = /** @type {number} */ (SUM[k]) + (o + h + l + c);
    SQ[k + 1] = /** @type {number} */ (SQ[k]) + (o * o + h * h + l * l + c * c);
    EN[k + 1] = /** @type {number} */ (EN[k]) + (body * body + up * up + down * down);
    RANGE[k + 1] = /** @type {number} */ (RANGE[k]) + (h - l);
    QUIET[k + 1] = /** @type {number} */ (QUIET[k]) + /** @type {number} */ (idle[from + k]);
  }
  for (const a of [Or, Hi, Lr, Ci, Tr]) a.fill(0, len);
  Ti.fill(0);
}

/** @param {MixedSpectrum} spec @param {ReturnType<typeof plan>} fft @param {ScratchRoom} R */
function convolve([aur, aui, avr, avi, bur, bui, bvr, bvi, tr, ti], { size, mirror, forward, inverse }, { Or, Hi, Lr, Ci, Tr, Ti, Zr, Zi }) {
  assertSlice(mirror, 0, size);
  assertSlice(Or, 0, size);
  assertSlice(aur, 0, size);
  forward(Or, Hi);
  forward(Lr, Ci);
  forward(Tr, Ti);
  for (let f = 0; f < size; f++) {
    const g = /** @type {number} */ (mirror[f]);
    const ar = /** @type {number} */ (Or[f]);
    const ai = /** @type {number} */ (Hi[f]);
    const ur = /** @type {number} */ (Or[g]);
    const ui = -/** @type {number} */ (Hi[g]);
    const br = /** @type {number} */ (Lr[f]);
    const bi = /** @type {number} */ (Ci[f]);
    const vr = /** @type {number} */ (Lr[g]);
    const vi = -/** @type {number} */ (Ci[g]);
    const cr = /** @type {number} */ (Tr[f]);
    const ci = /** @type {number} */ (Ti[f]);
    const aurf = /** @type {number} */ (aur[f]);
    const auif = /** @type {number} */ (aui[f]);
    const avrf = /** @type {number} */ (avr[f]);
    const avif = /** @type {number} */ (avi[f]);
    const burf = /** @type {number} */ (bur[f]);
    const buif = /** @type {number} */ (bui[f]);
    const bvrf = /** @type {number} */ (bvr[f]);
    const bvif = /** @type {number} */ (bvi[f]);
    const trf = /** @type {number} */ (tr[f]);
    const tif = /** @type {number} */ (ti[f]);
    Zr[f] = ar * aurf - ai * auif + ur * avrf - ui * avif + br * burf - bi * buif + vr * bvrf - vi * bvif + cr * trf - ci * tif;
    Zi[f] = ar * auif + ai * aurf + ur * avif + ui * avrf + br * buif + bi * burf + vr * bvif + vi * bvrf + cr * tif + ci * trf;
  }
  inverse(Zr, Zi);
}

/** @param {number} n @param {number} sum @param {number} [all] */
const dust = (n, sum, all = sum) => Math.max(4e-12 * all, sum < 2 ** 53 ? 0 : (n + 3) * 1.2e-10 * sum);

/** @param {BodyRules} body @param {number} n @param {number} w @param {number} enough @param {ScratchRoom} R */
function countBodyOff({ at, low, high, bare }, n, w, enough, { RANGE, BODY }) {
  const u = (/** @type {number} */ (RANGE[w + n]) - /** @type {number} */ (RANGE[w])) / n;
  let bad = 0;
  for (let k = 0; k < at.length; k++) {
    const b = /** @type {number} */ (BODY[w + /** @type {number} */ (at[k])]);
    if ((b <= /** @type {number} */ (low[k]) * u || b >= /** @type {number} */ (high[k]) * u || Math.abs(b) <= /** @type {number} */ (bare[k]) * u) && ++bad >= enough) break;
  }
  return bad;
}

/** @param {PreparedQuery} q @param {CandleBlock} block @param {number} first @param {number} last @param {number} quiet @param {number} cut @param {(i: number, most: number) => number} offer */
function sift(q, block, first, last, quiet, cut, offer) {
  const { n: total } = block;
  const { n } = q;
  const m = STRIDE * n;
  const fft = plan(sizeFor(n));
  const R = roomOf(fft.size);
  const { SUM, SQ, EN, QUIET, Zr, Zi } = R;
  const step = fft.size - n + 1;
  const want = n > 2 && last - first > FEW ? spectrum(q, fft) : null;

  for (let from = first; from < last; from += step) {
    const size = Math.min(fft.size, total - from);
    const end = Math.min(step, last - from);
    fill(block, from, size, R);
    if (/** @type {number} */ (QUIET[size]) > size - end + quiet) {
      let w = 0;
      while (w < end && /** @type {number} */ (QUIET[w + n]) - /** @type {number} */ (QUIET[w]) > quiet) w++;
      if (w === end) continue;
    }
    if (want) convolve(want, fft, R);
    const sqSize = /** @type {number} */ (SQ[size]);
    const flat = dust(n, sqSize);
    const bare = dust(n, /** @type {number} */ (EN[size]), sqSize);
    for (let w = 0; w < end; w++) {
      if (/** @type {number} */ (QUIET[w + n]) - /** @type {number} */ (QUIET[w]) > quiet) continue;
      const sum = /** @type {number} */ (SUM[w + n]) - /** @type {number} */ (SUM[w]);
      const sq = /** @type {number} */ (SQ[w + n]) - /** @type {number} */ (SQ[w]);
      const spread = sq - sum * sum / m;
      const all = /** @type {number} */ (EN[w + n]) - /** @type {number} */ (EN[w]);
      if (!(want && spread > flat && spread > 1e-9 * sq && all > bare)) {
        cut = offer(from + w, Infinity);
        continue;
      }
      let most = 0.5 * /** @type {number} */ (Zr[w]) / Math.sqrt(spread) + 0.5 * /** @type {number} */ (Zi[w]) / Math.sqrt(all) + SLACK;
      if (most > cut && q.fine) most -= q.fine * countBodyOff(q.body, n, w, (most - cut) / q.fine, R);
      if (most > cut) cut = offer(from + w, most);
    }
  }
}

/** @param {number} k */
const mostInt = k => (k > 0 ? Math.floor(k) : 0);
/** @param {ScanHit} a @param {ScanHit} b */
const worse = (a, b) => a.score < b.score || (a.score === b.score && a.i > b.i);

/** Quét [begin, starts), trả tối đa keep đoạn tốt nhất trên floor bằng TopKHeap O(log K).
 * @param {PreparedQuery} q @param {CandleBlock} block @param {number} starts @param {number} [keep]
 * @param {number} [floor] @param {ScanHit[]} [edges] @param {number} [begin] @param {number} [open] */
export function scan(q, block, starts, keep = 40, floor = 0, edges, begin = 0, open = LEFT | RIGHT) {
  const { px, where, kernel } = block;
  const { n } = q;
  const first = Math.max(0, begin | 0);
  const last = Math.min(starts, block.n - n + 1);
  const apart = Math.ceil(n / 2);
  const limit = mostInt(keep);
  if (!limit || first >= last) return [];

  /** @type {TopKHeap<ScanHit>} */
  const top = new TopKHeap(limit, worse);
  let cut = floor;
  /** @type {CandidateHit[]} */
  let near = [];
  /** @type {CandidateHit[]} */
  const rim = [];
  const from = edges && (open & LEFT) ? first + apart : 0;
  const to = edges && (open & RIGHT) ? last - apart : Infinity;

  /** @param {ScanHit} hit */
  const push = hit => {
    if (!top.push(hit)) return;
    const worst = top.peek();
    if (top.full && worst) cut = Math.max(floor, worst.score - Number.EPSILON * Math.max(1, Math.abs(worst.score)));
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
    const head = near[0];
    const tail = near.at(-1);
    let left = head && tail && (head.i < from || tail.i > to) ? near : null;
    /** @type {number[]} */
    const shaky = [];
    near.sort((a, b) => b.most - a.most);
    while (near.length) {
      /** @type {(CandidateHit & { score: number }) | null} */
      let best = null;
      for (const h of near) {
        if (h.most <= cut || (best && h.most < best.score)) break;
        const sc = real(h);
        const scored = /** @type {CandidateHit & { score: number }} */ (h);
        if (!best || worse(best, { i: h.i, score: sc })) best = scored;
      }
      if (!best || !(best.score > cut)) break;
      const chosen = best;
      push({ i: chosen.i, score: chosen.score });
      near = near.filter(h => Math.abs(h.i - chosen.i) >= apart);
      if (left) {
        const safe = chosen.i >= from && chosen.i <= to && shaky.every(i => Math.abs(i - chosen.i) >= 2 * apart);
        if (safe) left = left.filter(h => h === chosen || Math.abs(h.i - chosen.i) >= apart);
        else shaky.push(chosen.i);
      }
    }
    if (left) {
      for (const h of left) if (h.most > cut) rim.push(h);
    }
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

  const quiet = Math.floor(n * MAX_IDLE);
  if (kernel?.fits(n)) kernel.sift(q, block, first, last, quiet, cut, offer);
  else sift(q, block, first, last, quiet, cut, offer);
  settle();

  if (edges) {
    for (const h of rim) if (h.most > cut && real(h) > cut) edges.push({ i: h.i, score: real(h) });
  }
  return top.toSortedArray();
}

/** @param {{ px: PriceSeries, n: number }} block @param {number} starts @param {number} ahead @returns {[number, number]} */
export function rises({ px, n }, starts, ahead) {
  if (!Number.isInteger(ahead) || ahead <= 0) return [0, 0];
  const count = Math.min(starts, n - ahead);
  if (count <= 0) return [0, 0];
  assertSlice(px, 0, STRIDE * (count + ahead));
  let up = 0;
  let down = 0;
  const end = STRIDE * count;
  for (let a = CLOSE, b = CLOSE + STRIDE * ahead; a < end; a += STRIDE, b += STRIDE) {
    // So sánh đại số trực tiếp để đúng cả với số thực (0 < move < 1) lẫn biên vượt 32 bit.
    const move = /** @type {number} */ (px[b]) - /** @type {number} */ (px[a]);
    if (move > 0) up++;
    else if (move < 0) down++;
  }
  return [up, down];
}

/** @param {string} [a] @param {string} [b] */
const text = (a = '', b = '') => (a < b ? -1 : a > b ? 1 : 0);
/** @param {MergeableHit} hit */
const asset = ({ store: s }) => (typeof s === 'string' ? s : s?.asset ?? '');
/** @param {MergeableHit} a @param {MergeableHit} b */
const order = (a, b) => b.score - a.score || text(asset(a), asset(b)) || text(a.tf, b.tf) || a.i - b.i;

/** Gộp kết quả không chồng lấn bằng SpacingFilter O(1) cho mỗi ứng viên.
 * @template {MergeableHit} T @param {readonly T[]} hits @param {number} n @param {number} [keep] */
export function merge(hits, n, keep = 20) {
  const limit = mostInt(keep);
  if (!limit) return [];
  const filter = new SpacingFilter(n / 2);
  /** @type {T[]} */
  const out = [];
  for (const h of hits.toSorted(order)) {
    if (!filter.accept(h.store, h.tf, h.i)) continue;
    out.push(h);
    if (out.length === limit) break;
  }
  return out;
}

/** @param {number} s */
const below = s => (s > 0 ? Math.max(0, s - Number.EPSILON * Math.max(1, s)) : 0);

/** @template {MergeableHit} [T=SearchHit] */
export class Best {
  /** @type {T[]} */ all = [];
  /** @type {T[]} */ apart = [];
  floor = 0;

  /** @param {number} n @param {number} [keep] */
  constructor(n, keep = 20) {
    this.n = n;
    this.keep = mostInt(keep);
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
  if (!(Number.isFinite(close) && close > 0) || !after?.length || after.length % STRIDE) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let j = 0; j < after.length; j += STRIDE) {
    hi = Math.max(hi, /** @type {number} */ (after[j + HIGH]));
    lo = Math.min(lo, /** @type {number} */ (after[j + LOW]));
  }
  const endClose = /** @type {number} */ (after[after.length - 1]);
  const change = (endClose / close - 1) * 100;
  const high = (hi / close - 1) * 100;
  const low = (lo / close - 1) * 100;
  return Number.isFinite(change) && Number.isFinite(high) && Number.isFinite(low)
    ? { bars: after.length / STRIDE, change, high, low }
    : null;
}

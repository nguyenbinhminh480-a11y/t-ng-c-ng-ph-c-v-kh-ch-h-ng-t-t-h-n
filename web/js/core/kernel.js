// Nhân WebAssembly SIMD: giải mã khối và sàng các đoạn (mã nguồn ở tools/kernel/scan.c).
// @scar SCAR-WASM-01 | Đau: mẫu 1–4 nến đầu khối bị sót hạng 1 | Bẫy: đẩy [0,14) vào WASM
// @reflex Tính thẳng [first,14) trong JS trước khi gọi nhân | Canh: tests/kernel.test.js
// @scar SCAR-WASM-02 | Đau: WASM hỏng lặng lẽ rơi về JS chậm 2x | Bẫy: nuốt lỗi nạp nhân
// @reflex Kiểm đủ chữ ký và khớp kết quả với JS | Canh: tests/kernel.test.js
// @scar SCAR-WASM-03 | Đau: tràn Int32 khi khoảng giá > SAFE_SPAN | Bẫy: bỏ kiểm span
// @reflex Chuyển về đường JS khi vượt SAFE_SPAN | Canh: tests/kernel.test.js
import { MOST as PRICE_TOP, UserError } from './candles.js';
import { LEVELS, LOW, ONE, PAIR, SIGN, SLOTS, header, place, unpack } from './codec.js';
import { plan } from './fft.js';
import { CODE } from './kernel-code.js';
import { CTX_LEN } from './score.js';

const TW = 0, KP = 1, KS = 2, MP = 3, MS = 4, EDGE = 5, AT = 6, MOST = 7, NEXT = 8, KIND = 9, AIM = 10;
const FEW = 4, WIDE = 516, TOP = 4096; // cùng nghĩa với FEW, MARKED + 4 và TOP trong scan.c
const SAFE_SPAN = 0x1fffffff; // khoảng giá lớn tới đâu thì phép cộng số 32 bit của nhân chắc chắn không tràn
const LONGEST = 3500; // mẫu dài hơn thì mỗi lần biến đổi chỉ xét thêm được vài trăm đoạn, JavaScript với cỡ biến đổi lớn hơn lại nhanh hơn
/** Cỡ biến đổi Fourier cho mẫu n nến: cỡ lớn thì ít phải tính lại phần chồng giữa hai khúc, cỡ nhỏ thì mỗi khúc rẻ hơn. Hoà nhau ở khoảng 200 nến.
 * @param {number} n */
const sizeOf = n => n <= 200 ? 1024 : TOP;
const LARGE = 300_000, SPARE = 55e5;
/** @param {number} x */
const even = x => (x + 15) & ~15;
/** Khung gộp ra nằm ngay sau khối n nến có dãy "nến im" bắt đầu ở quiet. @param {number} quiet @param {number} n */
const folded = (quiet, n) => even(quiet + n + 16);
/** Giá trị lớn nhất có thể sinh từ các bảng ký hiệu của nhóm [g0, g1). Trong header(), T luôn xếp theo s tăng dần nên phần tử cuối là max.
 * @param {I32} T @param {I32} map @param {number} g0 @param {number} g1 @param {I32} V @param {U8} L @param {number} shift @param {number} sign */
const maxOf = (T, map, g0, g1, V, L, shift, sign) => {
  let m = 0;
  for (let i = g0 * LEVELS; i < g1 * LEVELS; i++) {
    const off = map[i] ?? -1;
    if (off < 0) continue;
    const s = (T[off + SLOTS - 1] ?? 0) & 255;
    if (s >= V.length || s >= L.length) return Infinity;
    const l = L[s] ?? 0;
    const v = ((V[s] ?? 0) >>> shift) + (l > sign ? (1 << (l - sign)) - 1 : 0);
    if (v > m) m = v;
  }
  return m;
};
/** Khoảng [min, max] số bit lẻ mỗi ký hiệu trong các bảng của nhóm [g0, g1); T xếp tăng dần theo s và L đơn điệu không giảm.
 * @param {I32} T @param {I32} map @param {number} g0 @param {number} g1 @param {U8} L @returns {[number, number]} */
const bitSpan = (T, map, g0, g1, L) => {
  let lo = 32, hi = 0;
  for (let i = g0 * LEVELS; i < g1 * LEVELS; i++) {
    const off = map[i] ?? -1;
    if (off < 0) continue;
    const a = L[(T[off] ?? 0) & 255] ?? 0, b = L[(T[off + SLOTS - 1] ?? 0) & 255] ?? 0;
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return [lo === 32 ? 0 : lo, hi];
};
/** Đếm tổng bit lẻ tiêu thụ từ mảng nến sống px theo từng quãng bước giá (không rẽ nhánh trên đường unit=1); trả -1 nếu nến vô lý.
 * @param {I32} px @param {readonly CodecStep[]} steps @param {number} rStart */
const countSpareBits = (px, steps, rStart) => {
  const clz = Math.clz32;
  let used = rStart;
  for (let s = 0; s < steps.length; s++) {
    const step = steps[s];
    if (!step) return -1;
    const { at, end, close, unit } = step, lim = Math.floor(PRICE_TOP / unit);
    let prev = close | 0;
    if (unit === 1) {
      for (let i = at, j = 4 * at; i < end; i++, j += 4) {
        const o = (px[j] ?? 0) | 0, h = (px[j + 1] ?? 0) | 0, l = (px[j + 2] ?? 0) | 0, c = (px[j + 3] ?? 0) | 0;
        if (l < 1 || h > lim || h < o || h < c || l > o || l > c) return -1;
        const rng = h - l | 0, t = c - o | 0, st = t >> 31, ab = (t ^ st) - st | 0, room = rng - ab | 0;
        const u = h - (o + (t & ~st)) | 0, d = room - u | 0;
        const m1 = ab - room >> 31, d1 = (ab & m1) | (room & ~m1);
        const m2 = u - d >> 31, d2 = (u & m2) | (d & ~m2);
        const dg = o - prev | 0, sg = dg >> 31, g = (dg ^ sg) - sg | 0;
        used += 116 - clz(rng | 7) - clz(d1 | 7) - clz(d2 | 7) - clz(g | 7) + ((ab | -ab) >>> 31);
        prev = c;
      }
    } else {
      for (let i = at, j = 4 * at; i < end; i++, j += 4) {
        const o = (px[j] ?? 0) / unit, h = (px[j + 1] ?? 0) / unit, l = (px[j + 2] ?? 0) / unit, c = (px[j + 3] ?? 0) / unit;
        if (l < 1 || h > lim || h < o || h < c || l > o || l > c) return -1;
        const oi = o | 0, hi = h | 0, li = l | 0, ci = c | 0;
        const rng = hi - li | 0, t = ci - oi | 0, st = t >> 31, ab = (t ^ st) - st | 0, room = rng - ab | 0;
        const u = hi - (oi + (t & ~st)) | 0, d = room - u | 0;
        const m1 = ab - room >> 31, d1 = (ab & m1) | (room & ~m1);
        const m2 = u - d >> 31, d2 = (u & m2) | (d & ~m2);
        const dg = oi - prev | 0, sg = dg >> 31, g = (dg ^ sg) - sg | 0;
        used += 116 - clz(rng | 7) - clz(d1 | 7) - clz(d2 | 7) - clz(g | 7) + ((ab | -ab) >>> 31);
        prev = ci;
      }
    }
  }
  return used;
};

/** @param {WebAssembly.Exports} r @returns {r is WasmExports & WebAssembly.Exports} */
const isWasm = r => r['memory'] instanceof WebAssembly.Memory && 'heap slot block begin ranges within gaps state fold sample sieve'.split(' ').every(k => typeof r[k] === 'function');

const NEVER = /^(?:Compile|Link|Reference)Error$/; // máy này không chạy được mã máy: thôi hẳn. Lỗi khác, như hết bộ nhớ, thì lần sau thử lại
/** @type {Promise<Kernel | null> | undefined} */
let job;
export const kernel = () => job ??= make().catch((/** @type {unknown} */ e) => {
  if (!(e instanceof Error && NEVER.test(e.name))) job = undefined;
  return null;
});
export async function make() {
  const packed = new Blob([Uint8Array.from(atob(CODE), c => c.charCodeAt(0))]).stream();
  const { instance } = await WebAssembly.instantiateStreaming(new Response(packed.pipeThrough(new DecompressionStream('deflate')), { headers: { 'content-type': 'application/wasm' } }));
  if (!isWasm(instance.exports)) throw new Error('Mã máy tăng tốc bị thiếu hàm cần thiết');
  return new Kernel(instance.exports);
}

/** @implements {KernelLike} */
class Kernel {
  /** @type {WasmExports} */ #run;
  /** @type {number} */ #px;
  /** @type {PreparedQuery | undefined} */ #aim;
  /** @type {I32 | undefined} */ #now;
  #turned = 4; // đã có hệ số xoay cho những cỡ tới chừng này
  /** @param {WasmExports} run */
  constructor(run) {
    this.#run = run;
    this.#px = even(run.heap()) + 16;
    this.#room(this.#px + 17 * LARGE + SPARE);
    /** @type {readonly [I32, U8][]} */
    const kinds = [ONE, SIGN, PAIR];
    kinds.forEach(([least, bits], k) => {
      const to = this.#ints(KIND, 3 * 480).subarray(480 * k);
      least.forEach((v, s) => { to[2 * s] = v; to[2 * s + 1] = bits[s] ?? 0; });
    });
  }
  /** @param {number} bytes */
  #room(bytes) { const { memory } = this.#run, lack = bytes - memory.buffer.byteLength; if (lack > 0) memory.grow(Math.ceil(lack / 65536)); }
  /** @param {number} slot @param {number} n */
  #floats(slot, n) { return new Float32Array(this.#run.memory.buffer, this.#run.slot(slot), n); }
  /** @param {number} slot @param {number} n */
  #ints(slot, n) { return new Int32Array(this.#run.memory.buffer, this.#run.slot(slot), n); }
  /** Hệ số xoay của mọi tầng cho tới cỡ size: cỡ lớn chỉ mẫu dài mới cần, tới lúc đó mới tính. @param {number} size */
  #turns(size) {
    const tw = this.#floats(TW, 2 * TOP);
    for (; this.#turned < size; this.#turned *= 4) for (const m of [1, 2, 3]) {
      const q = this.#turned, at = 2 * (TOP - 4 * q) + 2 * q * (m - 1);
      for (let k = 0; k < q; k++) { const a = Math.PI * m * k / (2 * q); tw[at + k] = Math.cos(a); tw[at + q + k] = Math.sin(a); }
    }
  }
  /** @param {number} n @param {number} quiet @returns {CandleBlock} */
  #open(n, quiet) {
    this.#room(folded(quiet, n) + 17 * (n / 2 + 2)); // chỗ để gộp, dành trước: nới bộ nhớ sau khi đã trao khối thì những dãy nến dưới đây mất hiệu lực
    const { buffer } = this.#run.memory, px = new Int32Array(buffer, this.#px, 4 * n);
    this.#run.block(this.#px, quiet, n); this.#now = px;
    return { n, px, idle: new Uint8Array(buffer, quiet, n), kernel: this };
  }
  /** @param {{ px: PriceSeries }} block */
  #mine({ px }) { if (px !== this.#now) throw new Error('Khối này không còn trong bộ nhớ của nhân'); }

  /** @param {I32} words */
  unpack(words) {
    const f = header(words), { n, live, bits, S, R, W, T, map } = f;
    const wStart = S[1] ?? 0, rStart = S[2] ?? 0;
    if (wStart >= W.length) throw new UserError('Tệp nến bị hỏng');
    const quiet = this.#px + 16 * (n + 4), run = this.#run;
    if (live === 0) {
      if (rStart !== bits) throw new UserError('Tệp nến bị hỏng');
      this.#room(quiet + n + 16);
      const { buffer } = run.memory;
      place(f, S[0] ?? 0, new Int32Array(buffer, this.#px, 4 * n), new Uint8Array(buffer, quiet, n).fill(0));
      return this.#open(n, quiet);
    }
    const maxR = maxOf(T, map, 0, 1, ONE[0], ONE[1], 0, 0);
    const maxD1 = maxOf(T, map, 1, 2, SIGN[0], SIGN[1], 1, 1);
    const maxD2 = maxOf(T, map, 2, 4, PAIR[0], PAIR[1], 1, 0);
    const maxG = maxOf(T, map, 3, 5, PAIR[0], PAIR[1], 1, 0);
    if (maxR > SAFE_SPAN || maxD1 > SAFE_SPAN || maxD2 > SAFE_SPAN) return this.hold(unpack(words));
    const maxSpan = Math.max(maxR, 2 * maxD1) + maxD2;
    let checkSteps = false;
    for (const { unit } of f.steps) {
      const lim = Math.floor(PRICE_TOP / unit), lim32 = Math.floor(0x7fffffff / unit);
      if (maxG > lim32 - lim) return this.hold(unpack(words));
      if (maxG + maxSpan > lim32 - lim) checkSteps = true;
    }
    const [min0, max0] = bitSpan(T, map, 0, 1, ONE[1]);
    const [min1, max1] = bitSpan(T, map, 1, 2, SIGN[1]);
    const [min2, max2] = bitSpan(T, map, 2, 3, PAIR[1]);
    const [min3, max3] = bitSpan(T, map, 3, 5, PAIR[1]);
    if (live * (min0 + min1 + min2 + min3) > bits - rStart) throw new UserError('Tệp nến bị hỏng');
    const rNeedBytes = Math.max(R.byteLength, Math.floor((rStart + live * (max0 + max1 + Math.max(max2, max3) + max3)) / 8) + 8);
    const wRem = W.length - wStart, wNeed = Math.max(wRem, 4 * live + 1);
    // Chặn tệp giả đặt live cực lớn với R nhỏ ép bộ nhớ WASM phình hàng chục MB chỉ để đệm.
    if (rNeedBytes > 16 * 1024 * 1024 && rNeedBytes > 8 * R.byteLength) return this.hold(unpack(words));
    const tables = even(quiet + n + 16), maps = tables + T.byteLength, room = even(maps + map.byteLength), body = room + 4 * live, up = body + 4 * live;
    const wBuf = even(up + 4 * live), rBuf = even(wBuf + 2 * wNeed), rWords = Math.ceil(rNeedBytes / 4);
    this.#room(rBuf + 4 * rWords);
    const { buffer } = run.memory;
    new Int32Array(buffer, tables, T.length).set(T);
    new Int32Array(buffer, maps, map.length).set(map);
    const wView = new Uint16Array(buffer, wBuf, wNeed);
    wView.set(W.subarray(wStart));
    if (wNeed > wRem) wView.fill(0xffff, wRem);
    const rView = new Uint32Array(buffer, rBuf, rWords);
    rView.set(R);
    const qBit = bits >> 5, remBit = bits & 31;
    if (remBit) rView[qBit] = (rView[qBit] ?? 0) & (0xffffffff >>> (32 - remBit));
    rView.fill(0, qBit + (remBit ? 1 : 0));
    run.begin(S[0] ?? 0, rStart, wBuf, rBuf, tables, maps);
    run.ranges(live, room); run.within(live, room, body, 1); run.within(live, room, up, 0);
    if (checkSteps) {
      const bArr = new Int32Array(buffer, body, live), uArr = new Int32Array(buffer, up, live), dArr = new Int32Array(buffer, room, live);
      for (const { at, end, unit } of f.steps) {
        const lim = Math.floor(PRICE_TOP / unit), lim32 = Math.floor(0x7fffffff / unit);
        if (maxG + maxSpan <= lim32 - lim) continue;
        const hiLim = lim32 - lim - maxG, loLim = lim32 - maxG;
        for (let i = at; i < end; i++) {
          const t = bArr[i] ?? 0, u = uArr[i] ?? 0, d = dArr[i] ?? 0;
          const hi = (t > 0 ? t : 0) + u, lo = (t < 0 ? -t : 0) + d;
          if (u < 0 || d < 0 || hi > hiLim || lo > loLim) return this.hold(unpack(words));
        }
      }
    }
    for (const { at, end, close, unit } of f.steps) run.gaps(body, up, room, at, end, close, unit, this.#px);
    const endState = run.state();
    if (endState !== LOW) throw new UserError('Tệp nến bị hỏng');
    const outPx = new Int32Array(buffer, this.#px, 4 * n);
    // Đối chiếu tổng bit lẻ tiêu thụ từ kết quả giải mã với bits khai báo; lệch thì hạ về đường JS kiểm biên tuyệt đối.
    if (countSpareBits(outPx, f.steps, rStart) !== bits) return this.hold(unpack(words));
    place(f, endState, outPx, new Uint8Array(buffer, quiet, n).fill(0));
    return this.#open(n, quiet);
  }
  /** Gộp khối đang giữ, xem fold() trong frame.js: count nến ra, nến đầu gộp tới nến head, mỗi nến sau thêm many nến.
   * @param {PriceSeries} px @param {number} head @param {number} many @param {number} count */
  fold(px, head, many, count) {
    this.#mine({ px });
    const n = px.length / 4, out = folded(this.#px + 16 * (n + 4), n), quiet = out + 16 * count, run = this.#run;
    run.fold(head, many, count, out, quiet);
    return { px: new Int32Array(run.memory.buffer, out, 4 * count).slice(), idle: new Uint8Array(run.memory.buffer, quiet, count).slice() };
  }
  /** @param {CandleBlock} block @param {CandleTail | null} [tail] */
  hold(block, tail) {
    const { n, idle } = block, all = n + (tail?.idle.length ?? 0), quiet = this.#px + 16 * (all + 4), from = idle.byteOffset, here = block.px === this.#now;
    this.#room(quiet + all + 16);
    const { buffer } = this.#run.memory, px = new Int32Array(buffer, this.#px, 4 * all), out = new Uint8Array(buffer, quiet, all);
    if (here) new Uint8Array(buffer).copyWithin(quiet, from, from + n); else { px.set(block.px); out.set(idle); }
    if (tail) { px.set(tail.px, 4 * n); out.set(tail.idle, n); }
    return this.#open(all, quiet);
  }

  /** @param {PreparedQuery} q @param {number} quiet */
  #load(q, quiet) {
    if (q === this.#aim) return;
    const { n, path, shape, body, fine } = q, size = sizeOf(n);
    this.#run.sample(n, quiet, fine, size);
    this.#aim = q;
    if (n <= FEW) {
      const { geo, weight, amp, rel } = q, aim = this.#floats(AIM, 36).fill(0);
      aim.set(path); aim.set(shape, 16); if (geo) aim.set(geo, 28);
      aim.set([weight, amp / 2, rel * n / CTX_LEN, ...amp && rel ? [0.55, 0.45] : amp ? [1, 0] : [0, 1]], 31);
      return;
    }
    this.#turns(size);
    const { forward } = plan(size), re = new Float64Array(size), im = new Float64Array(size);
    /** @param {number} slot @param {number} tops @param {readonly ((k: number) => number)[]} cols */
    const spectrum = (slot, tops, cols) => cols.forEach((value, j) => {
      re.fill(0); im.fill(0);
      for (let k = 0; k < n; k++) re[k] = value(k);
      forward(re, im);
      const a = this.#floats(slot, 2 * size * (j + 1)).subarray(2 * size * j);
      let top = 0;
      for (let f = 0; f < size; f++) {
        const rf = re[f] ?? 0, imf = im[f] ?? 0, ord = (f & ~15) | (f & 3) << 2 | (f >> 2 & 3); // nhân chuyển vị từng nhóm 16
        a[ord] = rf / size; a[size + ord] = -imf / size; top = Math.max(top, rf * rf + imf * imf);
      }
      this.#floats(tops, j + 1)[j] = Math.sqrt(top);
    });
    /** @param {number} j @returns {(k: number) => number} */
    const colOf = j => k => path[4 * k + j] ?? 0;
    const o = colOf(0), h = colOf(1), l = colOf(2), c = colOf(3);
    spectrum(KP, MP, [k => o(k) + h(k) + l(k) + c(k), k => -o(k) - l(k), k => h(k) - l(k), h, k => -l(k)]);
    spectrum(KS, MS, [0, 1, 2].map(j => (/** @type {number} */ k) => shape[3 * k + j] ?? 0));
    const edge = this.#floats(EDGE, 3 * WIDE).fill(-Infinity, 0, WIDE).fill(Infinity, WIDE, 2 * WIDE).fill(-1, 2 * WIDE);
    body.at.forEach((k, j) => { edge[k] = body.low[j] ?? 0; edge[WIDE + k] = body.high[j] ?? 0; edge[2 * WIDE + k] = body.bare[j] ?? 0; });
  }

  /** @param {number} n */
  fits(n) { return n <= LONGEST; }
  /** @param {PreparedQuery} q @param {CandleBlock} block @param {number} first @param {number} last @param {number} quiet @param {number} cut @param {(i: number, most: number) => number} offer */
  sift(q, block, first, last, quiet, cut, offer) {
    this.#mine(block); this.#load(q, quiet);
    if (q.n <= FEW && q.rel > 0 && first < CTX_LEN) {
      const stop = Math.min(last, CTX_LEN), { idle } = block;
      for (let i = first; i < stop; i++) {
        let bad = 0;
        for (let j = 0; j < q.n; j++) bad += idle[i + j] ?? 0;
        if (bad <= quiet) cut = offer(i, Infinity);
      }
      first = stop;
    }
    for (let from = first; from < last; from = this.#ints(NEXT, 1)[0] ?? last) {
      const got = this.#run.sieve(from, last, cut), at = this.#ints(AT, got), most = this.#floats(MOST, got);
      for (let k = 0; k < got; k++) cut = offer(at[k] ?? 0, most[k] ?? 0);
    }
  }
}

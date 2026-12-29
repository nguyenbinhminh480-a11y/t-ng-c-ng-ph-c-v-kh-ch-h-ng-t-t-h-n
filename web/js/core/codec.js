// Đọc tệp nến (phần nén ở tools/codec.mjs; đổi bên này thì phải đổi cả bên kia).
// @scar SCAR-CODEC-01 | Đau: header giả n=4 tỷ gây tràn RAM | Bẫy: cấp mảng trước kiểm
// @reflex Kiểm checksum + header/MAX_CANDLES trước | Canh: tests/codec.test.js
// @scar SCAR-CODEC-02 | Đau: Float32 sai 1 cent từ 167772 USD | Bẫy: đổi OHLC sang Float32
// @reflex Giữ giá Int32 ở mọi nơi | Canh: tests/codec.test.js
// @scar SCAR-CODEC-03 | Đau: checksum khớp nhưng sum(runs)!=n treo vô hạn | Bẫy: tin checksum
// @reflex Chặn sum(runs), FLAG=0 bằng UserError | Canh: tests/codec.test.js
import { MOST, UserError, sane } from './candles.js';
const clz = Math.clz32;
export const HEAD = 6, SLOTS = 1024, LOW = 32768, LEVELS = 120, CAP = 2 ** 22 - 1, GROUPS = 5;
const MAX_CANDLES = 1 << 22; // trần khung header thô ở check() (giữ tương thích bài kiểm bom entropy ở tests/kernel.test.js)
export const MAX_DECODE_CANDLES = 1 << 19; // trần thực tế khi giải mã 1 khối (524.288 > 262.144 + 600), chặn bom cấp phát RAM lớn
/** @returns {never} */
const bad = () => { throw new UserError('Tệp nến bị hỏng'); };
/** @param {number} v */
export const level = v => { const k = 29 - clz(v | 4); return (k << 2) + (v >> k); };
/** @param {number} t */
export const spare = t => t < 8 ? 0 : (t >> 2) - 1;
/** @param {number} t */
export const base = t => t < 8 ? t : 4 + (t & 3) << spare(t);

export const GRADES = [0, ...Array.from({ length: 44 }, (_, k) => ([16, 19, 23, 27][k & 3] ?? 16) << (k >> 2))];
/** @param {readonly number[]} w */
export const spread = w => {
  if (!w.length) bad();
  let sum = 0, used = 0;
  for (const v of w) { if (!Number.isFinite(v) || v < 0) bad(); if (v > 0) used++; sum += v; }
  if (!Number.isFinite(sum) || !(sum > 0) || used > SLOTS) bad();
  const f = w.map(v => { if (!v) return 0; const s = v * SLOTS; if (!Number.isFinite(s)) bad(); return Math.max(1, Math.floor(s / sum)); });
  for (let left = SLOTS - f.reduce((a, b) => a + b, 0); left;) {
    let k = 0, fk = f[0] ?? 0;
    for (let i = 1; i < f.length; i++) { const v = f[i] ?? 0; if (v > fk) { fk = v; k = i; } }
    if (left < 0 && fk <= 0) bad();
    const d = left > 0 ? left : Math.max(left, -(fk >> 2) || -1);
    f[k] = fk + d; left -= d;
  }
  return f;
};
const fade = [1000]; while (fade.length < 46) fade.push((fade.at(-1) ?? 0) * 5 >> 3);
export const FLAG = spread([3, 1]), STEP = spread(Array.from({ length: 90 }, (_, k) => 2 + (fade[k + 1 >> 1] ?? 0)));

/** @param {I32} words @returns {[number, number]} */
export function checksum(words) {
  let a = words.length, b = ~a;
  for (let i = 2; i < words.length; i++) {
    const v = words[i] ?? 0;
    a = Math.imul(a ^ v, 0x9e3779b1); a = a ^ a >>> 15;
    b = Math.imul(b ^ v, 0x85ebca77); b = b ^ b >>> 13;
  }
  return [a, b];
}

/** @param {number} two @returns {[I32, U8]} */
const symbols = two => { const all = Array.from({ length: LEVELS << two }, (_, s) => s); return [Int32Array.from(all, s => base(s >> two) << two | s & two), Uint8Array.from(all, s => spare(s >> two))]; };
export const ONE = symbols(0), PAIR = symbols(1);
/** @type {[I32, U8]} */
export const SIGN = [PAIR[0], PAIR[1].map((k, s) => s && k + 1)];

/** @param {ArrayBuffer | ArrayBufferView} buf @param {string} [hash] */
export function check(buf, hash) {
  const file = ArrayBuffer.isView(buf) && buf.byteOffset % 4 === 0 ? buf : new Uint8Array(ArrayBuffer.isView(buf) ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
  const { buffer, byteOffset: from, byteLength: size } = file;
  if (size % 4 || size < 4 * HEAD || (hash && hash !== Array.from(new Uint8Array(buffer, from, 8), b => b.toString(16).padStart(2, '0')).join(''))) return null;
  const words = new Int32Array(buffer, from, size / 4), [a, b] = checksum(words);
  const n = words[2] ?? 0, first = words[3] ?? 0, state = words[4] ?? 0, bits = words[5] ?? 0;
  return a === words[0] && b === words[1] && n > 0 && n <= MAX_CANDLES && first >= 1 && first <= MOST && state >= LOW && bits >= 0 && HEAD + loose(bits) < words.length ? words : null;
}
/** @param {number} bits */
const loose = bits => (bits >> 5) + 2;
/** @param {I32} words */
export const count = words => words[2] ?? 0;

/** @param {ArrayBuffer | ArrayBufferView} buf @param {string} [hash] */
export function decode(buf, hash) { const words = check(buf, hash); if (!words) throw new UserError('Tệp nến bị hỏng'); return unpack(words); }

/** @param {I32} words @returns {CodecHeader} */
export function header(words) {
  const n = words[2] ?? 0, first = words[3] ?? 0, state = words[4] ?? 0, bits = words[5] ?? 0;
  if (!(n > 0 && n <= MAX_DECODE_CANDLES && first >= 1 && first <= MOST && state >= LOW && bits >= 0 && HEAD + loose(bits) < words.length)) bad();
  const { buffer, byteLength: size } = words, at = words.byteOffset + 4 * HEAD, R = new Uint32Array(buffer, at, loose(bits)), W = new Uint16Array(buffer, at + 4 * R.length, size / 2 - 2 * (HEAD + R.length));
  const S = Int32Array.of(state, 0, 0);

  /** @param {readonly number[]} f */
  const symbol = f => {
    let s = 0, x = S[0] ?? 0, b = x & SLOTS - 1;
    while (b >= (f[s] ?? 0)) { b -= f[s++] ?? 0; if (s >= f.length) bad(); }
    x = Math.imul(f[s] ?? 0, x >>> 10) + b;
    const wIdx = S[1] ?? 0;
    if (x < LOW) { if (wIdx >= W.length) bad(); S[0] = x << 16 | (W[wIdx] ?? 0); S[1] = wIdx + 1; } else S[0] = x;
    return s;
  };
  /** @param {number} k */
  const take = k => {
    const bitPos = S[2] ?? 0, q = bitPos >> 5;
    if (k < 0 || k > 31 || bitPos + k > bits) bad();
    const v = ((R[q] ?? 0) >>> bitPos | (R[q + 1] ?? 0) << 1 << ~bitPos) & (1 << k) - 1;
    S[2] = bitPos + k; return v;
  };
  const number = () => { const k = take(5); if (k > 30) bad(); return take(k); };

  /** @type {number[][]} */
  const tables = [];
  const map = new Int32Array(GROUPS * LEVELS);
  for (let g = 0, i = 0; g < GROUPS; g++) for (let /** @type {number[]} */ old = [], end = i + LEVELS; i < end; i++) {
    if (symbol(FLAG)) {
      /** @type {number[]} */
      const now = [];
      const k = take(8);
      if (!k || k > (g ? 2 * LEVELS : LEVELS)) bad();
      for (let left = k, last = 0; left--;) {
        const z = symbol(STEP);
        const val = (old[now.length] || last) + (z >>> 1 ^ -(z & 1));
        if (val < 0 || val >= GRADES.length) bad();
        now.push(last = val);
      }
      tables.push(spread((old = now).map(v => GRADES[v] ?? 0)));
    }
    map[i] = tables.length ? (tables.length - 1) * SLOTS : -1;
  }
  const T = new Int32Array(tables.length * SLOTS);
  tables.forEach((f, t) => { let a = t * SLOTS; f.forEach((k, s) => { for (let b = 0; b < k; b++) T[a++] = k << 20 | b << 8 | s; }); });
  const stepCount = number();
  if (stepCount > n || stepCount * 14 > bits - (S[2] ?? 0)) bad();
  /** @type {CodecStep[]} */
  const steps = Array.from({ length: stepCount }, () => {
    const startAt = number(), u = take(3), close = number();
    if (u > 4) bad();
    const unit = 10 ** u;
    if (close < 1 || close * unit > MOST) bad();
    return { at: startAt, end: 0, unit, close };
  });
  const runCount = number();
  if (runCount > n + 1 || runCount * 5 > bits - (S[2] ?? 0)) bad();
  let total = 0, live = 0;
  const runs = Array.from({ length: runCount }, (_, i) => {
    const len = number();
    if (i > 0 && len < 1) bad();
    total += len;
    if (total > n) bad();
    if (!(i & 1)) live += len;
    return len;
  });
  if (total !== n || live > n) bad();
  if (live > 0) {
    if (!tables.length || !steps.length || steps[0]?.at !== 0 || (map[0] ?? -1) < 0) bad();
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      if (!s) throw new UserError('Tệp nến bị hỏng');
      const end = steps[k + 1]?.at ?? live;
      if (s.at >= end || end > live) bad();
      s.end = end;
    }
  } else if (steps.length !== 0 || tables.length !== 0) bad();
  return { n, first, bits, R, W, T, map, steps, runs, live, S };
}

/** Số bit lỏng tối thiểu cho mỗi nến ở nhóm bảng g (để chặn bom giải nén trước khi cấp phát TypedArray).
 * @param {I32} T @param {I32} map @param {U8} L @param {number} fromG @param {number} toG */
function minBitsFor(T, map, L, fromG, toG) {
  let least = 32;
  for (let i = fromG * LEVELS; i < toG * LEVELS; i++) {
    const baseAt = map[i] ?? -1;
    if (baseAt < 0) continue;
    for (let s = 0; s < SLOTS; s++) {
      const b = L[(T[baseAt + s] ?? 0) & 255] ?? 0;
      if (b < least) least = b;
      if (least === 0) return 0;
    }
  }
  return least === 32 ? 0 : least;
}

/** @param {I32} words */
export function unpack(words) {
  const file = header(words), { n, bits, R, W, T, map, steps, live, S } = file;
  if (live > 0) {
    const minNeed = minBitsFor(T, map, ONE[1], 0, 1)
      + minBitsFor(T, map, SIGN[1], 1, 2)
      + minBitsFor(T, map, PAIR[1], 2, 3)
      + minBitsFor(T, map, PAIR[1], 3, 5);
    if (live * minNeed > bits - (S[2] ?? 0)) bad();
  }
  const room = new Int32Array(live), body = new Int32Array(live), up = new Int32Array(live);
  /** @param {number} g */
  const group = g => map.subarray(g * LEVELS);
  ranges(T, ONE[0], ONE[1], group(0), W, R, S, room, bits);
  within(T, SIGN[0], SIGN[1], group(1), W, R, S, room, body, 1, bits);
  within(T, PAIR[0], PAIR[1], group(2), W, R, S, room, up, 0, bits);
  const px = new Int32Array(4 * n);
  /** @type {[number, number]} */
  const E = [0, 0];
  for (const { at, end, unit, close } of steps) gaps(T, PAIR[0], PAIR[1], group(3), W, R, S, body, up, room, at, end, close, unit, px, E, bits);
  if ((S[1] ?? 0) >= W.length || (S[2] ?? 0) !== bits) bad();
  return place(file, S[0] ?? 0, px, new Uint8Array(n));
}

/** @param {Pick<CodecHeader, 'n' | 'first' | 'runs' | 'live'>} meta @param {number} x @param {I32} px @param {U8} idle @returns {CandleBlock} */
export function place({ n, first, runs, live }, x, px, idle) {
  if (x !== LOW || !(n > 0 && first >= 1 && first <= MOST && live >= 0 && live <= n)) bad();
  let k = runs.length - 1, to = n, a = live;
  for (; to > a; k--) {
    if (k < 0) bad();
    const len = runs[k] ?? -1;
    if (len < 0 || to - len < 0) bad();
    if (k & 1) { idle.fill(1, to - len, to); px.fill(a ? px[4 * a - 1] ?? first : first, 4 * (to - len), 4 * to); }
    else { if (a - len < 0) bad(); px.copyWithin(4 * (to - len), 4 * (a - len), 4 * a); a -= len; }
    to -= len;
  }
  if (to !== a || to < 0 || ((runs[0] ?? 0) > 0 && px[0] !== first)) bad();
  for (let i = 0, j = 0, prev = first; i < n; i++, j += 4) {
    const o = /** @type {number} */ (px[j]), h = /** @type {number} */ (px[j + 1]), l = /** @type {number} */ (px[j + 2]), c = /** @type {number} */ (px[j + 3]);
    if (!sane(o, h, l, c) || (idle[i] && (o !== prev || h !== prev || l !== prev || c !== prev))) bad();
    prev = c;
  }
  return { n, px, idle };
}

/** @type {CodecRangesFn} */
const ranges = (T, V, L, map, W, R, S, out, bits) => {
  let x = S[0] ?? 0, p = S[1] ?? 0, at = S[2] ?? 0, fast = 0, mid = 0, slow = 0;
  for (let i = 0; i < out.length; i++) {
    const v = Math.imul(9, fast) + Math.imul(5, mid) + (slow << 1) >> 4, k = 29 - clz(v | 4), e = T[(map[(k << 2) + (v >> k)] ?? 0) + (x & 1023)] ?? 0;
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | (W[p] ?? 0) & z; p = p - z | 0;
    const a = V[e & 255] ?? 0, l = L[e & 255] ?? 0, w = at >>> 5;
    out[i] = a + (((R[w] ?? 0) >>> at | (R[w + 1] ?? 0) << 1 << ~at) & (1 << l) - 1); at += l;
    const r = (a < CAP ? a : CAP) << 4; fast = fast + (r - fast >> 2) | 0; mid = mid + (r - mid >> 4) | 0; slow = slow + (r - slow >> 6) | 0;
  }
  if (p >= W.length || at > bits) bad();
  S[0] = x; S[1] = p; S[2] = at;
};
/** @type {CodecWithinFn} */
const within = (T, V, L, map, W, R, S, room, out, sign, bits) => {
  if (room.length < out.length) bad();
  let x = /** @type {number} */ (S[0]), p = /** @type {number} */ (S[1]), at = /** @type {number} */ (S[2]);
  for (let i = 0; i < out.length; i++) {
    const v = /** @type {number} */ (room[i]), k = 29 - clz(v | 4), e = T[(map[(k << 2) + (v >> k)] ?? 0) + (x & 1023)] ?? 0;
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | (W[p] ?? 0) & z; p = p - z | 0;
    const a = /** @type {number} */ (V[e & 255]), l = /** @type {number} */ (L[e & 255]), w = at >>> 5, b = ((R[w] ?? 0) >>> at | (R[w + 1] ?? 0) << 1 << ~at) & (1 << l) - 1; at += l;
    const d = (a >> 1) + (b >> sign) | 0, y = d + (v - (d << 1) & -(a & 1)) | 0, g = -(b & sign);
    out[i] = (y ^ g) - g; room[i] = v - y;
  }
  if (p >= W.length || at > bits) bad();
  S[0] = x; S[1] = p; S[2] = at;
};
/** @type {CodecGapsFn} */
const gaps = (T, V, L, map, W, R, S, body, up, down, from, to, open, unit, px, E, bits) => {
  if (from < 0 || to < from || to > body.length || to > up.length || to > down.length || 4 * to > px.length) bad();
  const lim = Math.floor(MOST / unit);
  let x = /** @type {number} */ (S[0]), p = /** @type {number} */ (S[1]), at = /** @type {number} */ (S[2]), mean = E[0], edge = E[1], close = open;
  for (let i = from, j = 4 * from; i < to; i++, j += 4) {
    if (mean < 0) bad();
    const k = 29 - clz(mean | 4), e = T[(map[(k << 2) + (mean >> k) + Math.imul(edge & 1, LEVELS)] ?? 0) + (x & 1023)] ?? 0;
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | (W[p] ?? 0) & z; p = p - z | 0;
    const v = /** @type {number} */ (V[e & 255]), l = /** @type {number} */ (L[e & 255]), w = at >>> 5, a = v >> 1, g = a + (((R[w] ?? 0) >>> at | (R[w + 1] ?? 0) << 1 << ~at) & (1 << l) - 1) | 0; at += l;
    const f = -(v & 1) ^ edge >> 31, o = close + ((g ^ f) - f), t = /** @type {number} */ (body[i]), c = o + t, h = o + (t & ~(t >> 31)) + /** @type {number} */ (up[i]), b = o + (t & t >> 31) - /** @type {number} */ (down[i]);
    if (b < 1 || h > lim || h < o || h < c || b > o || b > c) bad();
    px[j] = Math.imul(o, unit); px[j + 1] = Math.imul(h, unit); px[j + 2] = Math.imul(b, unit); px[j + 3] = Math.imul(c, unit);
    mean = mean + (((a < CAP ? a : CAP) << 4) - mean >> 3) | 0; edge = (h - c - 1 >> 31) - (c - b - 1 >> 31) | 0; close = c;
  }
  if (p >= W.length || at > bits) bad();
  S[0] = x; S[1] = p; S[2] = at; E[0] = mean; E[1] = edge;
};

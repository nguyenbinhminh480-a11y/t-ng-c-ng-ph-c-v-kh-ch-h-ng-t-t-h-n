// Nén nến. Phần đọc, kèm mô tả định dạng, ở web/js/core/codec.js: cùng một mã cho trang và cho công cụ nên không thể lệch nhau.
//     node tools/codec.mjs pack   < nến thô > tệp nến        tools/codec.py gọi hai lệnh này
//     node tools/codec.mjs unpack < tệp nến > nến thô
// Nến thô: u32 số nến | mở, cao, thấp, đóng (i32) của từng nến | cờ không giao dịch (u8) của từng nến.
import { readFileSync, writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decode, checksum, level, spare, base, spread, HEAD, SLOTS, LOW, LEVELS, GROUPS, CAP, GRADES, FLAG, STEP } from '../web/js/core/codec.js';

const TOP = 2 ** 30, UNITS = [1, 10, 100, 1000, 10000], SWAP = 120; // SWAP: số bit coi như phải trả cho mỗi lần đổi bước giá
/** bộ đọc chỉ nhớ số nhỏ nhất của mức, bỏ bit lẻ @param {number} v */
const low = v => base(level(v));

/** @param {CandleBlock} block */
function check({ n, px, idle }) {
  if (!(n > 0) || px.length !== 4 * n || idle.length !== n) throw new Error('số nến không khớp');
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const o = /** @type {number} */ (px[j]), h = /** @type {number} */ (px[j + 1]), l = /** @type {number} */ (px[j + 2]), c = /** @type {number} */ (px[j + 3]), was = i ? /** @type {number} */ (px[j - 1]) : o;
    if (![o, h, l, c].every(Number.isInteger) || l < 1 || h >= TOP) throw new Error(`nến ${i}: giá phải là số nguyên từ 1 tới dưới 2^30, đang là ${[o, h, l, c]}`);
    if (h < Math.max(o, c) || l > Math.min(o, c)) throw new Error(`nến ${i}: cao, thấp không bao trùm thân: ${[o, h, l, c]}`);
    if (idle[i] && (l !== was || h !== was)) throw new Error(`nến ${i}: không có giao dịch mà giá đổi từ ${was} thành ${[o, h, l, c]}`);
  }
}

/** Chia nến có giao dịch thành quãng, mỗi quãng một bước giá: đường đi rẻ nhất qua từng nến, bước giá gấp 10 thì mỗi số khác 0 bớt được 3,32 bit.
 * @param {Int32Array} px @param {number[]} live @returns {Array<{ at: number, u: number, open?: number }>} */
function steps(px, live) {
  const K = UNITS.length, from = new Uint8Array(live.length * K), cost = new Float64Array(K);
  live.forEach((i, a) => {
    const j = 4 * i, o = /** @type {number} */ (px[j]), h = /** @type {number} */ (px[j + 1]), l = /** @type {number} */ (px[j + 2]), c = /** @type {number} */ (px[j + 3]), top = Math.max(o, c), foot = Math.min(o, c);
    const parts = (h > l ? 1 : 0) + (o !== c ? 1 : 0) + (h > top && l < foot ? 1 : 0) + (a && /** @type {number} */ (px[4 * /** @type {number} */ (live[a - 1]) + 3]) !== o ? 1 : 0);
    const best = cost.indexOf(Math.min(...cost)), swap = /** @type {number} */ (cost[best]) + SWAP;
    let most = 0; while (most < K - 1 && [o, h, l, c].every(v => v % /** @type {number} */ (UNITS[most + 1]) === 0)) most++;
    for (let u = 0; u < K; u++) { from[a * K + u] = swap < /** @type {number} */ (cost[u]) ? best : u; cost[u] = u > most ? Infinity : Math.min(/** @type {number} */ (cost[u]), swap) - 3.32 * u * parts; }
  });
  /** @type {Array<{ at: number, u: number, open?: number }>} */
  const out = [];
  for (let a = live.length - 1, u = cost.indexOf(Math.min(...cost)); a >= 0; a--) { const was = /** @type {number} */ (from[a * K + u]); if (was !== u || !a) out.unshift({ at: a, u }); u = was; }
  return out;
}

/** @typedef {{ at: number, count: Float64Array, bits: number, with?: TableEntry | undefined }} TableEntry */
/** Mức nào cũng một bảng thì tốn chỗ ghi bảng, chung một bảng thì nén kém: gộp dần hai mức kề nhau khi còn lợi. counts[mức][ký hiệu] -> [{ at: mức đầu tiên, count }]
 * @param {Array<Float64Array | null>} counts @returns {TableEntry[]} */
function tables(counts) {
  /** @param {{ at: number, count: Float64Array }} t @returns {TableEntry} */
  const cost = t => { const sum = t.count.reduce((a, b) => a + b, 0); return { ...t, bits: t.count.reduce((s, c) => c ? s - c * Math.log2(c / sum) : s, 0) + 2.6 * (t.count.findLastIndex(c => c > 0) + 1) + 10 }; };
  const list = [...counts.entries()].flatMap(([at, c]) => c ? [cost({ at, count: c })] : []);
  /** @param {number} k @returns {TableEntry} */
  const join = k => {
    const cur = /** @type {TableEntry} */ (list[k]), next = /** @type {TableEntry} */ (list[k + 1]);
    return cur.with ??= cost({ at: cur.at, count: cur.count.map((c, s) => c + /** @type {number} */ (next.count[s])) });
  };
  for (;;) {
    let gain = 0, k = -1;
    for (let i = 0; i + 1 < list.length; i++) {
      const a = /** @type {TableEntry} */ (list[i]), b = /** @type {TableEntry} */ (list[i + 1]);
      const g = a.bits + b.bits - join(i).bits;
      if (g > gain) { gain = g; k = i; }
    }
    if (k < 0) return list;
    list.splice(k, 2, join(k)); if (k) /** @type {TableEntry} */ (list[k - 1]).with = undefined;
  }
}

/** { n, px, idle } như decode() trả về -> Uint8Array
 * @param {CandleBlock} src @returns {Uint8Array} */
export function encode(src) {
  check(src);
  const { n, px, idle } = src;
  /** @type {number[]} */ const live = [];
  /** @type {number[]} */ const runs = [];
  /** count: số lần gặp từng ký hiệu trong mỗi hoàn cảnh @type {Array<Float64Array | null>} */
  const count = Array.from({ length: GROUPS * LEVELS }, () => null);
  /** bits: [số bit, giá trị, ...] @type {number[]} */
  const bits = [];
  for (let i = 0, quiet = 0; i < n; quiet ^= 1) { const start = i; for (; i < n && +!!idle[i] === quiet; i++) if (!quiet) live.push(i); runs.push(i - start); }

  // Bốn cột, mỗi số thành một ký hiệu và vài bit lẻ. where: hoàn cảnh. side: 0 hoặc 1 nếu ký hiệu có thêm phía; sign: 0 hoặc 1 nếu bit lẻ kèm chiều.
  const cols = Array.from({ length: 4 }, () => ({ syms: /** @type {number[]} */ ([]), bits: /** @type {number[]} */ ([]) }));
  /** @param {number} c @param {number} where @param {number} v @param {number} [side] @param {number} [sign] */
  const put = (c, where, v, side, sign) => {
    const t = level(v), k = spare(t), s = side === undefined ? t : 2 * t + side, rest = v & (1 << k) - 1;
    const row = count[where] ??= new Float64Array(256);
    row[s] = /** @type {number} */ (row[s]) + 1;
    const col = /** @type {{ syms: number[], bits: number[] }} */ (cols[c]);
    col.syms.push(where, s);
    if (sign === undefined) col.bits.push(k, rest); else col.bits.push(k + 1, 2 * rest + sign);
  };
  const parts = steps(px, live); let fast = 0, mid = 0, slow = 0, mean = 0, edge = 0;
  parts.forEach((q, k) => {
    const unit = /** @type {number} */ (UNITS[q.u]);
    let close = q.open = /** @type {number} */ (px[4 * /** @type {number} */ (live[q.at])]) / unit;
    for (let a = q.at; a < (parts[k + 1]?.at ?? live.length); a++) {
      const j = 4 * /** @type {number} */ (live[a]), o = /** @type {number} */ (px[j]) / unit, h = /** @type {number} */ (px[j + 1]) / unit, l = /** @type {number} */ (px[j + 2]) / unit, c = /** @type {number} */ (px[j + 3]) / unit;
      const range = h - l, body = Math.abs(c - o), room = range - body, up = h - Math.max(o, c), gap = edge < 0 ? close - o : o - close;
      /** @param {number} v @param {number} all @returns {[number, number]} */
      const near = (v, all) => v > all - v ? [all - v, 1] : [v, 0];
      const [bVal, bSide] = near(body, range), [uVal, uSide] = near(up, room);
      put(0, level(9 * fast + 5 * mid + 2 * slow >> 4), range);
      put(1, LEVELS + level(range), bVal, bSide, body ? +(c < o) : undefined);
      put(2, 2 * LEVELS + level(room), uVal, uSide);
      put(3, (edge ? 4 : 3) * LEVELS + level(mean), Math.abs(gap), +(gap < 0));
      const r = Math.min(low(range), CAP) << 4; fast += r - fast >> 2; mid += r - mid >> 4; slow += r - slow >> 6; mean += (Math.min(low(Math.abs(gap)), CAP) << 4) - mean >> 3;
      edge = +(c === l) - +(c === h); close = c;
    }
  });

  // Phần đầu: các bảng tần số, các quãng bước giá, các quãng không giao dịch. ops: [tần số, độ lệch, ...] của từng ký hiệu theo thứ tự đọc.
  /** @type {number[]} */ const ops = [];
  /** @param {readonly number[]} f @param {number} s */
  const symbol = (f, s) => ops.push(/** @type {number} */ (f[s]), f.slice(0, s).reduce((a, b) => a + b, 0));
  /** @param {number} k @param {number} v */
  const take = (k, v) => bits.push(k, v);
  /** @param {number} v */
  const number = v => { const k = 32 - Math.clz32(v); take(5, k); take(k, v); };
  /** @type {Array<Array<[number, number]> | undefined>} */
  const use = [];
  for (let g = 0; g < GROUPS; g++) {
    const made = new Map(tables(count.slice(g * LEVELS, (g + 1) * LEVELS)).map(t => [t.at, t.count]));
    /** @type {number[]} */ let old = [];
    /** @type {Array<[number, number]> | undefined} */ let cells;
    for (let i = 0; i < LEVELS; i++) {
      const c = made.get(i); symbol(FLAG, c ? 1 : 0);
      if (c) {
        const sum = c.reduce((a, b) => a + b, 0), now = Array.from(c.subarray(0, c.findLastIndex(v => v > 0) + 1), v => v ? Math.max(1, Math.min(44, Math.round(4 * Math.log2(2048 * v / sum) + 1))) : 0); // nấc gần nhất
        take(8, now.length);
        for (let s = 0; s < now.length; s++) { const v = /** @type {number} */ (now[s]), d = v - ((old[s] ?? 0) || (s ? /** @type {number} */ (now[s - 1]) : 0)); symbol(STEP, d < 0 ? -2 * d - 1 : 2 * d); }
        let a = 0; cells = spread(now.map(v => /** @type {number} */ (GRADES[v]))).map(f => /** @type {[number, number]} */ ([f, (a += f) - f])); old = now;
      }
      use.push(cells);
    }
  }
  number(parts.length); for (const { at, u, open } of parts) { number(at); take(3, u); number(open ?? 0); }
  number(runs.length); runs.forEach(number);
  for (const c of cols) {
    for (let i = 0; i < c.syms.length; i += 2) {
      const pair = use[/** @type {number} */ (c.syms[i])]?.[/** @type {number} */ (c.syms[i + 1])];
      if (!pair) throw new Error('Thiếu bảng tần số ký hiệu khi nén');
      ops.push(pair[0], pair[1]);
    }
    for (const v of c.bits) bits.push(v);
  }

  // rANS: mã hóa từ ký hiệu cuối ngược về đầu, để lúc đọc thì đi xuôi.
  let x = LOW; const words = [0]; // từ 0 ở cuối để bộ đọc không nhìn ra ngoài tệp
  for (let i = ops.length - 2; i >= 0; i -= 2) { const f = /** @type {number} */ (ops[i]); if (x >= f * 2 ** 21) { words.push(x & 65535); x >>>= 16; } x = Math.floor(x / f) * SLOTS + x % f + /** @type {number} */ (ops[i + 1]); }
  let total = 0; for (let i = 0; i < bits.length; i += 2) total += /** @type {number} */ (bits[i]);
  const R = new Uint32Array((total >> 5) + 2), size = 4 * HEAD + 4 * R.length + 2 * words.length, file = new Uint8Array(size + size % 4), head = new Int32Array(file.buffer);
  let at = 0; for (let i = 0; i < bits.length; i += 2) { const k = /** @type {number} */ (bits[i]), v = /** @type {number} */ (bits[i + 1]), q = at >> 5, s = at & 31; R[q] = /** @type {number} */ (R[q]) | (v << s); if (s + k > 32) R[q + 1] = /** @type {number} */ (R[q + 1]) | (v >>> 32 - s); at += k; }
  head.set([n, /** @type {number} */ (px[0]), x, total], 2); head.set(R, HEAD); new Uint16Array(file.buffer, 4 * (HEAD + R.length), words.length).set(words.reverse()); head.set(checksum(head));

  const back = decode(file);
  for (let i = 0; i < 4 * n; i++) if (back.px[i] !== px[i] || back.idle[i >> 2] !== +!!idle[i >> 2]) throw new Error(`nến ${i >> 2} nén rồi giải ra số khác`);
  return file;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const input = readFileSync(0);
  /** @param {...ArrayBufferView} parts */
  const out = (...parts) => { for (const p of parts) for (let b = new Uint8Array(p.buffer, p.byteOffset, p.byteLength); b.length;) b = b.subarray(writeSync(1, b)); };
  if (process.argv[2] === 'pack') {
    const raw = new Uint8Array(input);
    if (raw.byteLength < 4) throw new Error('dữ liệu đầu vào bị cắt cụt phần đầu');
    const [n = 0] = new Uint32Array(raw.buffer, 0, 1);
    if (n === 0 || raw.byteLength !== 4 + 17 * n) throw new Error(`kích thước dữ liệu đầu vào không khớp (${raw.byteLength} != ${4 + 17 * n})`);
    out(encode({ n, px: new Int32Array(raw.buffer, 4, 4 * n), idle: raw.subarray(4 + 16 * n) }));
  } else if (process.argv[2] === 'unpack') { const { n, px, idle } = decode(input); out(Uint32Array.of(n), Int32Array.from(px), idle); } else { console.error('dùng: node tools/codec.mjs pack|unpack'); process.exit(2); }
}

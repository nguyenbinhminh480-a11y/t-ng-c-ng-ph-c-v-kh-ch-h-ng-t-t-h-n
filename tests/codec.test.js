// Cách nén nến: giải ra phải đúng từng số, và tệp hỏng dù chỉ một bit cũng phải bị phát hiện.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checksum, decode } from '../web/js/core/codec.js';
import { encode } from '../tools/codec.mjs';
import { cpu } from './cpu.js';

let seed = 20261223;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, upTo = k => Math.floor(rnd() * (k + 1));
const TOP = 2 ** 30 - 1; // giá lớn nhất tệp chứa được

// Dãy nến hợp lệ bất kỳ. wild: độ dữ dội, quiet(i): nến i có phải nến không giao dịch, step(i): bước giá ở nến i.
function any(n, { price = 5e6, wild = 0.001, quiet = () => false, step = () => 1 } = {}) {
  const px = [], idle = new Uint8Array(n);
  for (let i = 0, p = price; i < n; i++) {
    if (quiet(i)) { idle[i] = 1; px.push(p, p, p, p); continue; }
    const u = step(i), move = () => (rnd() - 0.5) * 2 * wild * price * rnd() ** 3, fit = v => Math.max(u, Math.min(Math.floor(TOP / u) * u, Math.round(v / u) * u));
    const o = fit(rnd() < 0.6 ? p : p + move()), c = fit(rnd() < 0.2 ? o : o + move()), top = Math.max(o, c), low = Math.min(o, c);
    px.push(o, fit(rnd() < 0.3 ? top : top + Math.abs(move())), fit(rnd() < 0.3 ? low : low - Math.abs(move())), c);
    p = c;
  }
  return { n, px, idle };
}
function same(src, why) {
  const out = decode(encode(src));
  assert.equal(out.n, src.n, why);
  for (let i = 0; i < src.n; i++) {
    if (out.idle[i] !== src.idle[i]) assert.fail(`${why}: sai cờ ở nến ${i}`);
    for (let j = 4 * i; j < 4 * i + 4; j++) if (out.px[j] !== src.px[j]) assert.fail(`${why}: nến ${i} là ${src.px.slice(4 * i, 4 * i + 4)}, giải ra ${out.px.slice(4 * i, 4 * i + 4)}`);
  }
  return out;
}

test('nén rồi giải ra đúng từng số, với mọi kiểu nến nghĩ ra được', () => {
  for (const n of [1, 2, 3, 7, 64, 900]) for (let k = 0; k < 12; k++) {
    const price = 10 ** (rnd() * 8), wild = 10 ** (-4 * rnd()), calm = rnd() * 1.2, sleep = upTo(3) ? 0 : rnd(), steps = [1, 10, 100, 1000, 10000], u = steps[upTo(4)];
    same(any(n, { price: Math.ceil(price), wild, quiet: () => rnd() < sleep, step: () => rnd() < calm ? u : 1 }), `${n} nến, lượt ${k}`);
  }
  for (const n of [5000, 30000]) same(any(n, { price: 4_000_000, wild: 0.01, quiet: i => i % 97 < 9, step: i => 10 ** (Math.floor(i / 1700) % 5) }), `${n} nến, bước giá đổi liên tục`);
});

test('những ca khó nhất vẫn đúng: cú nhảy hết cỡ, toàn nến không giao dịch, đổi bước giá vài nến một lần, khối đầy nhất', () => {
  same({ n: 6, px: [1, TOP, 1, TOP, TOP, TOP, 1, 1, TOP, TOP, TOP, TOP, 1, 1, 1, 1, 7, TOP, 3, 9, 9, 9, 9, 9], idle: new Uint8Array(6) }, 'giá nhảy từ 1 tới mức lớn nhất rồi về');
  for (const p of [5, 17_000_001]) same({ n: 300, px: Array(1200).fill(p), idle: new Uint8Array(300).fill(1) }, 'cả khối không có giao dịch');
  same(any(500, { quiet: i => i < 40 || i > 460 }), 'lặng ở hai đầu');
  const full = 262_144 + 600;
  same(any(full, { wild: 0.01, quiet: i => i % 2 === 1 }), 'khối đầy, cứ hai nến lại có một nến không giao dịch');
  same(any(full, { price: 2e8, wild: 0.2, step: i => i % 24 < 12 ? 10000 : 1 }), 'khối đầy, 12 nến đổi bước giá một lần');
});

test('nến vô lý thì không nén và nói rõ vì sao, vì giải ra sẽ thành nến khác', () => {
  const bad = (why, px, idle = [0, 0]) => assert.throws(() => encode({ n: 2, px, idle: Uint8Array.from(idle) }), why), ok = [10, 10, 10, 10];
  bad(/bao trùm/, [10, 9, 8, 10, ...ok]); bad(/bao trùm/, [10, 12, 11, 10, ...ok]);
  bad(/không có giao dịch mà giá đổi/, [...ok, 11, 11, 11, 11], [0, 1]);
  for (const p of [TOP + 1, 0.5, Number.NaN, 0, -3]) bad(/số nguyên/, [...ok, p, p, p, p]);
  bad(/số nến/, ok);
});

test('tệp hỏng một bit, bị cụt, thừa đuôi hay là tệp của bản khác: đều báo hỏng, không bao giờ trả nến sai', () => {
  const src = any(400, { quiet: i => i % 9 === 4, step: i => i < 200 ? 1 : 100 }), file = encode(src), hurt = f => assert.throws(() => decode(f), /hỏng/);
  for (let bit = 0; bit < 8 * file.length; bit++) { const f = file.slice(); f[bit >> 3] ^= 1 << (bit & 7); hurt(f); }
  for (let k = 0; k < file.length; k++) hurt(file.slice(0, k));
  hurt(Buffer.concat([file, Buffer.alloc(4)])); hurt(new Uint8Array(4096)); hurt(null);
  const hash = f => Buffer.from(f.slice(0, 8)).toString('hex');
  assert.equal(decode(file, hash(file)).n, 400);
  assert.throws(() => decode(file, hash(encode(any(400)))), /hỏng/);
});

test('giá nào tệp chứa được cũng ra số nguyên đúng từng đơn vị, kể cả quá sức chứa của số thực 32 bit', () => {
  for (const p of [1, 2 ** 24, 2 ** 24 + 1, TOP]) { const { px } = same({ n: 2, px: [p, p, p, p, p, p, p, p], idle: Uint8Array.of(0, 1) }); assert.equal(px.constructor, Int32Array); assert.equal(px[7], p); }
});

test('tệp có checksum khớp nhưng header sai (n <= 0, bits vượt độ dài tệp/âm, state < LOW): báo "Tệp nến bị hỏng", không văng RangeError', () => {
  const forged = (n, first, state, bits, extraWords = 0) => {
    const buf = new ArrayBuffer(4 * (6 + extraWords));
    const head = new Int32Array(buf);
    head.set([n, first, state, bits], 2);
    head.set(checksum(head));
    return buf;
  };
  for (const buf of [
    forged(1, 100, 32768, 10000, 0),
    forged(1, 100, 32768, -32, 4),
    forged(0, 100, 32768, 0, 4),
    forged(-5, 100, 32768, 0, 4),
    forged(1, 100, 100, 0, 4),
    forged(1, 100, 32768, 0, 2), // R chiếm hết 2 từ u32, không còn từ SENTINEL nào cho W
  ]) {
    assert.throws(() => decode(buf), err => err instanceof Error && !(err instanceof RangeError) && /Tệp nến bị hỏng/.test(err.message));
  }
});

test('giải được dù tệp nằm lệch trong bộ nhớ hay chung bộ nhớ với thứ khác', () => {
  const src = any(300), file = encode(src), want = decode(file);
  for (const off of [0, 1, 2, 3, 8]) { const big = new Uint8Array(file.length + 63).fill(255); big.set(file, off); assert.deepEqual(decode(big.subarray(off, off + file.length)), want); }
  assert.deepEqual(decode(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)), want);
});

test('header/spread/place hỏng dù checksum khớp: báo "Tệp nến bị hỏng" ngay, không lặp vô hạn hay lọt giá sai', async () => {
  const { check, header, place, spread, LOW } = await import('../web/js/core/codec.js');
  const bad = fn => assert.throws(fn, err => err instanceof Error && /Tệp nến bị hỏng/.test(err.message));

  // 1. FLAG=0 trên toàn bộ nhóm (không tạo được bảng nào) -> không sinh map[0] = -1024.
  const emptyTables = new Int32Array(20);
  emptyTables.set([10, 100, LOW, 0], 2);
  emptyTables.set(checksum(emptyTables));
  bad(() => header(check(emptyTables)));

  // 2. Sửa riêng n từ 2 thành 5 rồi tính lại checksum -> ném lỗi ngay thay vì lặp vô hạn trong place().
  const raw = encode({ n: 2, px: Int32Array.from([100, 110, 90, 105, 105, 115, 100, 110]), idle: Uint8Array.from([0, 0]) });
  const tamperedN = new Int32Array(raw.buffer.slice(0));
  tamperedN[2] = 5;
  tamperedN.set(checksum(tamperedN));
  const t0 = cpu();
  bad(() => decode(tamperedN));
  assert.ok(cpu() - t0 < 50, 'không được treo vòng lặp vô hạn');

  // 3. Khối toàn nến idle nhưng first nằm ngoài [1, MOST].
  const idleRaw = encode({ n: 2, px: Int32Array.from([100, 100, 100, 100, 100, 100, 100, 100]), idle: Uint8Array.from([1, 1]) });
  for (const first of [0, -50, TOP + 500]) {
    const forged = new Int32Array(idleRaw.buffer.slice(0));
    forged[3] = first;
    forged.set(checksum(forged));
    bad(() => decode(forged));
  }

  // 4. spread() từ chối mảng rỗng, tổng 0, trọng số âm, NaN/Infinity, tràn số hoặc vượt quá SLOTS ký hiệu khác 0.
  for (const w of [[], [0, 0], [1, -1], [1, Number.NaN], [1, Infinity], [Number.MAX_VALUE / 1000, 1], [1e308, 1e308], Array(1025).fill(1)]) bad(() => spread(w));

  // 5. place() chặn chạy quá runs, OHLC đảo, nến idle không phẳng ở giá đóng trước, hoặc first !== px[0] khi runs[0] > 0.
  bad(() => place({ n: 3, first: 100, runs: [1], live: 1 }, LOW, new Int32Array([100, 110, 90, 100, 0, 0, 0, 0, 0, 0, 0, 0]), new Uint8Array(3)));
  bad(() => place({ n: 1, first: 100, runs: [1], live: 1 }, LOW, new Int32Array([100, 90, 110, 100]), new Uint8Array(1)));
  bad(() => place({ n: 2, first: 100, runs: [2], live: 2 }, LOW, new Int32Array([100, 110, 90, 105, 105, 106, 104, 105]), Uint8Array.of(0, 1)));
  bad(() => place({ n: 1, first: 999, runs: [1], live: 1 }, LOW, new Int32Array([100, 110, 90, 105]), new Uint8Array(1)));
  const oneIdle = place({ n: 1, first: 100, runs: [0, 1], live: 0 }, LOW, new Int32Array(4), new Uint8Array(1));
  assert.deepEqual([...oneIdle.px], [100, 100, 100, 100]);
  assert.deepEqual([...oneIdle.idle], [1]);

  // 6. header() chặn FLAG=0 ở i=0 rồi FLAG=1 ở i=1 (không cho map[0] trỏ sang bảng của i=1).
  const { FLAG, HEAD, SLOTS, STEP, GRADES } = await import('../web/js/core/codec.js');
  const ops = [];
  const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
  const bits = [];
  const putBits = (k, v) => bits.push([k, v]);
  const putNum = v => { const k = 32 - Math.clz32(v); putBits(5, k); putBits(k, v); };
  sym(FLAG, 0); // i=0: FLAG=0 (sai!)
  sym(FLAG, 1); putBits(8, 1); sym(STEP, 2); // i=1: FLAG=1 với 1 ký hiệu bậc 1
  for (let i = 2; i < 600; i++) sym(FLAG, 0);
  putNum(1); putNum(0); putBits(3, 0); putNum(100); // 1 step at=0, u=0, close=100
  putNum(1); putNum(1); // 1 run of 1 live candle
  const tbl0 = spread([GRADES[1]]);
  for (let c = 0; c < 4; c++) sym(tbl0, 0);
  let x = LOW; const ws = [0];
  for (let k = ops.length - 1; k >= 0; k--) {
    const [f, off] = ops[k];
    if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
    x = Math.floor(x / f) * SLOTS + (x % f) + off;
  }
  let totalBits = 0; for (const [k] of bits) totalBits += k;
  const rArr = new Uint32Array((totalBits >> 5) + 2);
  let bpos = 0;
  for (const [k, v] of bits) { const q = bpos >> 5, s = bpos & 31; rArr[q] |= v << s; if (s + k > 32) rArr[q + 1] |= v >>> (32 - s); bpos += k; }
  const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
  const rawBad = new Uint8Array(size + (size % 4)), headBad = new Int32Array(rawBad.buffer);
  headBad.set([1, 100, x, totalBits], 2); headBad.set(rArr, HEAD);
  new Uint16Array(rawBad.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
  headBad.set(checksum(headBad));
  bad(() => header(check(rawBad)));
  bad(() => decode(rawBad));
});

test('header() chặn k vượt trần ký hiệu của từng nhóm (g=0: k > 120, g=1..4: k > 240) dù checksum khớp', async () => {
  const { check, header, FLAG, HEAD, SLOTS, STEP, LOW } = await import('../web/js/core/codec.js');
  const bad = (fn, why) => assert.throws(fn, err => err instanceof Error && /Tệp nến bị hỏng/.test(err.message), why);
  const forgedK = (group, k) => {
    const ops = [], bits = [];
    const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
    const putBits = (n, v) => bits.push([n, v]);
    const putNum = v => { const n = v ? 32 - Math.clz32(v) : 0; putBits(5, n); putBits(n, v); };
    for (let g = 0; g < 5; g++) {
      for (let i = 0; i < 120; i++) {
        if (i === 0 && g === 0) {
          const len = group === 0 ? k : 1;
          sym(FLAG, 1); putBits(8, len);
          for (let s = 0; s < len; s++) sym(STEP, s === len - 1 ? 2 : 0);
        } else if (i === 0 && g === group) {
          sym(FLAG, 1); putBits(8, k);
          for (let s = 0; s < k; s++) sym(STEP, s === k - 1 ? 2 : 0);
        } else sym(FLAG, 0);
      }
    }
    putNum(1); putNum(0); putBits(3, 0); putNum(100);
    putNum(1); putNum(1);
    let x = LOW; const ws = [0];
    for (let i = ops.length - 1; i >= 0; i--) {
      const [f, off] = ops[i];
      if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
      x = Math.floor(x / f) * SLOTS + (x % f) + off;
    }
    let totalBits = 0; for (const [n] of bits) totalBits += n;
    const rArr = new Uint32Array((totalBits >> 5) + 2);
    let bpos = 0;
    for (const [n, v] of bits) { const q = bpos >> 5, s = bpos & 31; rArr[q] |= v << s; if (s + n > 32) rArr[q + 1] |= v >>> (32 - s); bpos += n; }
    const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
    const raw = new Uint8Array(size + (size % 4)), head = new Int32Array(raw.buffer);
    head.set([1, 100, x, totalBits], 2); head.set(rArr, HEAD);
    new Uint16Array(raw.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
    head.set(checksum(head));
    return raw;
  };
  for (const [g, k] of [[0, 121], [0, 241], [0, 254], [1, 241], [1, 255]]) {
    const raw = forgedK(g, k), words = check(raw);
    assert.ok(words, `g=${g}, k=${k}: checksum phải hợp lệ`);
    bad(() => header(words), `g=${g}, k=${k}: header()`);
    bad(() => decode(raw), `g=${g}, k=${k}: decode()`);
  }
});

test('tệp cụt R, thừa bits hay cụt W dù checksum khớp: decode() báo "Tệp nến bị hỏng", không đọc tràn trả nến sai', async () => {
  const { check, header, HEAD } = await import('../web/js/core/codec.js');
  const bad = (fn, why) => assert.throws(fn, err => err instanceof Error && /Tệp nến bị hỏng/.test(err.message), why);
  const src = any(32, { price: 500_000, wild: 0.01 });
  const raw = encode(src), wOrig = new Int32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4), hOrig = header(wOrig);

  // 1. Cụt R (bits bị thu nhỏ hơn tổng bit lẻ thật, W giữ nguyên) -> at > bits.
  const cutBits = (hOrig.S[2] ?? 0) + 32, cutRLen = (cutBits >> 5) + 2;
  const wTail = wOrig.subarray(HEAD + hOrig.R.length);
  const truncR = new Int32Array(HEAD + cutRLen + wTail.length);
  truncR.set(wOrig.subarray(0, HEAD + cutRLen), 0); truncR[5] = cutBits; truncR.set(wTail, HEAD + cutRLen);
  truncR.set(checksum(truncR));
  assert.ok(check(truncR), 'tệp cụt R phải qua check()');
  bad(() => decode(truncR), 'cụt R (at > bits) phải bị chặn');

  // 2. Phồng bits (khai báo thừa bit lẻ so với thực dùng) -> at < bits.
  const extraBits = (wOrig[5] ?? 0) + 8, extraRLen = (extraBits >> 5) + 2;
  const extraR = new Int32Array(HEAD + extraRLen + wTail.length);
  extraR.set(wOrig.subarray(0, HEAD + hOrig.R.length), 0); extraR[5] = extraBits; extraR.set(wTail, HEAD + extraRLen);
  extraR.set(checksum(extraR));
  assert.ok(check(extraR), 'tệp thừa bits phải qua check()');
  bad(() => decode(extraR), 'thừa bits (at < bits) phải bị chặn');

  // 3. Khối toàn nến im (live = 0) nhưng khai báo thừa bits.
  const idleRaw = encode({ n: 4, px: Array(16).fill(1000), idle: new Uint8Array(4).fill(1) });
  const iw = new Int32Array(idleRaw.buffer, idleRaw.byteOffset, idleRaw.byteLength / 4), ih = header(iw);
  const iExtraBits = (iw[5] ?? 0) + 4, iExtraRLen = (iExtraBits >> 5) + 2, iWTail = iw.subarray(HEAD + ih.R.length);
  const idleExtra = new Int32Array(HEAD + iExtraRLen + iWTail.length);
  idleExtra.set(iw.subarray(0, HEAD + ih.R.length), 0); idleExtra[5] = iExtraBits; idleExtra.set(iWTail, HEAD + iExtraRLen);
  idleExtra.set(checksum(idleExtra));
  assert.ok(check(idleExtra), 'tệp toàn idle thừa bits phải qua check()');
  bad(() => decode(idleExtra), 'toàn idle thừa bits phải bị chặn');

  // 4. Tệp bị cắt mất từ sentinel cuối của W -> p >= W.length.
  let stripped = null;
  for (let n = 8; n < 40 && !stripped; n++) {
    const px = new Int32Array(4 * n);
    for (let i = 0; i < n; i++) px.set([1000 + i * 7, 1020 + i * 9, 980 + i * 5, 1005 + i * 7], 4 * i);
    const b = encode({ n, px, idle: new Uint8Array(n) }), w = new Int32Array(b.buffer, b.byteOffset, b.byteLength / 4);
    if (w[w.length - 1] === 0) {
      stripped = new Int32Array(w.subarray(0, w.length - 1));
      stripped.set(checksum(stripped));
    }
  }
  assert.ok(stripped && check(stripped), 'phải tạo được tệp cụt sentinel W qua check()');
  bad(() => decode(stripped), 'cụt sentinel W (p >= W.length) phải bị chặn');
});



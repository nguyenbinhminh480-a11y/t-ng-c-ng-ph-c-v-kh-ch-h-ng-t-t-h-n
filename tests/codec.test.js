// Cách nén nến: giải ra phải đúng từng số, và tệp hỏng dù chỉ một bit cũng phải bị phát hiện.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checksum, decode } from '../web/js/core/codec.js';
import { encode } from '../tools/codec.mjs';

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
  for (const p of [TOP + 1, 0.5, NaN, 0, -3]) bad(/số nguyên/, [...ok, p, p, p, p]);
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

// Nhân WebAssembly: đúng là dịch từ mã nguồn trong repo, và giải mã, nối nến cũng ra y như đường JavaScript. Phần quét đã có tests/match.test.js chạy cả hai đường.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import './fake-browser.js';
import { join } from '../web/js/core/candles.js';
import { check, unpack } from '../web/js/core/codec.js';
import { fold } from '../web/js/core/frame.js';
import { SOURCE } from '../web/js/core/kernel-code.js';
import { make } from '../web/js/core/kernel.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { encode } from '../tools/codec.mjs';
import { resolveScratchRoot } from '../tools/kernel/build.mjs';
import { assertNoRelaxedSimdWasm, auditRustCrate, auditRustKernelSource, auditRustManifest } from '../tools/kernel/rust-build.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), wasm = await make();
const same = (a, b, what) => { assert.equal(a.n, b.n, what); assert.ok(a.px.every((v, j) => v === b.px[j]) && a.idle.every((v, j) => v === b.idle[j]), `${what}: khác nhau`); };
const tail = k => ({ px: Int32Array.from({ length: 4 * k }, (_, j) => 5e6 + (j >> 2) + [0, 9, -9, 3][j & 3]), idle: Uint8Array.from({ length: k }, (_, j) => j % 3 === 0) });

test('mã máy trong repo được dịch từ đúng scan.c hiện tại', async () => {
  assert.equal(SOURCE, createHash('sha256').update(await readFile(path.join(ROOT, 'tools/kernel/scan.c'))).digest('hex'), 'sửa scan.c xong phải chạy node tools/kernel/build.mjs');
});

test('giải mã tệp thật, nối nến mới: nhân và JavaScript ra cùng một kết quả', async () => {
  const { assets } = JSON.parse(await readFile(path.join(ROOT, 'web/data/manifest.json')));
  for (const [a, tf, k] of [['BTC', '1m', 0], ['BTC', '1h', 0], ['ETH', '1h', 0], ['SOL', '1m', 9], ['LINK', '5m', 1]]) { // có khối toàn nến im, có khối lưu theo bước giá lớn
    const f = assets[a].tf[tf].blocks[k], file = check(await readFile(path.join(ROOT, 'web/data', f.file)), f.hash), what = `${a} ${tf} khối ${k}`;
    const slow = unpack(file), fast = wasm.unpack(file);
    same(fast, slow, what);
    for (const more of [1, 5]) same(wasm.hold(wasm.unpack(file), tail(more)), join(slow, tail(more)), `${what} nối thêm ${more}`);
  }
});

test('phần nối dài hơn cả chỗ đã xin: bộ nhớ lớn lên mà nến không sai chỗ', async () => {
  const own = await make(), small = { n: 50, ...tail(50) }, long = tail(700_000); // riêng một nhân, để bộ nhớ còn ở cỡ ban đầu
  const held = own.hold(own.hold(small), long);
  same(held, join(small, long), 'nối dài');
  const q = prepare(Array.from({ length: 40 }, (_, j) => (j >> 2) * 5 + [0, 9, -4, 7][j & 3]));
  assert.deepEqual(scan(q, held, 3000, 5), scan(q, join(small, long), 3000, 5));
});

test('mọi kiểu nến nghĩ ra được: nhân và JavaScript giải ra cùng một kết quả', () => {
  let s = 20261224;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, top = 2 ** 30 - 1;
  for (let k = 0; k < 400; k++) {
    const n = 1 + Math.floor(rnd() ** 3 * 3000), wild = 10 ** (-5 * rnd()), sleep = k % 3 ? 0 : rnd(), often = 1 + Math.floor(rnd() * 200), px = [], idle = new Uint8Array(n);
    for (let i = 0, p = Math.ceil(10 ** (rnd() * 9)); i < n; i++) {
      if (rnd() < sleep) { idle[i] = 1; px.push(p, p, p, p); continue; }
      const u = 10 ** (Math.floor(i / often) % (1 + k % 5)), at = v => Math.max(u, Math.min(Math.floor(top / u) * u, Math.round(v / u) * u)), move = () => (rnd() - 0.5) * wild * p * 2;
      const o = rnd() < 0.6 ? at(p) : at(p + move()), c = at(o + move()), hi = Math.max(o, c), lo = Math.min(o, c);
      px.push(o, at(hi + Math.abs(move())), at(lo - Math.abs(move())), c); p = c;
    }
    const file = check(encode({ n, px, idle })), slow = unpack(file);
    same(wasm.unpack(file), slow, `dãy ${k}`); assert.deepEqual([...slow.px.subarray(0, 8)], px.slice(0, 8));
  }
});

test('gộp khung lớn: nhân và JavaScript ra cùng từng nến, dù khối bắt đầu giữa chừng nến lớn hay có quãng không giao dịch', () => {
  let s = 20261226;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, M = 6e4, fine = { start: Date.UTC(2020, 0, 1), step: M };
  for (let k = 0; k < 300; k++) {
    const n = 1 + Math.floor(rnd() ** 2 * 900), sleep = k % 3 ? 0.05 : 0.8, px = new Int32Array(4 * n), idle = new Uint8Array(n);
    for (let i = 0, p = 1e6; i < n; i++) { const o = p + Math.floor(rnd() * 90) - 45, c = o + Math.floor(rnd() * 900) - 450; idle[i] = rnd() < sleep ? 1 : 0; px.set(idle[i] ? [p, p, p, p] : [o, Math.max(o, c) + Math.floor(rnd() * 99), Math.min(o, c) - Math.floor(rnd() * 99), c], 4 * i); p = px[4 * i + 3]; }
    const first = Math.floor(rnd() * 5000), many = [3, 5, 15, 60, 1440][k % 5], big = { start: fine.start, step: many * M }, block = { n, px, idle }, slow = fold({ first, px, idle }, fine, big), fast = fold({ first, ...wasm.hold(block) }, fine, big);
    assert.equal(fast.first, slow.first); same({ n: fast.idle.length, ...fast }, { n: slow.idle.length, ...slow }, `dãy ${k}: ${n} nến từ ${first}, gộp ${many}`);
    assert.notEqual(fast.px.buffer, wasm.hold(block).px.buffer, 'phải là bản riêng, vì worker trao luôn bộ nhớ này cho trang');
  }
});

test('khối lớn hơn chỗ dành sẵn: gộp một lần rồi thì khối đang giữ vẫn đọc được, và gộp lần nữa vẫn đúng', async () => {
  const n = 640_000, px = new Int32Array(4 * n), idle = new Uint8Array(n), fresh = await make(), fine = { start: 0, step: 6e4 };
  for (let i = 0; i < n; i++) { const p = 5e5 + i * 7919 % 9973; px.set([p, p + i % 31, p - i % 17, p + i % 5 - 2], 4 * i); }
  const held = fresh.hold({ n, px, idle });
  for (const many of [3, 5, 2]) {
    const big = { start: 0, step: many * 6e4 }, slow = fold({ first: 1, px, idle }, fine, big), fast = fold({ first: 1, ...held }, fine, big);
    same({ n: fast.idle.length, ...fast }, { n: slow.idle.length, ...slow }, `gộp ${many}`);
  }
  assert.deepEqual(held.px.subarray(4 * n - 4), px.subarray(4 * n - 4));
});

test('đọc hết tệp mà trạng thái nén không về đúng chỗ thì cả hai đường cùng báo lỗi, không trả nến bịa', async () => {
  const file = check(await readFile(path.join(ROOT, 'web/data/btc/1h-00.bin'))).slice();
  for (const at of [4, file.length - 40]) { const x = file.slice(); x[at] ^= 0x1010; assert.throws(() => unpack(x), `ô ${at}`); assert.throws(() => wasm.unpack(x), `ô ${at}`); }
});

test('khối cũ đã bị khối mới đè lên thì không cho quét nữa', () => {
  const old = wasm.hold({ n: 50, ...tail(50) }), q = prepare([...tail(10).px]);
  wasm.hold({ n: 60, ...tail(60) });
  assert.throws(() => scan(q, old, 50), /không còn trong bộ nhớ/);
});

test('trình duyệt không có WebAssembly thì kernel() trả về null để JavaScript làm thay', async () => {
  const kept = globalThis.WebAssembly;
  try { delete globalThis.WebAssembly; assert.equal(await (await import('../web/js/core/kernel.js?khong-co')).kernel(), null); } finally { globalThis.WebAssembly = kept; }
});

test('lỗi thiếu bộ nhớ tạm thời lúc dựng WebAssembly không khoá vĩnh viễn đường nhanh; lỗi CompileError thì thôi thử lại', async t => {
  const realInstantiate = WebAssembly.instantiateStreaming;
  let calls = 0;

  // 1) Lỗi RangeError (hết bộ nhớ tạm thời) ở lần 1 -> trả null cho lượt đó, lần 2 hồi phục dựng lại được nhân thật và giữ nguyên cho lần 3.
  const transientMod = await import('../web/js/core/kernel.js?oom-retry');
  t.mock.method(WebAssembly, 'instantiateStreaming', (...args) => {
    calls++;
    if (calls === 1) return Promise.reject(new RangeError('WebAssembly.Memory(): could not allocate memory'));
    return Reflect.apply(realInstantiate, WebAssembly, args);
  });
  assert.equal(await transientMod.kernel(), null, 'lần lỗi tạm thời phải hạ về null cho JS chạy thay');
  const recovered = await transientMod.kernel();
  assert.ok(recovered !== null && typeof recovered.unpack === 'function', 'lần sau bộ nhớ ổn phải dựng lại được nhân Wasm');
  assert.equal(await transientMod.kernel(), recovered, 'dựng thành công rồi thì tái sử dụng, không dựng lại');
  assert.equal(calls, 2, 'chỉ gọi instantiate đúng 2 lần (1 lỗi tạm + 1 thành công)');

  // 2) Lỗi CompileError (vĩnh viễn, như CSP chặn wasm-unsafe-eval) -> giữ null luôn, không thử lại mãi.
  t.mock.restoreAll();
  let compileCalls = 0;
  const blockedMod = await import('../web/js/core/kernel.js?compile-blocked');
  t.mock.method(WebAssembly, 'instantiateStreaming', () => {
    compileCalls++;
    return Promise.reject(new WebAssembly.CompileError('Wasm code generation disallowed by embedder'));
  });
  assert.equal(await blockedMod.kernel(), null);
  assert.equal(await blockedMod.kernel(), null);
  assert.equal(compileCalls, 1, 'CompileError vĩnh viễn phải được ghi nhớ, không gọi lại ở mỗi khối');
});

test('gaps() cuộn int32 dù checksum khớp (close=100, u=4, gap=+429497): cả JS lẫn WASM đều báo "Tệp nến bị hỏng"', async () => {
  const { FLAG, HEAD, SLOTS, STEP, GRADES, LOW, PAIR, checksum, decode, level, spare, spread } = await import('../web/js/core/codec.js');
  const gap = 429497; // (100 + 429497) * 10000 = 4_295_970_000 -> cuộn int32 về 1_002_704 (lọt sane())
  const ops = [], bits = [];
  const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
  const putBits = (k, v) => bits.push([k, v]);
  const putNum = v => { const k = 32 - Math.clz32(v); putBits(5, k); putBits(k, v); };
  const writeTable = (vals, old) => {
    const len = vals.length;
    sym(FLAG, 1); putBits(8, len);
    for (let s = 0; s < len; s++) {
      const d = vals[s] - ((old[s] ?? 0) || (s ? vals[s - 1] : 0));
      sym(STEP, d < 0 ? -2 * d - 1 : 2 * d);
    }
    return spread(vals.map(v => GRADES[v]));
  };
  // Nhóm 0, 1, 2: bảng 1 ký hiệu (s=0 -> range=0, body=0, up=0) tại i=0.
  const tZero = [1];
  const g0 = writeTable(tZero, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  const g1 = writeTable(tZero, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  const g2 = writeTable(tZero, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  // Nhóm 3: chỉ 1 ký hiệu cho gap=+429497.
  const t = level(gap), kBits = spare(t), gs = 2 * t, gRest = gap & ((1 << kBits) - 1);
  const g3Vals = Array(gs + 1).fill(0); g3Vals[gs] = 1;
  const g3 = writeTable(g3Vals, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  for (let i = 0; i < 120; i++) sym(FLAG, 0); // Nhóm 4 rỗng
  putNum(1); putNum(0); putBits(3, 4); putNum(100); // 1 step: at=0, u=4 (unit=10000), close=100
  putNum(1); putNum(1); // 1 run: 1 live candle
  // 4 cột: range=0, body=0, up=0, gap=+429497 (sign=0).
  sym(g0, 0); sym(g1, 0); sym(g2, 0); sym(g3, gs);
  putBits(kBits, gRest);
  assert.equal((PAIR[0][gs] >> 1) + gRest, gap);
  let x = LOW; const ws = [0];
  for (let i = ops.length - 1; i >= 0; i--) {
    const [f, off] = ops[i];
    if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
    x = Math.floor(x / f) * SLOTS + (x % f) + off;
  }
  let totalBits = 0; for (const [k] of bits) totalBits += k;
  const rArr = new Uint32Array((totalBits >> 5) + 2);
  let bpos = 0;
  for (const [k, v] of bits) { const q = bpos >> 5, s = bpos & 31; rArr[q] |= v << s; if (s + k > 32) rArr[q + 1] |= v >>> (32 - s); bpos += k; }
  const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
  const raw = new Uint8Array(size + (size % 4)), head = new Int32Array(raw.buffer);
  const wrapped = Math.imul(100 + gap, 10000);
  head.set([1, wrapped, x, totalBits], 2); head.set(rArr, HEAD);
  new Uint16Array(raw.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
  head.set(checksum(head));
  const words = check(raw);
  assert.ok(words, 'checksum và header cơ bản phải hợp lệ để chạm tới kiểm tra tràn gaps()');
  assert.throws(() => decode(raw), /Tệp nến bị hỏng/);
  assert.throws(() => wasm.unpack(words), /Tệp nến bị hỏng/);
});

test('within() vượt maxR qua maxD1 (Attack #1/#1b, Probe 1/2): cả JS lẫn WASM đều báo "Tệp nến bị hỏng"', async () => {
  const { FLAG, HEAD, SLOTS, STEP, GRADES, LOW, SIGN, decode, level, spare, spread, checksum } = await import('../web/js/core/codec.js');
  const build = ({ maxR, d1, k1Odd, signBit, k2Odd, close }) => {
    const ops = [], bits = [];
    const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
    const putBits = (k, v) => bits.push([k, v]);
    const putNum = v => { const k = v ? 32 - Math.clz32(v) : 0; putBits(5, k); putBits(k, v); };
    const writeTable = (vals, old) => {
      sym(FLAG, 1); putBits(8, vals.length);
      for (let s = 0; s < vals.length; s++) {
        const d = vals[s] - ((old[s] ?? 0) || (s ? vals[s - 1] : 0));
        sym(STEP, d < 0 ? -2 * d - 1 : 2 * d);
      }
      return spread(vals.map(v => GRADES[v]));
    };
    const g0Vals = Array(maxR + 1).fill(0); g0Vals[maxR] = 1;
    const g0 = writeTable(g0Vals, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
    const t1 = level(d1), kBits1 = spare(t1), s1 = 2 * t1 + (k1Odd ? 1 : 0), d1Rest = d1 & ((1 << kBits1) - 1);
    const g1Vals = Array(s1 + 1).fill(0); g1Vals[s1] = 1;
    const g1 = writeTable(g1Vals, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
    const g2Vals = Array(k2Odd ? 2 : 1).fill(0); g2Vals[k2Odd ? 1 : 0] = 1;
    const g2 = writeTable(g2Vals, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
    const g3 = writeTable([1], []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
    for (let i = 0; i < 120; i++) sym(FLAG, 0);
    putNum(1); putNum(0); putBits(3, 4); putNum(close);
    putNum(1); putNum(1);
    sym(g0, maxR); sym(g1, s1); putBits(SIGN[1][s1], (d1Rest << 1) | signBit);
    sym(g2, k2Odd ? 1 : 0); sym(g3, 0);
    assert.equal((SIGN[0][s1] >> 1) + d1Rest, d1);
    let x = LOW; const ws = [0];
    for (let i = ops.length - 1; i >= 0; i--) {
      const [f, off] = ops[i];
      if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
      x = Math.floor(x / f) * SLOTS + (x % f) + off;
    }
    let totalBits = 0; for (const [k] of bits) totalBits += k;
    const rArr = new Uint32Array((totalBits >> 5) + 2);
    let bpos = 0;
    for (const [k, v] of bits) { const q = bpos >> 5, s = bpos & 31; rArr[q] |= v << s; if (s + k > 32) rArr[q + 1] |= v >>> (32 - s); bpos += k; }
    const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
    const raw = new Uint8Array(size + (size % 4)), head = new Int32Array(raw.buffer);
    head.set([1, close * 10000, x, totalBits], 2); head.set(rArr, HEAD);
    new Uint16Array(raw.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
    head.set(checksum(head));
    return raw;
  };
  const cases = [
    ['Attack #1 (sign=1, k1 odd, k2 odd)', { maxR: 0, d1: 429497, k1Odd: true, signBit: 1, k2Odd: true, close: 100 }],
    ['Attack #1b (sign=0, k1 odd, k2 odd)', { maxR: 0, d1: 429497, k1Odd: true, signBit: 0, k2Odd: true, close: 1000 }],
    ['Probe 1 (maxR=1, k1 even, k2 even)', { maxR: 1, d1: 429497, k1Odd: false, signBit: 0, k2Odd: false, close: 100 }],
    ['Probe 2 (maxR=0, k1 odd, k2 even)', { maxR: 0, d1: 429497, k1Odd: true, signBit: 1, k2Odd: false, close: 100 }],
  ];
  for (const [label, spec] of cases) {
    const raw = build(spec), words = check(raw);
    assert.ok(words, `${label}: checksum và header phải hợp lệ`);
    assert.throws(() => decode(raw), /Tệp nến bị hỏng/, `${label}: JS decode()`);
    assert.throws(() => wasm.unpack(words), /Tệp nến bị hỏng/, `${label}: WASM unpack()`);
  }
});

test('header() chặn bảng ký hiệu vượt cỡ từng nhóm (g=0 k=121/241/254, g=1 k=241/255) ở cả JS lẫn WASM', async () => {
  const { FLAG, HEAD, SLOTS, STEP, LOW, decode, checksum } = await import('../web/js/core/codec.js');
  const build = (group, k) => {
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
    const raw = build(g, k), words = check(raw);
    assert.ok(words, `g=${g}, k=${k}: checksum phải hợp lệ`);
    assert.throws(() => decode(raw), /Tệp nến bị hỏng/, `g=${g}, k=${k}: JS decode()`);
    assert.throws(() => wasm.unpack(words), /Tệp nến bị hỏng/, `g=${g}, k=${k}: WASM unpack()`);
  }
});

test('tệp cụt R, thừa bits hay bom live lớn / R nhỏ dù checksum khớp: JS và WASM cùng báo "Tệp nến bị hỏng", không văng RuntimeError OOB hay lệch giá', async () => {
  const { FLAG, HEAD, SLOTS, STEP, GRADES, LOW, decode, header, level, spread, checksum } = await import('../web/js/core/codec.js');
  const bad = (fn, why) => assert.throws(fn, err => err instanceof Error && !(err instanceof WebAssembly.RuntimeError) && /Tệp nến bị hỏng/.test(err.message), why);

  // 1. Cụt R (at > bits) và phồng bits (at < bits): trước khi sửa, cả JS và WASM đều giải mã trót lọt nhưng cho 127 giá trị OHLC lệch nhau.
  const n0 = 32, px0 = new Int32Array(4 * n0);
  for (let i = 0, p = 500_000; i < n0; i++) {
    const o = p + (i % 3 === 0 ? 500 : -300), h = o + 2000 + i * 73, l = o - 1500 - i * 41, c = o + ((i & 1) ? 900 : -800);
    px0.set([o, h, l, c], 4 * i); p = c;
  }
  const raw0 = encode({ n: n0, px: px0, idle: new Uint8Array(n0) });
  const w0 = new Int32Array(raw0.buffer, raw0.byteOffset, raw0.byteLength / 4), h0 = header(w0), wTail = w0.subarray(HEAD + h0.R.length);
  for (const [label, newBits] of [['cụt R (at > bits)', (h0.S[2] ?? 0) + 64], ['thừa bits (at < bits)', (w0[5] ?? 0) + 8]]) {
    const newRLen = (newBits >> 5) + 2, craft = new Int32Array(HEAD + newRLen + wTail.length);
    craft.set(w0.subarray(0, HEAD + Math.min(newRLen, h0.R.length)), 0); craft[5] = newBits; craft.set(wTail, HEAD + newRLen);
    craft.set(checksum(craft));
    const words = check(craft);
    assert.ok(words, `${label}: checksum phải hợp lệ`);
    bad(() => decode(craft), `${label}: JS decode()`);
    bad(() => wasm.unpack(words), `${label}: WASM unpack()`);
  }

  // 2. Bom tệp nhỏ (~300 B) đặt live = 3.500.000 với ký hiệu nhiều bit lẻ (~102 bit/nến > 12 B/nến) và R cực nhỏ:
  // trước khi sửa, wasm.unpack() văng WebAssembly.RuntimeError: memory access out of bounds.
  const buildBomb = withZeroSym => {
    const ops = [], bits = [];
    const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
    const putBits = (k, v) => bits.push([k, v]);
    const putNum = v => { const k = v ? 32 - Math.clz32(v) : 0; putBits(5, k); putBits(k, v); };
    const writeTable = highSym => {
      const vals = Array(highSym + 1).fill(0);
      if (withZeroSym) vals[0] = 1;
      vals[highSym] = 40;
      sym(FLAG, 1); putBits(8, vals.length);
      for (let s = 0; s < vals.length; s++) {
        const d = vals[s] - (s ? vals[s - 1] : 0);
        sym(STEP, d < 0 ? -2 * d - 1 : 2 * d);
      }
      return spread(vals.map(v => GRADES[v]));
    };
    const sR = level(400_000_000), sB = 2 * level(200_000_000), sU = 2 * level(100_000_000), sG = 2 * level(350_000_000);
    for (const s of [sR, sB, sU, sG]) { writeTable(s); for (let i = 1; i < 120; i++) sym(FLAG, 0); }
    for (let i = 0; i < 120; i++) sym(FLAG, 0);
    const live = 3_500_000;
    putNum(1); putNum(0); putBits(3, 0); putNum(100_000_001);
    putNum(1); putNum(live);
    let x = LOW; const ws = [0, 0x03ff, 0x03ff];
    for (let i = ops.length - 1; i >= 0; i--) {
      const [f, off] = ops[i];
      if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
      x = Math.floor(x / f) * SLOTS + (x % f) + off;
    }
    let totalBits = 0; for (const [k] of bits) totalBits += k;
    const rArr = new Uint32Array(((totalBits + 8) >> 5) + 2);
    let bpos = 0;
    for (const [k, v] of bits) { const q = bpos >> 5, s = bpos & 31; rArr[q] |= v << s; if (s + k > 32) rArr[q + 1] |= v >>> (32 - s); bpos += k; }
    const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
    const raw = new Uint8Array(size + (size % 4)), head = new Int32Array(raw.buffer);
    head.set([live, 100_000_001, x, totalBits + 8], 2); head.set(rArr, HEAD);
    new Uint16Array(raw.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
    head.set(checksum(head));
    return raw;
  };
  for (const [label, withZero] of [['bom OOB (minRBits > 0)', false], ['bom OOB (minRBits = 0)', true]]) {
    const raw = buildBomb(withZero), words = check(raw);
    assert.ok(words, `${label}: checksum và header phải hợp lệ`);
    bad(() => decode(raw), `${label}: JS decode()`);
    bad(() => wasm.unpack(words), `${label}: WASM unpack()`);
  }
});

test('tools/kernel/build.mjs: resolveScratchRoot dùng $HOME/.cache/minhno1-scratch và chặn tuyệt đối /tmp', () => {
  const dir = resolveScratchRoot({ env: {}, homeDir: '/home/demo' });
  assert.equal(dir, '/home/demo/.cache/minhno1-scratch');
  assert.equal(resolveScratchRoot({ env: { MINHNO1_SCRATCH: '/home/demo/scratch' }, homeDir: '/home/demo' }), '/home/demo/scratch');
  assert.throws(() => resolveScratchRoot({ env: { MINHNO1_SCRATCH: '/tmp/bad-scratch' }, homeDir: '/home/demo' }), /Cấm dùng \/tmp/);
});

test('nhân Rust Edition 2024 (tools/kernel/rust/) đạt SAST 0 đường tắt, 0 phụ thuộc ngoài và chặn Relaxed SIMD (BIT_EXACT_GUARD)', async () => {
  const { inflateSync } = await import('node:zlib');
  const { CODE } = await import('../web/js/core/kernel-code.js');

  const audited = auditRustCrate();
  assert.ok(audited.files >= 11, `crate Rust phải tách đủ các mô-đun Hexagonal/Vertical Slice (lib, types, simd, state, abi, 6 lát cắt), hiện có ${audited.files}`);

  // Kiểm âm tính SAST Rust: chặn allow/expect, unwrap/panic, thuộc tính tiền 2024, Relaxed SIMD và unsafe thiếu SAFETY
  assert.throws(() => auditRustKernelSource(['#[al', 'low(clippy::all)]\npub fn f() {}'].join('')), /thuộc tính né kiểm tra/);
  assert.throws(() => auditRustKernelSource(['#[ex', 'pect(warnings)]\npub fn f() {}'].join('')), /thuộc tính né kiểm tra/);
  assert.throws(() => auditRustKernelSource(['pub fn f(x: Option<i32>) -> i32 { x.un', 'wrap() }'].join('')), /hoảng loạn/);
  assert.throws(() => auditRustKernelSource(['#[ex', 'port_name = "x"] pub extern "C" fn x() {}'].join('')), /tiền Edition 2024/);
  assert.throws(() => auditRustKernelSource('pub fn f() { f32x4_relaxed_madd(); }'), /Relaxed SIMD/);
  assert.throws(() => auditRustKernelSource('pub fn f(p: *const i32) -> i32 { unsafe { *p } }'), /SAFETY:/);
  assert.throws(
    () => auditRustKernelSource('pub fn f(p: *const i32) -> i32 {\n  for _ in 0..1 {\n    // SAFETY: valid\n    let _ = unsafe { *p };\n  }\n  unsafe { *p }\n}'),
    /SAFETY:/,
    'cấm kế thừa chú thích // SAFETY: xuyên qua dấu đóng khối } của khối trước',
  );
  assert.doesNotThrow(() => auditRustKernelSource('// SAFETY: caller guarantees valid pointer\npub fn f(p: *const i32) -> i32 { unsafe { *p } }'));

  // Kiểm âm tính Cargo.toml: bắt buộc edition 2024, lto+abort và 0 dependencies
  assert.throws(() => auditRustManifest('[package]\nedition = "2021"\n'), /edition = "2024"/);
  assert.throws(() => auditRustManifest('[package]\nedition = "2024"\n[dependencies]\nserde = "1"\n[profile.release]\nlto = true\npanic = "abort"\n'), /crate phụ thuộc ngoài/);

  // Kiểm BIT_EXACT_GUARD trên nhị phân WASM thật trong kho và ca giả chứa Relaxed SIMD / chuỗi panic
  const repoWasm = inflateSync(Buffer.from(CODE, 'base64'));
  const repoCheck = assertNoRelaxedSimdWasm(repoWasm);
  assert.ok(repoCheck.rawBytes > 1000 && repoCheck.simdMarkers > 100);
  const fakeRelaxed = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 10, 4, 0xfd, 0x85, 0x02, 0x0b]);
  assert.throws(() => assertNoRelaxedSimdWasm(fakeRelaxed), /Relaxed SIMD/);
  const fakePanic = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), Buffer.from('panicked at')]);
  assert.throws(() => assertNoRelaxedSimdWasm(fakePanic), /chuỗi panic Rust/);
});

test('kiến trúc Modular Monolith + Hexagonal/Vertical Slice của nhân Rust: phụ thuộc một chiều, cô lập state/ABI và chống God-file', async () => {
  const { readdir } = await import('node:fs/promises');
  const srcDir = path.join(ROOT, 'tools/kernel/rust/src');
  const ALLOWED_DEPS = {
    'types.rs': [],
    'simd.rs': ['types'],
    'state.rs': ['types', 'simd'],
    'fft_wasm.rs': ['types', 'simd'],
    'fold_wasm.rs': ['simd', 'state'],
    'codec_wasm.rs': ['types', 'simd', 'state'],
    'chunk_wasm.rs': ['types', 'simd', 'state'],
    'brief_wasm.rs': ['types', 'simd', 'state'],
    'sieve_wasm.rs': ['types', 'simd', 'state', 'fft_wasm', 'chunk_wasm', 'brief_wasm'],
    'abi.rs': ['types', 'simd', 'state', 'codec_wasm', 'fold_wasm', 'sieve_wasm'],
  };
  const files = (await readdir(srcDir)).filter(f => f.endsWith('.rs')).sort();
  assert.deepEqual(files, ['lib.rs', ...Object.keys(ALLOWED_DEPS)].sort(), 'danh sách mô-đun trong tools/kernel/rust/src/ phải khớp sơ đồ kiến trúc');

  const violations = [];
  const exportedAbis = [];
  for (const name of files) {
    const src = await readFile(path.join(srcDir, name), 'utf8');
    const lines = src.split('\n').length;
    if (lines > 500) violations.push(`${name} dài ${lines} dòng (vượt trần chống God-file 500 dòng)`);
    if (name === 'types.rs') {
      assert.ok(src.includes('#![forbid(unsafe_code)]'), 'types.rs phải khoá #![forbid(unsafe_code)]');
      if (src.includes('core::arch::wasm32')) violations.push('types.rs không được chạm core::arch::wasm32');
    }
    const exportsHere = [...src.matchAll(/#\[unsafe\(export_name\s*=\s*"([^"]+)"\)\]/g)].map(m => m[1]);
    if (name !== 'abi.rs' && exportsHere.length) violations.push(`${name} rò rỉ export_name: ${exportsHere.join(', ')}`);
    if (name === 'abi.rs') exportedAbis.push(...exportsHere);
    if (name !== 'state.rs' && /\b(?:struct WasmCell|static\s+(?:BUF|META|__heap_base))\b/.test(src)) {
      violations.push(`${name} khai báo trạng thái toàn cục ngoài state.rs`);
    }
    if (name !== 'lib.rs') {
      const allowed = new Set(ALLOWED_DEPS[name]);
      for (const [, dep] of src.matchAll(/\buse\s+crate::([a-z0-9_]+)\b/g)) {
        if (!allowed.has(dep)) violations.push(`${name} vi phạm luồng phụ thuộc một chiều khi gọi crate::${dep}`);
      }
    }
  }
  assert.deepEqual(violations, [], `vi phạm kiến trúc nhân Rust:\n${violations.join('\n')}`);
  assert.deepEqual(
    exportedAbis.sort(),
    ['begin', 'block', 'fold', 'gaps', 'heap', 'ranges', 'sample', 'sieve', 'slot', 'state', 'within'],
    'abi.rs phải xuất đúng 11 hàm ABI khớp kernel.js',
  );
});

test('biên FFI nhân WASM chặn count âm và khoảng ngược (to <= from) chạy 0 lượt không văng OOB', async () => {
  const { inflateSync } = await import('node:zlib');
  const { CODE } = await import('../web/js/core/kernel-code.js');
  const { instance } = await WebAssembly.instantiate(inflateSync(Buffer.from(CODE, 'base64')));
  const exp = instance.exports;
  assert.doesNotThrow(() => exp.ranges(-1, 0), 'ranges(-1) phải chạy 0 lượt');
  assert.doesNotThrow(() => exp.within(-1, 0, 0, 1), 'within(-1) phải chạy 0 lượt');
  assert.doesNotThrow(() => exp.gaps(0, 0, 0, 5, 3, 100, 1, 0), 'gaps(from > to) phải chạy 0 lượt');
  assert.equal(exp.sieve(10, 5, 0.5), 0, 'sieve(from > last) phải trả 0');
});

test('load_chunk() với khúc lẻ % 4 và nửa sau rỗng (chunk_len = 0) trên cả FFT 1024 lẫn 4096 khớp tuyệt đối JS', () => {
  const cases = [
    [20, [24, 25, 26, 27, 1020, 1025]],
    [210, [212, 213, 214, 215, 3900]],
  ];
  for (const [sampleLen, blockLens] of cases) {
    for (const n of blockLens) {
      const px = new Int32Array(4 * n), idle = new Uint8Array(n);
      for (let i = 0, p = 100_000; i < n; i++) {
        const step = ((i * 37) % 19) - 9, o = p + step, c = o + (((i * 13) % 23) - 11);
        const h = Math.max(o, c) + (i % 7) + 2, l = Math.min(o, c) - (i % 5) - 2;
        px.set([o, h, l, c], 4 * i);
        p = c;
      }
      const q = prepare(Array.from(px.subarray(4 * 2, 4 * (2 + sampleLen))));
      const plain = { n, px, idle };
      const held = wasm.hold(plain);
      assert.deepEqual(scan(q, held, n, 20), scan(q, plain, n, 20), `sample=${sampleLen}, block=${n}`);
    }
  }
});

test('biên FFI nhân Rust chuẩn hoá fine vô cực/NaN, khoá FftSize tại biên dịch và chặn vượt biên fold/sieve', async () => {
  const rustSrc = name => readFile(path.join(ROOT, 'tools/kernel/rust/src', name), 'utf8');
  const [typesSrc, abiSrc, fftSrc, sieveSrc, foldSrc] = await Promise.all([
    rustSrc('types.rs'),
    rustSrc('abi.rs'),
    rustSrc('fft_wasm.rs'),
    rustSrc('sieve_wasm.rs'),
    rustSrc('fold_wasm.rs'),
  ]);
  assert.match(typesSrc, /pub const fn sanitize_fine\(/, 'types.rs phải có sanitize_fine() chuẩn hoá cost ở biên FFI');
  assert.match(typesSrc, /pub const fn fold_group_limit\(/, 'types.rs phải có fold_group_limit() chặn số nhóm fold');
  assert.match(abiSrc, /meta\.fine\s*=\s*sanitize_fine\(/, 'abi.rs::sample() phải chuẩn hoá meta.fine qua sanitize_fine()');
  assert.match(fftSrc, /fn fft_forward\([^)]*fft:\s*FftSize\)/, 'fft_forward() phải khoá kiểu FftSize thay vì usize trần');
  assert.match(fftSrc, /fn fft_inverse\([^)]*fft:\s*FftSize\)/, 'fft_inverse() phải khoá kiểu FftSize thay vì usize trần');
  assert.match(sieveSrc, /i32_to_usize\(sample_n\)\.min\(MARKED\)/, 'weigh_shape() phải kẹp sample_u <= MARKED');
  assert.match(foldSrc, /fold_groups\(/, 'fold_wasm.rs phải giới hạn vòng lặp qua fold_groups()');

  // Khi chạy qua `node tools/kernel/rust-build.mjs --parity`, CODE đã được tiêm nhị phân Rust WASM -> bắn probe FFI trực tiếp.
  if (process.execArgv.some(arg => arg.includes('rust-parity-'))) {
    const { inflateSync } = await import('node:zlib');
    const { CODE } = await import('../web/js/core/kernel-code.js');
    const { instance } = await WebAssembly.instantiate(inflateSync(Buffer.from(CODE, 'base64')));
    const exp = instance.exports;
    const mem = exp.memory;
    const heap = exp.heap();
    const n = 40;
    const needBytes = heap + 4096;
    if (mem.buffer.byteLength < needBytes) mem.grow(Math.ceil((needBytes - mem.buffer.byteLength) / 65536));
    const pxOff = heap;
    const idleOff = pxOff + 4 * n * 4;
    const outOff = ((idleOff + n + 15) & ~15);
    const quietOff = outOff + 4 * 16 * 4;
    const px = new Int32Array(mem.buffer, pxOff, 4 * n);
    const idle = new Uint8Array(mem.buffer, idleOff, n);
    for (let i = 0, p = 10_000; i < n; i++) {
      const o = p, c = p + ((i % 2 === 0) ? 40 : -30);
      px.set([o, Math.max(o, c) + 20, Math.min(o, c) - 20, c], 4 * i);
      p = c;
    }
    idle.fill(0);
    exp.block(pxOff, idleOff, n);

    // 1. sample_len > fft_n không treo vòng lặp sieve
    exp.sample(1025, 0, 0, 1024);
    assert.equal(exp.sieve(0, 10, 0.5), 0, 'sieve với sample_len > fft_n phải dừng ngay trả 0');

    // 2. last > total - sample_len + 1 được kẹp an toàn không văng OOB
    exp.sample(20, 0, 0, 1024);
    assert.doesNotThrow(() => exp.sieve(0, 500, 0.99), 'last vượt biên phải được kẹp theo total - sample_len + 1');

    // 3. fine = Infinity / NaN không được gây NaN làm rớt ứng viên ở weigh_shape
    const q = prepare(Array.from(px.subarray(0, 4 * 20)));
    const held = wasm.hold({ n, px: px.slice(), idle: idle.slice() });
    const countSift = fine => {
      let hits = 0;
      wasm.sift({ ...q, fine }, held, 0, n - 20 + 1, 20, 0.5, () => { hits++; return 0.5; });
      return hits;
    };
    const baseHits = countSift(0.0);
    assert.ok(baseHits > 0, 'mẫu tự khớp phải lọt sàng với fine = 0');
    assert.equal(countSift(Number.POSITIVE_INFINITY), baseHits, 'fine = Infinity phải được chuẩn hoá thành 0, không sinh NaN loại ứng viên');
    assert.equal(countSift(Number.NaN), baseHits, 'fine = NaN phải được chuẩn hoá thành 0');

    // 4. fold với count vượt số nhóm thật (10 nến, head=4, many=4 -> tối đa 3 nhóm) không ghi lấn ô canh ở nhóm thứ 4
    exp.block(pxOff, idleOff, 10);
    const outView = new Int32Array(mem.buffer, outOff, 4 * 6);
    const quietView = new Uint8Array(mem.buffer, quietOff, 6);
    outView.fill(0x1234567);
    quietView.fill(0x7f);
    exp.fold(4, 4, 6, outOff, quietOff);
    assert.equal(outView[4 * 3], 0x1234567, 'fold không được ghi lấn nhóm thứ 4 ngoài biên total');
    assert.equal(quietView[3], 0x7f, 'fold không được ghi lấn cờ idle ngoài biên total');
  }
});

test('within(sign=0) với room[i] < 0 nhảy sang nhóm 3 không được văng WASM RuntimeError OOB', async () => {
  const { FLAG, HEAD, SLOTS, STEP, GRADES, LOW, PAIR, decode, spread, checksum } = await import('../web/js/core/codec.js');
  const live = 524_288; // MAX_DECODE_CANDLES: đủ lớn để làm tràn cuối bộ nhớ tuyến tính WASM nếu rNeedBytes thiếu nhóm 3
  const ops = [], bits = [];
  const sym = (f, s) => ops.push([f[s], f.slice(0, s).reduce((a, b) => a + b, 0)]);
  const putBits = (k, v) => bits.push([k, v]);
  const putNum = v => { const k = v ? 32 - Math.clz32(v) : 0; putBits(5, k); putBits(k, v); };
  const writeTable = (vals, old) => {
    sym(FLAG, 1); putBits(8, vals.length);
    for (let s = 0; s < vals.length; s++) {
      const d = vals[s] - ((old[s] ?? 0) || (s ? vals[s - 1] : 0));
      sym(STEP, d < 0 ? -2 * d - 1 : 2 * d);
    }
    return spread(vals.map(v => GRADES[v]));
  };
  // Nhóm 0: range = 0 (0 bit). Nhóm 1: s = 2 -> d = 1, đẩy room[i] = 0 - 1 = -1 (1 bit). Nhóm 2: s = 0 (0 bit).
  writeTable([1], []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  writeTable([0, 0, 1], []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  writeTable([1], []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  // Nhóm 3: s = 0 (0 bit, trọng số nhỏ để min3 = 0) và s3 = 208 (25 bit, trọng số áp đảo, maxG < 2^31 - MOST).
  const s3 = 208;
  assert.equal(PAIR[1][s3], 25);
  const g3Vals = Array(s3 + 1).fill(0);
  g3Vals[0] = 1;
  g3Vals[s3] = 44;
  writeTable(g3Vals, []); for (let i = 1; i < 120; i++) sym(FLAG, 0);
  for (let i = 0; i < 120; i++) sym(FLAG, 0); // Nhóm 4 rỗng
  putNum(1); putNum(0); putBits(3, 0); putNum(100); // 1 step: at=0, u=0 (unit=1), close=100
  putNum(1); putNum(live); // 1 run gồm live nến sống
  let x = LOW; const ws = [0];
  for (let i = ops.length - 1; i >= 0; i--) {
    const [f, off] = ops[i];
    if (x >= f * 2 ** 21) { ws.push(x & 65535); x >>>= 16; }
    x = Math.floor(x / f) * SLOTS + (x % f) + off;
  }
  let hdrBits = 0; for (const [k] of bits) hdrBits += k;
  const totalBits = hdrBits + live; // đủ cho min0+min1+min2+min3 = 1 bit/nến
  const rArr = new Uint32Array((totalBits >> 5) + 2);
  let bpos = 0;
  for (const [k, v] of bits) {
    const q = bpos >> 5, s = bpos & 31;
    rArr[q] |= v << s;
    if (s + k > 32) rArr[q + 1] |= v >>> (32 - s);
    bpos += k;
  }
  const size = 4 * HEAD + 4 * rArr.length + 2 * ws.length;
  const raw = new Uint8Array(size + (size % 4)), head = new Int32Array(raw.buffer);
  head.set([live, 100, x, totalBits], 2);
  head.set(rArr, HEAD);
  new Uint16Array(raw.buffer, 4 * (HEAD + rArr.length), ws.length).set(ws.reverse());
  head.set(checksum(head));
  const words = check(raw);
  assert.ok(words, 'checksum và header cơ bản phải hợp lệ');
  assert.throws(() => decode(raw), /Tệp nến bị hỏng/, 'JS decode() phải báo lỗi tệp hỏng');
  // Khởi tạo thực thể Kernel mới để rBuf nằm đúng sát cuối linear memory (không chịu hiệu ứng bộ nhớ đã nới trước đó).
  const fresh = await make();
  assert.throws(() => fresh.unpack(words), /Tệp nến bị hỏng/, 'WASM unpack() phải báo UserError "Tệp nến bị hỏng", không được văng RuntimeError OOB');
});

test('auditRustKernelSource dung nạp khoảng trắng trong #[ cfg(test) ] nhưng vẫn chặn .unwrap() ở mã sản xuất', () => {
  const spacedOk = 'pub fn f(x: Option<i32>) -> i32 { x.unwrap_or(0) }\n#[ cfg( test ) ]\nmod t { fn ok() { let _ = Some(1).unwrap(); } }\n';
  assert.doesNotThrow(() => auditRustKernelSource(spacedOk, 'spaced.rs'));
  const prodBad = 'pub fn f() { let _ = Some(1).unwrap(); }\n#[ cfg( test ) ]\nmod t { fn ok() {} }\n';
  assert.throws(() => auditRustKernelSource(prodBad, 'bad.rs'), /\.unwrap\(/);
});







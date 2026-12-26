// Nhân WebAssembly: đúng là dịch từ mã nguồn trong repo, và giải mã, nối nến cũng ra y như đường JavaScript. Phần quét đã có tests/match.test.js chạy cả hai đường.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import './fake-browser.js';
import { join } from '../web/js/core/candles.js';
import { check, unpack } from '../web/js/core/codec.js';
import { SOURCE } from '../web/js/core/kernel-code.js';
import { make } from '../web/js/core/kernel.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { encode } from '../tools/codec.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), wasm = await make();
const same = (a, b, what) => { assert.equal(a.n, b.n, what); assert.ok(a.px.every((v, j) => v === b.px[j]) && a.idle.every((v, j) => v === b.idle[j]), `${what}: khác nhau`); };
const tail = k => ({ px: Int32Array.from({ length: 4 * k }, (_, j) => 5e6 + (j >> 2) + [0, 9, -9, 3][j & 3]), idle: Uint8Array.from({ length: k }, (_, j) => j % 3 === 0) });

test('mã máy trong repo được dịch từ đúng scan.c hiện tại', async () => {
  assert.equal(SOURCE, createHash('sha256').update(await readFile(path.join(ROOT, 'tools/kernel/scan.c'))).digest('hex'), 'sửa scan.c xong phải chạy node tools/kernel/build.mjs');
});

test('giải mã tệp thật, nối nến mới: nhân và JavaScript ra cùng một kết quả', async () => {
  const { assets } = JSON.parse(await readFile(path.join(ROOT, 'web/data/manifest.json')));
  for (const [a, tf, k] of [['BTC', '1m', 0], ['BTC', '1M', 0], ['ETH', '1h', 0], ['SOL', '1m', 9], ['LINK', '5m', 1]]) { // có khối toàn nến im, có khối lưu theo bước giá lớn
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

test('đọc hết tệp mà trạng thái nén không về đúng chỗ thì cả hai đường cùng báo lỗi, không trả nến bịa', async () => {
  const file = check(await readFile(path.join(ROOT, 'web/data/btc/1d-00.bin'))).slice();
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
  const realInstantiate = WebAssembly.instantiate;
  let calls = 0;

  // 1) Lỗi RangeError (hết bộ nhớ tạm thời) ở lần 1 -> trả null cho lượt đó, lần 2 hồi phục dựng lại được nhân thật và giữ nguyên cho lần 3.
  const transientMod = await import('../web/js/core/kernel.js?oom-retry');
  t.mock.method(WebAssembly, 'instantiate', (...args) => {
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
  t.mock.method(WebAssembly, 'instantiate', () => {
    compileCalls++;
    return Promise.reject(new WebAssembly.CompileError('Wasm code generation disallowed by embedder'));
  });
  assert.equal(await blockedMod.kernel(), null);
  assert.equal(await blockedMod.kernel(), null);
  assert.equal(compileCalls, 1, 'CompileError vĩnh viễn phải được ghi nhớ, không gọi lại ở mỗi khối');
});

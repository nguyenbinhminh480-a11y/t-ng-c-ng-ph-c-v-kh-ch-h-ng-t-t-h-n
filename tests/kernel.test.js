// Nhân WebAssembly: đúng là dịch từ mã nguồn trong repo, và làm gì cũng ra y như đường JavaScript. Phần quét đã có tests/match.test.js chạy cả hai đường.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import './fake-browser.js';
import { gunzip } from '../web/js/io/blocks.js';
import { decodeRaw, join } from '../web/js/core/candles.js';
import { SOURCE } from '../web/js/core/kernel-code.js';
import { make } from '../web/js/core/kernel.js';
import { prepare, rises, scan } from '../web/js/core/match.js';

const ROOT = path.resolve(import.meta.dirname, '..'), wasm = await make();
const same = (a, b, what) => { assert.equal(a.n, b.n, what); assert.ok(a.px.every((v, j) => v === b.px[j]) && a.idle.every((v, j) => v === b.idle[j]), `${what}: khác nhau`); };
const tail = k => ({ px: Int32Array.from({ length: 4 * k }, (_, j) => 5e6 + (j >> 2) + [0, 9, -9, 3][j & 3]), idle: Uint8Array.from({ length: k }, (_, j) => j % 3 === 0) });

test('mã máy trong repo được dịch từ đúng scan.c hiện tại', async () => {
  assert.equal(SOURCE, createHash('sha256').update(await readFile(path.join(ROOT, 'tools/kernel/scan.c'))).digest('hex'), 'sửa scan.c xong phải chạy node tools/kernel/build.mjs');
});

test('giải mã tệp thật, nối nến mới, đếm mốc: nhân và JavaScript ra cùng một kết quả', async () => {
  const { assets } = JSON.parse(await readFile(path.join(ROOT, 'web/data/manifest.json')));
  for (const [a, tf, k] of [['BTC', '1m', 0], ['BTC', '1M', 0], ['ETH', '1h', 0], ['SOL', '1m', 9], ['LINK', '5m', 1]]) { // có khối toàn nến im, có khối lưu theo bước giá lớn
    const f = assets[a].tf[tf].blocks[k], raw = await gunzip(await readFile(path.join(ROOT, 'web/data', f.file))), what = `${a} ${tf} khối ${k}`;
    const slow = decodeRaw(raw, f.unit), fast = wasm.decode(raw, f.unit);
    same(fast, slow, what);
    for (const [starts, ahead] of [[slow.n, 1], [1000, 7], [slow.n, 100], [slow.n, slow.n + 5], [0, 3]]) assert.deepEqual(rises(fast, starts, ahead), rises(slow, starts, ahead), `${what}: mốc ${starts}, ${ahead}`);
    for (const more of [1, 5]) same(wasm.hold(wasm.decode(raw, f.unit), tail(more)), join(slow, tail(more)), `${what} nối thêm ${more}`);
  }
});

test('phần nối dài hơn cả chỗ đã xin: bộ nhớ lớn lên mà nến không sai chỗ', async () => {
  const own = await make(), small = { n: 50, ...tail(50) }, long = tail(700_000); // riêng một nhân, để bộ nhớ còn ở cỡ ban đầu
  const held = own.hold(own.hold(small), long);
  same(held, join(small, long), 'nối dài');
  const q = prepare(Array.from({ length: 40 }, (_, j) => (j >> 2) * 5 + [0, 9, -4, 7][j & 3]));
  assert.deepEqual(scan(q, held, 3000, 5), scan(q, join(small, long), 3000, 5));
});

test('tệp hỏng thì cả hai đường cùng báo lỗi, không trả nến bịa', async () => {
  const raw = await gunzip(await readFile(path.join(ROOT, 'web/data/btc/1d-00.bin')));
  const broken = { 'cụt đuôi': raw.slice(0, -1), 'thừa đuôi': Uint8Array.from([...raw, 0]), 'chỉ có vài byte': raw.slice(0, 10), 'ghi khống số nến': (() => { const x = raw.slice(); new DataView(x.buffer).setUint32(0, 4e9, true); return x; })() };
  for (const [name, x] of Object.entries(broken)) { assert.throws(() => wasm.decode(x, 1), /bị hỏng/, name); assert.throws(() => decodeRaw(x, 1), /bị hỏng/, name); }
});

test('khối cũ đã bị khối mới đè lên thì không cho quét nữa', () => {
  const old = wasm.hold({ n: 50, ...tail(50) }), q = prepare([...tail(10).px]);
  wasm.hold({ n: 60, ...tail(60) });
  assert.throws(() => scan(q, old, 50), /không còn trong bộ nhớ/); assert.throws(() => rises(old, 50, 3), /không còn trong bộ nhớ/);
});

test('trình duyệt không có WebAssembly thì kernel() trả về null để JavaScript làm thay', async () => {
  const kept = globalThis.WebAssembly;
  try { delete globalThis.WebAssembly; assert.equal(await (await import('../web/js/core/kernel.js?khong-co')).kernel(), null); } finally { globalThis.WebAssembly = kept; }
});

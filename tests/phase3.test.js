// Kiểm định tổng hợp Pha 3: ngân sách RAM theo byte, biên số học, cấu trúc dữ liệu, tương đương JS–WASM biên và phòng thủ reader/evidence.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOST, assertSlice } from '../web/js/core/candles.js';
import { MAX_DECODE_CANDLES, check, checksum, decode, unpack } from '../web/js/core/codec.js';
import { Deque, JobGraph, SpacingFilter } from '../web/js/core/ds.js';
import { extractFeatures } from '../web/js/core/engine.js';
import { MAX_PLAN_BYTES, clearFftPlans, fftCacheBytes, plan } from '../web/js/core/fft.js';
import { fold } from '../web/js/core/frame.js';
import { kernel } from '../web/js/core/kernel.js';
import { MAX_ROOM_BYTES, clearScratchCaches, rises, scan, scratchCacheBytes } from '../web/js/core/match.js';
import { clearRegisteredScratchCaches } from '../web/js/core/match-hits.js';
import { Evidence } from '../web/js/core/reader/evidence.js';
import { prepare, score } from '../web/js/core/score.js';
import { looks } from '../web/js/core/shape.js';
import { scaled } from '../web/js/io/binance.js';
import { clearJobCache, run } from '../web/js/service/jobs.js';
import { ink, resetInk } from '../web/js/ui/draw.js';
import { View } from '../web/js/ui/view.js';
import { encode } from '../tools/codec.mjs';

test('3.2 codec: chặn giải mã > MAX_DECODE_CANDLES trước khi cấp phát TypedArray và giữ tương thích check()', () => {
  assert.equal(MAX_DECODE_CANDLES, 524_288);
  const words = new Int32Array(20);
  words[2] = MAX_DECODE_CANDLES + 1;
  words[3] = 100;
  words[4] = 32768;
  words[5] = 0;
  const [a, b] = checksum(words);
  words[0] = a;
  words[1] = b;
  assert.ok(check(words), 'check() giữ nguyên ngưỡng khung thô cho hợp đồng kiểm thử bom entropy');
  assert.throws(() => unpack(words), /Tệp nến bị hỏng/);
  assert.throws(() => decode(words), /Tệp nến bị hỏng/);
});

test('3.2 fft & match: kiểm lũy thừa của 4, trần RAM theo byte LRU và clearScratchCaches()', () => {
  clearScratchCaches();
  assert.equal(fftCacheBytes(), 0);
  assert.equal(scratchCacheBytes(), 0);

  for (const bad of [0, -4, 2, 6, 8, 512, 1000, Number.NaN, Infinity]) {
    assert.throws(() => plan(bad), RangeError, `plan(${bad}) phải ném RangeError`);
  }
  const p = plan(1024);
  assert.equal(p.size, 1024);
  assert.ok(fftCacheBytes() > 0 && fftCacheBytes() <= MAX_PLAN_BYTES);

  // Quét một khối nhỏ kích hoạt roomOf() rồi dọn sạch bằng clearScratchCaches()
  const px = Int32Array.from([100, 110, 95, 105, 105, 120, 102, 118, 118, 125, 110, 115, 115, 130, 112, 128]);
  const q = prepare(px.subarray(0, 12));
  const block = { n: 4, px, idle: new Uint8Array(4) };
  const hits = scan(q, block, 2, 5, 0);
  assert.ok(hits.length >= 1);
  assert.ok(scratchCacheBytes() > 0 && scratchCacheBytes() <= MAX_ROOM_BYTES);

  clearScratchCaches();
  assert.equal(fftCacheBytes(), 0);
  assert.equal(scratchCacheBytes(), 0);
  assert.ok(scan(q, block, 2, 5, 0).length >= 1);
  assert.ok(scratchCacheBytes() > 0);
  clearRegisteredScratchCaches();
  assert.equal(fftCacheBytes(), 0);
  assert.equal(scratchCacheBytes(), 0);
  clearFftPlans();
  assert.equal(fftCacheBytes(), 0);
});

test('3.2 ds: Deque tự thu hồi có độ trễ, SpacingFilter hỗ trợ WeakMap/unregister/clear và JobGraph.fail/abort dọn pending', () => {
  const dq = new Deque();
  for (let i = 0; i < 200; i++) dq.pushBack(i);
  assert.ok(dq.capacity >= 256);
  for (let i = 0; i < 190; i++) assert.equal(dq.popFront(), i);
  assert.equal(dq.length, 10);
  assert.ok(dq.capacity <= 64 && dq.capacity >= 16, `capacity sau rút phải thu nhỏ (hiện ${dq.capacity})`);
  for (let i = 0; i < 10; i++) dq.popBack();
  assert.equal(dq.length, 0);
  assert.equal(dq.capacity, 16);

  const sf = new SpacingFilter(10);
  const storeObj = { asset: 'BTC' };
  assert.equal(sf.accept(storeObj, '5m', 100), true);
  assert.equal(sf.accept(storeObj, '5m', 105), false);
  sf.unregister(storeObj);
  assert.equal(sf.accept(storeObj, '5m', 105), true);
  assert.equal(sf.accept('ETH', '1h', 50), true);
  assert.equal(sf.accept('ETH', '1h', 52), false);
  sf.clear();
  assert.equal(sf.accept('ETH', '1h', 52), true);

  const g = new JobGraph();
  const rootA = { id: 'a' }, rootB = { id: 'b' }, dep1 = { id: 'd1' }, dep2 = { id: 'd2' };
  g.registerRoot('a', rootA);
  g.registerRoot('b', rootB);
  assert.equal(g.addDependent(dep1, ['a', 'b']), 2);
  assert.equal(g.addDependent(dep2, ['a']), 1);
  assert.equal(g.pendingSize, 2);
  const dropped = g.fail(rootA);
  assert.deepEqual(dropped, [dep1, dep2]);
  assert.equal(g.pendingSize, 0);
  assert.deepEqual(g.complete(rootB, () => 'x'), []);
  g.registerRoot('c', { id: 'c' });
  g.addDependent({ id: 'd3' }, ['c']);
  assert.equal(g.pendingSize, 1);
  g.abort();
  assert.equal(g.pendingSize, 0);
});

test('3.2 biên số học: assertSlice, rises số thực/biên lớn, fold biên [1, MOST], view suy biến và draw.ink thiếu document.body', () => {
  assert.throws(() => assertSlice(new Int32Array(4), 2, 4), RangeError);
  assert.throws(() => assertSlice(new Int32Array(4), -1, 2), RangeError);
  const q = prepare([10, 12, 9, 11, 11, 14, 10, 13]);
  assert.throws(() => score(q, new Int32Array(4), 0), RangeError);
  assert.throws(() => looks(new Int32Array(4), 0, 2), RangeError);

  // rises(): phân số nhỏ hơn 1 (bug cũ -move >>> 31 trả 0) và hiệu lớn hơn 2^31
  const fracPx = Float64Array.from([
    100, 101, 99, 100.0,
    100, 101, 99, 100.5, // tăng +0.5
    100, 101, 99, 100.2, // giảm -0.3
    100, 101, 99, 100.2, // đứng yên 0
  ]);
  assert.deepEqual(rises({ px: fracPx, n: 4 }, 3, 1), [1, 1]);
  const bigPx = Float64Array.from([1, 2, 1, 1, 1, 3e9, 1, 3e9]);
  assert.deepEqual(rises({ px: bigPx, n: 2 }, 1, 1), [1, 0]);

  // fold(): chặn mảng rỗng và giá vượt [1, MOST]
  const g1 = { start: 0, step: 60_000 }, g5 = { start: 0, step: 300_000 };
  assert.throws(() => fold({ first: 0, px: new Int32Array(0), idle: new Uint8Array(0) }, g1, g5), RangeError);
  assert.throws(() => fold({ first: 0, px: Int32Array.of(10, MOST + 1, 10, 10), idle: Uint8Array.of(0) }, g1, g5), RangeError);
  assert.throws(() => fold({ first: 0, px: Int32Array.of(0, 10, 0, 5), idle: Uint8Array.of(0) }, g1, g5), RangeError);

  // View.lay() chịu được đầu vào suy biến
  const v = new View();
  for (const opts of [
    { from: 5, to: 5, width: 300 },
    { from: 10, to: 2, width: 0, show: -5 },
    { from: Number.NaN, to: Infinity, width: -10, show: 0, pin: Number.NaN },
  ]) {
    v.lay(opts);
    for (const num of [v.step, v.left, v.vis, v.least, v.most, v.part]) {
      assert.ok(Number.isFinite(num), `View.lay sinh số không hữu hạn: ${num}`);
    }
    assert.ok(v.step > 0 && v.vis > 0);
  }

  // draw.ink() không văng lỗi khi document.body === null và màu CSS dạng oklch()
  const prevDoc = globalThis.document;
  const prevGcs = globalThis.getComputedStyle;
  try {
    resetInk();
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { dataset: {} },
        body: null,
        createElement: () => ({ style: {}, remove() {} }),
      },
    });
    Object.defineProperty(globalThis, 'getComputedStyle', {
      configurable: true,
      value: () => ({ getPropertyValue: () => 'oklch(0.7 0.2 150)' }),
    });
    const out = ink(['--up', '--down']);
    assert.deepEqual(out, ['oklch(0.7 0.2 150)', 'oklch(0.7 0.2 150)']);
  } finally {
    resetInk();
    if (prevDoc === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
    if (prevGcs === undefined) delete globalThis.getComputedStyle;
    else Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: prevGcs });
  }
});

test('3.2 engine, binance.scaled và jobs fail-closed', () => {
  // extractFeatures với cờ idle > 25% và <= 25%
  const px4 = Int32Array.from([
    100, 110, 95, 108,
    108, 108, 108, 108,
    108, 108, 108, 108,
    108, 120, 105, 118,
  ]);
  const fIdle = extractFeatures(px4, { amp: 0.1, rel: 1 }, Uint8Array.of(0, 1, 1, 0));
  assert.equal(fIdle.idleRatio, 0.5);
  assert.equal(fIdle.tooIdle, true);
  const fActive = extractFeatures(px4, { amp: 0.1, rel: 1 }, Uint8Array.of(0, 1, 0, 0));
  assert.equal(fActive.idleRatio, 0.25);
  assert.equal(fActive.tooIdle, false);
  assert.throws(() => extractFeatures(px4, null, Uint8Array.of(0, 1)), RangeError);
  assert.throws(() => extractFeatures(Int32Array.from([-100, -90, -110, -95]), { amp: 0.1, rel: 1 }), RangeError);

  // scaled(): làm tròn nửa lên chính xác thập phân, chặn ký hiệu mũ 1e-7 và đúng tới trần MOST
  assert.equal(scaled('1.005', 2), 101);
  assert.equal(scaled('0.01', 2), 1);
  assert.equal(scaled('10737418.23', 2), MOST);
  assert.ok(Number.isNaN(scaled('1e-7', 7)));
  assert.ok(Number.isNaN(scaled(-1, 2)));

  // jobs.run(): fail-closed RangeError trên op không hợp lệ + clearJobCache()
  clearJobCache();
  assert.throws(() => run(/** @type {WorkerRequest} */ (/** @type {unknown} */ ({ op: 'bogus', args: [] }))), RangeError);
});

test('3.3 tương đương JS–WASM ở các trường hợp biên: khối 1 nến và bước giá cực trị [1, MOST]', async () => {
  const wasm = await kernel();
  assert.ok(wasm, 'nhân WASM phải nạp được trong Node');

  const cases = [
    { name: '1 nến', px: Int32Array.of(100, 120, 90, 110), idle: Uint8Array.of(0) },
    { name: 'cực trị 1..MOST', px: Int32Array.of(1, MOST, 1, MOST, MOST, MOST, 1, 1, 1, 500, 1, 250), idle: Uint8Array.of(0, 0, 0) },
  ];
  for (const c of cases) {
    const raw = encode({ n: c.idle.length, px: c.px, idle: c.idle });
    const words = check(raw);
    assert.ok(words, `${c.name}: header phải hợp lệ`);
    const jsBlock = unpack(words);
    const wasmBlock = wasm.unpack(words);
    assert.equal(wasmBlock.n, jsBlock.n, c.name);
    assert.deepEqual(wasmBlock.px, jsBlock.px, c.name);
    assert.deepEqual(wasmBlock.idle, jsBlock.idle, c.name);
  }

  // Quét 1 mẫu 1 nến trên khối 1 nến giữa JS và WASM
  const onePx = Int32Array.of(100, 130, 90, 120);
  const q1 = prepare(onePx);
  const bJs = { n: 1, px: onePx, idle: Uint8Array.of(0) };
  const bWasm = wasm.hold(bJs, null);
  assert.deepEqual(scan(q1, bWasm, 1, 5, 0), scan(q1, bJs, 1, 5, 0));
  // Quét khối rỗng phạm vi (starts = 0)
  assert.deepEqual(scan(q1, bWasm, 0, 5, 0), []);
});

test('3.4.1 reader/evidence.js: cột khối lượng đặc màu (pale >= 0.98) không sinh Infinity hay NaN', () => {
  const w = 10, rows = 8;
  const px = new Uint32Array(w * rows).fill(0x208040);
  for (const paleVal of [0.98, 0.99, 1.0, 1.05]) {
    const paint = {
      w,
      y0: 0,
      rows,
      bw: 5,
      p: 7,
      w0: 2,
      w1: 2,
      exact: true,
      shared: false,
      thick: 1,
      hollow: [false, false, false],
      crisp: [false, false, false],
      pale: [[], [paleVal], [paleVal]],
      line: new Uint8Array(rows),
      gap: new Uint16Array(w * rows),
      drop: null,
      veil: null,
      px,
      off: 0,
      wick: [null, { u: [0, 120, 0], l2: 14400 }, { u: [120, 0, 0], l2: 14400 }],
      left: () => 2,
      solid: () => paleVal,
      stem: () => paleVal,
      own: () => true,
      diff: () => [0, 120, 0],
    };
    const ev = new Evidence(/** @type {import('../web/js/core/reader/paint.js').Paint} */ (/** @type {unknown} */ (paint)));
    const chans = ev.weigh(0, 2);
    for (const k of /** @type {const} */ ([1, 2])) {
      const ch = chans[k];
      for (const arr of [ch.out, ch.wick, ch.body, ch.up, ch.down]) {
        for (const v of arr) assert.ok(Number.isFinite(v), `pale=${paleVal} sinh giá trị không hữu hạn: ${v}`);
      }
    }
    const best = ev.strongest();
    assert.ok(Number.isFinite(best.t), `pale=${paleVal} sinh điểm strongest không hữu hạn: ${best.t}`);
  }
});

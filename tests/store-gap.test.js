// Kiểm thử chặn khoảng trống MAX_GAP nguyên tử, phục hồi lỗi mạng/Cache/IndexedDB và Shelf.destroy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance, candles, edition, START, HOUR, shelf, boxes, disk, other, env, Store, serve, flat, visit } from './helpers/store-harness.js';

test('Store: chặn khoảng trống vượt trần MAX_GAP (C-2), giữ tín hiệu full từ load() (M-2) và bỏ tail có nến idle không phẳng (L-2)', async () => {
  // 1. C-2: sàn trả 1 nến cách xa 100.000 ô -> từ chối trước khi điền nến phẳng giả hay ghi IndexedDB.
  const rows = candles(600, 6e6), s = await visit(rows, 500), prevFetch = globalThis.fetch;
  const farSlot = 100_500, farTime = START + farSlot * HOUR;
  try {
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json([[farTime, '60000.00', '60100.00', '59900.00', '60050.00', '1', farTime + HOUR - 1]]);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s.refresh('1h'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(s.count('1h'), 500, 'không được ghi thêm nến phẳng giả vào bộ nhớ');
    assert.equal(boxes.tail?.get('BTC/1h'), undefined, 'không được ghi tail hỏng xuống IndexedDB');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 2. M-2: Store.load() truyền nguyên giá trị kept='full' sang Shelf.note().
  const noted = [];
  s.open = async () => ({ kept: 'full', runs: [{ px: new Int32Array(0), idle: new Uint8Array(0) }] });
  s.shelf = { has: () => false, near: () => false, note: (u, kept) => noted.push([u, kept]) };
  await s.load('1h', 0, 0, 0);
  await new Promise(ok => setImmediate(ok));
  assert.equal(noted.length, 1);
  assert.equal(noted[0][1], 'full');

  // 3. L-2: tail trong IndexedDB có nến đánh dấu idle=1 nhưng OHLC không phẳng ở giá đóng trước -> bị bỏ qua.
  const reopened = await visit(rows, 500);
  const prevClose = reopened.tf['1h'].close;
  boxes.tail.set('BTC/1h', {
    t: reopened.timeOf('1h', 500), digits: 2,
    px: Int32Array.of(prevClose, prevClose + 100, prevClose, prevClose),
    idle: Uint8Array.of(1),
  });
  await reopened.recall('1h');
  assert.equal(reopened.tail['1h'].idle.length, 0);
});

test('Store.#pull(): chặn 50 nến 1m cách nhau đúng 10.000 ô (MAX_GAP cộng dồn), không ghi IndexedDB và giữ nguyên count', async () => {
  const MIN = 60_000, START_1M = Date.UTC(2017, 7, 17, 4, 0, 0), rows = candles(500, 6e6);
  const e = edition(rows);
  const tf1m = e.manifest.assets.BTC.tf['1h'];
  e.manifest.assets.BTC.tf = { '1m': { ...tf1m, start: START_1M, step: MIN, end: START_1M + tf1m.count * MIN, blocks: tf1m.blocks.map(b => ({ ...b, file: b.file.replace('1h', '1m') })) } };
  for (const k of Object.keys(e.files)) { e.files[k.replace('1h', '1m')] = e.files[k]; delete e.files[k]; }
  serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; env.asked = []; env.visits++; env.how = body => new Response(body);
  env.sea = new FakeBinance(e.manifest, () => START_1M + 1_000_000 * MIN);
  const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`), ['1m'])).BTC;
  const origSet = boxes.tail.set.bind(boxes.tail), writes = [];
  boxes.tail.set = (k, v) => { writes.push(k); return origSet(k, v); };
  const prevFetch = globalThis.fetch;
  try {
    const spaced = Array.from({ length: 50 }, (_, idx) => {
      const t = START_1M + (500 + (idx + 1) * 10_000) * MIN;
      return [t, '60000.00', '60100.00', '59900.00', '60050.00', '1', t + MIN - 1];
    });
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) return Response.json(spaced);
      return prevFetch(u, init);
    };
    await assert.rejects(s.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(s.count('1m'), 500, 'không được chèn nến phẳng giả khi tổng gap vượt MAX_GAP');
    assert.equal(writes.length, 0, 'không được ghi IndexedDB khi bị từ chối');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet;
  }
});

test('Store.#pull(): lỗi vượt MAX_GAP ở trang 2 hoàn nguyên nguyên tử t.px/t.idle/t.form và không ghi IndexedDB', async () => {
  const MIN = 60_000, START_1M = Date.UTC(2017, 7, 17, 4, 0, 0), rows = candles(500, 6e6);
  const row = slotIdx => { const t = START_1M + slotIdx * MIN; return [t, '60000.00', '60100.00', '59900.00', '60050.00', '1', t + MIN - 1]; };
  const open1m = async () => {
    const e = edition(rows);
    const tf1m = e.manifest.assets.BTC.tf['1h'];
    e.manifest.assets.BTC.tf = { '1m': { ...tf1m, start: START_1M, step: MIN, end: START_1M + tf1m.count * MIN, blocks: tf1m.blocks.map(b => ({ ...b, file: b.file.replace('1h', '1m') })) } };
    for (const k of Object.keys(e.files)) { e.files[k.replace('1h', '1m')] = e.files[k]; delete e.files[k]; }
    serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; env.asked = []; env.visits++; env.how = body => new Response(body);
    env.sea = new FakeBinance(e.manifest, () => START_1M + 1_000_000 * MIN);
    return (await Store.open(new URL(`http://kho${env.name++}.test/data/`), ['1m'])).BTC;
  };

  // Kịch bản A: page 1 (999 nến liên tiếp + khoảng trống 10.000 = MAX_GAP), page 2 (khoảng trống 1 -> tổng 10.001).
  const s1 = await open1m();
  const origSet1 = boxes.tail.set.bind(boxes.tail), writes1 = [], starts1 = [];
  boxes.tail.set = (k, v) => { writes1.push(k); return origSet1(k, v); };
  const prevFetch = globalThis.fetch;
  try {
    let call = 0;
    const page1 = [...Array.from({ length: 999 }, (_, idx) => row(500 + idx)), row(500 + 999 + 10_000)];
    const page2 = [row(500 + 999 + 10_000 + 2)];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        starts1.push(Number(url.searchParams.get('startTime')));
        call++;
        if (call === 1 || call === 3) return Response.json(page1);
        return Response.json(page2);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s1.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(writes1.length, 0, 'lượt 1: không được ghi IndexedDB');
    assert.equal(s1.count('1m'), 500, 'lượt 1: phải hoàn nguyên count về đúng 500');
    assert.equal(s1.tail['1m'].px.length, 0, 'lượt 1: t.px phải rỗng');
    assert.equal(s1.tail['1m'].idle.length, 0, 'lượt 1: t.idle phải rỗng');
    assert.equal(s1.tail['1m'].form, null, 'lượt 1: t.form phải null');

    // Gọi refresh() lần 2 phải bắt đầu lại đúng từ mốc 500, không cộng dồn tiếp.
    await assert.rejects(s1.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(starts1[2], START_1M + 500 * MIN, 'lượt 2: phải hỏi lại từ nến 500');
    assert.equal(writes1.length, 0, 'lượt 2: vẫn không được ghi IndexedDB');
    assert.equal(s1.count('1m'), 500, 'lượt 2: vẫn giữ nguyên count = 500');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet1;
  }

  // Kịch bản B: page 1 (khoảng trống 6.000), page 2 (khoảng trống 4.001 -> tổng 10.001).
  const s2 = await open1m();
  const origSet2 = boxes.tail.set.bind(boxes.tail), writes2 = [];
  boxes.tail.set = (k, v) => { writes2.push(k); return origSet2(k, v); };
  try {
    let call = 0;
    const page1 = [...Array.from({ length: 999 }, (_, idx) => row(500 + idx)), row(500 + 999 + 6_000)];
    const page2 = [row(500 + 999 + 6_000 + 1 + 4_001)];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json(++call === 1 ? page1 : page2);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s2.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(writes2.length, 0, '6000+4001: không được ghi IndexedDB');
    assert.equal(s2.count('1m'), 500, '6000+4001: phải hoàn nguyên count về đúng 500');
    assert.equal(s2.tail['1m'].px.length, 0, '6000+4001: t.px phải rỗng');
    assert.equal(s2.tail['1m'].idle.length, 0, '6000+4001: t.idle phải rỗng');
    assert.equal(s2.tail['1m'].form, null, '6000+4001: t.form phải null');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet2;
  }
});

test('tầng mạng và lưu trữ cục bộ: huỷ luồng đọc an toàn, tự phục hồi khi lỗi đọc Cache/IndexedDB và không đóng băng prefs sau lỗi quota', async () => {
  const { pull } = await import('../web/js/io/net.js');
  const prefs = await import('../web/js/io/prefs.js');

  // 1. net.pull(): hủy tín hiệu giữa lúc đọc stream phải hủy ngay body.cancel() và ném đúng abort reason.
  let canceled = false;
  const ac = new AbortController();
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(new ReadableStream({
      start() {},
      cancel() { canceled = true; },
    }), { status: 200 });
    const job = pull('http://kho-abort.test/stream.bin', { signal: ac.signal }, false);
    await new Promise(ok => setImmediate(ok));
    const reason = new Error('người dùng huỷ');
    ac.abort(reason);
    await assert.rejects(job, err => err === reason);
    assert.equal(canceled, true, 'huỷ luồng phải gọi body.cancel() để giải phóng kết nối');

    // Tín hiệu đã bị huỷ sẵn từ trước: không gọi fetch và ném đúng abort reason.
    let fetchCalled = 0;
    globalThis.fetch = async () => { fetchCalled++; return new Response('ok', { status: 200 }); };
    const preReason = new Error('đã huỷ sẵn');
    await assert.rejects(pull('http://kho-abort.test/pre.bin', { signal: AbortSignal.abort(preReason) }, true), err => err === preReason);
    assert.equal(fetchCalled, 0, 'tín hiệu đã huỷ sẵn không được gọi fetch');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 2. blocks.kept(): bản lưu trong Cache Storage lỗi đọc đĩa (arrayBuffer ném lỗi) phải tự xóa và tải lại sạch.
  const rows = candles(600, 6e6), s = await visit(rows, 500);
  await s.range('1h', 0, 50); // nạp khối 0 vào Cache Storage
  const blkUrl = s.url('1h', 0);
  assert.ok(shelf.has(blkUrl), 'khối 0 phải đã có trong Cache Storage');
  const origArrBuf = Response.prototype.arrayBuffer;
  let diskFaults = 0;
  try {
    Response.prototype.arrayBuffer = function (...args) {
      if (diskFaults++ === 0) return Promise.reject(new DOMException('Disk read error', 'UnknownError'));
      return origArrBuf.apply(this, args);
    };
    const askedBefore = env.asked.length;
    const recovered = await s.range('1h', 0, 50);
    assert.deepEqual([...recovered.px], flat(rows, 0, 50), 'lỗi đọc đĩa Cache phải tự tải lại đúng nến');
    assert.ok(env.asked.length > askedBefore, 'lỗi đọc đĩa Cache phải gọi lại mạng thay vì văng lỗi');
  } finally {
    Response.prototype.arrayBuffer = origArrBuf;
  }

  // 3. prefs.set(): mặc định fail-closed khi chưa unlock; sau khi unlock bỏ qua undefined và không đầu độc cache khi localStorage báo hết chỗ tạm thời.
  const prevStorage = globalThis.localStorage;
  const saved = new Map();
  let failOnce = true;
  try {
    globalThis.localStorage = {
      get length() { return saved.size; },
      key: i => [...saved.keys()][i] ?? null,
      getItem: k => saved.get(k) ?? null,
      removeItem: k => { saved.delete(k); },
      setItem: (k, v) => {
        if (failOnce) { failOnce = false; throw new DOMException('Quota exceeded', 'QuotaExceededError'); }
        saved.set(k, String(v));
      },
    };
    prefs.lock();
    prefs.set('test_locked', 99);
    assert.equal(saved.size, 0, 'khi chưa mở khoá (fail-closed) không được ghi bản rõ xuống localStorage');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await prefs.unlock(key);
    prefs.set('test_undef', undefined);
    await prefs.flush();
    assert.equal(saved.size, 0, 'undefined không được ghi thành chuỗi "undefined"');
    prefs.set('test_retry', 42);
    await prefs.flush();
    assert.equal(saved.has('nen.test_retry'), false, 'lần đầu lỗi quota chưa ghi được');
    prefs.set('test_retry', 42);
    await prefs.flush();
    assert.ok(saved.get('nen.test_retry')?.startsWith('v1:'), 'lần sau cùng giá trị phải thử ghi mã hoá lại và thành công');
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
  }

  // 4. Store.#remember(): khi db.put thất bại tạm thời, t.kept phải hoàn nguyên để lần sau ghi lại được.
  const s2 = await visit(rows, 500);
  const origSet = boxes.tail.set.bind(boxes.tail);
  let putAttempts = 0;
  try {
    boxes.tail.set = (k, v) => {
      if (putAttempts++ === 0) throw new DOMException('Transient IDB error', 'AbortError');
      return origSet(k, v);
    };
    await s2.refresh('1h');
    await new Promise(ok => setTimeout(ok, 20));
    assert.equal(boxes.tail.get('BTC/1h'), undefined, 'lần ghi 1 thất bại nên chưa có trong IndexedDB');
    assert.equal(s2.tail['1h'].kept, 0, 't.kept phải hoàn nguyên sau lỗi db.put');
    await s2.refresh('1h');
    await new Promise(ok => setTimeout(ok, 20));
    assert.ok(boxes.tail.get('BTC/1h'), 'lần gọi kế tiếp phải thử ghi lại và lưu thành công vào IndexedDB');
  } finally {
    boxes.tail.set = origSet;
  }
});

test('Shelf.destroy() tháo listener BroadcastChannel shelf để kệ cũ không xoá nhầm khối .bin mới của bản hiện hành', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const base = 'https://shelf-test.local/data/';
  const urlV1 = `${base}btc/1h-00.bin?h=hashv1`;
  const urlV2 = `${base}btc/1h-00.bin?h=hashv2`;

  shelf.clear();
  const shelfV1 = new Shelf(base);
  const shelfV2 = new Shelf(base);
  let v1Changes = 0;
  let v2Changes = 0;
  shelfV1.onChange = () => { v1Changes++; };
  shelfV2.onChange = () => { v2Changes++; };

  await shelfV1.look(new Map([[urlV1, 1024]]));
  await shelfV2.look(new Map([[urlV2, 2048]]));
  assert.equal(typeof shelfV1.destroy, 'function', 'Shelf phải có destroy() để huỷ listener BroadcastChannel');

  // Huỷ kệ V1 (lũy đẳng) sau khi chuyển sang kho V2, rồi nạp khối V2 vào CacheStorage và phát tín hiệu từ tab khác.
  shelfV1.destroy();
  shelfV1.destroy();
  shelf.set(urlV2, Buffer.from([1, 2, 3, 4]));

  other('shelf');
  for (let i = 0; i < 6; i++) await new Promise(ok => setImmediate(ok));

  assert.equal(shelf.has(urlV2), true, 'Shelf V1 đã destroy() không được chạy prune() xoá mất khối .bin mới của V2 trong CacheStorage');
  assert.equal(v1Changes, 0, 'Shelf V1 đã destroy() không được gọi lại onChange');
  assert.equal(v2Changes, 1, 'Shelf V2 đang hoạt động vẫn phải cập nhật đúng 1 lần');
  assert.equal(shelfV2.has(urlV2), true);

  shelfV2.destroy();
});

test('Store.load(): cô lập hàng đợi gộp microtask giữa các thực thể Store khác nhau và giữ nguyên gộp trong cùng một Store', async () => {
  const rows = candles(600, 6e6);
  const storeA = await visit(rows, 500);
  const storeB = (await Store.open(new URL(storeA.base))).BTC;
  const blockUrl = storeA.url('1h', 0);
  assert.equal(storeB.url('1h', 0), blockUrl, 'hai thực thể Store phải trỏ tới cùng một URL khối');

  const makeRun = ({ a, z, first }) => ({
    first,
    px: Int32Array.from(flat(rows, a, z)),
    idle: new Uint8Array(z - a),
  });

  // 1. storeA thuộc phiên cũ có worker bị dừng (AbortError) không được làm hỏng storeB đang mở song song cùng tick.
  let openACalls = 0, openBCalls = 0;
  const notedA = [], notedB = [];
  storeA.open = async () => { openACalls++; throw new DOMException('Đã dừng', 'AbortError'); };
  storeA.shelf = { has: () => false, near: () => false, note: (u, kept) => notedA.push([u, kept]) };
  storeB.open = async (_part, spans) => { openBCalls++; return { kept: 'full', runs: spans.map(makeRun) }; };
  storeB.shelf = { has: () => false, near: () => false, note: (u, kept) => notedB.push([u, kept]) };

  const [resA, resB] = await Promise.allSettled([
    storeA.load('1h', 0, 0, 10),
    storeB.load('1h', 0, 20, 30),
  ]);
  await new Promise(ok => setImmediate(ok));

  assert.equal(resA.status, 'rejected', 'storeA phải bị từ chối bởi AbortError của chính nó');
  assert.equal(resA.reason?.name, 'AbortError');
  assert.equal(resB.status, 'fulfilled', 'storeB không được bị kéo chết theo storeA cùng URL');
  assert.deepEqual([...resB.value.px], flat(rows, 20, 30));
  assert.equal(openACalls, 1);
  assert.equal(openBCalls, 1, 'storeB phải gọi đúng hàm open() của chính nó');
  assert.deepEqual(notedA, []);
  assert.deepEqual(notedB, [[blockUrl, 'full']], 'storeB.shelf.note() phải nhận đúng kết quả kept của storeB');

  // 2. Hai Store cùng thành công trong cùng tick: mỗi Store phải tự cập nhật Shelf của riêng mình.
  notedA.length = 0; notedB.length = 0;
  openACalls = 0; openBCalls = 0;
  storeA.open = async (_part, spans) => { openACalls++; return { kept: true, runs: spans.map(makeRun) }; };
  storeB.open = async (_part, spans) => { openBCalls++; return { kept: 'full', runs: spans.map(makeRun) }; };

  const [okA, okB] = await Promise.all([
    storeA.load('1h', 0, 5, 15),
    storeB.load('1h', 0, 25, 35),
  ]);
  await new Promise(ok => setImmediate(ok));

  assert.deepEqual([...okA.px], flat(rows, 5, 15));
  assert.deepEqual([...okB.px], flat(rows, 25, 35));
  assert.equal(openACalls, 1);
  assert.equal(openBCalls, 1);
  assert.deepEqual(notedA, [[blockUrl, true]]);
  assert.deepEqual(notedB, [[blockUrl, 'full']]);

  // 3. Gộp nhiều lệnh load() trong cùng microtask trên CÙNG một thực thể Store vẫn chỉ gọi open() đúng 1 lần.
  let batchSpans = 0;
  openBCalls = 0;
  storeB.open = async (_part, spans) => {
    openBCalls++;
    batchSpans = spans.length;
    return { kept: true, runs: spans.map(makeRun) };
  };
  const [same1, same2] = await Promise.all([
    storeB.load('1h', 0, 0, 10),
    storeB.load('1h', 0, 40, 55),
  ]);
  assert.equal(openBCalls, 1, 'các lệnh load() cùng khối trên cùng một Store vẫn phải gộp vào 1 lần open()');
  assert.equal(batchSpans, 2);
  assert.deepEqual([...same1.px], flat(rows, 0, 10));
  assert.deepEqual([...same2.px], flat(rows, 40, 55));
});

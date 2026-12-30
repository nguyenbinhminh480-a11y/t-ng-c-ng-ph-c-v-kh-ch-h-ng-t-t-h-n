// Kiểm thử phục hồi đuôi IndexedDB của Feed.ensure, đóng handle OPFS khi chạm hạn mức, Shelf.note kept=full và dừng worker khi lỗi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance, candles, edition, START, HOUR, shelf, boxes, disk, env, Store, search, serve, flat, visit } from './helpers/store-harness.js';

test('Feed.ensure(): nạp đuôi nến đã cất trong IndexedDB trước khi bỏ cuộc (ngoại tuyến/429) hay gọi thừa Binance', async () => {
  const { Feed } = await import('../web/js/service/live.js');
  const db = await import('../web/js/io/db.js');
  const rows = candles(1000, 6e6);

  // Tạo sẵn tail [500..900) hợp lệ trong IndexedDB (như phiên làm việc trước đã đồng bộ).
  const seedTail = async store => {
    const tailRows = rows.slice(500, 900);
    await db.put('tail', {
      t: store.timeOf('1h', 500),
      digits: store.digits,
      px: Int32Array.from(tailRows.flatMap(r => r.slice(0, 4))),
      idle: Uint8Array.from(tailRows, r => r[4] ?? 0),
    }, 'BTC/1h');
  };

  // Ca 1: Ngoại tuyến hoặc đang nghỉ 429 (refresh: false) — tab mới chỉ có 320 nến trực tiếp [680..1000),
  // tail [500..900) đã có trong IndexedDB nhưng chưa nạp vào RAM (count === 500).
  const offlineStore = await visit(rows, 500);
  await seedTail(offlineStore);
  const offlineFeed = new Feed(offlineStore, '1h');
  await offlineFeed.poll();
  assert.equal(offlineFeed.rows.length, 320);
  assert.equal(offlineStore.count('1h'), 500, 'tab mới mở chưa nạp đuôi nến từ IndexedDB vào RAM');

  const klinesBeforeOffline = env.asked.filter(p => p.endsWith('/klines')).length;
  const offlineGrew = await offlineFeed.ensure(500, { refresh: false });
  assert.equal(offlineGrew, true, 'ngoại tuyến/429 vẫn phải mở rộng được từ đuôi nến đã cất trong IndexedDB');
  assert.equal(offlineFeed.rows.length, 500);
  assert.equal(env.asked.filter(p => p.endsWith('/klines')).length, klinesBeforeOffline, 'không được hỏi Binance khi refresh: false');
  for (let k = 1; k < offlineFeed.rows.length; k++) {
    assert.equal(offlineFeed.rows[k].t - offlineFeed.rows[k - 1].t, HOUR, `nến phải liền mạch tại vị trí ${k}`);
  }

  // Ca 2: Trực tuyến (refresh: true) — khi IndexedDB đã phủ quá mốc head thì không được gọi thừa store.refresh() lên Binance.
  const onlineStore = await visit(rows, 500);
  await seedTail(onlineStore);
  const onlineFeed = new Feed(onlineStore, '1h');
  await onlineFeed.poll();
  const klinesBeforeOnline = env.asked.filter(p => p.endsWith('/klines')).length;
  const onlineGrew = await onlineFeed.ensure(500, { refresh: true });
  assert.equal(onlineGrew, true, 'trực tuyến phải mở rộng đủ 500 nến từ kho + IndexedDB');
  assert.equal(onlineFeed.rows.length, 500);
  assert.equal(env.asked.filter(p => p.endsWith('/klines')).length, klinesBeforeOnline, 'IndexedDB đã đủ tới head thì cấm gọi thừa Binance');

  // Ca 3: Huỷ AbortSignal giữa lúc chờ store.recall() thì dừng ngay, không gọi tiếp store.refresh().
  const abortStore = await visit(rows, 500);
  const abortFeed = new Feed(abortStore, '1h');
  await abortFeed.poll();
  const ac = new AbortController();
  let refreshedAfterAbort = 0;
  abortStore.recall = async () => { ac.abort(new DOMException('Đã huỷ', 'AbortError')); };
  abortStore.refresh = async () => { refreshedAfterAbort++; };
  const abortedGrew = await abortFeed.ensure(500, { refresh: true, signal: ac.signal });
  assert.equal(abortedGrew, false);
  assert.equal(refreshedAfterAbort, 0, 'đã huỷ trong lúc recall() thì không được gọi tiếp store.refresh()');
});

test('OPFS: ghi thiếu byte khi chạm hạn mức phải đóng SyncAccessHandle trước khi removeEntry để không để lại tệp hỏng', async () => {
  const { fetched, prune } = await import('../web/js/io/blocks.js');
  const rows = candles(64, 6e6, 31), e = edition(rows, { block: 64, overlap: 10 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const bin = e.files[blk.file];
  const baseUrl = `http://opfs-short-${env.name++}.test/data/`;
  const url = `${baseUrl}${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: rows.length };

  const storeMap = new Map();
  const locked = new Set();
  let removeWhileOpen = 0;
  let closedCount = 0;

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async req => (String(req) === url ? new Response(bin) : prevFetch(req));

  // Mô phỏng đúng chuẩn WHATWG File System: removeEntry() ném NoModificationAllowedError khi SyncAccessHandle đang mở,
  // còn write() ghi dở một phần dữ liệu rồi trả số byte thực ghi nhỏ hơn buf.byteLength khi hết chỗ.
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(key, opts) {
      if (!storeMap.has(key)) {
        if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
        storeMap.set(key, new Uint8Array(0));
      }
      return {
        async getFile() {
          const cur = storeMap.get(key) ?? new Uint8Array(0);
          return { arrayBuffer: async () => cur.slice().buffer };
        },
        async createSyncAccessHandle() {
          if (locked.has(key)) throw new DOMException('Busy', 'NoModificationAllowedError');
          locked.add(key);
          let closed = false;
          return {
            getSize: () => (storeMap.get(key) ?? new Uint8Array(0)).byteLength,
            read() { return 0; },
            truncate(sz) {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
              storeMap.set(key, (storeMap.get(key) ?? new Uint8Array(0)).slice(0, sz));
            },
            write(src) {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
              const half = Math.max(1, src.byteLength >> 1);
              storeMap.set(key, new Uint8Array(src.subarray(0, half)));
              return half;
            },
            flush() {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
            },
            close() {
              if (closed) return;
              closed = true;
              closedCount++;
              locked.delete(key);
            },
          };
        },
      };
    },
    async removeEntry(key) {
      if (locked.has(key)) {
        removeWhileOpen++;
        throw new DOMException('File has an open SyncAccessHandle', 'NoModificationAllowedError');
      }
      storeMap.delete(key);
    },
    async *keys() { yield* storeMap.keys(); },
  };
  globalThis.navigator.storage.getDirectory = async () => dir;

  try {
    shelf.clear();
    const res = await fetched(part);
    assert.equal(res.kept, 'full', 'ghi thiếu byte phải trả kept = full để Shelf biết máy đầy');
    assert.equal(removeWhileOpen, 0, 'cấm gọi removeEntry() khi FileSystemSyncAccessHandle vẫn đang giữ khoá');
    assert.equal(closedCount, 1, 'SyncAccessHandle phải được đóng sạch đúng một lần');
    assert.equal(storeMap.size, 0, 'tệp .bin ghi dở phải bị xoá khỏi OPFS, không rò rỉ hạn mức');
    const have = await prune([url], baseUrl);
    assert.equal(have.size, 0, 'prune() không được nhận nhầm tệp hỏng làm khối đã lưu cục bộ');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

test('Store.load(): khi hết chỗ (kept=full) phải truyền [url] sang Shelf.note() để dọn khối lạnh thay vì khoá cờ full mà không giải phóng byte nào', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const rows = candles(600, 6e6), e = edition(rows, { block: 500, overlap: 20 });
  const t = e.manifest.assets.BTC.tf;
  t['1m'] = { ...t['1h'], step: 60_000, end: START + t['1h'].count * 60_000, blocks: t['1h'].blocks.map((b, k) => ({ ...b, file: `btc/1m-0${k}.bin` })) };
  for (const k of Object.keys(e.files)) e.files[k.replace('1h', '1m')] = e.files[k];
  serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; env.asked = []; env.visits++; env.how = body => new Response(body);
  env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); env.sea.status = 500;
  const s = (await Store.open(new URL(`http://kho-evict-${env.name++}.test/data/`), ['1h', '1m'])).BTC;
  const u1mCold = s.url('1m', 0);
  const u1hNeed = s.url('1h', 0);
  const sizes = new Map([
    [u1mCold, t['1m'].blocks[0].bytes],
    [u1hNeed, t['1h'].blocks[0].bytes],
  ]);
  const realShelf = new Shelf(s.base);
  try {
    shelf.set(u1mCold, Buffer.alloc(sizes.get(u1mCold)));
    await realShelf.look(sizes);
    assert.equal(realShelf.has(u1mCold), true, 'ban đầu khối 1m lạnh đang nằm trên kệ');
    assert.equal(realShelf.has(u1hNeed), false, 'khối 1h cần tải chưa có trên kệ');

    s.shelf = realShelf;
    s.open = async () => ({ kept: 'full', runs: [{ first: 0, px: Int32Array.from(flat(rows, 0, 10)), idle: new Uint8Array(10) }] });
    await s.load('1h', 0, 0, 10);
    await new Promise(ok => setImmediate(ok));
    await new Promise(ok => setTimeout(ok, 10));

    assert.equal(realShelf.full, true, 'cờ full vẫn phải bật để báo máy hết chỗ (SCAR-STORE-03)');
    assert.equal(realShelf.has(u1mCold), false, 'phải dọn khối 1m lạnh để nhường chỗ cho khối 1h vừa gặp kept=full');
    assert.equal(shelf.has(u1mCold), false, 'khối 1m lạnh phải thực sự bị xoá khỏi Cache Storage');
  } finally {
    realShelf.destroy();
    shelf.clear();
  }
});

test('search() gặp lỗi không phải STALE phải dừng ngay worker pool ("scan") và không để tác vụ nền chạy tiếp', async () => {
  const rows = candles(1200, 6e6), s = await visit(rows, 1200);
  const sample = flat(rows, 10, 20);
  /** @type {string[]} */
  const stoppedOps = [];
  /** @type {Array<(v: unknown) => void>} */
  const pendingResolvers = [];
  let runCalls = 0;
  const fakePool = {
    /** @param {string} op @param {() => unknown[]} inputs */
    run(op, inputs) {
      runCalls++;
      inputs();
      if (runCalls === 1) return Promise.reject(new Error('mất kết nối khối đầu'));
      return new Promise(resolve => { pendingResolvers.push(resolve); });
    },
    /** @param {string} [op] */
    stop(op) { stoppedOps.push(op ?? ''); },
  };
  await assert.rejects(
    () => search([{ store: s, tf: '1h' }], fakePool, sample, () => {}, null),
    /mất kết nối khối đầu/,
  );
  assert.ok(runCalls >= 2, 'lượt tìm phải có ít nhất 2 khối gốc chạy song song');
  assert.deepEqual(stoppedOps, ['scan'], 'lỗi không phải STALE vẫn phải gọi pool.stop("scan") để dừng toàn bộ worker nền');
  // Giải phóng promise treo của mock để test sạch.
  for (const r of pendingResolvers) r({ hits: [], rise: [], cuts: [], folds: {}, spent: [0, 0, 0, 0], kept: 'hit' });
});

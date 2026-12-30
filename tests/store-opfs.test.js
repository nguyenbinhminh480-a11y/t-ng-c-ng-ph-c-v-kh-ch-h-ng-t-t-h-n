// Kiểm thử lưu khối OPFS (FileSystemSyncAccessHandle), dọn LFU/LRU theo tầng nền và đồng bộ tải đa tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { candles, edition, shelf, disk, env } from './helpers/store-harness.js';

test('blocks.js: ưu tiên OPFS (FileSystemSyncAccessHandle), tự sửa bản hỏng, dọn tệp dở khi hết chỗ và tự lùi về Cache Storage ở Safari ẩn danh', async () => {
  const { fetched, prune, drop } = await import('../web/js/io/blocks.js');
  const rows = candles(200, 6e6), e = edition(rows, { block: 200, overlap: 20 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const rawBytes = e.files[blk.file];
  const baseUrl = `http://opfs${env.name++}.test/data/`;
  const url = `${baseUrl}${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: 200 };

  const prevFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async u => {
    if (String(u) === url) { fetchCount++; return new Response(rawBytes); }
    return prevFetch(u);
  };

  /** Tạo cây OPFS giả lập trong bộ nhớ hỗ trợ cả FileSystemSyncAccessHandle lẫn getFile/createWritable. */
  const makeOpfs = ({ quota = Infinity, sync = true, failGetDir = null } = {}) => {
    const storeMap = new Map();
    let syncReads = 0, syncWrites = 0;
    const totalBytes = () => [...storeMap.values()].reduce((s, b) => s + b.byteLength, 0);
    const makeHandle = key => ({
      async getFile() {
        const cur = storeMap.get(key);
        if (!cur) throw new DOMException('Not found', 'NotFoundError');
        return { async arrayBuffer() { return cur.buffer.slice(cur.byteOffset, cur.byteOffset + cur.byteLength); } };
      },
      ...(sync ? {
        async createSyncAccessHandle() {
          let buf = storeMap.get(key) ? new Uint8Array(storeMap.get(key)) : new Uint8Array(0);
          return {
            getSize() { return buf.byteLength; },
            read(dst, opts = {}) {
              syncReads++;
              const at = opts.at ?? 0;
              const slice = buf.subarray(at, at + dst.byteLength);
              dst.set(slice);
              return slice.byteLength;
            },
            truncate(sz) { buf = buf.slice(0, sz); },
            write(src, opts = {}) {
              syncWrites++;
              const at = opts.at ?? 0;
              const prevLen = storeMap.get(key)?.byteLength ?? 0;
              const nextLen = Math.max(buf.byteLength, at + src.byteLength);
              if (totalBytes() - prevLen + nextLen > quota) throw new DOMException('Quota exceeded', 'QuotaExceededError');
              const out = new Uint8Array(nextLen);
              out.set(buf);
              out.set(src, at);
              buf = out;
              return src.byteLength;
            },
            flush() { storeMap.set(key, buf); },
            close() {},
          };
        },
      } : {
        async createWritable() {
          let pending = new Uint8Array(0);
          return {
            async write(src) {
              const prevLen = storeMap.get(key)?.byteLength ?? 0;
              if (totalBytes() - prevLen + src.byteLength > quota) throw new DOMException('Quota exceeded', 'QuotaExceededError');
              pending = new Uint8Array(src);
            },
            async close() { storeMap.set(key, pending); },
            async abort() { pending = new Uint8Array(0); },
          };
        },
      }),
    });
    const dir = {
      async getDirectoryHandle() { return dir; },
      async getFileHandle(key, opts) {
        if (!storeMap.has(key)) {
          if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
          storeMap.set(key, new Uint8Array(0));
        }
        return makeHandle(key);
      },
      async removeEntry(key) { storeMap.delete(key); },
      async *keys() { yield* storeMap.keys(); },
    };
    return {
      storeMap,
      stats: () => ({ syncReads, syncWrites }),
      getDirectory: async () => { if (failGetDir) throw failGetDir; return dir; },
    };
  };

  try {
    // 1. Ghi và đọc lại qua OPFS FileSystemSyncAccessHandle, không chạm Cache Storage.
    shelf.clear();
    const opfs = makeOpfs({ sync: true });
    globalThis.navigator.storage.getDirectory = opfs.getDirectory;
    const first = await fetched(part);
    assert.equal(first.kept, true);
    assert.equal(fetchCount, 1);
    assert.equal(opfs.storeMap.size, 1);
    assert.equal(shelf.size, 0, 'khi OPFS ghi được thì không ghi trùng sang Cache Storage');
    assert.equal(opfs.stats().syncWrites, 1);

    const second = await fetched(part);
    assert.equal(second.kept, true);
    assert.equal(fetchCount, 1, 'lần hai phải đọc thẳng từ OPFS');
    assert.equal(opfs.stats().syncReads, 1);

    // 2. Bản trên OPFS bị hỏng 1 byte -> tự xoá và tải lại bản nguyên vẹn.
    const [storedKey] = opfs.storeMap.keys();
    const broken = new Uint8Array(opfs.storeMap.get(storedKey));
    broken[20] ^= 0xff;
    opfs.storeMap.set(storedKey, broken);
    const repaired = await fetched(part);
    assert.equal(repaired.kept, true);
    assert.equal(fetchCount, 2, 'tệp hỏng trên OPFS phải bị xoá và tải lại');

    // 3. prune() giữ đúng tệp hợp lệ và xoá tệp cũ cùng base; drop() xoá sạch trên OPFS.
    const staleUrl = `${baseUrl}btc/1h-99.bin?h=0000000000000000`;
    opfs.storeMap.set(encodeURIComponent(staleUrl), new Uint8Array([1, 2, 3]));
    const have = await prune([url], baseUrl);
    assert.deepEqual([...have], [url]);
    assert.equal(opfs.storeMap.size, 1, 'prune() phải dọn tệp .bin cũ trên OPFS');
    await drop([url]);
    assert.equal(opfs.storeMap.size, 0, 'drop() phải xoá tệp trên OPFS');

    // 4. Hết chỗ trên OPFS (QuotaExceededError) -> dọn tệp dở và trả kept = 'full'.
    const tight = makeOpfs({ quota: 16, sync: true });
    globalThis.navigator.storage.getDirectory = tight.getDirectory;
    const fullRes = await fetched(part);
    assert.equal(fullRes.kept, 'full');
    assert.equal(tight.storeMap.size, 0, 'ghi dở bị QuotaExceededError phải được xoá sạch');

    // 5. Safari ẩn danh (getDirectory ném SecurityError) -> tự lùi sang Cache Storage 'nen'.
    shelf.clear();
    const privateMode = makeOpfs({ failGetDir: new DOMException('Blocked', 'SecurityError') });
    globalThis.navigator.storage.getDirectory = privateMode.getDirectory;
    const fb1 = await fetched(part);
    assert.equal(fb1.kept, true);
    assert.equal(shelf.has(url), true, 'khi OPFS bị chặn phải tự lùi sang Cache Storage');
    const prevCount = fetchCount;
    const fb2 = await fetched(part);
    assert.equal(fb2.kept, true);
    assert.equal(fetchCount, prevCount, 'đọc lại từ Cache Storage dự phòng không phải tải mạng');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

test('Shelf: khi thiếu chỗ ưu tiên bảo vệ khối nền nhẹ (1h > 5m > 1m) và dọn theo ít dùng / lâu nhất (LFU/LRU)', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const base = `http://tier${env.name++}.test/data/`;
  const u1h = `${base}btc/1h-00.bin?h=aaaaaaaaaaaaaaaa`;
  const u5m = `${base}btc/5m-00.bin?h=bbbbbbbbbbbbbbbb`;
  const u1mCold = `${base}btc/1m-00.bin?h=cccccccccccccccc`;
  const u1mHot = `${base}btc/1m-01.bin?h=dddddddddddddddd`;
  const uNew = `${base}eth/5m-00.bin?h=eeeeeeeeeeeeeeee`;

  shelf.clear();
  const sizes = new Map([[u1h, 500], [u5m, 500], [u1mCold, 500], [u1mHot, 500], [uNew, 500]]);
  for (const u of [u1h, u5m, u1mCold, u1mHot]) shelf.set(u, Buffer.alloc(500));

  const s = new Shelf(base);
  try {
    await s.look(sizes);
    // Đánh dấu u1mHot được dùng nhiều lần hơn u1mCold (cùng tầng 1m).
    s.ready([u1mHot]);
    s.ready([u1mHot]);
    s.ready([u1mCold]);

    // Chỉ còn chỗ cho ~3 khối + khối mới cần 1.500 byte (đặt quota vừa khít để phải dọn đúng 1 khối).
    disk.quota = 2200;
    await s.ready([uNew]);
    assert.equal(shelf.has(u1mCold), false, 'phải dọn khối 1m ít dùng nhất trước tiên');
    assert.equal(shelf.has(u1mHot), true, 'khối 1m vừa được dùng nhiều hơn phải được giữ lại');
    assert.equal(shelf.has(u5m), true, 'khối nền 5m phải được bảo vệ trước khối 1m');
    assert.equal(shelf.has(u1h), true, 'khối nền 1h phải được bảo vệ cao nhất');

    // Tiếp tục siết chỗ để phải dọn thêm 1 khối nữa -> dọn nốt u1mHot trước 5m và 1h.
    disk.quota = 1700;
    await s.ready([uNew]);
    assert.equal(shelf.has(u1mHot), false, 'dọn hết tầng 1m trước khi đụng tới 5m/1h');
    assert.equal(shelf.has(u5m), true, 'tầng 5m vẫn còn nguyên');
    assert.equal(shelf.has(u1h), true, 'tầng 1h vẫn còn nguyên');

    // Siết chỗ nữa -> dọn 5m trước 1h.
    disk.quota = 1200;
    await s.ready([uNew]);
    assert.equal(shelf.has(u5m), false, 'tầng 5m bị dọn trước tầng 1h');
    assert.equal(shelf.has(u1h), true, 'tầng 1h nhẹ nhất và quan trọng nhất vẫn được giữ lại');
  } finally {
    s.destroy();
    disk.quota = Infinity;
    shelf.clear();
  }
});

test('OPFS: hai tab cùng tải một khối không xoá nhầm tệp đang ghi dở và chỉ tải mạng đúng một lần', async () => {
  const { fetched } = await import('../web/js/io/blocks.js');
  const rows = candles(64, 6e6, 29), e = edition(rows, { block: 64, overlap: 10 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const bin = e.files[blk.file];
  const url = `http://opfs-race-${env.name++}.test/data/${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: rows.length };
  const storeMap = new Map();
  let removedWhileWriting = 0;
  let writing = false;
  let fetchCount = 0;
  let releaseWrite = () => {};
  let writerStarted = () => {};
  const writerAtZeroByte = new Promise(ok => { writerStarted = ok; });
  const writeGate = new Promise(ok => { releaseWrite = ok; });

  const prevFetch = globalThis.fetch;
  const prevLocksDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
  const queues = new Map();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      async request(lockName, _opts, fn) {
        const cb = typeof _opts === 'function' ? _opts : fn;
        const tail = queues.get(lockName) ?? Promise.resolve();
        let release = () => {};
        const next = new Promise(ok => { release = ok; });
        queues.set(lockName, tail.then(() => next));
        await tail;
        try { return await cb({}); } finally { release(); }
      },
    },
  });
  globalThis.fetch = async req => {
    if (String(req) === url) {
      fetchCount++;
      return new Response(bin);
    }
    return prevFetch(req);
  };
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(key, opts) {
      if (!storeMap.has(key)) {
        if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
        storeMap.set(key, new Uint8Array(0));
        writing = true;
        writerStarted();
        await writeGate;
      }
      return {
        async getFile() {
          const cur = storeMap.get(key) ?? new Uint8Array(0);
          return { arrayBuffer: async () => cur.slice().buffer };
        },
        async createSyncAccessHandle(openOpts) {
          if (openOpts?.mode === 'read-only' && writing) throw new DOMException('Busy', 'NoModificationAllowedError');
          return {
            getSize: () => (storeMap.get(key) ?? new Uint8Array(0)).byteLength,
            read(out, { at = 0 } = {}) {
              const cur = storeMap.get(key) ?? new Uint8Array(0);
              const slice = cur.subarray(at, at + out.byteLength);
              out.set(slice);
              return slice.byteLength;
            },
            truncate(sz) { storeMap.set(key, (storeMap.get(key) ?? new Uint8Array(0)).slice(0, sz)); },
            write(buf, { at = 0 } = {}) {
              const cur = storeMap.get(key) ?? new Uint8Array(0);
              const next = new Uint8Array(Math.max(cur.byteLength, at + buf.byteLength));
              next.set(cur);
              next.set(buf, at);
              storeMap.set(key, next);
              return buf.byteLength;
            },
            flush() {},
            close() { writing = false; },
          };
        },
      };
    },
    async removeEntry(key) {
      if (writing) removedWhileWriting++;
      storeMap.delete(key);
    },
    async *keys() { yield* storeMap.keys(); },
  };
  globalThis.navigator.storage.getDirectory = async () => dir;

  try {
    shelf.clear();
    const tab1 = fetched(part);
    await writerAtZeroByte;
    // Lúc này tab 1 đã tạo tệp 0 byte trên OPFS nhưng chưa kịp ghi xong; tab 2 gọi fetched() đồng thời.
    const tab2 = fetched(part);
    await new Promise(ok => setTimeout(ok, 25));
    releaseWrite();
    const [r1, r2] = await Promise.all([tab1, tab2]);
    assert.equal(r1.kept, true);
    assert.equal(r2.kept, true);
    assert.equal(removedWhileWriting, 0, 'tab 2 đọc ngoài khoá tuyệt đối không được xoá tệp đang ghi dở');
    assert.equal(fetchCount, 1, 'chỉ được tải mạng đúng một lần cho cả hai tab');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    if (prevLocksDesc) Object.defineProperty(globalThis.navigator, 'locks', prevLocksDesc);
    else delete globalThis.navigator.locks;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

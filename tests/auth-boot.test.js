// Kiểm thử prewarmMatchData, phục hồi mạng online và mở lại kho (resume) trong bootMatchScreen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as prefs from '../web/js/io/prefs.js';
import { ROOT, makeStorage } from './helpers/auth-harness.js';

test('prewarmMatchData chỉ tải dữ liệu công khai không đọc localStorage hay mở Worker và bootMatchScreen tái sử dụng không mở kho lần 2', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const manifestRaw = readFileSync(path.join(ROOT, 'web/data/manifest.json'), 'utf8');
  const prevBc = globalThis.BroadcastChannel;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevWorker = globalThis.Worker;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevMut = globalThis.MutationObserver;
  const prevResize = globalThis.ResizeObserver;
  const prevDpr = globalThis.devicePixelRatio;
  const prevStyle = globalThis.getComputedStyle;

  let storageReads = 0;
  let workerSpawns = 0;
  let manifestFetches = 0;
  let binanceWarmups = 0;
  const storageStub = makeStorage({ 'nen.mode': 'v1:encrypted.payload' });
  const guardedStorage = {
    ...storageStub,
    getItem(k) {
      storageReads++;
      return storageStub.getItem(k);
    },
  };

  globalThis.BroadcastChannel = undefined;
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (guardedStorage));
  globalThis.Worker = /** @type {typeof Worker} */ (/** @type {unknown} */ (class {
    constructor() { workerSpawns++; }
  }));
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    open: async () => ({
      match: async () => undefined,
      keys: async () => [],
      put: async () => {},
      delete: async () => true,
    }),
  }));
  globalThis.fetch = /** @type {typeof fetch} */ (async input => {
    const url = String(input);
    if (url.endsWith('/manifest.json')) {
      manifestFetches++;
      return new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('data-api.binance.vision')) {
      binanceWarmups++;
      // Mô phỏng mạng chậm/lỗi Binance để kiểm chứng prewarmMatchData không bao giờ bị treo hay ném lỗi
      return new Response('unavailable', { status: 503 });
    }
    return new Response('', { status: 404 });
  });

  try {
    const { prewarmMatchData, bootMatchScreen } = await import('../web/js/ui/match-screen.js');
    const dataUrl = new URL('https://example.test/data/');
    const worker = { url: 'https://example.test/js/worker.js', here: async () => async () => null };

    const warmPromise = prewarmMatchData({ worker, dataUrl, prefetchLive: true });
    const warm = await warmPromise;

    assert.equal(manifestFetches, 1, 'prewarmMatchData phải mở danh mục công khai đúng 1 lần');
    assert.equal(storageReads, 0, 'prewarmMatchData tuyệt đối không được đọc localStorage/tùy chọn người dùng');
    assert.equal(workerSpawns, 0, 'prewarmMatchData không được tạo Web Worker trước khi đăng nhập');
    assert.ok(warm.stores.BTC, 'kho nến công khai BTC phải sẵn sàng ngay sau prewarm');
    assert.ok(binanceWarmups >= 1, 'khi prefetchLive=true phải khởi động lượt làm nóng Binance không chặn');

    // Dựng DOM tối thiểu cho bootMatchScreen và xác nhận tái sử dụng warm (không fetch manifest lần 2)
    const makeDomEl = () => ({
      hidden: false, disabled: false, value: '', type: 'text', textContent: '', style: {},
      width: 0, height: 0, clientWidth: 320, clientHeight: 200, dataset: {},
      parentElement: null,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}, removeEventListener() {},
      setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      replaceChildren() {}, append() {}, focus() {}, matches: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }),
      getContext: () => new Proxy({ measureText: () => ({ width: 20 }) }, {
        get: (o, k) => (k in o ? o[k] : () => {}),
      }),
    });
    const dom = new Proxy({}, { get: (o, id) => o[id] ??= makeDomEl() });
    globalThis.addEventListener = () => {};
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = /** @type {typeof getComputedStyle} */ (/** @type {unknown} */ (() => ({ getPropertyValue: () => '' })));
    globalThis.MutationObserver = /** @type {typeof MutationObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
    globalThis.ResizeObserver = /** @type {typeof ResizeObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      hidden: true,
      activeElement: null,
      documentElement: makeDomEl(),
      body: makeDomEl(),
      getElementById: id => dom[id],
      createElement: () => makeDomEl(),
      createTextNode: text => ({ textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    }));

    const fakePrefs = {
      get: (_k, _ok, fallback) => fallback,
      set() {},
    };
    const runtime = await bootMatchScreen({
      prefs: fakePrefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => true,
      prewarmed: warmPromise,
    });
    assert.equal(manifestFetches, 1, 'bootMatchScreen phải tái sử dụng kho đã tải trước, không gọi Store.open lần thứ hai');
    assert.notEqual(dom['status'].textContent, 'Không mở được dữ liệu nến', 'mở màn chính từ gói tải trước phải thành công không lỗi');
    runtime.stop();

    // Khi prewarm bị lỗi (Promise reject), bootMatchScreen phải tự hồi phục bằng cách gọi Store.open mới
    const failedWarm = Promise.reject(new Error('mất mạng tạm thời'));
    failedWarm.catch(() => {});
    const recovered = await bootMatchScreen({
      prefs: fakePrefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => true,
      prewarmed: failedWarm,
    });
    assert.equal(manifestFetches, 2, 'khi tải trước gặp lỗi tạm thời, bootMatchScreen phải tự mở kho lại thành công');
    assert.notEqual(dom['status'].textContent, 'Không mở được dữ liệu nến', 'mở màn chính sau khi hồi phục phải thành công không lỗi');
    recovered.stop();
  } finally {
    globalThis.BroadcastChannel = prevBc;
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.Worker = prevWorker;
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMut;
    globalThis.ResizeObserver = prevResize;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
    if (prevStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevStyle;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('bootMatchScreen tự hồi phục kho nến khi mạng online trở lại và prefs.unlock giữ bản mã hỏng kèm cảnh báo', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const manifestRaw = readFileSync(path.join(ROOT, 'web/data/manifest.json'), 'utf8');
  const prevBc = globalThis.BroadcastChannel;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevMut = globalThis.MutationObserver;
  const prevResize = globalThis.ResizeObserver;
  const prevDpr = globalThis.devicePixelRatio;
  const prevStyle = globalThis.getComputedStyle;

  const store = makeStorage({ 'nen.corrupt': 'v1:AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==' });
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  try {
    /** @type {string[]} */
    const reported = [];
    const { corrupt } = await prefs.unlock(fakeKey, { onCorrupt: k => reported.push(k) });
    assert.deepEqual(corrupt, ['corrupt']);
    assert.deepEqual(reported, ['corrupt']);
    assert.equal(store.map.has('nen.corrupt'), true, 'bản mã AES-256-GCM hỏng phải được giữ nguyên, không xoá im lặng');
    prefs.lock();

    let online = false;
    let manifestCalls = 0;
    globalThis.BroadcastChannel = undefined;
    globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
      open: async () => ({ match: async () => undefined, keys: async () => [], put: async () => {}, delete: async () => true }),
    }));
    globalThis.fetch = /** @type {typeof fetch} */ (async input => {
      if (String(input).endsWith('/manifest.json')) {
        manifestCalls++;
        if (!online) throw new TypeError('offline');
        return new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('', { status: 503 });
    });

    const makeDomEl = () => ({
      hidden: false, disabled: false, value: '', type: 'text', textContent: '', style: {},
      width: 0, height: 0, clientWidth: 320, clientHeight: 200, dataset: {},
      parentElement: null, children: [],
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}, removeEventListener() {},
      setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
      querySelector: () => null, querySelectorAll: () => [],
      replaceChildren(...nodes) { this.children = [...nodes]; },
      append(...nodes) { this.children.push(...nodes); },
      focus() {}, matches: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }),
      getContext: () => new Proxy({ measureText: () => ({ width: 20 }) }, { get: (o, k) => (k in o ? o[k] : () => {}) }),
    });
    const dom = new Proxy({}, { get: (o, id) => o[id] ??= makeDomEl() });
    globalThis.addEventListener = () => {};
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = /** @type {typeof getComputedStyle} */ (/** @type {unknown} */ (() => ({ getPropertyValue: () => '' })));
    globalThis.MutationObserver = /** @type {typeof MutationObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
    globalThis.ResizeObserver = /** @type {typeof ResizeObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      hidden: true, activeElement: null, documentElement: makeDomEl(), body: makeDomEl(),
      getElementById: id => dom[id], createElement: () => makeDomEl(), createTextNode: text => ({ textContent: text }),
      querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    }));

    const { bootMatchScreen } = await import('../web/js/ui/match-screen.js');
    /** @type {(() => void) | null} */
    let triggerOnline = null;
    const bootPromise = bootMatchScreen({
      prefs: { get: (_k, _ok, fallback) => fallback, set() {} },
      demo: async () => null,
      free: () => 0,
      worker: { url: 'https://example.test/js/worker.js', here: async () => async () => null },
      dataUrl: new URL('https://example.test/data/'),
      rescue: async () => false,
      isSignedIn: () => true,
      onOnline: cb => { triggerOnline = cb; },
    });
    // Đẩy đồng hồ giả lập vượt qua 1000ms chờ thử lại của io/net.js khi mất mạng
    for (let i = 0; i < 4; i++) {
      await new Promise(ok => setImmediate(ok));
      t.mock.timers.tick(1000);
    }
    const runtime = await bootPromise;
    assert.equal(dom['status'].textContent, 'Không mở được dữ liệu nến');
    assert.equal(dom['error'].hidden, false);
    assert.ok(dom['error'].children.some(c => typeof c === 'object' && c !== null && Array.isArray(c.children) && c.children.includes('Thử lại')), 'khi lỗi mở kho phải có nút Thử lại');

    // Khi mạng online trở lại -> tự hồi phục và gỡ cảnh báo lỗi
    online = true;
    const beforeOnline = manifestCalls;
    triggerOnline?.();
    for (let i = 0; i < 6; i++) {
      await new Promise(ok => setImmediate(ok));
    }
    assert.ok(manifestCalls > beforeOnline, 'sự kiện online phải tự gọi mở lại kho nến');
    assert.notEqual(dom['status'].textContent, 'Không mở được dữ liệu nến');
    assert.equal(dom['error'].hidden, true, 'sau khi hồi phục phải tự ẩn thông báo lỗi cũ');
    runtime.stop();
  } finally {
    prefs.lock();
    globalThis.BroadcastChannel = prevBc;
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMut;
    globalThis.ResizeObserver = prevResize;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
    if (prevStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevStyle;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('bootMatchScreen sau khi mở lại kho (resume(true)): nhịp Live cập nhật #status theo kho mới và gọi destroy() trên Feeds cũ', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const manifestV1 = JSON.parse(readFileSync(path.join(ROOT, 'web/data/manifest.json'), 'utf8'));
  const manifestV2 = { ...manifestV1, assets: { BTC: manifestV1.assets.BTC } };
  const assetCountV1 = Object.keys(manifestV1.assets).length;
  assert.ok(assetCountV1 > 1, 'manifest chuẩn phải có nhiều hơn 1 đồng để phân biệt kho cũ và kho mới');

  const prevBc = globalThis.BroadcastChannel;
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevMut = globalThis.MutationObserver;
  const prevResize = globalThis.ResizeObserver;
  const prevDpr = globalThis.devicePixelRatio;
  const prevStyle = globalThis.getComputedStyle;

  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  let activeManifest = manifestV1;
  let klinePolls = 0;
  const btc5m = manifestV1.assets.BTC.tf['5m'];
  const stepMs = btc5m.step;
  const nowServer = btc5m.end + stepMs + 10_000;
  const klinePayload = Array.from({ length: 321 }, (_, idx) => {
    const t0 = btc5m.end + stepMs - (320 - idx) * stepMs;
    return [t0, '47000.00', '47100.00', '46900.00', '47050.00', '1', t0 + stepMs - 1];
  });

  globalThis.BroadcastChannel = undefined;
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    open: async () => ({ match: async () => undefined, keys: async () => [], put: async () => {}, delete: async () => true }),
  }));
  globalThis.fetch = /** @type {typeof fetch} */ (async input => {
    const url = String(input);
    if (url.endsWith('/manifest.json')) {
      return new Response(JSON.stringify(activeManifest), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('data-api.binance.vision/api/v3/time')) {
      return Response.json({ serverTime: nowServer }, { status: 200 });
    }
    if (url.includes('data-api.binance.vision/api/v3/klines')) {
      klinePolls++;
      return Response.json(klinePayload, { status: 200 });
    }
    return new Response('', { status: 404 });
  });

  const makeDomEl = () => ({
    hidden: false, disabled: false, value: '', type: 'text', textContent: '', style: {},
    width: 0, height: 0, clientWidth: 320, clientHeight: 200, dataset: {},
    parentElement: null, children: [],
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
    querySelector: () => null, querySelectorAll: () => [],
    replaceChildren(...nodes) { this.children = [...nodes]; },
    append(...nodes) { this.children.push(...nodes); },
    focus() {}, matches: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 200 }),
    getContext: () => new Proxy({ measureText: () => ({ width: 20 }) }, { get: (o, k) => (k in o ? o[k] : () => {}) }),
  });
  const dom = new Proxy({}, { get: (o, id) => o[id] ??= makeDomEl() });
  globalThis.addEventListener = () => {};
  globalThis.devicePixelRatio = 1;
  globalThis.getComputedStyle = /** @type {typeof getComputedStyle} */ (/** @type {unknown} */ (() => ({ getPropertyValue: () => '' })));
  globalThis.MutationObserver = /** @type {typeof MutationObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
  globalThis.ResizeObserver = /** @type {typeof ResizeObserver} */ (/** @type {unknown} */ (class { observe() {} disconnect() {} }));
  globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
    hidden: false, activeElement: null, documentElement: makeDomEl(), body: makeDomEl(),
    getElementById: id => dom[id], createElement: () => makeDomEl(), createTextNode: text => ({ textContent: text }),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
  }));

  const flushMicro = async (rounds = 12) => {
    for (let i = 0; i < rounds; i++) await new Promise(ok => setImmediate(ok));
  };

  try {
    await prefs.unlock(fakeKey);
    const { prewarmMatchData, bootMatchScreen } = await import('../web/js/ui/match-screen.js');
    const worker = { url: 'https://example.test/js/worker.js', here: async () => async () => null };
    const dataUrl = new URL('https://example.test/data/');

    // Tải trước kho V1 (nhiều đồng) và gắn bộ đếm destroy() để kiểm chứng giải phóng Feeds và Shelf cũ khi mở lại kho.
    const warm = await prewarmMatchData({ worker, dataUrl, prefetchLive: false });
    let warmDestroyed = 0;
    const origDestroy = warm.feeds.destroy?.bind(warm.feeds);
    warm.feeds.destroy = () => {
      warmDestroyed++;
      origDestroy?.();
    };
    let warmShelfDestroyed = 0;
    const warmShelf = warm.stores.BTC?.shelf;
    assert.ok(warmShelf, 'kho tải trước phải có thực thể Shelf');
    const origShelfDestroy = warmShelf.destroy?.bind(warmShelf);
    warmShelf.destroy = () => {
      warmShelfDestroyed++;
      origShelfDestroy?.();
    };

    const rt = await bootMatchScreen({
      prefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => true,
      prewarmed: Promise.resolve(warm),
    });
    await flushMicro();
    assert.ok(klinePolls >= 1, 'lượt mở kho đầu phải chạy ít nhất 1 nhịp Live poll');
    assert.ok(dom['status'].textContent.includes(`${assetCountV1} đồng`), `trạng thái đầu phải phản ánh kho V1 (${assetCountV1} đồng), thực tế: ${dom['status'].textContent}`);

    // Giả lập wipe + đăng nhập lại: mở kho V2 (chỉ còn 1 đồng BTC), rồi chờ nhịp Live beat hoàn tất.
    rt.stop();
    activeManifest = manifestV2;
    const pollsBeforeReopen = klinePolls;
    rt.resume(true);
    await flushMicro();
    t.mock.timers.tick(2500);
    await flushMicro();

    assert.ok(klinePolls > pollsBeforeReopen, 'sau resume(true), nhịp Live phải poll trên feed của kho mới');
    assert.ok(dom['status'].textContent.includes('1 đồng'), `nhịp Live sau resume(true) không được ghi đè #status bằng closure kho cũ; thực tế: ${dom['status'].textContent}`);
    assert.equal(warmDestroyed, 1, 'Feeds cũ phải được destroy() đúng 1 lần khi mở lại kho mới');
    assert.equal(warmShelfDestroyed, 1, 'Shelf cũ phải được destroy() đúng 1 lần khi mở lại kho mới');
    rt.stop();
    await flushMicro();
  } finally {
    prefs.lock();
    globalThis.BroadcastChannel = prevBc;
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMut;
    globalThis.ResizeObserver = prevResize;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
    if (prevStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevStyle;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

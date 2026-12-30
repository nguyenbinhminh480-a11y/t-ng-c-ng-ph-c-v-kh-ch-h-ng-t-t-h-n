// Kiểm thử chống tranh chấp khoá/xoá phiên trong bootMatchScreen, openStores và resume sau wipe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as prefs from '../web/js/io/prefs.js';
import { ROOT, makeStorage } from './helpers/auth-harness.js';

test('chống tranh chấp khoá/xoá phiên trong bootMatchScreen và openStores: không mở kho, không poll sàn hay rò plaintext khi khoá giữa chừng', async t => {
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

  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  /** @type {Array<(res: Response | Error) => void>} */
  const manifestQueue = [];
  let manifestCalls = 0;
  let binanceCalls = 0;
  let deferManifest = true;

  globalThis.BroadcastChannel = undefined;
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    open: async () => ({ match: async () => undefined, keys: async () => [], put: async () => {}, delete: async () => true }),
  }));
  globalThis.fetch = /** @type {typeof fetch} */ (async input => {
    const url = String(input);
    if (url.endsWith('/manifest.json')) {
      manifestCalls++;
      if (!deferManifest) {
        return new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const outcome = await new Promise(resolve => { manifestQueue.push(resolve); });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    }
    if (url.includes('data-api.binance.vision')) {
      binanceCalls++;
      return new Response('', { status: 503 });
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
    hidden: true, activeElement: null, documentElement: makeDomEl(), body: makeDomEl(),
    getElementById: id => dom[id], createElement: () => makeDomEl(), createTextNode: text => ({ textContent: text }),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
  }));

  const flushMicro = async (rounds = 6) => {
    for (let i = 0; i < rounds; i++) await new Promise(ok => setImmediate(ok));
  };

  try {
    // Lưu trước cấu hình người dùng đã mã hoá AES-256-GCM (khác mặc định) để kiểm chứng không bị mất khi khoá giữa chừng.
    await prefs.unlock(fakeKey);
    prefs.set('mode', 'photo');
    prefs.set('ahead', 7);
    prefs.set('tfs', ['1h']);
    prefs.set('live', { asset: 'ETH', tf: '15m', len: 12 });
    await prefs.flush();

    const { bootMatchScreen } = await import('../web/js/ui/match-screen.js');
    const worker = { url: 'https://example.test/js/worker.js', here: async () => async () => null };
    const dataUrl = new URL('https://example.test/data/');

    // 1. Khoá phiên trong lúc bootMatchScreen() đang chờ Store.open() (kể cả khi chưa kịp gọi runtime.stop()):
    // phải huỷ mở kho, không khởi động Live polling, không ghi plaintext vào localStorage, và onReady phải cấp tay cầm sớm.
    let signedIn = true;
    /** @type {{ stop: () => void, resume: (reopen: boolean) => void } | null} */
    let earlyRuntime = null;
    const boot1 = bootMatchScreen({
      prefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => signedIn,
      onReady: rt => { earlyRuntime = rt; },
    });
    while (manifestQueue.length === 0) await new Promise(ok => setImmediate(ok));

    // Khoá phiên giữa lúc Store.open() đang treo (chưa gọi earlyRuntime.stop() để kiểm chứng tầng bảo vệ nội bộ).
    signedIn = false;
    prefs.lock();
    manifestQueue.shift()?.(new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } }));
    const rt1 = await boot1;
    t.mock.timers.tick(5000);
    await flushMicro();

    assert.equal(dom['status'].textContent, '', 'khi phiên đã khoá trong lúc Store.open() đang chạy thì không được mở kho hay cập nhật #status');
    assert.equal(binanceCalls, 0, 'khi đã khoá phiên không được khởi động vòng poll Binance');
    for (const [k, v] of store.map.entries()) {
      assert.ok(v.startsWith('v1:'), `không được ghi dữ liệu dạng rõ vào localStorage khi đang khoá (${k})`);
    }
    assert.ok(earlyRuntime, 'onReady phải cấp tay cầm runtime trước khi await Store.open() kết thúc');

    // Đăng nhập lại -> resume(false) phải mở kho mới và đọc đúng cài đặt đã giải mã (không bị kẹt mặc định).
    await prefs.unlock(fakeKey);
    signedIn = true;
    deferManifest = false;
    rt1.resume(false);
    await flushMicro();
    assert.ok(dom['status'].textContent.includes('nến'), 'sau khi mở khoá lại phải mở được kho nến bình thường');
    assert.equal(dom['ahead'].value, '7', 'sau khi mở khoá lại phải nạp đúng cấu hình ahead đã mã hoá');
    assert.equal(dom['by-photo'].hidden, false, 'sau khi mở khoá lại phải nạp đúng chế độ photo đã mã hoá');
    rt1.stop();

    // 2. Khoá phiên trong lúc openStores(true) hậu khởi động (onOnline) đang chờ Store.open():
    // không được đánh dấu opened=true bằng cấu hình mặc định lúc prefs đang khoá.
    dom['status'].textContent = '';
    binanceCalls = 0;
    deferManifest = true;
    signedIn = true;
    /** @type {(() => void) | null} */
    let triggerOnline = null;
    const boot2 = bootMatchScreen({
      prefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => signedIn,
      onOnline: cb => { triggerOnline = cb; },
    });
    // Cho lượt mở đầu thất bại (offline) sau các lần thử lại của io/net.js
    for (let i = 0; i < 4; i++) {
      await new Promise(ok => setImmediate(ok));
      while (manifestQueue.length > 0) manifestQueue.shift()?.(new TypeError('offline'));
      t.mock.timers.tick(1000);
    }
    const rt2 = await boot2;
    assert.equal(dom['status'].textContent, 'Không mở được dữ liệu nến');

    // Mạng có lại -> openStores(true) bắt đầu và treo trên Store.open() -> người dùng khoá phiên ngay lúc này.
    triggerOnline?.();
    while (manifestQueue.length === 0) await new Promise(ok => setImmediate(ok));
    signedIn = false;
    prefs.lock();
    rt2.stop();
    manifestQueue.shift()?.(new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } }));
    t.mock.timers.tick(5000);
    await flushMicro();
    assert.equal(dom['status'].textContent, 'Không mở được dữ liệu nến', 'openStores(true) hoàn tất sau khi khoá không được ghi đè trạng thái hay đánh dấu opened');
    assert.equal(binanceCalls, 0);

    // Mở khoá lại -> resume(false) phải mở kho vì lượt trước đã bị huỷ đúng cách.
    const callsBeforeUnlock = manifestCalls;
    await prefs.unlock(fakeKey);
    signedIn = true;
    deferManifest = false;
    rt2.resume(false);
    await flushMicro();
    assert.ok(manifestCalls > callsBeforeUnlock, 'mở khoá lại sau khi openStores(true) bị huỷ phải mở kho mới');
    assert.notEqual(dom['status'].textContent, 'Không mở được dữ liệu nến');
    rt2.stop();

    // 3. Wipe + đăng nhập lại (resume(true)) trong lúc một lượt openStores(false) đang chạy:
    // phải huỷ lượt cũ và khởi tạo lượt Store.open() mới thay vì tái dùng promise cũ.
    deferManifest = true;
    signedIn = true;
    const boot3 = bootMatchScreen({
      prefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => signedIn,
      onReady: rt => { earlyRuntime = rt; },
    });
    while (manifestQueue.length === 0) await new Promise(ok => setImmediate(ok));
    const staleResolver = manifestQueue.shift();
    const callsBeforeWipe = manifestCalls;
    earlyRuntime?.resume(true);
    while (manifestQueue.length === 0) await new Promise(ok => setImmediate(ok));
    assert.equal(manifestCalls, callsBeforeWipe + 1, 'resume(true) phải mở lượt Store.open() mới thay vì bám promise openStores(false) cũ');
    const freshResolver = manifestQueue.shift();

    // Lượt mới xong trước, lượt cũ xong muộn -> không lỗi và không phá trạng thái mới.
    dom['status'].textContent = '';
    freshResolver?.(new Response(manifestRaw, { status: 200, headers: { 'content-type': 'application/json' } }));
    await flushMicro();
    const statusAfterFresh = dom['status'].textContent;
    assert.ok(statusAfterFresh.includes('nến'));
    staleResolver?.(new Response('', { status: 404 }));
    const rt3 = await boot3;
    await flushMicro();
    assert.equal(dom['status'].textContent, statusAfterFresh, 'lỗi từ lượt openStores cũ bị thay thế không được ghi đè UI của lượt mới');
    rt3.stop();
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

test('bootMatchScreen.resume(true) sau wipe phải huỷ ngay LiveSample/Scope cũ, khoá nút Tìm và không poll Feed đã huỷ khi openStores(true) chậm hoặc lỗi', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const manifestV1 = JSON.parse(readFileSync(path.join(ROOT, 'web/data/manifest.json'), 'utf8'));
  const manifestV2 = { ...manifestV1, assets: { BTC: manifestV1.assets.BTC } };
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

  const btc5m = manifestV1.assets.BTC.tf['5m'];
  const stepMs = btc5m.step;
  const nowServer = btc5m.end + stepMs + 10_000;
  const klinePayload = Array.from({ length: 321 }, (_, idx) => {
    const t0 = btc5m.end + stepMs - (320 - idx) * stepMs;
    return [t0, '47000.00', '47100.00', '46900.00', '47050.00', '1', t0 + stepMs - 1];
  });

  /** @type {'v1' | 'defer' | 'offline' | 'v2'} */
  let manifestMode = 'v1';
  /** @type {Array<(res: Response | Error) => void>} */
  const manifestQueue = [];
  let klinePolls = 0;

  globalThis.BroadcastChannel = undefined;
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    open: async () => ({ match: async () => undefined, keys: async () => [], put: async () => {}, delete: async () => true }),
  }));
  globalThis.fetch = /** @type {typeof fetch} */ (async input => {
    const url = String(input);
    if (url.endsWith('/manifest.json')) {
      if (manifestMode === 'v1') return new Response(JSON.stringify(manifestV1), { status: 200, headers: { 'content-type': 'application/json' } });
      if (manifestMode === 'v2') return new Response(JSON.stringify(manifestV2), { status: 200, headers: { 'content-type': 'application/json' } });
      if (manifestMode === 'offline') throw new TypeError('offline');
      const outcome = await new Promise(resolve => { manifestQueue.push(resolve); });
      if (outcome instanceof Error) throw outcome;
      return outcome;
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

  let roDisconnected = 0;
  const makeDomEl = () => ({
    hidden: false, disabled: false, value: '', type: 'text', textContent: '', style: {},
    width: 320, height: 200, clientWidth: 320, clientHeight: 200, dataset: {},
    parentElement: { clientWidth: 320 }, children: [],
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
  globalThis.ResizeObserver = /** @type {typeof ResizeObserver} */ (/** @type {unknown} */ (class {
    observe() {}
    disconnect() { roDisconnected++; }
  }));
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

    const warm = await prewarmMatchData({ worker, dataUrl, prefetchLive: false });
    const oldFeed = warm.feeds.of('BTC', '5m');
    let oldFeedPolls = 0;
    const origOldPoll = oldFeed.poll.bind(oldFeed);
    oldFeed.poll = async () => { oldFeedPolls++; return origOldPoll(); };

    /** @type {(() => void) | null} */
    let triggerOnline = null;
    const rt = await bootMatchScreen({
      prefs,
      demo: async () => null,
      free: () => 0,
      worker,
      dataUrl,
      rescue: async () => false,
      isSignedIn: () => true,
      prewarmed: Promise.resolve(warm),
      onOnline: cb => { triggerOnline = cb; },
    });
    await flushMicro();
    assert.ok(oldFeedPolls >= 1, 'phiên đầu phải poll trên feed V1');
    assert.equal(dom['find'].disabled, false, 'sau khi mở kho V1 thì nút Tìm phải bật');
    assert.notEqual(dom['lv-num'].textContent, '', 'sau nhịp đầu phải có giá hiển thị');
    const shelfV1 = warm.stores.BTC?.shelf;
    assert.ok(shelfV1);
    const prevOnChange = shelfV1.onChange;

    // 1. Giả lập wipe + mở lại phiên khi manifest V2 đang tải chậm (defer):
    //    LiveSample/Scope cũ phải bị huỷ NGAY, nút Tìm bị khoá, giá/trạng thái cũ được dọn, và tuyệt đối không poll Feed cũ.
    rt.stop();
    manifestMode = 'defer';
    const oldPollsBeforeReopen = oldFeedPolls;
    const totalPollsBeforeReopen = klinePolls;
    rt.resume(true);
    await flushMicro();
    t.mock.timers.tick(5000);
    await flushMicro();

    assert.equal(roDisconnected, 1, 'resume(true) phải huỷ ngay LiveSample cũ trước khi openStores(true) hoàn tất');
    assert.notEqual(shelfV1.onChange, prevOnChange, 'resume(true) phải gỡ callback onChange khỏi Shelf cũ đã bị huỷ');
    assert.equal(dom['find'].disabled, true, 'trong lúc mở lại kho sau wipe, nút Tìm phải bị khoá');
    assert.equal(dom['lv-num'].textContent, '', 'giá hiển thị trước khi wipe phải được xoá sạch');
    assert.equal(dom['status'].textContent, 'Đang mở dữ liệu nến…', 'trạng thái phải quay về đang mở kho mới');
    assert.equal(oldFeedPolls, oldPollsBeforeReopen, 'tuyệt đối không được poll lại Feed V1 đã bị destroy()');
    assert.equal(klinePolls, totalPollsBeforeReopen, 'không được phát sinh bất kỳ lượt gọi /klines nào trước khi kho mới mở xong');

    // 2. Giả lập openStores(true) thất bại (mất mạng):
    //    nút Tìm vẫn phải bị khoá và vòng lặp Live tuyệt đối không được hồi sinh Feed V1 đã huỷ.
    manifestMode = 'offline';
    for (let i = 0; i < 4; i++) {
      while (manifestQueue.length > 0) manifestQueue.shift()?.(new TypeError('offline'));
      await flushMicro(4);
      t.mock.timers.tick(1000);
    }
    await flushMicro();
    t.mock.timers.tick(5000);
    await flushMicro();

    assert.equal(dom['status'].textContent, 'Không mở được dữ liệu nến');
    assert.equal(dom['find'].disabled, true, 'khi mở lại kho thất bại thì nút Tìm phải tiếp tục bị khoá');
    assert.equal(oldFeedPolls, oldPollsBeforeReopen, 'khi mở lại kho thất bại tuyệt đối không được tiếp tục poll Feed V1 đã huỷ');

    // 3. Mạng có lại -> online tự mở kho V2 mới thành công, bật lại nút Tìm và chỉ poll trên Feed V2 mới.
    manifestMode = 'v2';
    const pollsBeforeRecovery = klinePolls;
    triggerOnline?.();
    await flushMicro();
    t.mock.timers.tick(2500);
    await flushMicro();

    assert.ok(dom['status'].textContent.includes('1 đồng'), `khi mạng có lại phải mở kho V2 mới, thực tế: ${dom['status'].textContent}`);
    assert.equal(dom['find'].disabled, false, 'sau khi mở kho V2 thành công thì nút Tìm phải bật lại');
    assert.ok(klinePolls > pollsBeforeRecovery, 'phải poll trên Feed V2 mới');
    assert.equal(oldFeedPolls, oldPollsBeforeReopen, 'Feed V1 cũ mãi mãi không được poll thêm lần nào');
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

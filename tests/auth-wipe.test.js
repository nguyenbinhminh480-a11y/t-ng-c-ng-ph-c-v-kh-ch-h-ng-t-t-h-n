// Kiểm thử xoá dữ liệu cục bộ (IndexedDB, OPFS, onblocked), chống rò handle DB và chống tranh chấp signOut/wipeAll.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wipeLocalData } from '../web/js/io/vault.js';
import * as prefs from '../web/js/io/prefs.js';
import { AuthService } from '../web/js/service/auth.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { DEMO_USER, DEMO_PASS, makeStorage } from './helpers/auth-harness.js';

test('wipeLocalData đóng kết nối IndexedDB đang mở trước khi deleteDatabase và AuthGate tự dọn cảnh báo khi hết đếm ngược khoá tạm', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const prevIdb = globalThis.indexedDB;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const order = [];
  const fakeDb = {
    close() { order.push('db-close'); },
    transaction() {
      const tx = { oncomplete: null, onabort: null, onerror: null, objectStore: () => ({ get: () => ({ result: null }) }) };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };
  globalThis.indexedDB = /** @type {IDBFactory} */ (/** @type {unknown} */ ({
    open() {
      const req = { result: fakeDb, onupgradeneeded: null, onerror: null, onblocked: null, onsuccess: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    deleteDatabase(name) {
      order.push(`idb-delete:${name}`);
      const req = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  }));

  try {
    const dbMod = await import('../web/js/io/db.js');
    await dbMod.get('tail', 'BTC/1m');
    await wipeLocalData();
    assert.deepEqual(order, ['db-close', 'idb-delete:nen'], 'phải đóng kết nối IndexedDB trước khi gọi deleteDatabase để tránh onblocked');

    let remaining = 2000;
    const stubEl = () => ({
      hidden: false, disabled: false, value: '', type: 'password', textContent: '', style: {},
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}, removeEventListener() {},
      setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
      replaceChildren() {}, focus() {}, matches: () => false,
    });
    const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
    globalThis.addEventListener = () => {};
    globalThis.document = { activeElement: null, getElementById: id => els[id], addEventListener() {}, removeEventListener() {} };
    /** @type {AuthServiceLike} */
    const lockedAuth = {
      signedIn: false, username: '', idleMs: 60_000,
      remainingLockMs: () => remaining,
      async signIn() { return { ok: false, lockedMs: remaining }; },
      async signOut() {}, async wipeAll() {}, touch() {},
    };
    const gate = new AuthGate(lockedAuth);
    assert.equal(els['auth-submit'].disabled, true);
    assert.equal(els['auth-err'].hidden, false);
    remaining = 0;
    t.mock.timers.tick(1000);
    assert.equal(els['auth-submit'].disabled, false);
    assert.equal(els['auth-err'].hidden, true, 'hết thời gian tạm khoá phải tự ẩn thông báo khoá cũ');
    assert.equal(els['auth-err'].textContent, '');
    gate.lock('manual');
  } finally {
    globalThis.indexedDB = prevIdb;
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('chống tranh chấp khoá/xoá phiên: signOut trễ không khoá nhầm phiên mới, wipeAll chặn signIn, dán ảnh khi khoá bị bỏ qua và reopen không nhân đôi popover', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const prevStorage = globalThis.localStorage;
  const prevCaches = globalThis.caches;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevRO = globalThis.ResizeObserver;
  const prevDpr = globalThis.devicePixelRatio;
  const prevStyle = globalThis.getComputedStyle;
  const prevNode = globalThis.Node;
  const prevW = globalThis.innerWidth;
  const prevH = globalThis.innerHeight;

  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  /** @type {(() => void) | null} */
  let releaseWipe = null;
  let deferWipe = false;
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    delete: () => (deferWipe ? new Promise(ok => { releaseWipe = () => ok(true); }) : Promise.resolve(true)),
  }));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  try {
    // 1. signOut() đang await prefs.flush() đua với signIn() liền sau: phiên mới vẫn mở khoá và prefs giữ trạng thái mã hoá.
    const auth = new AuthService({
      listen: false,
      verify: async (u, p) => (u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null }),
    });
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    prefs.set('ahead', 15);
    const outP = auth.signOut('manual', false);
    const inP = auth.signIn(DEMO_USER, DEMO_PASS);
    const [, inRes] = await Promise.all([outP, inP]);
    assert.equal(inRes.ok, true, 'đăng nhập lại ngay khi signOut đang flush phải thành công');
    assert.equal(auth.signedIn, true);
    assert.equal(prefs.isEncrypted(), true, 'signOut trễ không được gọi prefs.lock() phá khoá của phiên mới');

    // 2. wipeAll() chặn signIn() trong suốt lúc đang xoá dữ liệu máy.
    deferWipe = true;
    const wipeP = auth.wipeAll();
    while (!releaseWipe) await new Promise(ok => setImmediate(ok));
    const duringWipe = await auth.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(duringWipe.ok, false);
    assert.match(duringWipe.message ?? '', /Đang xoá/);
    assert.equal(auth.signedIn, false);
    releaseWipe();
    await wipeP;
    deferWipe = false;
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true, 'sau khi xoá xong phải đăng nhập lại bình thường');
    await auth.signOut('manual', false);

    // 3. Dán ảnh khi #view-match đang ẩn (khoá) phải bị bỏ qua hoàn toàn; khi hiện lại thì nhận bình thường.
    /** @type {Record<string, Array<(e: unknown) => void>>} */
    const winListeners = {};
    class FakeNode {
      contains(x) { return x === this; }
    }
    const makeEl = () => {
      /** @type {Map<string, Set<(e: unknown) => void>>} */
      const evs = new Map();
      return Object.assign(new FakeNode(), {
        hidden: false, disabled: false, value: '', type: 'text', textContent: '', style: {},
        width: 0, height: 0, clientWidth: 320, clientHeight: 200, dataset: {},
        parentElement: { clientWidth: 320 }, scrollTop: 0,
        classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } },
        addEventListener(type, fn, opts) {
          const set = evs.get(type) ?? evs.set(type, new Set()).get(type);
          set.add(fn);
          opts?.signal?.addEventListener('abort', () => set.delete(fn), { once: true });
        },
        removeEventListener(type, fn) { evs.get(type)?.delete(fn); },
        fire(type, evt = {}) {
          const list = Array.from(evs.get(type) ?? []);
          for (const fn of list) fn(evt);
        },
        listenerCount(type) { return evs.get(type)?.size ?? 0; },
        setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
        querySelector: () => null, querySelectorAll: () => [],
        replaceChildren() {}, append() {}, focus() {}, matches: () => false,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 40, width: 200, height: 40 }),
        getContext: () => new Proxy({ measureText: () => ({ width: 20 }) }, { get: (o, k) => (k in o ? o[k] : () => {}) }),
      });
    };
    const dom = new Proxy({}, { get: (o, id) => o[id] ??= makeEl() });
    let roDisconnected = 0;
    globalThis.Node = FakeNode;
    globalThis.innerWidth = 1024;
    globalThis.innerHeight = 768;
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = /** @type {typeof getComputedStyle} */ (/** @type {unknown} */ (() => ({ getPropertyValue: () => '' })));
    globalThis.ResizeObserver = /** @type {typeof ResizeObserver} */ (/** @type {unknown} */ (class {
      observe() {}
      disconnect() { roDisconnected++; }
    }));
    globalThis.addEventListener = (type, fn) => { (winListeners[type] ??= []).push(fn); };
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      hidden: false, activeElement: null, documentElement: makeEl(), body: makeEl(),
      getElementById: id => dom[id], createElement: () => makeEl(), createTextNode: txt => ({ textContent: txt }),
      querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    }));

    const { intake } = await import('../web/js/ui/intake.js');
    const pasted = [];
    let prevented = 0;
    dom['view-match'].hidden = true;
    intake(dom['view-match'], { onImage: f => pasted.push(f), onWrong() {} });
    const imgFile = { type: 'image/png', name: 'chart.png' };
    const pasteEvt = { preventDefault() { prevented++; }, clipboardData: { files: [imgFile] } };
    for (const fn of winListeners.paste ?? []) fn(pasteEvt);
    assert.equal(pasted.length, 0, 'khi đang ở cổng khoá không được nhận ảnh dán');
    assert.equal(prevented, 0);
    dom['view-match'].hidden = false;
    for (const fn of winListeners.paste ?? []) fn(pasteEvt);
    assert.equal(pasted.length, 1);

    // 4. MatchScreen.open() lặp lại (sau wipe + đăng nhập lại) huỷ sạch LiveSample cũ: không nhân đôi click popover, ngắt ResizeObserver, và #grow cũ bị bỏ qua.
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    const prefWrites = [];
    const prefMap = new Map([['tfs', ['1h']], ['auto', false]]);
    const mockPrefs = {
      get: (k, ok, d) => (prefMap.has(k) && ok(prefMap.get(k)) ? prefMap.get(k) : d),
      set: (k, v) => { prefWrites.push([k, v]); prefMap.set(k, v); },
    };
    /** @type {Array<() => void>} */
    const ensureResolvers = [];
    const rows = [{ t: 1000, px: [100, 110, 90, 105] }];
    const feed = {
      rows, form: null, live: true, stale: false, dated: null, left: 1000, latest: rows[0], storedErr: null,
      stored: async () => {},
      ensure: () => new Promise(ok => {
        ensureResolvers.push(() => { rows.push({ t: 2000 + ensureResolvers.length, px: [105, 112, 100, 110] }); ok(true); });
      }),
    };
    const stores = { BTC: { digits: 2, slot: () => 0, count: () => 10, left: () => 0, shelf: { onChange: null } } };
    const screen = new MatchScreen({ pool: {}, reader: {}, prefs: mockPrefs, demo: async () => null, free: () => 0, onFollow() {} });
    screen.open(stores, () => feed, {});
    assert.equal(dom['lv-asset-btn'].listenerCount('click'), 1);
    assert.equal(dom['lv-chart'].listenerCount('wheel'), 1);

    // Giả lập wipe + đăng nhập lại (prefs đã sạch) -> open() lần 2 phải huỷ LiveSample cũ và nạp lại tfs/auto mặc định.
    prefMap.clear();
    screen.pause();
    screen.resume();
    screen.open(stores, () => feed, {});
    assert.equal(roDisconnected, 1, 'phải ngắt ResizeObserver của LiveSample cũ');
    assert.equal(dom['lv-asset-btn'].listenerCount('click'), 1, 'không được nhân đôi listener click trên nút chọn đồng');
    assert.equal(dom['lv-chart'].listenerCount('wheel'), 1, 'không được nhân đôi listener steer trên biểu đồ');
    assert.equal(dom['lv-auto'].checked, true, 'sau wipe phải nạp lại tùy chọn auto mặc định');
    assert.ok(screen.scope.tfs.length > 1, 'sau wipe phải nạp lại phạm vi khung thời gian mặc định');

    // Nhấn nút chọn đồng phải mở được popover (không bị tự đóng ngay do 2 listener).
    dom['lv-asset-btn'].fire('click', { stopPropagation() {} });
    assert.equal(dom['lv-asset-pop'].hidden, false, 'bấm nút chọn đồng sau khi reopen phải mở được bảng nổi');
    dom['lv-asset-btn'].fire('click', { stopPropagation() {} });
    assert.equal(dom['lv-asset-pop'].hidden, true);

    // #grow() của LiveSample cũ (lượt 0) hoàn tất muộn sau khi đã destroy không được ghi prefs; và lượt 1 hoàn tất sau pause() cũng bị chặn.
    assert.ok(ensureResolvers.length >= 2);
    const writesBefore = prefWrites.length;
    ensureResolvers[0]?.();
    await new Promise(ok => setImmediate(ok));
    assert.equal(prefWrites.length, writesBefore, '#grow() của LiveSample đã huỷ không được ghi prefs');
    screen.pause();
    ensureResolvers[1]?.();
    await new Promise(ok => setImmediate(ok));
    assert.equal(prefWrites.length, writesBefore, '#grow() hoàn tất sau khi đã pause() không được ghi prefs');
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.caches = prevCaches;
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevRO;
    if (prevW === undefined) delete globalThis.innerWidth; else globalThis.innerWidth = prevW;
    if (prevH === undefined) delete globalThis.innerHeight; else globalThis.innerHeight = prevH;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
    if (prevStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = prevStyle;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('io/db không rò rỉ handle IDBDatabase khi hết giờ/onblocked/close sớm và không để handle cũ ghi đè kết nối mới', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prevIdb = globalThis.indexedDB;
  const dbMod = await import('../web/js/io/db.js');

  /** @param {{ throwInvalidState?: boolean }} [opts] */
  const makeFakeDb = ({ throwInvalidState = false } = {}) => {
    const db = {
      closed: 0,
      txCalls: 0,
      /** @type {(() => void) | null} */
      onversionchange: null,
      /** @type {(() => void) | null} */
      onclose: null,
      createObjectStoreCalls: 0,
      createObjectStore() { this.createObjectStoreCalls++; },
      close() { this.closed++; },
      transaction() {
        this.txCalls++;
        if (throwInvalidState) throw new DOMException('Connection is closing', 'InvalidStateError');
        const tx = { oncomplete: null, onabort: null, onerror: null, objectStore: () => ({ get: () => ({ result: 'ok' }) }) };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
    };
    return db;
  };

  /** @type {Array<{ db: ReturnType<typeof makeFakeDb>, req: Record<string, unknown>, aborted: number }>} */
  const opens = [];
  /** @type {Array<() => { db: ReturnType<typeof makeFakeDb>, auto?: boolean }>} */
  const plans = [];

  globalThis.indexedDB = /** @type {IDBFactory} */ (/** @type {unknown} */ ({
    open() {
      const plan = plans.shift()?.() ?? { db: makeFakeDb(), auto: true };
      const entry = { db: plan.db, aborted: 0, req: {} };
      const req = {
        result: plan.db,
        error: null,
        transaction: { abort() { entry.aborted++; } },
        onupgradeneeded: null,
        onerror: null,
        onblocked: null,
        onsuccess: null,
      };
      entry.req = req;
      opens.push(entry);
      if (plan.auto) queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    deleteDatabase() {
      const req = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  }));

  try {
    await dbMod.close();

    // 1. Timeout 4000ms rồi ask.onsuccess về muộn -> phải đóng ngay handle về muộn, không để mở treo mãi.
    plans.push(() => ({ db: makeFakeDb(), auto: false }));
    const timedOut = dbMod.get('tail', 'BTC/1h');
    t.mock.timers.tick(4000);
    await assert.rejects(timedOut, /hết giờ/);
    const lateOpen = opens.at(-1);
    assert.ok(lateOpen);
    /** @type {() => void} */ (lateOpen.req.onsuccess)();
    assert.equal(lateOpen.db.closed, 1, 'handle IDBDatabase mở muộn sau khi hết giờ phải bị đóng ngay lập tức');

    // 2. onblocked rồi sau đó tab kia nhường nên ask.onsuccess vẫn bắn -> phải đóng ngay handle mồ côi.
    plans.push(() => ({ db: makeFakeDb(), auto: false }));
    const blockedJob = dbMod.get('tail', 'BTC/1h');
    const blockedOpen = opens.at(-1);
    assert.ok(blockedOpen);
    /** @type {() => void} */ (blockedOpen.req.onblocked)();
    await assert.rejects(blockedJob, /đang bận ở tab khác/);
    /** @type {() => void} */ (blockedOpen.req.onsuccess)();
    assert.equal(blockedOpen.db.closed, 1, 'handle IDBDatabase mở sau khi đã báo onblocked phải bị đóng ngay');

    // 3. close() gọi lúc open() đang treo (chưa xong) -> huỷ ngay không chờ 4000ms, bỏ qua onupgradeneeded và đóng ngay khi onsuccess về sau.
    plans.push(() => ({ db: makeFakeDb(), auto: false }));
    const pendingGet = dbMod.get('tail', 'BTC/1h');
    const pendingOpen = opens.at(-1);
    assert.ok(pendingOpen);
    const closing = dbMod.close();
    await Promise.all([
      closing,
      assert.rejects(pendingGet, /đã bị đóng/),
    ]);
    /** @type {(e: { oldVersion: number }) => void} */ (pendingOpen.req.onupgradeneeded)({ oldVersion: 0 });
    assert.equal(pendingOpen.aborted, 1, 'onupgradeneeded về sau khi close() phải huỷ giao dịch nâng cấp');
    assert.equal(pendingOpen.db.createObjectStoreCalls, 0, 'không được tạo store trên kết nối đã bị huỷ');
    /** @type {() => void} */ (pendingOpen.req.onsuccess)();
    assert.equal(pendingOpen.db.closed, 1, 'onsuccess về sau khi close() phải đóng ngay handle');

    // 4. onclose trễ của kết nối cũ db1 KHÔNG được xoá nhầm kết nối mới db2 đang hoạt động.
    const db1 = makeFakeDb();
    const db2 = makeFakeDb();
    plans.push(() => ({ db: db1, auto: true }), () => ({ db: db2, auto: true }));
    assert.equal(await dbMod.get('tail', 'BTC/1h'), 'ok');
    await dbMod.close();
    assert.equal(db1.closed, 1);
    assert.equal(await dbMod.get('tail', 'BTC/1h'), 'ok');
    const opensBeforeStaleClose = opens.length;
    db1.onclose?.();
    assert.equal(await dbMod.get('tail', 'BTC/1h'), 'ok');
    assert.equal(opens.length, opensBeforeStaleClose, 'onclose trễ của db1 không được làm mồ côi db2 và mở kết nối thứ 3');
    await dbMod.close();
    assert.equal(db2.closed, 1, 'db2 vẫn phải được close() quản lý và đóng sạch');

    // 5. Hai lệnh run() đồng thời cùng gặp InvalidStateError trên cùng db cũ chỉ được mở lại đúng 1 kết nối mới dùng chung.
    const brokenDb = makeFakeDb({ throwInvalidState: true });
    const freshDb = makeFakeDb();
    plans.push(() => ({ db: brokenDb, auto: true }), () => ({ db: freshDb, auto: true }));
    const opensBeforeRetry = opens.length;
    const [r1, r2] = await Promise.all([dbMod.get('tail', 'BTC/1h'), dbMod.get('tail', 'ETH/1h')]);
    assert.equal(r1, 'ok');
    assert.equal(r2, 'ok');
    assert.equal(opens.length - opensBeforeRetry, 2, 'hai lệnh đồng thời gặp InvalidStateError chỉ được mở lại đúng 1 kết nối mới (tổng 2 lần open: cũ + mới)');
    assert.equal(brokenDb.closed, 1, 'kết nối cũ bị InvalidStateError phải được đóng đúng 1 lần');
    await dbMod.close();
    assert.equal(freshDb.closed, 1);
  } finally {
    await dbMod.close();
    globalThis.indexedDB = prevIdb;
  }
});

test('wipeLocalData xoá sạch thư mục khối nến OPFS nen-blocks và chịu lỗi an toàn khi trình duyệt không có OPFS', async () => {
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  /** @type {Array<{ name: string, recursive: boolean }>} */
  const removed = [];
  const setNavigator = value => Object.defineProperty(globalThis, 'navigator', {
    value,
    configurable: true,
    writable: true,
  });

  try {
    setNavigator({
      storage: {
        async getDirectory() {
          return {
            async removeEntry(name, opts) {
              removed.push({ name, recursive: Boolean(opts?.recursive) });
            },
          };
        },
      },
    });
    await wipeLocalData();
    assert.deepEqual(
      removed,
      [{ name: 'nen-blocks', recursive: true }],
      'wipeLocalData phải xoá đệ quy thư mục OPFS nen-blocks chứa các khối nến đã tải',
    );

    // Khi thư mục chưa tồn tại (NotFoundError) hoặc không hỗ trợ OPFS -> vẫn hoàn tất êm ái không ném lỗi.
    setNavigator({
      storage: {
        async getDirectory() {
          return {
            async removeEntry() { throw new DOMException('Not found', 'NotFoundError'); },
          };
        },
      },
    });
    await wipeLocalData();

    setNavigator({});
    await wipeLocalData();
  } finally {
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete globalThis.navigator;
  }
});

test('wipeLocalData đợi deleteDatabase hoàn tất sau onblocked thay vì kết thúc sớm khi tab khác chưa đóng DB', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prevIdb = globalThis.indexedDB;
  /** @type {{ onsuccess: (() => void) | null, onerror: (() => void) | null, onblocked: (() => void) | null } | null} */
  let currentReq = null;
  globalThis.indexedDB = /** @type {IDBFactory} */ (/** @type {unknown} */ ({
    deleteDatabase() {
      currentReq = { onsuccess: null, onerror: null, onblocked: null };
      return currentReq;
    },
  }));

  try {
    // 1. Khi tab khác đang giữ DB nên bắn onblocked trước rồi đóng xong mới bắn onsuccess -> wipeLocalData phải chờ tới onsuccess.
    let settled = false;
    const p1 = wipeLocalData().then(() => { settled = true; });
    while (!currentReq) await new Promise(ok => setImmediate(ok));
    currentReq.onblocked?.();
    await new Promise(ok => setImmediate(ok));
    assert.equal(settled, false, 'wipeLocalData không được kết thúc sớm ngay khi nhận onblocked');
    currentReq.onsuccess?.();
    await p1;
    assert.equal(settled, true);

    // 2. Nếu tab khác treo hẳn không bao giờ đóng -> vẫn thoát an toàn sau hạn 3000ms.
    currentReq = null;
    settled = false;
    const p2 = wipeLocalData().then(() => { settled = true; });
    while (!currentReq) await new Promise(ok => setImmediate(ok));
    currentReq.onblocked?.();
    await new Promise(ok => setImmediate(ok));
    assert.equal(settled, false);
    t.mock.timers.tick(3000);
    await p2;
    assert.equal(settled, true);
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});

// Kiểm thử khoá chống dò mật khẩu, tự khoá nhàn rỗi, đồng bộ đa tab AuthService và chống lùi đồng hồ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MAX_FAILS } from '../web/js/core/auth.js';
import { wipeLocalData } from '../web/js/io/vault.js';
import * as prefs from '../web/js/io/prefs.js';
import { AuthService } from '../web/js/service/auth.js';
import { note, notes } from '../web/js/service/journal.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { ROOT, DEMO_USER, DEMO_PASS, makeStorage } from './helpers/auth-harness.js';
/** @type {Array<{ onmessage: ((ev: { data: unknown }) => void) | null, posted: unknown[] }>} */
const sharedTabChannels = [];

test('AuthService chống dò mật khẩu, tự khoá khi không thao tác và xoá sạch dữ liệu cục bộ khi yêu cầu', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const prevStorage = globalThis.localStorage;
  const prevCaches = globalThis.caches;
  const store = makeStorage({ 'nen.mode': '"live"', 'other.key': 'keep' });
  const deletedCaches = [];
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    delete: async name => { deletedCaches.push(name); return true; },
  }));

  let now = 5_000_000;
  /** @type {AuthLockReason[]} */
  const locked = [];
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  try {
    const auth = new AuthService({
      listen: false,
      idleMs: 60_000,
      now: () => now,
      onLock: reason => locked.push(reason),
      verify: async (u, p) => (u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null }),
    });

    // Nhập sai 5 lần liên tiếp -> khoá 30 giây, lần 6 bị chặn trước khi kiểm tra
    for (let i = 0; i < 4; i++) {
      const r = await auth.signIn(DEMO_USER, 'sai');
      assert.equal(r.ok, false);
      assert.equal(r.message, 'Sai tên tài khoản hoặc mật khẩu.');
    }
    const fifth = await auth.signIn(DEMO_USER, 'sai');
    assert.equal(fifth.ok, false);
    assert.equal(fifth.lockedMs, 30_000);
    const blocked = await auth.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(blocked.ok, false);
    assert.match(blocked.message ?? '', /Thử sai quá nhiều lần/);

    // Hết 30 giây -> đăng nhập thành công
    now += 31_000;
    const ok = await auth.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(ok.ok, true);
    assert.equal(auth.signedIn, true);
    assert.equal(auth.username, DEMO_USER);
    await prefs.flush();
    note('nhật ký phiên');
    assert.ok(notes().length >= 1);

    // Không thao tác quá 60 giây -> tự khoá và xoá nhật ký phiên
    now += 61_000;
    t.mock.timers.tick(16_000);
    await new Promise(okTick => setImmediate(okTick));
    assert.equal(auth.signedIn, false);
    assert.deepEqual(locked, ['idle']);
    assert.equal(notes().length, 0);

    // Đăng nhập lại rồi bấm xoá dữ liệu máy -> chỉ xoá nen.* và kho 'nen', giữ nguyên khóa của trang khác
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    prefs.set('ahead', 12);
    await prefs.flush();
    await auth.wipeAll();
    assert.equal(auth.signedIn, false);
    assert.equal(store.map.has('nen.ahead'), false);
    assert.equal(store.map.has('nen.mode'), false);
    assert.equal(store.map.get('other.key'), 'keep');
    assert.deepEqual(deletedCaches, ['nen']);
    await wipeLocalData();
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.caches = prevCaches;
  }
});

test('đồng bộ đa tab AuthService: nhận sự kiện wipe kể cả khi tab đang khoá hoặc đang xác thực dở, và huỷ signIn đang chạy khi tab khác khoá', async () => {
  const prevBc = globalThis.BroadcastChannel;
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const store = makeStorage({ 'nen.mode': '"photo"' });
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  globalThis.addEventListener = () => {};
  globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({ hidden: false, addEventListener() {} }));

  const channels = sharedTabChannels;
  class FakeBroadcastChannel {
    /** @type {((ev: { data: unknown }) => void) | null} */
    onmessage = null;
    /** @type {unknown[]} */
    posted = [];
    constructor() { channels.push(this); }
    /** @param {unknown} data */
    postMessage(data) { this.posted.push(data); }
  }
  globalThis.BroadcastChannel = /** @type {typeof BroadcastChannel} */ (/** @type {unknown} */ (FakeBroadcastChannel));

  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const locked = [];
  /** @type {(() => void) | null} */
  let releaseVerify = null;
  let deferVerify = false;

  try {
    const auth = new AuthService({
      listen: true,
      idleMs: 0,
      onLock: reason => locked.push(reason),
      verify: async (u, p) => {
        if (deferVerify) await new Promise(resolve => { releaseVerify = resolve; });
        return u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null };
      },
    });
    assert.equal(channels.length, 1, 'AuthService(listen: true) phải mở kênh BroadcastChannel');
    const dispatch = (/** @type {string} */ topic, /** @type {unknown} */ body) => {
      for (const ch of channels) ch.onmessage?.({ data: { topic, body } });
    };

    // 1. Tab B từng đăng nhập rồi khoá thủ công (!signedIn). Tab A bấm xoá dữ liệu máy ('wipe'):
    //    Tab B vẫn phải nhận onLock('wipe') để đánh dấu needsReopen=true và dọn dữ liệu tải trước.
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    await auth.signOut('manual', false);
    assert.deepEqual(locked, ['manual']);

    dispatch('khoa', 'manual');
    await new Promise(ok => setImmediate(ok));
    assert.deepEqual(locked, ['manual'], 'tab đã khoá không được gọi lại onLock khi tab khác chỉ khoá thường');

    dispatch('khoa', 'wipe');
    await new Promise(ok => setImmediate(ok));
    assert.deepEqual(locked, ['manual', 'wipe'], 'tab đã khoá vẫn phải nhận onLock("wipe") khi tab khác xoá dữ liệu máy');
    assert.equal(prefs.isEncrypted(), false);

    // 2. Tab B đang xác thực signIn() dở (busy=true, signedIn=false) thì Tab A phát 'wipe':
    //    lượt signIn() phải bị huỷ, không mở khoá prefs hay vào phiên đã bị xoá.
    deferVerify = true;
    const signInDuringWipe = auth.signIn(DEMO_USER, DEMO_PASS);
    while (!releaseVerify) await new Promise(ok => setImmediate(ok));
    dispatch('khoa', 'wipe');
    releaseVerify();
    releaseVerify = null;
    const wipeRaceRes = await signInDuringWipe;
    assert.equal(wipeRaceRes.ok, false, 'signIn đang chờ xác thực phải bị huỷ ngay khi tab khác phát wipe');
    assert.equal(auth.signedIn, false);
    assert.equal(prefs.isEncrypted(), false);
    assert.deepEqual(locked, ['manual', 'wipe', 'wipe']);

    // 3. Tab B đang xác thực signIn() dở thì Tab A phát khoá thường ('manual'):
    //    lượt signIn() phải bị huỷ, không vượt rào vào phiên, nhưng không gọi thừa onLock vì chưa từng mở phiên.
    const signInDuringLock = auth.signIn(DEMO_USER, DEMO_PASS);
    while (!releaseVerify) await new Promise(ok => setImmediate(ok));
    dispatch('khoa', 'manual');
    releaseVerify();
    releaseVerify = null;
    const lockRaceRes = await signInDuringLock;
    assert.equal(lockRaceRes.ok, false, 'signIn đang chạy phải bị huỷ khi tab khác phát lệnh khoá phiên');
    assert.equal(auth.signedIn, false);
    assert.equal(prefs.isEncrypted(), false);
    assert.deepEqual(locked, ['manual', 'wipe', 'wipe']);
  } finally {
    prefs.lock();
    globalThis.BroadcastChannel = prevBc;
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('chống xoá localStorage né khoá, bẫy honeypot và chặn sự kiện submit giả mạo, đồng thời bỏ đúng các dòng chữ thừa trên khung đăng nhập', async () => {
  const html = readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
  assert.equal(html.includes('Đăng nhập minhno1'), false, 'phải xóa tiêu đề Đăng nhập minhno1');
  assert.equal(html.includes('Dữ liệu cấu hình được mã hoá AES-256-GCM tại máy'), false, 'phải xóa phụ đề mã hóa trên khung đăng nhập');
  assert.equal(html.includes('Phiên chỉ giữ trong bộ nhớ tab · Tự khoá sau 30 phút không thao tác'), false, 'phải xóa dòng chân trang trên khung đăng nhập');
  assert.match(html, /<meta name="robots" content="[^"]*noai[^"]*noimageai[^"]*">/, 'phải có thẻ meta chặn AI crawler');
  assert.match(html, /id="auth-trap"/, 'phải có ô bẫy honeypot chống tự động điền');

  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  try {
    let now = 9_000_000;
    const auth = new AuthService({
      listen: false,
      now: () => now,
      verify: async (u, p) => (u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null }),
    });

    for (let i = 0; i < MAX_FAILS; i++) {
      await auth.signIn(DEMO_USER, 'sai');
    }
    assert.equal(auth.remainingLockMs(), 30_000);

    // Kẻ tấn công xoá khoá nen._lock khỏi localStorage -> bản sao RAM (#memLock) vẫn giữ chặt lệnh tạm khoá và ghi lại đĩa
    store.removeItem('nen._lock');
    assert.equal(auth.remainingLockMs(), 30_000, 'xoá localStorage không được phép đặt lại thời gian tạm khoá');
    const blocked = await auth.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.lockedMs, 30_000);
    assert.ok(store.map.has('nen._lock'), 'phải khôi phục lại nen._lock xuống đĩa khi phát hiện bị xoá');

    // Hết thời gian khoá -> kiểm chứng bẫy honeypot và sự kiện submit giả mạo (isTrusted: false) bị chặn ngay và tăng bộ đếm vi phạm
    now += 31_000;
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

    const gate = new AuthGate(auth);
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = DEMO_PASS;
    els['auth-form'].onsubmit({ preventDefault() {}, isTrusted: false });
    await new Promise(ok => setImmediate(ok));
    assert.equal(auth.signedIn, false, 'sự kiện submit giả mạo (isTrusted=false) không được phép đăng nhập');
    assert.equal(els['auth-pass'].value, '');
    assert.ok(auth.remainingLockMs() > 0, 'vi phạm tự động phải bị ghi nhận vào bộ đếm khoá');

    // Hết khoá -> thử điền ô bẫy honeypot #auth-trap với đúng mật khẩu vẫn bị chặn
    now += auth.remainingLockMs() + 1000;
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = DEMO_PASS;
    els['auth-trap'].value = 'https://bot.example';
    els['auth-form'].onsubmit({ preventDefault() {}, isTrusted: true });
    await new Promise(ok => setImmediate(ok));
    assert.equal(auth.signedIn, false, 'điền vào ô honeypot phải bị từ chối dù đúng mật khẩu');
    assert.equal(els['auth-trap'].value, '');
    assert.equal(els['auth-pass'].value, '');
    now += auth.remainingLockMs() + 1000;
    gate.lock('manual');
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('đồng hồ hệ thống lùi ngược không kéo dài hạn tự khoá phiên, không đóng băng AuthGate.touch và prefs đã khoá không ghi đè bản rõ', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevPerf = globalThis.performance;
  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));

  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  let wallMs = 1_800_000_000_000;
  let monoMs = 10_000;
  /** @type {AuthLockReason[]} */
  const locked = [];

  try {
    // 1. AuthService: đồng hồ hệ thống lùi 2 giờ nhưng đồng hồ đơn điệu tăng đủ idleMs -> vẫn phải tự khoá đúng hạn.
    const auth = new AuthService({
      listen: false,
      idleMs: 60_000,
      now: () => wallMs,
      mono: () => monoMs,
      onLock: reason => locked.push(reason),
      verify: async (u, p) => (u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null }),
    });
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    prefs.set('ahead', 18);
    await prefs.flush();
    const sealedCipher = store.map.get('nen.ahead');
    assert.ok(sealedCipher?.startsWith('v1:'), 'tùy chọn phải đã được mã hoá xuống đĩa');

    wallMs -= 7_200_000; // lùi đồng hồ hệ thống 2 giờ
    monoMs += 60_000;    // thời gian thực trôi qua đúng 60 giây
    t.mock.timers.tick(15_000);
    assert.equal(auth.signedIn, false, 'lùi đồng hồ hệ thống tuyệt đối không được kéo dài hạn tự khoá phiên');
    assert.deepEqual(locked, ['idle']);

    // 2. Sau khi phiên tự khoá (seal), lời gọi prefs.set() muộn tuyệt đối không được ghi đè bản rõ xuống localStorage
    //    và prefs.get() không được rò rỉ bản rõ tồn dư trên đĩa.
    prefs.set('ahead', 99);
    store.map.set('nen.legacy', JSON.stringify('secret'));
    assert.equal(store.map.get('nen.ahead'), sealedCipher, 'prefs.set sau khi khoá không được ghi đè bản mã bằng bản rõ');
    assert.equal(prefs.get('legacy', v => typeof v === 'string', ''), '', 'prefs.get khi đang khoá không được đọc bản rõ từ localStorage');

    // 3. Máy ngủ đông (monoMs đứng yên nhưng wallMs nhảy tới quá idleMs) -> vẫn phải tự khoá ngay.
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    wallMs += 120_000;
    t.mock.timers.tick(15_000);
    assert.equal(auth.signedIn, false, 'khi máy ngủ đông quá idleMs, đồng hồ tường vẫn phải kích hoạt tự khoá');
    assert.deepEqual(locked, ['idle', 'idle']);

    // 4. AuthGate.#bindActivity dùng performance.now(): lùi Date.now() không được đóng băng auth.touch().
    const docHandlers = /** @type {Record<string, Array<() => void>>} */ ({});
    const makeEl = () => ({
      hidden: false, disabled: false, value: '', type: 'password', textContent: '', style: {},
      attrs: /** @type {Record<string, string>} */ ({}),
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      addEventListener() {}, removeEventListener() {}, replaceChildren() {}, focus() {},
    });
    const els = /** @type {Record<string, ReturnType<typeof makeEl>>} */ ({});
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      getElementById: (/** @type {string} */ id) => (els[id] ??= makeEl()),
      addEventListener: (/** @type {string} */ ev, /** @type {() => void} */ fn) => {
        (docHandlers[ev] ??= []).push(fn);
      },
      removeEventListener() {},
    }));
    globalThis.addEventListener = () => {};

    let perfNow = 100;
    Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => perfNow } });
    const origDateNow = Date.now;
    let fakeDateNow = 1_800_000_000_000;
    Date.now = () => fakeDateNow;

    let touches = 0;
    try {
      new AuthGate(/** @type {AuthServiceLike} */ ({
        signedIn: true,
        username: DEMO_USER,
        idleMs: 1_800_000,
        remainingLockMs: () => 0,
        async signIn() { return { ok: true }; },
        async signOut() {},
        async wipeAll() {},
        touch() { touches++; },
      }));

      for (const fn of docHandlers['pointerdown'] ?? []) fn();
      assert.equal(touches, 1, 'tương tác đầu tiên ngay sau khi mở trang (performance.now < 5000ms) phải gọi touch()');

      fakeDateNow -= 3_600_000; // lùi Date.now() 1 giờ
      perfNow += 5_001;         // đồng hồ đơn điệu tăng qua ngưỡng 5 giây
      for (const fn of docHandlers['keydown'] ?? []) fn();
      assert.equal(touches, 2, 'lùi đồng hồ hệ thống không được đóng băng nhịp ghi nhận tương tác của AuthGate');
    } finally {
      Date.now = origDateNow;
    }
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    globalThis.addEventListener = prevAdd;
    Object.defineProperty(globalThis, 'performance', { configurable: true, value: prevPerf });
  }
});

test('AuthService.touch() và đồng bộ ACTIVE_TOPIC không được hồi sinh phiên đã quá hạn tự khoá nhàn rỗi', async () => {
  const prevBc = globalThis.BroadcastChannel;
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  class FakeBroadcastChannel {
    /** @type {((ev: { data: unknown }) => void) | null} */
    onmessage = null;
    /** @type {unknown[]} */
    posted = [];
    constructor() { sharedTabChannels.push(this); }
    /** @param {unknown} data */
    postMessage(data) { this.posted.push(data); }
  }
  const store = makeStorage();
  globalThis.BroadcastChannel = /** @type {typeof BroadcastChannel} */ (/** @type {unknown} */ (FakeBroadcastChannel));
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  globalThis.addEventListener = () => {};
  globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({ hidden: false, addEventListener() {}, removeEventListener() {} }));
  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

  let nowA = 10_000_000;
  /** @type {AuthLockReason[]} */ const lockedA = [];
  const authA = new AuthService({
    listen: true,
    idleMs: 60_000,
    now: () => nowA,
    mono: () => nowA,
    onLock: reason => lockedA.push(reason),
    verify: async () => ({ ok: true, key: fakeKey }),
  });
  const ch = sharedTabChannels[0];
  assert.ok(ch, 'phải có kênh BroadcastChannel dùng chung để kiểm chứng đa tab');
  const activeCount = () => ch.posted.filter(m => typeof m === 'object' && m !== null && /** @type {{ topic?: unknown }} */ (m).topic === 'khoa-hoat-dong').length;

  try {
    const before = activeCount();
    assert.equal((await authA.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    // Chưa quá hạn: touch() gia hạn bình thường và phát tín hiệu hoạt động.
    nowA += 30_000;
    authA.touch();
    assert.equal(authA.signedIn, true);
    assert.equal(activeCount(), before + 1);

    // Máy ngủ 65 giây (vượt idleMs=60s) rồi chạm chuột ngay trước khi setInterval kịp chạy -> phải khoá ngay, không phát gia hạn.
    nowA += 65_000;
    authA.touch();
    assert.equal(authA.signedIn, false, 'touch() sau khi đã quá hạn nhàn rỗi phải tự khoá phiên ngay lập tức');
    assert.deepEqual(lockedA, ['idle']);
    assert.equal(activeCount(), before + 1, 'touch() trên phiên đã quá hạn không được phát gia hạn cho tab khác');

    // Đăng nhập lại rồi thử nhận ACTIVE_TOPIC đến muộn sau khi tab này đã quá hạn nhàn rỗi -> phải khoá, không được gia hạn.
    assert.equal((await authA.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    nowA += 65_000;
    ch.onmessage?.({ data: { topic: 'khoa-hoat-dong', body: nowA - 1000 } });
    assert.equal(authA.signedIn, false, 'ACTIVE_TOPIC đến sau khi phiên đã quá hạn nhàn rỗi phải khoá thay vì hồi sinh phiên');
    assert.deepEqual(lockedA, ['idle', 'idle']);
  } finally {
    authA.destroy();
    prefs.lock();
    globalThis.BroadcastChannel = prevBc;
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

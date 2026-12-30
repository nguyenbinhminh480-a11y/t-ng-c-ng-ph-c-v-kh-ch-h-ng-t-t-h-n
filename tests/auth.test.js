// Kiểm thử cổng đăng nhập bắt buộc, dẫn xuất khoá PBKDF2+HKDF, mã hoá AES-256-GCM dữ liệu người dùng và tự khoá phiên.
// @scar SCAR-AUTH-01 | Đau: .includes() trên Base64 AES-GCM đỏ ngẫu nhiên | Bẫy: kiểm chuỗi con bản mã
// @reflex Luôn kiểm giải mã vòng tròn và khác bản rõ, cấm .includes() trên ciphertext | Canh: tests/rules.test.js
// @scar SCAR-AUTH-05 | Đau: lộ tài khoản thật trong test công khai | Bẫy: hardcode bản thật
// @reflex Dùng bộ tài khoản/verifier giả lập trong web/js/core/auth.js | Canh: tests/auth.test.js
// @scar SCAR-AUTH-06 | Đau: xoá/làm yếu assert bỏ lọt lỗ hổng khoá | Bẫy: nới điều kiện test
// @reflex Giữ nguyên toàn bộ assert PBKDF2, HKDF, lockout và fail-closed | Canh: tests/hooks.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  MAX_FAILS,
  normalizeUsername,
  packEnvelope,
  parseLockState,
  recordFailure,
  remainingLockMs,
  timingSafeEqual,
  unpackEnvelope,
  validatePassword,
} from '../web/js/core/auth.js';
import {
  decryptText,
  encryptText,
  verifyAndUnlock,
  wipeLocalData,
} from '../web/js/io/vault.js';
import * as prefs from '../web/js/io/prefs.js';
import { AuthService } from '../web/js/service/auth.js';
import { note, notes } from '../web/js/service/journal.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { deriveAuthVerifier, generateAuthCredentials, validateAuthHexPair } from '../tools/make-auth.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEMO_USER = 'dev-local';
const DEMO_PASS = 'DevLocal#2026!';

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

test('xác thực tài khoản bắt buộc đúng tài khoản và mật khẩu cấu hình, không lưu chuỗi gốc trong mã trang', async () => {
  const ok = await verifyAndUnlock(DEMO_USER, DEMO_PASS);
  assert.equal(ok.ok, true);
  assert.ok(ok.key);
  assert.equal(ok.key.extractable, false, 'khoá AES-256-GCM phiên không được phép xuất ra ngoài');
  assert.equal(ok.key.algorithm.name, 'AES-GCM');
  assert.equal(/** @type {AesKeyAlgorithm} */ (ok.key.algorithm).length, 256);

  for (const [u, p] of [
    [DEMO_USER, 'devlocal#2026!'],
    [DEMO_USER, 'DevLocal#2026'],
    ['Dev-Local', DEMO_PASS],
    ['admin', DEMO_PASS],
  ]) {
    const bad = await verifyAndUnlock(u, p, { iterations: 1000 });
    assert.equal(bad.ok, false);
    assert.equal(bad.key, null);
  }

  // Kiểm chứng không có mật khẩu hay tên đăng nhập dạng rõ trong web/
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    if (e.name === 'data' || e.name === 'vendor' || e.name === 'icons') return [];
    return e.isDirectory() ? walk(full) : /\.(html|js|css)$/.test(e.name) ? [full] : [];
  });
  for (const f of walk(path.join(ROOT, 'web'))) {
    const src = readFileSync(f, 'utf8');
    assert.equal(src.includes(DEMO_PASS), false, `${f} không được chứa mật khẩu dạng rõ`);
    assert.equal(src.includes(DEMO_USER), false, `${f} không được chứa tên tài khoản dạng rõ`);
  }
});

test('hàm thuần core/auth kiểm biên đầu vào, so sánh hằng thời gian, gói mã hoá và khoá chống dò lũy thừa', () => {
  assert.equal(normalizeUsername(`  ${DEMO_USER}  `), DEMO_USER);
  assert.equal(normalizeUsername(''), null);
  assert.equal(normalizeUsername('abc\ndef'), null);
  assert.equal(normalizeUsername('a'.repeat(129)), null);
  assert.equal(validatePassword(''), null);
  assert.equal(validatePassword('a\0b'), null);
  assert.equal(validatePassword('a'.repeat(129)), null);
  assert.equal(validatePassword(DEMO_PASS), DEMO_PASS);

  assert.equal(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.equal(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.equal(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false);
  assert.equal(timingSafeEqual(new Uint8Array([]), new Uint8Array([])), false);

  const iv = new Uint8Array(12).fill(7);
  const cipher = new Uint8Array(24).fill(9);
  const packed = packEnvelope(iv, cipher);
  const unpacked = unpackEnvelope(packed);
  assert.ok(unpacked);
  assert.deepEqual(unpacked.iv, iv);
  assert.deepEqual(unpacked.cipher, cipher);
  assert.equal(unpackEnvelope('plain'), null);
  assert.equal(unpackEnvelope('v1:bad.data'), null);
  assert.equal(unpackEnvelope('v1:AAAA.AAAA'), null);

  let state = { fails: 0, lockedUntil: 0 };
  const t0 = 1_000_000;
  for (let i = 1; i < MAX_FAILS; i++) {
    state = recordFailure(state, t0);
    assert.equal(remainingLockMs(state, t0), 0);
  }
  state = recordFailure(state, t0);
  assert.equal(remainingLockMs(state, t0), 30_000, 'lần sai thứ 5 phải tạm khoá 30 giây');
  state = recordFailure(state, t0);
  assert.equal(remainingLockMs(state, t0), 60_000, 'lần sai thứ 6 phải tăng lên 60 giây');

  const clamped = parseLockState({ fails: 999, lockedUntil: t0 + 999_999_999 }, t0);
  assert.equal(clamped.fails, 100);
  assert.ok(clamped.lockedUntil <= t0 + 24 * 60 * 60_000);
});

test('mã hoá AES-256-GCM bảo vệ cài đặt người dùng: IV ngẫu nhiên, chống sửa lén, chống tráo khoá AAD và tự mã hoá bản cũ', async () => {
  const { ok, key } = await verifyAndUnlock(DEMO_USER, DEMO_PASS);
  assert.equal(ok, true);
  assert.ok(key);

  const a = await encryptText(key, 'nen.live', '{"asset":"BTC"}');
  const b = await encryptText(key, 'nen.live', '{"asset":"BTC"}');
  assert.notEqual(a, b, 'mỗi lần mã hoá phải sinh IV 96-bit mới');
  assert.equal(await decryptText(key, 'nen.live', a), '{"asset":"BTC"}');
  assert.equal(await decryptText(key, 'nen.mode', a), null, 'tráo bản mã sang khoá khác phải bị AAD từ chối');

  // Sửa 1 ký tự trong bản mã -> thẻ xác thực GCM phải từ chối
  const mid = a.length - 4;
  const tampered = `${a.slice(0, mid)}${a[mid] === 'A' ? 'B' : 'A'}${a.slice(mid + 1)}`;
  assert.equal(await decryptText(key, 'nen.live', tampered), null);

  const prevStorage = globalThis.localStorage;
  const store = makeStorage({ 'nen.mode': '"photo"', 'nen.corrupt': 'v1:AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==' });
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  try {
    await prefs.unlock(key);
    await prefs.flush();
    assert.equal(prefs.isEncrypted(), true);
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'live'), 'photo');
    assert.ok(store.map.get('nen.mode')?.startsWith('v1:'), 'bản cũ dạng rõ phải được tự động mã hoá lại thành v1:');
    assert.equal(prefs.get('corrupt', () => true, 'fallback'), 'fallback');

    prefs.set('ahead', 25);
    await prefs.flush();
    const rawCipher = store.map.get('nen.ahead');
    assert.ok(rawCipher?.startsWith('v1:'), 'ghi cài đặt mới phải lưu dưới dạng bản mã AES-256-GCM');
    assert.notEqual(rawCipher, '25');
    assert.notEqual(rawCipher, '"25"');

    prefs.lock();
    assert.equal(prefs.isEncrypted(), false);
    // Sau khi khoá, dữ liệu trên đĩa vẫn là bản mã nên không đọc được giá trị rõ nếu không có khoá.
    assert.equal(prefs.get('ahead', v => typeof v === 'number', 0), 0);

    // Mở khoá lại bằng đúng khoá -> đọc lại nguyên vẹn giá trị 25.
    await prefs.unlock(key);
    assert.equal(prefs.get('ahead', v => typeof v === 'number', 0), 25);
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
  }
});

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

/** @type {Array<{ onmessage: ((ev: { data: unknown }) => void) | null, posted: unknown[] }>} */
const sharedTabChannels = [];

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

test('AuthGate chặn màn hình chính trước khi đăng nhập, mở khoá khi đúng tài khoản và khoá lại sạch sẽ', async () => {
  const stubEl = () => ({
    hidden: false, disabled: false, value: '', type: 'password', textContent: '', style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
    replaceChildren() {}, focus() {}, matches: () => false,
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  globalThis.addEventListener = () => {};
  globalThis.document = {
    activeElement: null,
    getElementById: id => els[id],
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    let signedIn = false;
    let username = '';
    let unlockedCount = 0;
    /** @type {AuthServiceLike} */
    const fakeAuth = {
      get signedIn() { return signedIn; },
      get username() { return username; },
      idleMs: 30 * 60_000,
      remainingLockMs: () => 0,
      async signIn(u, p) {
        if (u === DEMO_USER && p === DEMO_PASS) {
          signedIn = true;
          username = u;
          return { ok: true };
        }
        return { ok: false, message: 'Sai tên tài khoản hoặc mật khẩu.' };
      },
      async signOut() { signedIn = false; username = ''; },
      async wipeAll() { signedIn = false; username = ''; },
      touch() {},
    };

    const gate = new AuthGate(fakeAuth, { onUnlock: () => { unlockedCount++; } });
    assert.equal(els['view-match'].hidden, true, 'chưa đăng nhập thì màn chính phải ẩn');
    assert.equal(els['auth-gate'].hidden, false);

    // Bật tắt hiện/ẩn mật khẩu
    els['auth-toggle'].onclick();
    assert.equal(els['auth-pass'].type, 'text');
    assert.equal(els['auth-toggle'].textContent, 'Ẩn');
    els['auth-toggle'].onclick();
    assert.equal(els['auth-pass'].type, 'password');

    // Nhập sai -> vẫn khoá, đánh dấu aria-invalid và xoá ô mật khẩu
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = 'sai';
    els['auth-form'].onsubmit({ preventDefault() {} });
    await new Promise(ok => setImmediate(ok));
    assert.equal(els['view-match'].hidden, true);
    assert.equal(els['auth-pass'].value, '');
    assert.equal(els['auth-err'].hidden, false);
    assert.equal(els['auth-user'].getAttribute('aria-invalid'), 'true');
    assert.equal(els['auth-pass'].getAttribute('aria-invalid'), 'true');

    // Nhập đúng -> mở khoá màn chính, xoá aria-invalid và hiện tên tài khoản
    const wait = gate.waitUnlock();
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = DEMO_PASS;
    els['auth-form'].onsubmit({ preventDefault() {} });
    await wait;
    assert.equal(unlockedCount, 1);
    assert.equal(els['view-match'].hidden, false);
    assert.equal(els['auth-gate'].hidden, true);
    assert.equal(els['sec-user'].textContent, DEMO_USER);
    assert.equal(els['auth-user'].getAttribute('aria-invalid'), 'false');
    assert.equal(els['auth-pass'].getAttribute('aria-invalid'), 'false');

    // Khoá lại -> ẩn màn chính, hiện thông báo tự khoá
    gate.lock('idle');
    assert.equal(els['view-match'].hidden, true);
    assert.equal(els['auth-gate'].hidden, false);
    assert.match(els['auth-msg'].textContent, /tự khoá sau 30 phút/);
  } finally {
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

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

test('AuthGate kích hoạt tải trước một lần khi người dùng bắt đầu nhập và chặn tải trước lúc đang tạm khoá', () => {
  const makeStub = () => {
    /** @type {Map<string, Array<() => void>>} */
    const listeners = new Map();
    return {
      hidden: false, disabled: false, value: '', type: 'password', textContent: '', style: {},
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(type, fn) {
        listeners.set(type, [...listeners.get(type) ?? [], fn]);
      },
      removeEventListener() {},
      fire(type) {
        for (const fn of listeners.get(type) ?? []) fn();
      },
      setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; }, removeAttribute() {},
      replaceChildren() {}, focus() { this.fire('focus'); }, matches: () => false,
    };
  };
  const els = new Proxy({}, { get: (o, id) => o[id] ??= makeStub() });
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  globalThis.addEventListener = () => {};
  globalThis.document = {
    activeElement: null,
    getElementById: id => els[id],
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    let lockMs = 5000;
    let intentCount = 0;
    /** @type {AuthServiceLike} */
    const fakeAuth = {
      signedIn: false,
      username: '',
      idleMs: 60_000,
      remainingLockMs: () => lockMs,
      async signIn() { return { ok: false, lockedMs: lockMs }; },
      async signOut() {},
      async wipeAll() {},
      touch() {},
    };

    const gate = new AuthGate(fakeAuth, { onIntent: () => { intentCount++; } });
    // Đang tạm khoá chống dò mật khẩu -> gõ hay focus đều không được kích hoạt tải trước
    els['auth-user'].fire('input');
    els['auth-pass'].fire('focus');
    assert.equal(intentCount, 0, 'đang tạm khoá thì không được tải trước');

    // Hết tạm khoá -> lần tương tác đầu tiên kích hoạt đúng 1 lần, các lần sau không lặp lại
    lockMs = 0;
    els['auth-user'].fire('input');
    els['auth-pass'].fire('input');
    els['auth-pass'].fire('focus');
    assert.equal(intentCount, 1, 'phải kích hoạt onIntent đúng 1 lần khi người dùng bắt đầu nhập');
    gate.lock('manual');
  } finally {
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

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

test('prefs.unlock đang giải mã không được ghi đè cache/last hay xoá bản mã mới vừa ghi bằng prefs.set', async t => {
  const prevStorage = globalThis.localStorage;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const oldModeCipher = await encryptText(key, 'nen.mode', '"live"');
  const keepCipher = await encryptText(key, 'nen.keep', '"ok"');
  const corruptCipher = 'v1:AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==';

  const store = makeStorage({
    'nen.mode': oldModeCipher,
    'nen.ahead': corruptCipher,
    'nen.keep': keepCipher,
    'nen.dead': corruptCipher,
  });
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));

  /** @type {() => void} */
  let releaseDecrypt = () => {};
  const decryptGate = new Promise(resolve => { releaseDecrypt = () => resolve(undefined); });
  let inFlightDecrypts = 0;
  const origDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  const decryptMock = t.mock.method(
    crypto.subtle,
    'decrypt',
    async (/** @type {Parameters<SubtleCrypto['decrypt']>} */ ...args) => {
      inFlightDecrypts++;
      await decryptGate;
      return origDecrypt(...args);
    },
  );

  try {
    const unlocking = prefs.unlock(key);
    assert.equal(inFlightDecrypts, 4, 'unlock phải khởi chạy giải mã cho cả 4 khoá v1:');

    // Ghi đè đồng thời trước khi các tác vụ giải mã cũ hoàn tất (và đợi bản mã mới ghi xong xuống localStorage).
    prefs.set('mode', 'photo');
    prefs.set('ahead', 42);
    await prefs.flush();
    assert.ok(store.map.get('nen.ahead')?.startsWith('v1:'), 'bản mã mới của nen.ahead phải đã được lưu');

    // Nhả cổng giải mã cũ để xác minh unlock không ghi đè cache/last hay xoá bản mã mới.
    releaseDecrypt();
    await unlocking;
    await prefs.flush();

    assert.equal(
      prefs.get('mode', v => v === 'photo' || v === 'live', 'live'),
      'photo',
      'bản giải mã cũ không được ghi đè giá trị mode mới trong bộ nhớ đệm',
    );
    assert.equal(
      prefs.get('ahead', v => typeof v === 'number', 0),
      42,
      'bản mã hỏng cũ không được làm mất giá trị ahead mới trong bộ nhớ đệm',
    );
    assert.ok(
      store.map.get('nen.ahead')?.startsWith('v1:'),
      'bản mã hỏng cũ không được gọi localStorage.removeItem xoá mất bản mã mới của nen.ahead',
    );
    assert.equal(prefs.get('keep', v => typeof v === 'string', ''), 'ok', 'khoá hợp lệ không bị sửa phải giải mã bình thường');
    assert.equal(store.map.has('nen.dead'), true, 'khoá hỏng không được xoá im lặng khỏi localStorage');

    // Khôi phục decrypt thật rồi khoá/mở lại để xác minh dữ liệu lưu trên đĩa còn nguyên vẹn.
    decryptMock.mock.restore();
    prefs.lock();
    await prefs.unlock(key);
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'live'), 'photo');
    assert.equal(prefs.get('ahead', v => typeof v === 'number', 0), 42);

    // Xác minh last cũng không bị lệch: ghi lại 'live' sau khi đã là 'photo' phải thật sự lưu xuống đĩa.
    prefs.set('mode', 'live');
    await prefs.flush();
    prefs.lock();
    await prefs.unlock(key);
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'photo'), 'live');
  } finally {
    releaseDecrypt();
    prefs.lock();
    globalThis.localStorage = prevStorage;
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

test('signOut khoá đồng bộ khoá phiên trong RAM: signIn chen ngang thất bại không rò rỉ khoá/cache, signIn đúng giữ trọn cài đặt vừa ghi, và wipe huỷ mọi lượt ghi đang bay', async t => {
  const prevStorage = globalThis.localStorage;
  const prevCaches = globalThis.caches;
  const store = makeStorage();
  globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
  globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    delete: async () => true,
  }));

  const fakeKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const origEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  /** @type {Array<() => void>} */
  const encryptGates = [];
  let holdEncrypt = false;
  const encryptMock = t.mock.method(
    crypto.subtle,
    'encrypt',
    async (/** @type {Parameters<SubtleCrypto['encrypt']>} */ ...args) => {
      if (holdEncrypt) {
        await new Promise(resolve => { encryptGates.push(() => resolve(undefined)); });
      }
      return origEncrypt(...args);
    },
  );

  /** @type {(() => void) | null} */
  let releaseVerify = null;
  let verifyMode = 'normal';
  /** @type {boolean[]} */
  const encryptedAtOnLock = [];

  try {
    const auth = new AuthService({
      listen: false,
      idleMs: 0,
      onLock: () => { encryptedAtOnLock.push(prefs.isEncrypted()); },
      verify: async (u, p) => {
        if (verifyMode === 'throw') throw new Error('Lỗi bộ mật mã tạm thời.');
        if (verifyMode === 'defer-fail') {
          await new Promise(resolve => { releaseVerify = () => resolve(undefined); });
          return { ok: false, key: null };
        }
        return u === DEMO_USER && p === DEMO_PASS ? { ok: true, key: fakeKey } : { ok: false, key: null };
      },
    });

    // 1. Khoá đồng bộ ngay khi signOut() chạy (trước cả onLock và trước khi lượt encrypt hoàn tất),
    //    và khi signIn() chen ngang đang chờ PBKDF2 rồi thất bại hoặc throw, khoá phiên không bao giờ rò rỉ.
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    prefs.set('ahead', 10);
    await prefs.flush();

    holdEncrypt = true;
    prefs.set('mode', 'photo');
    assert.equal(encryptGates.length, 1);

    const out1 = auth.signOut('manual', false);
    assert.deepEqual(encryptedAtOnLock, [false], 'onLock phải thấy prefs đã khoá đồng bộ ngay lập tức');
    assert.equal(prefs.isEncrypted(), false, 'ngay sau lời gọi signOut đồng bộ (như pagehide), vaultKey phải đã bị xoá');
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'live'), 'live', 'không được rò rỉ bản rõ trong cache sau signOut');

    verifyMode = 'defer-fail';
    const failIn = auth.signIn(DEMO_USER, 'sai-mat-khau');
    while (!releaseVerify) await new Promise(ok => setImmediate(ok));
    encryptGates.shift()?.();
    await out1;
    assert.equal(prefs.isEncrypted(), false, 'trong lúc signIn đang chạy PBKDF2 sau signOut, prefs phải vẫn khoá');
    releaseVerify();
    releaseVerify = null;
    const failRes = await failIn;
    assert.equal(failRes.ok, false);
    assert.equal(auth.signedIn, false);
    assert.equal(prefs.isEncrypted(), false, 'signIn thất bại chen ngang signOut tuyệt đối không được để rò rỉ vaultKey');
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'live'), 'live');
    assert.ok(store.map.get('nen.mode')?.startsWith('v1:'), 'lượt ghi mã hoá trước khi signOut vẫn phải được lưu an toàn xuống đĩa');

    // Kiểm tra thêm nhánh verify ném ngoại lệ: vẫn không rò rỉ khoá.
    verifyMode = 'throw';
    const throwRes = await auth.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(throwRes.ok, false);
    assert.equal(prefs.isEncrypted(), false);

    // 2. Đăng nhập lại hợp lệ đọc được 'photo' vừa xả; sau đó ghi nhanh 2 giá trị (11 rồi 22) kết thúc đảo thứ tự,
    //    đăng xuất rồi đăng nhập lại ngay lập tức: giá trị mới nhất (22) phải được bảo toàn, không rơi về 10 hay 11.
    verifyMode = 'normal';
    holdEncrypt = false;
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    assert.equal(prefs.get('mode', v => v === 'photo' || v === 'live', 'live'), 'photo');

    holdEncrypt = true;
    prefs.set('ahead', 11);
    prefs.set('ahead', 22);
    assert.equal(encryptGates.length, 2);
    const gate11 = encryptGates.shift();
    const gate22 = encryptGates.shift();

    const out2 = auth.signOut('manual', false);
    const in2 = auth.signIn(DEMO_USER, DEMO_PASS);
    await new Promise(ok => setImmediate(ok));
    // Cho lượt 22 xong trước lượt 11 trong khi signIn đang đợi unlock() xả lượt ghi phiên trước.
    gate22?.();
    await new Promise(ok => setImmediate(ok));
    gate11?.();
    const [, in2Res] = await Promise.all([out2, in2]);
    assert.equal(in2Res.ok, true);
    assert.equal(auth.signedIn, true);
    assert.equal(prefs.isEncrypted(), true);
    assert.equal(prefs.get('ahead', v => typeof v === 'number', 0), 22, 'signIn hợp lệ ngay sau signOut phải giữ trọn lượt ghi cuối (22) và không để lượt cũ (11) ghi đè');

    // 3. signIn đang chờ prefs.unlock() xả lượt ghi phiên trước thì bị signOut('tab') huỷ giữa chừng:
    //    signIn bị huỷ, RAM vẫn khoá, và lượt ghi trước khi khoá thường vẫn được bảo toàn trên đĩa.
    prefs.set('ahead', 33);
    assert.equal(encryptGates.length, 1);
    const gate33 = encryptGates.shift();
    const out3 = auth.signOut('manual', false);
    const in3 = auth.signIn(DEMO_USER, DEMO_PASS);
    await new Promise(ok => setImmediate(ok));
    const tabLock = auth.signOut('tab', false);
    gate33?.();
    const [, in3Res] = await Promise.all([out3, in3, tabLock]);
    assert.equal(in3Res.ok, false, 'signIn bị signOut("tab") chen lúc đang chờ unlock xả ghi phải bị huỷ');
    assert.equal(auth.signedIn, false);
    assert.equal(prefs.isEncrypted(), false, 'sau khi signIn bị huỷ lúc chờ unlock, prefs tuyệt đối không được mở khoá trễ');

    // Đăng nhập lại xác nhận 33 vẫn nguyên vẹn trên đĩa.
    holdEncrypt = false;
    assert.equal((await auth.signIn(DEMO_USER, DEMO_PASS)).ok, true);
    assert.equal(prefs.get('ahead', v => typeof v === 'number', 0), 33);

    // 4. wipeAll() xảy ra khi lượt ghi mã hoá đang bay phải huỷ bỏ lượt ghi đó để không ghi ngược rác sau khi xoá đĩa.
    holdEncrypt = true;
    prefs.set('ahead', 44);
    assert.equal(encryptGates.length, 1);
    const gate44 = encryptGates.shift();
    const out4 = auth.signOut('manual', false);
    await auth.wipeAll();
    gate44?.();
    await out4;
    await prefs.flush();
    assert.equal(prefs.isEncrypted(), false);
    assert.equal(store.map.has('nen.ahead'), false, 'lượt ghi mã hoá trước khi wipe tuyệt đối không được ghi ngược lại vào localStorage sau wipeAll');
    assert.equal(store.map.has('nen.mode'), false);
  } finally {
    holdEncrypt = false;
    while (encryptGates.length > 0) encryptGates.shift()?.();
    releaseVerify?.();
    encryptMock.mock.restore();
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.caches = prevCaches;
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

test('Pha 1.2: prefs mặc định fail-closed, AuthService cảnh báo bản mã hỏng, AuthGate canh class/<style> và flushPrefs trước pagehide, trust.js ghi lỗi và make-auth.mjs khớp tuyệt đối', async () => {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevMut = globalThis.MutationObserver;
  const prevTrusted = globalThis.trustedTypes;

  try {
    // 1. prefs mặc định fail-closed (vaultRequired = true) ngay khi nạp mới: không đọc/ghi bản rõ khi chưa unlock.
    const store = makeStorage({ 'nen.mode': '"photo"', 'nen.corrupt': 'v1:AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==' });
    globalThis.localStorage = /** @type {Storage} */ (/** @type {unknown} */ (store));
    const freshPrefs = await import('../web/js/io/prefs.js?failclosed=1');
    assert.equal(freshPrefs.get('mode', v => typeof v === 'string', 'live'), 'live', 'trước khi unlock phải từ chối đọc bản rõ');
    freshPrefs.set('mode', 'photo');
    assert.equal(store.map.get('nen.mode'), '"photo"', 'trước khi unlock phải từ chối ghi bản rõ mới');

    // 2. AuthService.signIn() gặp bản mã hỏng: giữ nguyên bản mã, ghi journal.js và trả warning minh bạch.
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({ addEventListener() {} }));
    globalThis.addEventListener = /** @type {typeof addEventListener} */ (() => {});
    const svc = new AuthService({
      verify: async () => ({
        ok: true,
        key: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
      }),
    });
    const signRes = await svc.signIn(DEMO_USER, DEMO_PASS);
    assert.equal(signRes.ok, true);
    assert.match(signRes.warning ?? '', /không giải mã được/i, 'phải phát cảnh báo minh bạch khi có tùy chọn không giải mã được');
    assert.equal(store.map.has('nen.corrupt'), true, 'AuthService không được xoá im lặng bản mã hỏng');
    assert.ok(notes().some(l => l.bad && l.text.includes('nen.corrupt')), 'bản mã hỏng phải được ghi nhận rõ trong journal.js');
    await svc.signOut();

    // 3. AuthGate.#bindDomGuard() giám sát cả thay đổi class và chèn thẻ <style>, đồng thời gọi flushPrefs trước pagehide/visibilitychange.
    /** @type {Array<(records: unknown[]) => void>} */
    const observers = [];
    /** @type {Array<{ target: unknown, opts: Record<string, unknown> }>} */
    const observed = [];
    globalThis.MutationObserver = /** @type {typeof MutationObserver} */ (/** @type {unknown} */ (class {
      constructor(cb) { observers.push(cb); }
      observe(target, opts) { observed.push({ target, opts }); }
      disconnect() {}
    }));
    /** @type {Record<string, Array<() => void>>} */
    const docEv = {};
    /** @type {Record<string, Array<() => void>>} */
    const winEv = {};
    const makeEl = (id, initClass = '') => {
      const el = {
        id,
        hidden: id === 'view-match',
        disabled: false,
        value: '',
        type: 'text',
        textContent: '',
        className: initClass,
        style: { setProperty() {}, removeProperty() {} },
        dataset: {},
        attrs: /** @type {Record<string, string>} */ ({}),
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        removeAttribute(k) { delete this.attrs[k]; },
        addEventListener() {},
        removeEventListener() {},
        replaceChildren() {},
        focus() {},
      };
      return el;
    };
    /** @type {Record<string, ReturnType<typeof makeEl>>} */
    const els = {
      'auth-gate': makeEl('auth-gate', 'auth-gate'),
      'view-match': makeEl('view-match', ''),
    };
    let removedStyles = 0;
    const injectedStyle = { tagName: 'STYLE', remove() { removedStyles++; } };
    const head = { children: [injectedStyle] };
    const docEl = { children: [], dataset: {} };
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      visibilityState: 'hidden',
      head,
      documentElement: docEl,
      getElementById: (/** @type {string} */ id) => (els[id] ??= makeEl(id)),
      querySelectorAll: () => [],
      addEventListener(type, fn) { (docEv[type] ??= []).push(fn); },
      removeEventListener() {},
    }));
    globalThis.addEventListener = /** @type {typeof addEventListener} */ ((type, fn) => {
      (winEv[type] ??= []).push(/** @type {() => void} */ (fn));
    });

    let flushCalls = 0;
    let signedIn = false;
    new AuthGate(/** @type {AuthServiceLike} */ ({
      get signedIn() { return signedIn; },
      username: null,
      idleMs: 1_800_000,
      remainingLockMs: () => 0,
      async signIn() { return { ok: true }; },
      async signOut() { signedIn = false; },
      async wipeAll() { signedIn = false; },
      async flushPrefs() { flushCalls++; },
      touch() {},
    }));

    assert.ok(observed.some(o => o.target === els['auth-gate'] && Array.isArray(o.opts.attributeFilter) && o.opts.attributeFilter.includes('class')), 'DOM guard phải theo dõi thuộc tính class trên #auth-gate');
    assert.ok(observed.some(o => o.target === head && o.opts.childList === true), 'DOM guard phải theo dõi chèn thẻ <style> trong document.head');

    // Giả lập kẻ lạ sửa class của #auth-gate để ẩn nó và chèn thẻ <style> vượt màn chắn.
    els['auth-gate'].className = 'auth-gate sr-only';
    for (const cb of observers) cb([{ type: 'childList', addedNodes: [injectedStyle] }]);
    assert.equal(els['auth-gate'].className, 'auth-gate', 'DOM guard phải khôi phục lại class ban đầu của #auth-gate');
    assert.equal(removedStyles, 1, 'DOM guard phải gỡ bỏ thẻ <style> bị chèn lúc đang khoá');

    // Khi đang đăng nhập và tab chuyển ẩn / pagehide -> phải gọi flushPrefs().
    signedIn = true;
    for (const fn of docEv['visibilitychange'] ?? []) fn();
    for (const fn of winEv['pagehide'] ?? []) fn();
    assert.equal(flushCalls, 2, 'visibilitychange và pagehide đều phải gọi flushPrefs() để không mất tùy chọn');

    // 4. io/trust.js không nuốt lỗi im lặng khi tạo Trusted Types policy thất bại.
    globalThis.trustedTypes = /** @type {typeof trustedTypes} */ (/** @type {unknown} */ ({
      createPolicy() { throw new TypeError('policy minhno1 đã tồn tại'); },
    }));
    const trustMod = await import('../web/js/io/trust.js?err-test=1');
    const trustErr = trustMod.getPolicyError();
    assert.ok(trustErr instanceof TypeError, 'getPolicyError() phải trả lỗi gốc thay vì nuốt im lặng');

    // 5. tools/make-auth.mjs tạo cặp AUTH_SALT_HEX / AUTH_VERIFIER_HEX khớp tuyệt đối web/js/core/auth.js.
    const generated = await generateAuthCredentials('chu-kho-2026', 'MatKhau$Rieng!2026', {
      saltHex: '00112233445566778899aabbccddeeff',
      iterations: 2000,
    });
    assert.deepEqual(validateAuthHexPair(generated.saltHex, generated.verifierHex), {
      saltHex: generated.saltHex,
      verifierHex: generated.verifierHex,
    });
    assert.equal(
      await deriveAuthVerifier('chu-kho-2026', 'MatKhau$Rieng!2026', generated.saltHex, 2000),
      generated.verifierHex,
    );
    const matched = await verifyAndUnlock('chu-kho-2026', 'MatKhau$Rieng!2026', {
      saltHex: generated.saltHex,
      verifierHex: generated.verifierHex,
      iterations: 2000,
    });
    assert.equal(matched.ok, true, 'cặp sinh từ tools/make-auth.mjs phải mở khoá khớp tuyệt đối verifyAndUnlock');
    const wrong = await verifyAndUnlock('chu-kho-2026', 'sai-mat-khau', {
      saltHex: generated.saltHex,
      verifierHex: generated.verifierHex,
      iterations: 2000,
    });
    assert.equal(wrong.ok, false);
    assert.throws(() => validateAuthHexPair('short', generated.verifierHex), RangeError);
    assert.throws(() => validateAuthHexPair(generated.saltHex, 'zzzz'), RangeError);
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    globalThis.addEventListener = prevAdd;
    globalThis.MutationObserver = prevMut;
    globalThis.trustedTypes = prevTrusted;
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



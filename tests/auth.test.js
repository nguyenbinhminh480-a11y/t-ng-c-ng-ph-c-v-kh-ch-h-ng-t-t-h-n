// Kiểm thử cổng đăng nhập bắt buộc, dẫn xuất khoá PBKDF2+HKDF, mã hoá AES-256-GCM dữ liệu người dùng và tự khoá phiên.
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

const ROOT = path.resolve(import.meta.dirname, '..');
const DEMO_USER = ['145462415', 'minh'].join('');
const DEMO_PASS = ['Minh', '1454', '!'].join('');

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

test('xác thực tài khoản bắt buộc đúng 145462415minh và mật khẩu, không lưu chuỗi gốc trong mã trang', async () => {
  const ok = await verifyAndUnlock(DEMO_USER, DEMO_PASS);
  assert.equal(ok.ok, true);
  assert.ok(ok.key);
  assert.equal(ok.key.extractable, false, 'khoá AES-256-GCM phiên không được phép xuất ra ngoài');
  assert.equal(ok.key.algorithm.name, 'AES-GCM');
  assert.equal(/** @type {AesKeyAlgorithm} */ (ok.key.algorithm).length, 256);

  for (const [u, p] of [
    ['145462415minh', 'minh1454!'],
    ['145462415minh', 'Minh1454'],
    ['145462415Minh', DEMO_PASS],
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
  assert.equal(normalizeUsername('  145462415minh  '), DEMO_USER);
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
    assert.equal(rawCipher?.includes('25'), false);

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

    // Nhập sai -> vẫn khoá và xoá ô mật khẩu
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = 'sai';
    els['auth-form'].onsubmit({ preventDefault() {} });
    await new Promise(ok => setImmediate(ok));
    assert.equal(els['view-match'].hidden, true);
    assert.equal(els['auth-pass'].value, '');
    assert.equal(els['auth-err'].hidden, false);

    // Nhập đúng -> mở khoá màn chính và hiện tên tài khoản
    const wait = gate.waitUnlock();
    els['auth-user'].value = DEMO_USER;
    els['auth-pass'].value = DEMO_PASS;
    els['auth-form'].onsubmit({ preventDefault() {} });
    await wait;
    assert.equal(unlockedCount, 1);
    assert.equal(els['view-match'].hidden, false);
    assert.equal(els['auth-gate'].hidden, true);
    assert.equal(els['sec-user'].textContent, DEMO_USER);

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

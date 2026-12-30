// Kiểm thử cổng đăng nhập AuthGate, tải trước một lần và khoá đồng bộ khoá phiên trong RAM.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as prefs from '../web/js/io/prefs.js';
import { AuthService } from '../web/js/service/auth.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { DEMO_USER, DEMO_PASS, makeStorage } from './helpers/auth-harness.js';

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

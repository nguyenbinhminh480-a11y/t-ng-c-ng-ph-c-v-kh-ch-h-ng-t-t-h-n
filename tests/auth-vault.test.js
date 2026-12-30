// Kiểm thử xác thực PBKDF2+HKDF, mật mã AES-256-GCM và chế độ fail-closed của prefs.
// @scar SCAR-AUTH-01 | Đau: .includes() trên Base64 AES-GCM đỏ ngẫu nhiên | Bẫy: kiểm chuỗi con bản mã
// @reflex Luôn kiểm giải mã vòng tròn và khác bản rõ, cấm .includes() trên ciphertext | Canh: tests/rules.test.js
// @scar SCAR-AUTH-05 | Đau: lộ tài khoản thật trong test công khai | Bẫy: hardcode bản thật
// @reflex Dùng bộ tài khoản/verifier giả lập trong web/js/core/auth.js | Canh: tests/auth-vault.test.js
// @scar SCAR-AUTH-06 | Đau: xoá/làm yếu assert bỏ lọt lỗ hổng khoá | Bẫy: nới điều kiện test
// @reflex Giữ nguyên toàn bộ assert PBKDF2, HKDF, lockout và fail-closed | Canh: tests/hooks.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { MAX_FAILS, normalizeUsername, packEnvelope, parseLockState, recordFailure, remainingLockMs, timingSafeEqual, unpackEnvelope, validatePassword } from '../web/js/core/auth.js';
import { decryptText, encryptText, verifyAndUnlock } from '../web/js/io/vault.js';
import * as prefs from '../web/js/io/prefs.js';
import { AuthService } from '../web/js/service/auth.js';
import { notes } from '../web/js/service/journal.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { deriveAuthVerifier, generateAuthCredentials, validateAuthHexPair } from '../tools/make-auth.mjs';
import { ROOT, DEMO_USER, DEMO_PASS, makeStorage } from './helpers/auth-harness.js';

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

test('Pha 1.2: prefs mặc định fail-closed, AuthService cảnh báo bản mã hỏng, AuthGate canh class/<style> và flushPrefs trước pagehide, trust.js ghi lỗi và make-auth.mjs khớp tuyệt đối', async () => {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const prevMut = globalThis.MutationObserver;
  const prevTrusted = globalThis.trustedTypes;
  const prevBc = globalThis.BroadcastChannel;

  try {
    globalThis.BroadcastChannel = undefined;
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
    svc.destroy();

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
    const gate = new AuthGate(/** @type {AuthServiceLike} */ ({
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

    try {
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
      gate.destroy();
    }
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
    globalThis.addEventListener = prevAdd;
    globalThis.MutationObserver = prevMut;
    globalThis.trustedTypes = prevTrusted;
    globalThis.BroadcastChannel = prevBc;
  }
});

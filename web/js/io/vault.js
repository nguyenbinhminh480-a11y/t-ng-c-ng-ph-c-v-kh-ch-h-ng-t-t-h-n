// Ranh giới mật mã và dọn dữ liệu cục bộ: PBKDF2-HMAC-SHA256 + HKDF-SHA256 + AES-256-GCM (Web Crypto API).
// Khoá AES-256-GCM không thể xuất (extractable: false) và chỉ tồn tại trong bộ nhớ phiên.
import {
  AUTH_ITERATIONS,
  AUTH_SALT_HEX,
  AUTH_VERIFIER_HEX,
  hexToBytes,
  packEnvelope,
  parseLockState,
  timingSafeEqual,
  unpackEnvelope,
} from '../core/auth.js';

const LOCK_KEY = 'nen._lock';
const PREF_PREFIX = 'nen.';
const IV_BYTES = 12;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Kiểm tra trình duyệt có đủ Web Crypto API trong ngữ cảnh an toàn (HTTPS / localhost). */
export const cryptoAvailable = () => Boolean(globalThis.crypto?.subtle && globalThis.crypto?.getRandomValues);

/** Xác thực tài khoản và mật khẩu bằng PBKDF2-HMAC-SHA256 + HKDF-SHA256, trả về khoá AES-256-GCM nếu khớp.
 * @param {string} username @param {string} password @param {{ iterations?: number, saltHex?: string, verifierHex?: string }} [opts]
 * @returns {Promise<{ ok: true, key: CryptoKey } | { ok: false, key: null }>} */
export async function verifyAndUnlock(username, password, opts = {}) {
  if (!cryptoAvailable()) {
    throw new Error('Trình duyệt cần kết nối an toàn HTTPS hoặc localhost để xác thực và mã hoá dữ liệu.');
  }
  const iterations = opts.iterations ?? AUTH_ITERATIONS;
  const saltHex = opts.saltHex ?? AUTH_SALT_HEX;
  const expected = hexToBytes(opts.verifierHex ?? AUTH_VERIFIER_HEX);
  if (!expected) throw new Error('Cấu hình xác thực tài khoản không hợp lệ.');

  const subtle = globalThis.crypto.subtle;
  const baseKey = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode(`minhno1:auth:v1:${saltHex}:${username}`);
  const master = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    baseKey,
    256,
  );
  const hkdf = await subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const verifyBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('minhno1:verify:v1'), info: enc.encode(saltHex) },
    hkdf,
    256,
  );
  if (!timingSafeEqual(new Uint8Array(verifyBits), expected)) {
    return { ok: false, key: null };
  }
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('minhno1:vault:v1'), info: enc.encode('minhno1:aes-256-gcm:v1') },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { ok: true, key };
}

/** Mã hoá văn bản bằng AES-256-GCM kèm IV ngẫu nhiên 96-bit và ngữ cảnh AAD gắn chặt tên khoá.
 * @param {CryptoKey} key @param {string} aad @param {string} plaintext @returns {Promise<string>} */
export async function encryptText(key, aad, plaintext) {
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    key,
    enc.encode(plaintext),
  );
  return packEnvelope(iv, new Uint8Array(cipher));
}

/** Giải mã và kiểm toàn vẹn bản mã AES-256-GCM; trả null nếu sai khoá, sai AAD hoặc bị sửa lén.
 * @param {CryptoKey} key @param {string} aad @param {string} raw @returns {Promise<string | null>} */
export async function decryptText(key, aad, raw) {
  const box = unpackEnvelope(raw);
  if (!box) return null;
  try {
    const plain = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: box.iv, additionalData: enc.encode(aad) },
      key,
      box.cipher,
    );
    return dec.decode(plain);
  } catch {
    return null;
  }
}

/** Đọc trạng thái chống dò mật khẩu từ localStorage.
 * @param {number} [now] @returns {AuthLockState} */
export function readLockState(now = Date.now()) {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    if (!raw) return { fails: 0, lockedUntil: 0 };
    return parseLockState(JSON.parse(raw), now);
  } catch {
    return { fails: 0, lockedUntil: 0 };
  }
}

/** Ghi trạng thái chống dò mật khẩu xuống localStorage.
 * @param {AuthLockState} state */
export function writeLockState(state) {
  try {
    if (state.fails <= 0 && state.lockedUntil <= 0) {
      localStorage.removeItem(LOCK_KEY);
      return;
    }
    localStorage.setItem(LOCK_KEY, JSON.stringify({ fails: state.fails, lockedUntil: state.lockedUntil }));
  } catch { /* chế độ riêng tư hoặc hết chỗ */ }
}

/** Xoá trạng thái chống dò sau khi đăng nhập thành công. */
export function clearLockState() {
  try {
    localStorage.removeItem(LOCK_KEY);
  } catch { /* chế độ riêng tư */ }
}

/** Xoá toàn bộ dữ liệu người dùng trên máy: tùy chọn đã mã hoá (localStorage), phần nến nối (IndexedDB) và kho khối nến (Cache Storage). */
export async function wipeLocalData() {
  try {
    /** @type {string[]} */
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREF_PREFIX) && k !== LOCK_KEY) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch { /* chế độ riêng tư */ }

  await Promise.allSettled([
    new Promise(resolve => {
      if (typeof indexedDB === 'undefined') {
        resolve(undefined);
        return;
      }
      const timer = setTimeout(() => resolve(undefined), 3000);
      try {
        const req = indexedDB.deleteDatabase('nen');
        req.onsuccess = req.onerror = req.onblocked = () => {
          clearTimeout(timer);
          resolve(undefined);
        };
      } catch {
        clearTimeout(timer);
        resolve(undefined);
      }
    }),
    typeof caches !== 'undefined' ? caches.delete('nen').catch(() => false) : Promise.resolve(false),
  ]);
}

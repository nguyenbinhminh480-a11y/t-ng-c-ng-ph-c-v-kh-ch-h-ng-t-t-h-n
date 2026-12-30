// Ranh giới mật mã (PBKDF2 + HKDF + AES-256-GCM, extractable: false) và dọn dữ liệu cục bộ.
import {
  AUTH_ITERATIONS, AUTH_SALT_HEX, AUTH_VERIFIER_HEX, IV_BYTES, LOCK_STORAGE_KEY,
  hexToBytes, packEnvelope, parseLockState, timingSafeEqual, unpackEnvelope,
} from '../core/auth.js';
import { UserError } from '../core/candles.js';
import { close as closeDb } from './db.js';

const PREF_PREFIX = 'nen.';
const enc = new TextEncoder();
const dec = new TextDecoder();

export const cryptoAvailable = () => Boolean(globalThis.crypto?.subtle && globalThis.crypto?.getRandomValues);

/** @param {string} username @param {string} password @param {{ iterations?: number, saltHex?: string, verifierHex?: string }} [opts]
 * @returns {Promise<{ ok: true, key: CryptoKey } | { ok: false, key: null }>} */
export async function verifyAndUnlock(username, password, opts = {}) {
  if (!cryptoAvailable()) {
    throw new UserError('Trình duyệt cần kết nối an toàn HTTPS hoặc localhost để xác thực và mã hoá dữ liệu.');
  }
  const iterations = opts.iterations ?? AUTH_ITERATIONS;
  const saltHex = (opts.saltHex ?? AUTH_SALT_HEX).trim().toLowerCase();
  const expected = hexToBytes(opts.verifierHex ?? AUTH_VERIFIER_HEX);
  if (!expected || !hexToBytes(saltHex)) throw new UserError('Cấu hình xác thực tài khoản không hợp lệ.');

  const subtle = globalThis.crypto.subtle;
  const passBytes = enc.encode(password);
  /** @type {Uint8Array<ArrayBuffer> | null} */ let masterBytes = null;
  /** @type {Uint8Array<ArrayBuffer> | null} */ let verifyBytes = null;
  try {
    const baseKey = await subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveBits']);
    passBytes.fill(0);
    const master = await subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`minhno1:auth:v1:${saltHex}:${username}`), iterations },
      baseKey, 256,
    );
    masterBytes = new Uint8Array(master);
    const hkdf = await subtle.importKey('raw', masterBytes, 'HKDF', false, ['deriveBits', 'deriveKey']);
    masterBytes.fill(0);
    verifyBytes = new Uint8Array(await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('minhno1:verify:v1'), info: enc.encode(saltHex) },
      hkdf, 256,
    ));
    if (!timingSafeEqual(verifyBytes, expected)) return { ok: false, key: null };
    const key = await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('minhno1:vault:v1'), info: enc.encode('minhno1:aes-256-gcm:v1') },
      hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
    return { ok: true, key };
  } finally {
    passBytes.fill(0);
    masterBytes?.fill(0);
    verifyBytes?.fill(0);
  }
}

/** @param {CryptoKey} key @param {string} aad @param {string} plaintext @returns {Promise<string>} */
export async function encryptText(key, aad, plaintext) {
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(plaintext),
  );
  return packEnvelope(iv, new Uint8Array(cipher));
}

/** @param {CryptoKey} key @param {string} aad @param {string} raw @returns {Promise<string | null>} */
export async function decryptText(key, aad, raw) {
  const box = unpackEnvelope(raw);
  if (!box) return null;
  try {
    const plain = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: box.iv, additionalData: enc.encode(aad) }, key, box.cipher,
    );
    return dec.decode(plain);
  } catch { return null; }
}

/** @param {number} [now] @returns {AuthLockState} */
export function readLockState(now = Date.now()) {
  try {
    const raw = localStorage.getItem(LOCK_STORAGE_KEY);
    return raw ? parseLockState(JSON.parse(raw), now) : { fails: 0, lockedUntil: 0 };
  } catch { return { fails: 0, lockedUntil: 0 }; }
}

/** @param {AuthLockState} state */
export function writeLockState(state) {
  try {
    if (state.fails <= 0 && state.lockedUntil <= 0) { localStorage.removeItem(LOCK_STORAGE_KEY); return; }
    localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify({ fails: state.fails, lockedUntil: state.lockedUntil }));
  } catch { /* bỏ qua chế độ riêng tư */ }
}

export function clearLockState() {
  try { localStorage.removeItem(LOCK_STORAGE_KEY); } catch { /* bỏ qua */ }
}

const OPFS_DIR = 'nen-blocks';

async function wipeOpfsBlocks() {
  try {
    const st = /** @type {{ getDirectory?: () => Promise<{ removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void> }> } | undefined} */ (globalThis.navigator?.storage);
    if (typeof st?.getDirectory !== 'function') return false;
    const root = await st.getDirectory();
    await root.removeEntry(OPFS_DIR, { recursive: true });
    return true;
  } catch {
    return false; // không hỗ trợ OPFS, chưa có thư mục hoặc trình duyệt chặn
  }
}

export async function wipeLocalData() {
  try {
    /** @type {string[]} */
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREF_PREFIX) && k !== LOCK_STORAGE_KEY) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch { /* bỏ qua */ }

  await closeDb();
  await Promise.allSettled([
    new Promise(resolve => {
      if (typeof indexedDB === 'undefined') { resolve(undefined); return; }
      const timer = setTimeout(() => resolve(undefined), 3000);
      try {
        const req = indexedDB.deleteDatabase('nen');
        req.onsuccess = req.onerror = () => { clearTimeout(timer); resolve(undefined); };
      } catch { clearTimeout(timer); resolve(undefined); }
    }),
    typeof caches !== 'undefined' ? caches.delete('nen').catch(() => false) : Promise.resolve(false),
    wipeOpfsBlocks(),
  ]);
}

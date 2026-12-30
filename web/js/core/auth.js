// Quy tắc xác thực và gói mã hoá thuần hàm.
// @scar SCAR-AUTH-02 | Đau: lộ tài khoản/mật khẩu thật trong mã nguồn | Bẫy: hardcode bản thật
// @reflex Giữ cặp giả lập ở đây, bơm bí mật qua biến môi trường lúc build | Canh: tests/auth-vault.test.js
// @scar SCAR-AUTH-03 | Đau: giảm vòng PBKDF2 hoặc bỏ HKDF làm yếu khoá | Bẫy: hạ iterations
// @reflex Giữ 600_000 vòng PBKDF2 + HKDF + so khớp hằng thời gian | Canh: tests/auth-vault.test.js
// @scar SCAR-AUTH-04 | Đau: sai phiên bản gói v1: làm kẹt giải mã | Bẫy: bỏ kiểm IV/tag 16B
// @reflex Kiểm chặt tiền tố v1:, IV 12B và thẻ AES-GCM >=16B | Canh: tests/auth-vault.test.js
export const AUTH_ITERATIONS = 600_000;
// Cặp giả lập cố định cho chạy cục bộ và kiểm thử; bản sản xuất được bơm từ biến môi trường qua tools/build-web.mjs.
export const AUTH_SALT_HEX = '7a3f9c2e1b84d056a2c7e419f08b35d2';
// Mã kiểm PBKDF2-HMAC-SHA256 + HKDF-SHA256; không chứa chuỗi đăng nhập dạng rõ.
export const AUTH_VERIFIER_HEX = '62266536b704c10341c3c2a7426802a2e06d67be6f670b3e92157ba980781f0b';
export const MAX_INPUT_LEN = 128;
export const MAX_FAILS = 5;
export const IDLE_LOCK_MS = 30 * 60_000;
export const VAULT_PREFIX = 'v1:';
export const LOCK_STORAGE_KEY = 'nen._lock';
export const IV_BYTES = 12;

const LOCKOUT_STEPS_MS = /** @type {const} */ ([30_000, 60_000, 120_000, 300_000, 900_000]);
const MAX_LOCKOUT_MS = 24 * 60 * 60_000;
const MIN_CIPHER_BYTES = 16; // thẻ AES-GCM 128-bit
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** @param {string} s */
function hasControlChar(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/** @param {unknown} raw @returns {string | null} */
export function normalizeUsername(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return !s || s.length > MAX_INPUT_LEN || hasControlChar(s) ? null : s;
}

/** @param {unknown} raw @returns {string | null} */
export function validatePassword(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_INPUT_LEN || raw.includes('\0')) return null;
  return raw;
}

/** @param {string} hex @returns {Uint8Array<ArrayBuffer> | null} */
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || !hex || (hex.length & 1) !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** So sánh hằng thời gian để tránh rò rỉ độ dài tiền tố khớp.
 * @param {Uint8Array} a @param {Uint8Array} b @returns {boolean} */
export function timingSafeEqual(a, b) {
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0 && a.length > 0;
}

/** @param {Uint8Array} bytes @returns {string} */
export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] ?? 0);
  return btoa(bin);
}

/** @param {string} str @returns {Uint8Array<ArrayBuffer> | null} */
export function base64ToBytes(str) {
  if (typeof str !== 'string' || !str || str.length % 4 !== 0 || !BASE64_RE.test(str)) return null;
  try {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

/** @param {Uint8Array} iv @param {Uint8Array} cipher @returns {string} */
export function packEnvelope(iv, cipher) {
  if (iv.length !== IV_BYTES || cipher.length < MIN_CIPHER_BYTES) {
    throw new RangeError('Gói mã hoá dữ liệu không đủ độ dài hợp lệ');
  }
  return `${VAULT_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(cipher)}`;
}

/** @param {unknown} raw @returns {{ iv: Uint8Array<ArrayBuffer>, cipher: Uint8Array<ArrayBuffer> } | null} */
export function unpackEnvelope(raw) {
  if (typeof raw !== 'string' || !raw.startsWith(VAULT_PREFIX)) return null;
  const body = raw.slice(VAULT_PREFIX.length);
  const dot = body.indexOf('.');
  if (dot <= 0 || dot !== body.lastIndexOf('.')) return null;
  const iv = base64ToBytes(body.slice(0, dot));
  const cipher = base64ToBytes(body.slice(dot + 1));
  return iv && cipher && iv.length === IV_BYTES && cipher.length >= MIN_CIPHER_BYTES ? { iv, cipher } : null;
}

/** @param {unknown} raw @param {number} now @returns {AuthLockState} */
export function parseLockState(raw, now) {
  if (typeof raw !== 'object' || raw === null) return { fails: 0, lockedUntil: 0 };
  const o = /** @type {{ fails?: unknown, lockedUntil?: unknown }} */ (raw);
  const fails = typeof o.fails === 'number' && Number.isSafeInteger(o.fails) && o.fails > 0 ? Math.min(o.fails, 100) : 0;
  const lockedUntil = typeof o.lockedUntil === 'number' && Number.isFinite(o.lockedUntil) && o.lockedUntil > now
    ? Math.min(o.lockedUntil, now + MAX_LOCKOUT_MS)
    : 0;
  return { fails, lockedUntil };
}

/** @param {AuthLockState} state @param {number} now @returns {AuthLockState} */
export function recordFailure(state, now) {
  const fails = Math.min(100, Math.max(0, state.fails) + 1);
  if (fails < MAX_FAILS) return { fails, lockedUntil: 0 };
  const step = Math.min(LOCKOUT_STEPS_MS.length - 1, fails - MAX_FAILS);
  return { fails, lockedUntil: now + (LOCKOUT_STEPS_MS[step] ?? 900_000) };
}

/** @param {AuthLockState} state @param {number} now @returns {number} */
export function remainingLockMs(state, now) {
  return state.lockedUntil > now ? state.lockedUntil - now : 0;
}

/** Hợp nhất đơn điệu để chặn xoá localStorage né khoá.
 * @param {AuthLockState} a @param {AuthLockState} b @param {number} now @returns {AuthLockState} */
export function mergeLockState(a, b, now) {
  const l = parseLockState(a, now);
  const r = parseLockState(b, now);
  return { fails: Math.max(l.fails, r.fails), lockedUntil: Math.max(l.lockedUntil, r.lockedUntil) };
}

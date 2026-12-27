// Quy tắc xác thực và định dạng gói mã hoá thuần hàm (không đụng tới DOM, bộ nhớ hay mạng).
export const AUTH_ITERATIONS = 600_000;
export const AUTH_SALT_HEX = '8c4e1a9b3f72d065e1a4c8902b7d53f6';
// Mã kiểm dẫn xuất PBKDF2-HMAC-SHA256 (600.000 vòng) + HKDF-SHA256; không lưu mật khẩu hay tên đăng nhập dạng rõ trong mã nguồn.
export const AUTH_VERIFIER_HEX = '2d9b898c0ea95e7bd877bfeb7086417fba4b44443a021295404b526fdc9367d3';
export const MAX_INPUT_LEN = 128;
export const MAX_FAILS = 5;
export const IDLE_LOCK_MS = 30 * 60_000;
export const VAULT_PREFIX = 'v1:';

const LOCKOUT_STEPS_MS = /** @type {const} */ ([30_000, 60_000, 120_000, 300_000, 900_000]);
const MAX_LOCKOUT_MS = 24 * 60 * 60_000;
const IV_BYTES = 12;
const MIN_CIPHER_BYTES = 16; // thẻ xác thực AES-GCM 128-bit tối thiểu 16 byte
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Kiểm tra xem chuỗi có ký tự điều khiển ASCII (0x00..0x1F hoặc 0x7F) hay không.
 * @param {string} s */
function hasControlChar(s) {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Chuẩn hoá và kiểm biên tên tài khoản. -> chuỗi hợp lệ hoặc null.
 * @param {unknown} raw @returns {string | null} */
export function normalizeUsername(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_INPUT_LEN || hasControlChar(trimmed)) return null;
  return trimmed;
}

/** Kiểm biên mật khẩu (giữ nguyên khoảng trắng có chủ đích, chỉ chặn rỗng, quá dài và ký tự NUL).
 * @param {unknown} raw @returns {string | null} */
export function validatePassword(raw) {
  if (typeof raw !== 'string') return null;
  if (!raw || raw.length > MAX_INPUT_LEN || raw.includes('\0')) return null;
  return raw;
}

/** Chuyển chuỗi hex chẵn sang Uint8Array; trả null nếu sai định dạng.
 * @param {string} hex @returns {Uint8Array<ArrayBuffer> | null} */
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || (hex.length & 1) !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

/** Chuyển mảng byte sang chuỗi hex thường.
 * @param {Uint8Array} bytes @returns {string} */
export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

/** So sánh hằng thời gian hai mảng byte nhằm tránh rò rỉ độ dài tiền tố khớp qua thời gian phản hồi.
 * @param {Uint8Array} a @param {Uint8Array} b @returns {boolean} */
export function timingSafeEqual(a, b) {
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0 && a.length > 0;
}

/** Mã hoá byte sang base64 thuần hàm.
 * @param {Uint8Array} bytes @returns {string} */
export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin);
}

/** Giải mã base64 về Uint8Array; trả null nếu chuỗi không hợp lệ.
 * @param {string} str @returns {Uint8Array<ArrayBuffer> | null} */
export function base64ToBytes(str) {
  if (typeof str !== 'string' || !str || str.length % 4 !== 0 || !BASE64_RE.test(str)) return null;
  try {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Đóng gói IV 96-bit và bản mã AES-256-GCM thành chuỗi lưu trữ có phiên bản.
 * @param {Uint8Array} iv @param {Uint8Array} cipher @returns {string} */
export function packEnvelope(iv, cipher) {
  if (iv.length !== IV_BYTES || cipher.length < MIN_CIPHER_BYTES) {
    throw new RangeError('Gói mã hoá dữ liệu không đủ độ dài hợp lệ');
  }
  return `${VAULT_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(cipher)}`;
}

/** Tách chuỗi lưu trữ thành IV và bản mã; trả null nếu bị sửa hỏng hoặc sai định dạng.
 * @param {unknown} raw @returns {{ iv: Uint8Array<ArrayBuffer>, cipher: Uint8Array<ArrayBuffer> } | null} */
export function unpackEnvelope(raw) {
  if (typeof raw !== 'string' || !raw.startsWith(VAULT_PREFIX)) return null;
  const body = raw.slice(VAULT_PREFIX.length);
  const dot = body.indexOf('.');
  if (dot <= 0 || dot !== body.lastIndexOf('.')) return null;
  const iv = base64ToBytes(body.slice(0, dot));
  const cipher = base64ToBytes(body.slice(dot + 1));
  if (!iv || !cipher || iv.length !== IV_BYTES || cipher.length < MIN_CIPHER_BYTES) return null;
  return { iv, cipher };
}

/** Đọc và chuẩn hoá trạng thái chống dò mật khẩu, chặn giá trị hỏng hoặc mốc thời gian bất thường.
 * @param {unknown} raw @param {number} now @returns {AuthLockState} */
export function parseLockState(raw, now) {
  if (typeof raw !== 'object' || raw === null) return { fails: 0, lockedUntil: 0 };
  const obj = /** @type {{ fails?: unknown, lockedUntil?: unknown }} */ (raw);
  const fails = typeof obj.fails === 'number' && Number.isSafeInteger(obj.fails) && obj.fails > 0
    ? Math.min(obj.fails, 100)
    : 0;
  const lockedUntil = typeof obj.lockedUntil === 'number' && Number.isFinite(obj.lockedUntil) && obj.lockedUntil > now
    ? Math.min(obj.lockedUntil, now + MAX_LOCKOUT_MS)
    : 0;
  return { fails, lockedUntil };
}

/** Ghi nhận một lần đăng nhập sai và áp thời gian khoá lũy thừa từ lần sai thứ MAX_FAILS.
 * @param {AuthLockState} state @param {number} now @returns {AuthLockState} */
export function recordFailure(state, now) {
  const fails = Math.min(100, Math.max(0, state.fails) + 1);
  if (fails < MAX_FAILS) return { fails, lockedUntil: 0 };
  const step = Math.min(LOCKOUT_STEPS_MS.length - 1, fails - MAX_FAILS);
  const wait = LOCKOUT_STEPS_MS[step] ?? 900_000;
  return { fails, lockedUntil: now + wait };
}

/** Thời gian còn phải chờ (ms) trước lần đăng nhập kế tiếp.
 * @param {AuthLockState} state @param {number} now @returns {number} */
export function remainingLockMs(state, now) {
  return state.lockedUntil > now ? state.lockedUntil - now : 0;
}

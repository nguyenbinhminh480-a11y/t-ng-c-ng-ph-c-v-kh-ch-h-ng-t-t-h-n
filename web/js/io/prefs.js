// Tùy chọn người dùng trong localStorage, mã hoá AES-256-GCM khi phiên đã mở khoá.
// @scar SCAR-PREFS-01 | Đau: rò khoá AES-GCM khi signIn chen lúc signOut | Bẫy: flush trước lock
// @reflex Khoá phiên đồng bộ bằng clearSession() trước khi xả ghi | Canh: tests/auth-gate.test.js
// @scar SCAR-PREFS-02 | Đau: khoá chưa mở vẫn ghi bản rõ ra localStorage | Bẫy: fallback plaintext
// @reflex Giữ fail-closed khi vaultRequired mà vaultKey==null | Canh: tests/auth-vault.test.js
// @scar SCAR-PREFS-03 | Đau: dữ liệu hỏng trong localStorage làm treo trang | Bẫy: bỏ kiểm kiểu
// @reflex Kiểm giá trị đọc và báo lỗi giải mã tường minh | Canh: tests/auth-vault.test.js
import { LOCK_STORAGE_KEY, VAULT_PREFIX } from '../core/auth.js';
import { decryptText, encryptText } from './vault.js';

const PREFIX = 'nen.';
/** @type {Map<string, string>} */ const last = new Map();
/** @type {Map<string, string>} */ const cache = new Map();
/** @type {Set<Promise<void>>} */ const pending = new Set();
/** @type {Map<string, number>} */ let seqs = new Map();
/** @type {CryptoKey | null} */ let vaultKey = null;
let sessionEpoch = 0;
let writeEpoch = 0;
let vaultRequired = true;

function clearSession() {
  ++sessionEpoch;
  vaultKey = null;
  cache.clear();
  last.clear();
  seqs = new Map();
}

/** @param {string} k @param {string} s @param {CryptoKey} key @param {number} atSession @param {number} atWrite @param {Map<string, number>} atSeqs */
function writeEncrypted(k, s, key, atSession, atWrite, atSeqs) {
  const full = `${PREFIX}${k}`;
  const seq = (atSeqs.get(k) ?? 0) + 1;
  atSeqs.set(k, seq);
  const job = (async () => {
    try {
      const boxed = await encryptText(key, full, s);
      if (atWrite !== writeEpoch || atSeqs.get(k) !== seq) return;
      localStorage.setItem(full, boxed);
    } catch {
      if (atSession === sessionEpoch && atSeqs.get(k) === seq) last.delete(k);
    }
  })();
  const tracked = job.finally(() => { pending.delete(tracked); });
  pending.add(tracked);
}

/** @param {CryptoKey} key @param {{ onCorrupt?: (key: string, storageKey: string) => void }} [opts]
 * @returns {Promise<{ corrupt: string[] }>} */
export async function unlock(key, opts = {}) {
  vaultRequired = true;
  clearSession();
  const atSession = sessionEpoch;
  while (pending.size > 0) {
    await Promise.all(pending);
    if (atSession !== sessionEpoch) return { corrupt: [] };
  }
  const atWrite = writeEpoch;
  const mySeqs = seqs;
  vaultKey = key;
  /** @type {Array<[string, string]>} */
  const entries = [];
  /** @type {string[]} */
  const corrupt = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full || !full.startsWith(PREFIX) || full === LOCK_STORAGE_KEY) continue;
      const raw = localStorage.getItem(full);
      if (raw !== null) entries.push([full.slice(PREFIX.length), raw]);
    }
  } catch { /* chế độ riêng tư */ }

  // Bỏ qua khoá đã sang kỷ nguyên khác hoặc đã có lượt ghi mới hơn trong lúc đang giải mã.
  /** @param {string} k */
  const stale = k => atSession !== sessionEpoch || mySeqs.has(k);

  await Promise.all(entries.map(async ([k, raw]) => {
    const full = `${PREFIX}${k}`;
    if (raw.startsWith(VAULT_PREFIX)) {
      const plain = await decryptText(key, full, raw);
      if (stale(k)) return;
      if (plain === null) {
        corrupt.push(k);
        opts.onCorrupt?.(k, full);
        return;
      }
      cache.set(k, plain);
      last.set(k, plain);
      return;
    }
    try {
      const normalized = JSON.stringify(/** @type {unknown} */ (JSON.parse(raw)));
      if (normalized === undefined || stale(k)) return;
      cache.set(k, normalized);
      last.set(k, normalized);
      writeEncrypted(k, normalized, key, atSession, atWrite, mySeqs);
    } catch {
      if (stale(k)) return;
      corrupt.push(k);
      opts.onCorrupt?.(k, full);
    }
  }));
  return { corrupt };
}

export async function flush() {
  while (pending.size > 0) await Promise.all(pending);
}

/** Khoá ngay khoá phiên và bộ đệm giải mã trong RAM, vẫn cho phép xả nốt các lượt ghi mã hoá đã khởi chạy. */
export async function seal() {
  vaultRequired = true;
  clearSession();
  while (pending.size > 0) await Promise.all(pending);
}

/** Khoá ngay khoá phiên trong RAM và huỷ bỏ mọi lượt ghi mã hoá đang bay (dùng khi xoá dữ liệu máy). */
export function lock() {
  vaultRequired = true;
  ++writeEpoch;
  clearSession();
}

export const isEncrypted = () => vaultKey !== null;

/** @template T @param {string} k @param {(v: unknown) => boolean} ok @param {T} d @returns {T} */
export const get = (k, ok, d) => {
  if (!vaultKey && vaultRequired) return d;
  try {
    const raw = vaultKey ? (cache.get(k) ?? null) : localStorage.getItem(`${PREFIX}${k}`);
    if (raw === null) return d;
    /** @type {unknown} */
    const v = JSON.parse(raw);
    return ok(v) ? /** @type {T} */ (v) : d;
  } catch { return d; }
};

/** @param {string} k @param {unknown} v */
export const set = (k, v) => {
  const s = JSON.stringify(v);
  if (s === undefined || last.get(k) === s) return;
  if (vaultKey) {
    cache.set(k, s);
    last.set(k, s);
    writeEncrypted(k, s, vaultKey, sessionEpoch, writeEpoch, seqs);
    return;
  }
  if (vaultRequired) return;
  try {
    const full = `${PREFIX}${k}`;
    if (localStorage.getItem(full)?.startsWith(VAULT_PREFIX)) return;
    localStorage.setItem(full, s);
    last.set(k, s);
  } catch { /* hết chỗ */ }
};

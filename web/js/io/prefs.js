// Lựa chọn của người dùng, giữ trong localStorage và được mã hoá AES-256-GCM khi phiên đã mở khoá.
// ok: kiểm giá trị đọc được, vì bản lưu có thể hỏng hoặc do một bản cũ của trang ghi.
import { LOCK_STORAGE_KEY, VAULT_PREFIX } from '../core/auth.js';
import { decryptText, encryptText } from './vault.js';

const PREFIX = 'nen.';

/** @type {Map<string, string>} */
const last = new Map(); // vừa ghi gì thì khỏi ghi lại: ghi localStorage là việc phải chờ, mà màn hình có thể vẽ lại mỗi nhịp
/** @type {Map<string, string>} */
const cache = new Map(); // bản giải mã chỉ nằm trong bộ nhớ khi phiên đang mở khoá
/** @type {Map<string, number>} */
const seqs = new Map();
/** @type {Set<Promise<void>>} */
const pending = new Set();
/** @type {CryptoKey | null} */
let vaultKey = null;
let epoch = 0;

/** @param {string} k @param {string} s @param {CryptoKey} key @param {number} atEpoch */
function writeEncrypted(k, s, key, atEpoch) {
  const full = `${PREFIX}${k}`;
  const seq = (seqs.get(k) ?? 0) + 1;
  seqs.set(k, seq);
  const job = (async () => {
    try {
      const boxed = await encryptText(key, full, s);
      if (atEpoch !== epoch || seqs.get(k) !== seq) return;
      localStorage.setItem(full, boxed);
    } catch {
      if (atEpoch === epoch && seqs.get(k) === seq) last.delete(k);
    }
  })();
  pending.add(job);
  void job.finally(() => {
    pending.delete(job);
  });
}

/** Mở khoá kho tùy chọn bằng khoá AES-256-GCM của phiên; tự động chuyển đổi bản cũ chưa mã hoá sang bản mã.
 * @param {CryptoKey} key */
export async function unlock(key) {
  const atEpoch = ++epoch;
  vaultKey = key;
  cache.clear();
  last.clear();
  seqs.clear();

  /** @type {Array<[string, string]>} */
  const entries = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full || !full.startsWith(PREFIX) || full === LOCK_STORAGE_KEY) continue;
      const raw = localStorage.getItem(full);
      if (raw !== null) entries.push([full.slice(PREFIX.length), raw]);
    }
  } catch { /* chế độ riêng tư */ }

  await Promise.all(entries.map(async ([k, raw]) => {
    const full = `${PREFIX}${k}`;
    if (raw.startsWith(VAULT_PREFIX)) {
      const plain = await decryptText(key, full, raw);
      if (atEpoch !== epoch) return;
      if (plain === null) {
        try {
          localStorage.removeItem(full);
        } catch { /* bỏ qua nếu không xoá được */ }
        return;
      }
      cache.set(k, plain);
      last.set(k, plain);
      return;
    }
    // Bản lưu cũ dạng văn bản rõ: xác thực JSON rồi mã hoá lại ngay để không còn dữ liệu rõ trên đĩa.
    try {
      const parsed = /** @type {unknown} */ (JSON.parse(raw));
      const normalized = JSON.stringify(parsed);
      if (normalized === undefined || atEpoch !== epoch) return;
      cache.set(k, normalized);
      last.set(k, normalized);
      writeEncrypted(k, normalized, key, atEpoch);
    } catch {
      try {
        localStorage.removeItem(full);
      } catch { /* bỏ qua nếu không xoá được */ }
    }
  }));
}

/** Đợi toàn bộ lượt ghi mã hoá đang chạy hoàn tất. */
export async function flush() {
  while (pending.size > 0) {
    await Promise.all(pending);
  }
}

/** Khoá kho tùy chọn và xoá sạch bản giải mã khỏi bộ nhớ phiên. */
export function lock() {
  ++epoch;
  vaultKey = null;
  cache.clear();
  last.clear();
  seqs.clear();
}

/** Kho tùy chọn đang ở chế độ mã hoá AES-256-GCM hay không. */
export const isEncrypted = () => vaultKey !== null;

/** @template T @param {string} k @param {(v: unknown) => boolean} ok @param {T} d @returns {T} */
export const get = (k, ok, d) => {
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
    writeEncrypted(k, s, vaultKey, epoch);
    return;
  }
  try {
    localStorage.setItem(`${PREFIX}${k}`, s);
    last.set(k, s);
  } catch { /* chế độ riêng tư, hoặc hết chỗ */ }
};

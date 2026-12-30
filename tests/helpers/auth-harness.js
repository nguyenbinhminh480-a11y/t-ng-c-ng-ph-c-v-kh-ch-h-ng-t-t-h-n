// Tiện ích dùng chung (cô lập trạng thái) cho bộ kiểm thử xác thực, kho mật mã và khoá phiên (tests/auth-*.test.js).
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const DEMO_USER = 'dev-local';
export const DEMO_PASS = 'DevLocal#2026!';

/** Tạo kho localStorage giả độc lập trong RAM cho từng bài kiểm.
 * @param {Record<string, string>} [initial] */
export function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    /** @param {number} i */
    key: i => [...map.keys()][i] ?? null,
    /** @param {string} k */
    getItem: k => map.get(k) ?? null,
    /** @param {string} k @param {unknown} v */
    setItem: (k, v) => { map.set(k, String(v)); },
    /** @param {string} k */
    removeItem: k => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

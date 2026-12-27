// Lựa chọn của người dùng, giữ trong localStorage. ok: kiểm giá trị đọc được, vì bản lưu có thể hỏng hoặc do một bản cũ của trang ghi.
/** @type {Map<string, string>} */
const last = new Map(); // vừa ghi gì thì khỏi ghi lại: ghi localStorage là việc phải chờ, mà màn hình có thể vẽ lại mỗi nhịp
/** @template T @param {string} k @param {(v: unknown) => boolean} ok @param {T} d @returns {T} */
export const get = (k, ok, d) => {
  try {
    const raw = localStorage.getItem(`nen.${k}`);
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
  try {
    localStorage.setItem(`nen.${k}`, s);
    last.set(k, s);
  } catch { /* chế độ riêng tư, hoặc hết chỗ */ }
};

// Lựa chọn của người dùng, giữ trong localStorage. ok: kiểm giá trị đọc được, vì bản lưu có thể hỏng hoặc do một bản cũ của trang ghi.
const last = new Map(); // vừa ghi gì thì khỏi ghi lại: ghi localStorage là việc phải chờ, mà màn hình có thể vẽ lại mỗi nhịp
export const get = (k, ok, d) => { try { const v = JSON.parse(localStorage.getItem(`nen.${k}`)); return ok(v) ? v : d; } catch { return d; } };
export const set = (k, v) => {
  const s = JSON.stringify(v);
  if (last.get(k) === s) return;
  last.set(k, s);
  try { localStorage.setItem(`nen.${k}`, s); } catch { /* chế độ riêng tư, hoặc hết chỗ */ }
};

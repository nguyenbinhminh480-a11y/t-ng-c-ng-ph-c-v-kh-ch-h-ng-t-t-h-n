// Lựa chọn của người dùng, giữ trong localStorage. ok: kiểm giá trị đọc được, vì bản lưu có thể hỏng hoặc do một bản cũ của trang ghi.
export const get = (k, ok, d) => { try { const v = JSON.parse(localStorage.getItem(`nen.${k}`)); return ok(v) ? v : d; } catch { return d; } };
export const set = (k, v) => { try { localStorage.setItem(`nen.${k}`, JSON.stringify(v)); } catch { /* chế độ riêng tư, hoặc hết chỗ */ } };

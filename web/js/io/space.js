// Chỗ chứa mà trình duyệt cho trang này. Trình duyệt cũ hoặc trang không chạy trên https thì không hỏi được.
const { storage } = globalThis.navigator ?? {};

// -> { used, room } tính bằng byte, hoặc null. Trình duyệt cố ý báo xấp xỉ, nên chỉ dùng để liệu trước, không thay cho việc xử lý lỗi hết chỗ.
export async function room() {
  try { const { usage, quota } = await storage.estimate(); return { used: usage, room: Math.max(0, quota - usage) }; } catch { return null; }
}
// Xin trình duyệt đừng tự xoá. -> true, false, hoặc null khi trình duyệt không có việc này.
export const persist = async () => { try { return await storage.persist(); } catch { return null; } };
export const persisted = async () => { try { return await storage.persisted(); } catch { return null; } };

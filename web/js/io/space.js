// Chỗ chứa mà trình duyệt cho trang này. Trình duyệt cũ hoặc trang không chạy trên https thì không hỏi được.
const storage = globalThis.navigator?.storage;

/** -> { used, room } tính bằng byte, hoặc null. Trình duyệt cố ý báo xấp xỉ, nên chỉ dùng để liệu trước, không thay cho việc xử lý lỗi hết chỗ.
 * @returns {Promise<{ used: number, room: number } | null>} */
export async function room() {
  try {
    if (!storage) return null;
    const { usage, quota } = await storage.estimate();
    if (usage === undefined || quota === undefined) return null;
    return { used: usage, room: Math.max(0, quota - usage) };
  } catch { return null; }
}
/** Xin trình duyệt đừng tự xoá. -> true, false, hoặc null khi trình duyệt không có việc này.
 * @returns {Promise<boolean | null>} */
export const persist = async () => { try { return storage?.persist ? await storage.persist() : null; } catch { return null; } };

// Trang đang giữ gì trên máy này, và đang chạy bằng gì. Dùng cho màn Trên máy, nên phải trả lời được cả khi kho nến không mở được.
import * as db from '../io/db.js';
import { persist, persisted, room } from '../io/space.js';
import { held, version } from '../io/edition.js';
import { skew } from '../io/binance.js';
import { able } from '../core/kernel.js';

const shelf = stores => stores && Object.values(stores)[0].shelf, none = () => null;

// null ở chỗ nào là trình duyệt không cho biết, hoặc không có thứ đó.
export async function look(stores, library) {
  const box = shelf(stores), [space, safe, samples, offline] = await Promise.all([room(), persisted(), library.list().then(l => l.length, none), held()]);
  return {
    held: box?.able ? box.used : null, // byte nến đã tải
    room: space?.room ?? null, safe, samples, // còn chỗ, trình duyệt đã hứa không tự xoá chưa, số mẫu đã lưu
    version, offline, built: stores && Object.values(stores)[0].built, clock: skew(), fast: able(),
  };
}
// Bỏ mọi nến trên máy, cả phần nối từ sàn. Mẫu đã lưu và lựa chọn của người dùng thì giữ.
export async function wipe(stores) { await shelf(stores)?.clear(); await db.clear('tail').catch(none); }
export { persist };

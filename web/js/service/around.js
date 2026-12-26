// Bối cảnh của một lượt tìm: tín hiệu của mẫu, và chỗ đứng của từng khối nến để worker đọc tín hiệu của những đoạn nằm trong đó.
import { nearby, place, read } from '../core/context.js';

// around: { store, tf, first, px } dãy nến đã đóng mà mẫu nằm ở cuối, bắt đầu từ nến thứ first của khung tf. list, before: như của search().
// -> { facts: tín hiệu của mẫu, stand(store, tf, first, n): chỗ đứng của n nến từ nến first, đưa cho place() ở worker }
export async function survey({ store, tf, first, px }, list, before = Infinity, signal) {
  // Nến cuối cùng phải đọc tín hiệu ở mỗi đồng mở lúc nào. Thiếu phiên 8 giờ của một đồng thì cả lượt không xét đỉnh đáy phiên trước và hôm trước:
  // đồng có đồng không thì đồng thiếu bị coi là lệch, và thứ hạng thành sai.
  const n = px.length / 4, until = new Map([[store, store.timeOf(tf, first + n - 1)]]);
  for (const x of list) until.set(x.store, Math.max(until.get(x.store) ?? -Infinity, Math.min(before - 1, x.store.timeOf(x.tf, x.store.size(x.tf) - 1))));
  const eights = new Map(await Promise.all([...until].map(async ([s, ms]) => [s, await s.sessions(ms, signal)]))), whole = [...eights.values()].every(Boolean);
  const stand = (s, k, from, size) => ({ tf: k, start: s.tf[k].start, step: s.tf[k].step, first: from, eight: whole ? nearby(eights.get(s), s.timeOf(k, from), s.timeOf(k, from + size)) : null });
  return { facts: read(px, n - 1, place(stand(store, tf, first, n))), stand };
}

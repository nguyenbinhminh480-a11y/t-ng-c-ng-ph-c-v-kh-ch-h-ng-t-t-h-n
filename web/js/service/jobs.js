// Hai việc nặng của trang: quét một khối nến và đọc nến từ ảnh. Worker làm; không có worker thì trang tự làm bằng đúng mã này.
import { block as load } from '../io/blocks.js';
import { join } from '../core/candles.js';
import { prepare, scan, rises } from '../core/match.js';
import { readChart } from '../core/reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
async function scanBlock({ url, unit, hash, n, tail, sample, starts, keep, floor, aheads }) {
  let block = await load({ url, unit, hash, n });
  const { kept } = block;
  if (tail) block = join(block, tail);
  const closed = { px: block.px, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  const edges = [], hits = scan(prepare(sample), block, starts ?? block.n, keep, floor, edges);
  return { kept, hits: [...hits, ...edges], rise: aheads.map(k => rises(closed, starts ?? block.n, k)) };
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);

// Hai việc nặng của trang: quét một khối nến và đọc nến từ ảnh. Worker làm; không có worker thì trang tự làm bằng đúng mã này.
import { fetched } from '../io/blocks.js';
import { join } from '../core/candles.js';
import { unpack } from '../core/codec.js';
import { fold, weave } from '../core/frame.js';
import { kernel } from '../core/kernel.js';
import { prepare, scan, rises } from '../core/match.js';
import { readChart } from '../core/reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
// Khối có tệp thì tải, rồi gộp luôn thành các khung lớn trong into. Khối của khung gộp thì ghép từ parts, những phần đã gộp như thế.
async function scanBlock({ url, hash, first, n, parts, seam, grid, into = [], tail, sample, starts, keep, floor, aheads }) {
  const times = [performance.now()], lap = () => times.push(performance.now());
  const [fast, got] = await Promise.all([kernel(), parts ? null : fetched({ url, hash, n })]);
  lap();
  // Từ đây là một mạch, không chờ gì nữa: worker nhận sẵn hai việc, mà bộ nhớ của nhân chỉ giữ được một khối.
  let block = parts ? weave(parts, first, n, seam) : fast ? fast.unpack(got.file) : unpack(got.file);
  lap();
  const folds = {};
  for (const c of into) folds[c.tf] = c.of in folds ? fold(folds[c.of], into.find(x => x.tf === c.of), c) : fold({ first, ...block }, grid, c);
  lap();
  block = fast ? fast.hold(block, tail) : tail ? join(block, tail) : block;
  const closed = { ...block, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  const edges = [], hits = scan(prepare(sample), block, starts ?? block.n, keep, floor, edges);
  const rise = aheads.map(k => rises(closed, starts ?? block.n, k));
  lap();
  return { kept: got?.kept, folds, hits: [...hits, ...edges], rise, fast: !!fast, spent: times.slice(1).map((t, k) => t - times[k]) };
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);
// Bộ nhớ trong kết quả mà bên nhận được lấy luôn, khỏi chép.
export const gifts = ({ folds = {} }) => Object.values(folds).flatMap(p => [p.px.buffer, p.idle.buffer]);

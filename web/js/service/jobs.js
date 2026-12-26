// Hai việc nặng của trang: quét một khối nến và đọc nến từ ảnh. Worker làm; không có worker thì trang tự làm bằng đúng mã này.
import { fetched } from '../io/blocks.js';
import { join } from '../core/candles.js';
import { unpack } from '../core/codec.js';
import { fold, weave } from '../core/frame.js';
import { kernel } from '../core/kernel.js';
import { scan, rises, LEFT, RIGHT } from '../core/match.js';
import { prepare } from '../core/score.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
// Khối có tệp thì tải, rồi gộp luôn thành các khung lớn trong into. Khối của khung gộp thì ghép từ parts, những phần đã gộp như thế.
// raw: nến đã có sẵn, là đoạn vắt qua chỗ nối hai khối.
// Chấm những đoạn bắt đầu trong [begin, scanStarts); starts: số đoạn thuộc về riêng khối này, để đếm mốc tăng giảm mà không đếm hai lần.
async function scanBlock({ url, hash, first, n, parts, raw, seam, grid, into = [], tail, sample, meta, begin = 0, starts, scanStarts, keep, floor, aheads }) {
  const times = [performance.now()], lap = () => times.push(performance.now());
  const [fast, got] = await Promise.all([kernel(), url ? fetched({ url, hash, n }) : null]);
  lap();
  // Từ đây là một mạch, không chờ gì nữa: worker nhận sẵn hai việc, mà bộ nhớ của nhân chỉ giữ được một khối.
  const q = prepare(sample, meta);
  let block = raw ?? (parts ? weave(parts, first, n, seam) : fast ? fast.unpack(got.file) : unpack(got.file));
  lap();
  const folds = {};
  for (const c of into) folds[c.tf] = c.of in folds ? fold(folds[c.of], into.find(x => x.tf === c.of), c) : fold({ first, ...block }, grid, c);
  lap();
  block = fast?.fits(q.n) ? fast.hold(block, tail) : tail ? join(block, tail) : block;
  const closed = { ...block, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  const open = raw ? LEFT | RIGHT : (first > 0 ? LEFT : 0) | (starts == null ? 0 : RIGHT); // khối cuối của dãy thì không có starts
  const edges = [], hits = scan(q, block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin, open);
  const rise = aheads.map(k => rises(closed, starts ?? block.n, k));
  lap();
  return { kept: got?.kept, folds, hits: [...hits, ...edges], rise, fast: !!fast?.fits(q.n), spent: times.slice(1).map((t, k) => t - times[k]) };
}

// Bộ đọc ảnh chỉ tải khi có ảnh cần đọc: đa số lần mở trang chỉ xem nến trực tiếp.
async function read(args) { const { readChart } = await import('../core/reader.js'); return readChart(...args); }
export const run = ({ op, args }) => op === 'read' ? read(args) : scanBlock(args[0]);
// Bộ nhớ trong kết quả mà bên nhận được lấy luôn, khỏi chép.
export const gifts = ({ folds = {} }) => Object.values(folds).flatMap(p => [p.px.buffer, p.idle.buffer]);

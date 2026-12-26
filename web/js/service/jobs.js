// Ba việc nặng của trang: quét một khối nến, mở khối lấy vài đoạn ra xem, và đọc nến từ ảnh. Worker làm; không có worker thì trang tự làm bằng đúng mã này.
import { cut, fetched } from '../io/blocks.js';
import { join } from '../core/candles.js';
import { unpack } from '../core/codec.js';
import { differ, place } from '../core/context.js';
import { fold, weave } from '../core/frame.js';
import { kernel } from '../core/kernel.js';
import { scan, rises, LEFT, RIGHT } from '../core/match.js';
import { prepare } from '../core/score.js';

/** @type {{ sample: PriceSeries, rest: string, q: PreparedQuery } | undefined} */
let last;
/** Mẫu đã chuẩn bị để so. Cả lượt tìm chỉ có một mẫu mà khối nào cũng gửi kèm một bản: đúng mẫu vừa làm thì dùng lại, vì phổ Fourier của nó được nhớ theo chính đối tượng này.
 * @param {PriceSeries} sample @param {ContextMeta | null} meta @param {ContextFacts | null} facts */
function ready(sample, meta, facts) {
  const rest = JSON.stringify([meta, facts]), was = last?.sample;
  if (!last || !was || last.rest !== rest || was.length !== sample.length || !was.every((v, k) => v === sample[k])) last = { sample, rest, q: prepare(sample, meta, facts) };
  return last.q;
}

const NEAR = 600; // đoạn giống kèm phần xem tiếp dài hơn số này thì không gửi sẵn: mỗi khối trả về tới 40 đoạn mà trang chỉ giữ 20

/** Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
 * Khối có tệp thì tải, rồi gộp luôn thành các khung lớn trong into. Khối của khung gộp thì ghép từ parts, những phần đã gộp như thế.
 * raw: nến đã có sẵn, là đoạn vắt qua chỗ nối hai khối.
 * Chấm những đoạn bắt đầu trong [begin, scanStarts); starts: số đoạn thuộc về riêng khối này, để đếm mốc tăng giảm mà không đếm hai lần.
 * ahead: có thì mỗi đoạn giống kèm sẵn near, tức nến của nó và tối đa ahead nến đã đóng sau nó, để trang khỏi mở lại khối chỉ để vẽ.
 * facts, stand: tín hiệu bối cảnh của mẫu và chỗ đứng của khối này (service/around.js); có thì mỗi đoạn kèm miss, tên những tín hiệu bị lệch.
 * open: bên nào của khối còn khối khác. Đoạn nằm sát bên đó thì gửi về hết, để trang xét chung với đoạn của khối kia.
 * cuts: những quãng nến [a, z) của khối cần gửi về, để trang ghép chỗ nối hai khối.
 * @param {ScanTaskInput} spec @returns {Promise<ScanBlockResult>} */
async function scanBlock({ url, hash, first = 0, n = 0, parts, raw, seam, grid, into = [], tail, sample, meta, facts, stand, begin = 0, starts, scanStarts, open = LEFT | RIGHT, cuts = [], keep, floor, aheads, ahead }) {
  const times = [performance.now()], lap = () => times.push(performance.now());
  const [fast, got] = await Promise.all([kernel(), url && hash ? fetched({ url, hash, n }) : null]);
  lap();
  // Từ đây là một mạch, không chờ gì nữa: worker nhận sẵn hai việc, mà bộ nhớ của nhân chỉ giữ được một khối.
  const q = ready(sample, meta ?? null, facts ?? null);
  /** @type {CandleBlock} */
  let block;
  if (raw) block = raw;
  else if (parts) block = weave(parts, first, n, seam ?? null);
  else if (got) block = fast ? fast.unpack(got.file) : unpack(got.file);
  else throw new Error('Thiếu dữ liệu khối nến để quét');
  lap();
  /** @type {Record<string, FoldRun>} */
  const folds = {};
  for (const c of into) {
    const parent = folds[c.of], parentSpec = into.find(x => x.tf === c.of);
    if (parent && parentSpec) folds[c.tf] = fold(parent, parentSpec, c);
    else if (grid) folds[c.tf] = fold({ first, ...block }, grid, c);
  }
  lap();
  const baseBlock = fast?.fits(q.n) ? fast.hold(block, tail ?? null) : tail ? join(block, tail) : block;
  block = { ...baseBlock, where: stand ? place(stand) : undefined };
  const closed = { ...block, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  /** @type {ScanHit[]} */
  const edges = [];
  const hits = scan(q, block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin, open);
  const rise = aheads.map(k => rises(closed, starts ?? block.n, k));
  /** @param {ScanHit} h @returns {ScanHit} */
  const near = h => ahead == null || ahead + q.n > NEAR ? h : { ...h, near: block.px.slice(4 * h.i, 4 * (h.i + q.n + Math.max(0, Math.min(ahead, closed.n - h.i - q.n)))) };
  /** @param {ScanHit} h @returns {ScanHit} */
  const told = h => q.aim && block.where ? { ...h, miss: differ(q.aim, block.px, h.i + q.n - 1, block.where) } : h;
  lap();
  return { kept: got?.kept, folds, cuts: cuts.map(([a, z]) => ({ px: block.px.slice(4 * a, 4 * z), idle: block.idle.slice(a, z) })), hits: [...hits, ...edges].map(h => told(near(h))), rise, fast: !!fast?.fits(q.n), spent: times.slice(1).map((t, k) => t - /** @type {number} */ (times[k])) };
}

/** @param {[BlockPart, BlockCutSpan[]]} args */
async function look([part, spans]) { const fast = await kernel(); return cut(part, spans, fast ? file => fast.unpack(file) : undefined); }

/** Bộ đọc ảnh chỉ tải khi có ảnh cần đọc: đa số lần mở trang chỉ xem nến trực tiếp.
 * @param {[ImagePixels, CropRect | null | undefined, ColorPair | null | undefined]} args */
async function read(args) { const { readChart } = await import('../core/reader.js'); return readChart(args[0], args[1], args[2]); }
/** @param {WorkerRequest} req @returns {Promise<unknown>} */
export const run = ({ op, args }) => op === 'read'
  ? read(/** @type {[ImagePixels, CropRect | null | undefined, ColorPair | null | undefined]} */ (args))
  : op === 'cut'
    ? look(/** @type {[BlockPart, BlockCutSpan[]]} */ (args))
    : scanBlock(/** @type {ScanTaskInput} */ (args[0]));
/** Bộ nhớ trong kết quả mà bên nhận được lấy luôn, khỏi chép.
 * @param {{ folds?: Record<string, FoldRun>, runs?: FoldRun[], cuts?: CandleTail[], hits?: ScanHit[] }} res @returns {Transferable[]} */
export const gifts = ({ folds = {}, runs = [], cuts = [], hits = [] }) => /** @type {Transferable[]} */ ([
  ...[...Object.values(folds), ...runs, ...cuts].flatMap(p => [p.px.buffer, p.idle.buffer]),
  ...hits.flatMap(h => h.near ? [h.near.buffer] : []),
]);

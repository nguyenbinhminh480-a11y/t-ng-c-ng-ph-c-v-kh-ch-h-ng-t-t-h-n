// Ba tác vụ nặng của trang: quét khối nến, cắt đoạn nến từ khối và đọc nến từ ảnh (chạy ở worker hoặc dự phòng).
import { cut, fetched } from '../io/blocks.js';
import { OHLC, join } from '../core/candles.js';
import { unpack } from '../core/codec.js';
import { differ, place } from '../core/context.js';
import { fold, weave } from '../core/frame.js';
import { kernel } from '../core/kernel.js';
import { LEFT, RIGHT, rises, scan } from '../core/match.js';
import { prepare } from '../core/score.js';

const MAX_INLINE_NEAR_BARS = 600; // đoạn kèm phần xem tiếp dài hơn ngưỡng này không gửi sẵn từ worker

/** @type {{ sample: PriceSeries, rest: string, query: PreparedQuery } | undefined} */
let last;
/** Mẫu đã chuẩn bị để so. Cả lượt tìm chỉ có một mẫu mà khối nào cũng gửi kèm một bản: đúng mẫu vừa làm thì dùng lại, vì phổ Fourier của nó được nhớ theo chính đối tượng này.
 * @param {PriceSeries} sample @param {ContextMeta | null} meta @param {ContextFacts | null} facts */
function ready(sample, meta, facts) {
  const rest = JSON.stringify([meta, facts]);
  const was = last?.sample;
  if (!last || !was || last.rest !== rest || was.length !== sample.length || !was.every((v, k) => v === sample[k])) {
    last = { sample, rest, query: prepare(sample, meta, facts) };
  }
  return last.query;
}

/** Gộp chuỗi nến khối gốc thành các khung lớn khai báo trong into.
 * @param {CandleBlock} block @param {number} first @param {FrameGrid | undefined} grid @param {readonly FoldTarget[]} into */
function buildFolds(block, first, grid, into) {
  /** @type {Record<string, FoldRun>} */
  const folds = {};
  for (const target of into) {
    const parent = folds[target.of];
    const parentSpec = into.find(item => item.tf === target.of);
    if (parent && parentSpec) {
      folds[target.tf] = fold(parent, parentSpec, target);
    } else if (grid) {
      folds[target.tf] = fold({ first, ...block }, grid, target);
    }
  }
  return folds;
}

/** Quét một khối nến (tải mới, ghép từ parts hoặc nhận sẵn raw) kèm gộp khung lớn và đếm mốc đối chứng.
 * open: bên nào của khối còn khối khác. Đoạn nằm sát bên đó thì gửi về hết, để trang xét chung với đoạn của khối kia.
 * cuts: những quãng nến [a, z) của khối cần gửi về, để trang ghép chỗ nối hai khối.
 * @param {ScanTaskInput} spec @returns {Promise<ScanBlockResult>} */
async function scanBlock(spec) {
  const {
    url, hash, first = 0, n = 0, parts, raw, seam, grid, into = [], tail,
    sample, meta, facts, stand, begin = 0, starts, scanStarts, open = LEFT | RIGHT, cuts = [], keep, floor, aheads, ahead,
  } = spec;

  const marks = [performance.now()];
  const lap = () => marks.push(performance.now());
  const [fast, fetchedBlock] = await Promise.all([
    kernel(),
    url && hash ? fetched({ url, hash, n }) : null,
  ]);
  lap();

  // Từ điểm này chạy liền mạch không await để bộ nhớ dùng chung của nhân WASM không bị khối khác ghi đè.
  const query = ready(sample, meta ?? null, facts ?? null);
  /** @type {CandleBlock} */
  let block;
  if (raw) block = raw;
  else if (parts) block = weave(parts, first, n, seam ?? null);
  else if (fetchedBlock) block = fast ? fast.unpack(fetchedBlock.file) : unpack(fetchedBlock.file);
  else throw new Error('Thiếu dữ liệu khối nến để quét');
  lap();

  const folds = buildFolds(block, first, grid, into);
  lap();

  const withTail = fast?.fits(query.n)
    ? fast.hold(block, tail ?? null)
    : tail ? join(block, tail) : block;
  block = { ...withTail, where: stand ? place(stand) : undefined };

  const closedBlock = { ...block, n: block.n - (tail?.form ? 1 : 0) };
  /** @type {ScanHit[]} */
  const edges = [];
  const hits = scan(query, block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin, open);
  const rise = aheads.map(bars => rises(closedBlock, starts ?? block.n, bars));

  const includeNear = ahead != null && ahead + query.n <= MAX_INLINE_NEAR_BARS;
  /** @param {ScanHit} hit @returns {ScanHit} */
  const enrichHit = hit => {
    /** @type {ScanHit} */
    let out = hit;
    if (includeNear) {
      const availAfter = Math.max(0, Math.min(/** @type {number} */ (ahead), closedBlock.n - hit.i - query.n));
      out = { ...out, near: block.px.slice(OHLC.STRIDE * hit.i, OHLC.STRIDE * (hit.i + query.n + availAfter)) };
    }
    if (query.aim && block.where) {
      out = { ...out, miss: differ(query.aim, block.px, hit.i + query.n - 1, block.where) };
    }
    return out;
  };
  lap();

  return {
    kept: fetchedBlock?.kept,
    folds,
    cuts: cuts.map(([a, z]) => ({ px: block.px.slice(OHLC.STRIDE * a, OHLC.STRIDE * z), idle: block.idle.slice(a, z) })),
    hits: [...hits, ...edges].map(enrichHit),
    rise,
    fast: !!fast?.fits(query.n),
    spent: marks.slice(1).map((t, idx) => t - /** @type {number} */ (marks[idx])),
  };
}

/** @param {[BlockPart, BlockCutSpan[]]} args */
async function cutBlock([part, spans]) {
  const fast = await kernel();
  return cut(part, spans, fast ? file => fast.unpack(file) : undefined);
}

/** Bộ đọc ảnh chỉ tải lười khi người dùng mở chế độ ảnh.
 * @param {[ImagePixels, CropRect | null | undefined, ColorPair | null | undefined]} args */
async function readPhoto([img, crop, colors]) {
  const { readChart } = await import('../core/reader.js');
  return readChart(img, crop, colors);
}

/** @param {WorkerRequest} req @returns {Promise<unknown>} */
export function run({ op, args }) {
  if (op === 'read') {
    return readPhoto(/** @type {[ImagePixels, CropRect | null | undefined, ColorPair | null | undefined]} */ (args));
  }
  if (op === 'cut') {
    return cutBlock(/** @type {[BlockPart, BlockCutSpan[]]} */ (args));
  }
  return scanBlock(/** @type {ScanTaskInput} */ (args[0]));
}

/** Danh sách ArrayBuffer chuyển quyền sở hữu zero-copy từ worker về luồng chính.
 * @param {{ folds?: Record<string, FoldRun>, runs?: FoldRun[], cuts?: CandleTail[], hits?: ScanHit[] }} res @returns {Transferable[]} */
export const gifts = ({ folds = {}, runs = [], cuts = [], hits = [] }) => /** @type {Transferable[]} */ ([
  ...[...Object.values(folds), ...runs, ...cuts].flatMap(part => [part.px.buffer, part.idle.buffer]),
  ...hits.flatMap(hit => (hit.near ? [hit.near.buffer] : [])),
]);

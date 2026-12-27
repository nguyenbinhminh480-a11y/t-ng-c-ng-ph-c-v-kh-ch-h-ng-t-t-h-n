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
 * @param {ScanTaskInput} spec @returns {Promise<ScanBlockResult>} */
async function scanBlock(spec) {
  const {
    url, hash, first = 0, n = 0, parts, raw, seam, grid, into = [], tail,
    sample, meta, facts, stand, begin = 0, starts, scanStarts, open, keep, floor, aheads, ahead,
  } = spec;

  const marks = [performance.now()];
  const lap = () => marks.push(performance.now());
  const [fast, fetchedBlock] = await Promise.all([
    kernel(),
    url && hash ? fetched({ url, hash, n }) : null,
  ]);
  lap();

  // Từ điểm này chạy liền mạch không await để bộ nhớ dùng chung của nhân WASM không bị khối khác ghi đè.
  const query = prepare(sample, meta ?? null, facts ?? null);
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
  const openEdges = open ?? (raw ? LEFT | RIGHT : (first > 0 ? LEFT : 0) | (starts == null ? 0 : RIGHT));
  /** @type {ScanHit[]} */
  const edges = [];
  const hits = scan(query, block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin, openEdges);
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
 * @param {{ folds?: Record<string, FoldRun>, runs?: FoldRun[], hits?: ScanHit[] }} res @returns {Transferable[]} */
export const gifts = ({ folds = {}, runs = [], hits = [] }) => /** @type {Transferable[]} */ ([
  ...[...Object.values(folds), ...runs].flatMap(part => [part.px.buffer, part.idle.buffer]),
  ...hits.flatMap(hit => (hit.near ? [hit.near.buffer] : [])),
]);

// Tác vụ nặng của worker: quét khối, cắt khối và đọc ảnh.
import { cut, fetched } from '../io/blocks.js';
import { OHLC, join } from '../core/candles.js';
import { unpack } from '../core/codec.js';
import { place } from '../core/context.js';
import { fold, weave } from '../core/frame.js';
import { kernel } from '../core/kernel.js';
import { LEFT, RIGHT, clearScratchCaches, rises } from '../core/match.js';

const MAX_INLINE_NEAR_BARS = 600;

/** @param {ContextMeta | null} a @param {ContextMeta | null} b */
function sameMeta(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.amp === b.amp && a.rel === b.rel;
}

/** @param {SignalValue | null | undefined} a @param {SignalValue | null | undefined} b */
function sameSignal(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const recA = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (a));
  const recB = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (b));
  const keysA = Object.keys(recA);
  if (keysA.length !== Object.keys(recB).length) return false;
  for (const k of keysA) if (recA[k] !== recB[k]) return false;
  return true;
}

/** @param {ContextFacts | null} a @param {ContextFacts | null} b */
function sameFacts(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (const k of keysA) if (!sameSignal(a[k], b[k])) return false;
  return true;
}

/** @type {{ engineId: string, sample: PriceSeries, meta: ContextMeta | null, facts: ContextFacts | null, query: PreparedQuery } | undefined} */
let last;

/** Xoá bộ nhớ đệm truy vấn gần nhất và các bộ đệm nháp FFT/rooms khi worker nhàn rỗi. */
export function clearJobCache() {
  last = undefined;
  clearScratchCaches();
}

/** @param {AnalysisEngineSpec} engine @param {PriceSeries} sample @param {ContextMeta | null} meta @param {ContextFacts | null} facts */
function ready(engine, sample, meta, facts) {
  const was = last?.sample;
  const sameSample = was === sample || (Boolean(was) && was?.length === sample.length && was.every((v, k) => v === sample[k]));
  if (!last || last.engineId !== engine.id || !sameSample || !sameMeta(last.meta, meta) || !sameFacts(last.facts, facts)) {
    last = { engineId: engine.id, sample, meta, facts, query: engine.prepare(sample, meta, facts) };
  }
  return last.query;
}

/** @param {CandleBlock} block @param {number} first @param {FrameGrid | undefined} grid @param {readonly FoldTarget[]} into */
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

/** @param {ScanTaskInput} spec @returns {Promise<ScanBlockResult>} */
async function scanBlock(spec) {
  const {
    url, hash, first = 0, n = 0, parts, raw, seam, grid, into = [], tail, feedOnly = false,
    sample, meta, facts, stand, begin = 0, starts, scanStarts, open = LEFT | RIGHT, cuts = [], keep, floor, aheads, ahead, engineId,
  } = spec;

  const { resolveEngine } = await import('../core/engine.js');
  const engine = resolveEngine(engineId);
  const marks = [performance.now()];
  const lap = () => marks.push(performance.now());
  const [fast, fetchedBlock] = await Promise.all([
    kernel(),
    url && hash ? fetched({ url, hash, n }) : null,
  ]);
  lap();

  // Không await để giữ bộ nhớ WASM dùng chung toàn vẹn.
  /** @type {CandleBlock} */
  let block;
  if (raw) block = raw;
  else if (parts) block = weave(parts, first, n, seam ?? null);
  else if (fetchedBlock) block = fast ? fast.unpack(fetchedBlock.file) : unpack(fetchedBlock.file);
  else throw new Error('Thiếu dữ liệu khối nến để quét');
  lap();

  const folds = buildFolds(block, first, grid, into);
  lap();

  if (feedOnly) {
    lap();
    return {
      kept: fetchedBlock?.kept,
      folds,
      cuts: [],
      hits: [],
      rise: [],
      fast: Boolean(fast),
      spent: marks.slice(1).map((t, idx) => t - /** @type {number} */ (marks[idx])),
    };
  }

  const query = ready(engine, sample, meta ?? null, facts ?? null);
  const useWasm = Boolean(engine.capabilities.wasm && fast?.fits(query.n));
  const withTail = useWasm && fast
    ? fast.hold(block, tail ?? null)
    : tail ? join(block, tail) : block;
  block = { ...withTail, where: stand ? place(stand) : undefined };

  const closedBlock = { ...block, n: block.n - (tail?.form ? 1 : 0) };
  /** @type {ScanHit[]} */
  const edges = [];
  const hits = engine.scan(query, block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin, open);
  const rise = aheads.map(bars => rises(closedBlock, starts ?? block.n, bars));

  const includeNear = ahead !== undefined && ahead + query.n <= MAX_INLINE_NEAR_BARS;
  /** @param {ScanHit} hit @returns {ScanHit} */
  const enrichHit = hit => {
    /** @type {ScanHit} */
    let out = hit;
    if (includeNear) {
      const availAfter = Math.max(0, Math.min(/** @type {number} */ (ahead), closedBlock.n - hit.i - query.n));
      out = { ...out, near: block.px.slice(OHLC.STRIDE * hit.i, OHLC.STRIDE * (hit.i + query.n + availAfter)) };
    }
    const miss = engine.explainMisses(query, block.px, hit.i + query.n - 1, block.where);
    if (miss) out = { ...out, miss };
    return out;
  };
  lap();

  return {
    kept: fetchedBlock?.kept,
    folds,
    cuts: cuts.map(([a, z]) => ({ px: block.px.slice(OHLC.STRIDE * a, OHLC.STRIDE * z), idle: block.idle.slice(a, z) })),
    hits: [...hits, ...edges].map(enrichHit),
    rise,
    fast: useWasm,
    spent: marks.slice(1).map((t, idx) => t - /** @type {number} */ (marks[idx])),
  };
}

/** @param {[BlockPart, BlockCutSpan[]]} args */
async function cutBlock([part, spans]) {
  const fast = await kernel();
  return cut(part, spans, fast ? file => fast.unpack(file) : undefined);
}

/** @param {[ImagePixels, CropRect | null | undefined, ColorPair | null | undefined]} args */
async function readPhoto([img, crop, colors]) {
  const { readChart } = await import('../core/reader.js');
  return readChart(img, crop, colors);
}

/** @param {WorkerRequest} req @returns {Promise<unknown>} */
export function run(req) {
  if (req.op === 'read') return readPhoto(req.args);
  if (req.op === 'cut') return cutBlock(req.args);
  if (req.op === 'scan') return scanBlock(req.args[0]);
  const unknownOp = /** @type {{ op?: unknown }} */ (req).op;
  throw new RangeError(`Tác vụ worker không hợp lệ: ${String(unknownOp)}`);
}

/** @param {{ folds?: Record<string, FoldRun>, runs?: FoldRun[], cuts?: CandleTail[], hits?: ScanHit[] }} res @returns {Transferable[]} */
export const gifts = ({ folds = {}, runs = [], cuts = [], hits = [] }) => /** @type {Transferable[]} */ ([
  ...[...Object.values(folds), ...runs, ...cuts].flatMap(part => [part.px.buffer, part.idle.buffer]),
  ...hits.flatMap(hit => (hit.near ? [hit.near.buffer] : [])),
]);

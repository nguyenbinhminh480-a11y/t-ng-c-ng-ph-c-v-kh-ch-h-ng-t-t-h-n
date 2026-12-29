// Hợp đồng và sổ đăng ký động cơ phân tích thuần hàm (nền móng mở rộng AI độc quyền).
import { OHLC, sane } from './candles.js';
import { LEAD, NAMES, differ } from './context.js';
import { scan } from './match.js';
import { CTX_LEN, MIN_LEN, prepare, score } from './score.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/;
const EPS = 1e-12;
const FNS = /** @type {const} */ (['extractFeatures', 'prepare', 'scan', 'score', 'leadBars', 'explainMisses']);

export const ENGINE_SCHEMA_VERSION = 1;
export const DEFAULT_ENGINE_ID = 'ohlc-hybrid-v1';
export const FEATURE_VECTOR_DIMS = 6;

/** @param {number} v */
const finite = v => (Number.isFinite(v) ? v : 0);

const MAX_IDLE_RATIO = 0.25;

/** Vector đặc trưng 6 chiều bất biến tỷ lệ, không nhìn trước.
 * Khi truyền thêm mảng cờ `idle`, gắn tỷ lệ nến lặng `idleRatio` và cờ `tooIdle` (>25% nến lặng).
 * @param {PriceSeries} px @param {ContextMeta | null} [meta] @param {Uint8Array | readonly number[] | null} [idle] @returns {FeatureVector} */
export function extractFeatures(px, meta = null, idle = null) {
  const n = px.length / STRIDE;
  if (!Number.isInteger(n) || n < MIN_LEN) throw new RangeError(`Mẫu đặc trưng cần ít nhất ${MIN_LEN} nến`);
  if (idle !== null && idle.length !== n) throw new RangeError(`Độ dài cờ nến lặng (${idle.length}) không khớp số nến (${n})`);
  const requireRealPrice = Boolean(meta && Number.isFinite(meta.amp) && meta.amp > 0);
  let sumRange = 0, sumBody = 0, sumUp = 0, sumLow = 0, sumPath = 0, lastRange = 0, idleCount = 0;
  for (let bar = 0, i = 0; bar < n; bar++, i += STRIDE) {
    const o = px[i + OPEN] ?? 0, h = px[i + HIGH] ?? 0, l = px[i + LOW] ?? 0, c = px[i + CLOSE] ?? 0;
    const top = o > c ? o : c, bot = o > c ? c : o;
    if (
      !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)
      || h < top || l > bot
      || (requireRealPrice && !sane(o, h, l, c))
    ) {
      throw new RangeError('Dữ liệu nến không hợp lệ để trích xuất đặc trưng');
    }
    if (idle && idle[bar]) idleCount++;
    const r = h - l, body = c - o;
    sumRange += r; lastRange = r; sumPath += Math.abs(body);
    if (r > EPS) { sumBody += body / r; sumUp += (h - top) / r; sumLow += (bot - l) / r; }
  }
  const meanRange = sumRange / n, netMove = (px[px.length - 1] ?? 0) - (px[OPEN] ?? 0);
  const values = Float64Array.of(
    meanRange > EPS ? finite(netMove / (n * meanRange)) : 0,
    finite(sumBody / n),
    finite(sumUp / n),
    finite(sumLow / n),
    sumPath > EPS ? finite(Math.abs(netMove) / sumPath) : 0,
    meta && Number.isFinite(meta.rel) && meta.rel > 0 ? meta.rel : (meanRange > EPS ? finite(lastRange / meanRange) : 0),
  );
  let normSq = 0;
  for (let i = 0; i < FEATURE_VECTOR_DIMS; i++) normSq += (values[i] ?? 0) ** 2;
  const idleRatio = idleCount / n;
  const tooIdle = idleCount > Math.floor(n * MAX_IDLE_RATIO);
  return Object.freeze({ schema: ENGINE_SCHEMA_VERSION, bars: n, values, normL2: Math.sqrt(normSq), idleRatio, tooIdle });
}

/** @type {AnalysisEngineSpec} */
const defaultSpec = {
  id: DEFAULT_ENGINE_ID,
  version: '1.0.0',
  schema: ENGINE_SCHEMA_VERSION,
  capabilities: Object.freeze({ wasm: true, contextSignals: NAMES.length, featureDims: FEATURE_VECTOR_DIMS }),
  extractFeatures,
  prepare,
  scan,
  score,
  leadBars: (q, hasAround) => Math.max(q.weight > 0 && q.rel > 0 ? CTX_LEN : 0, hasAround ? LEAD + 1 - q.n : 0),
  explainMisses: (q, px, endIndex, where) => (q.aim && where ? differ(q.aim, px, endIndex, where) : undefined),
};
export const DEFAULT_ENGINE = Object.freeze(defaultSpec);

/** @param {AnalysisEngineSpec} spec @returns {AnalysisEngineSpec} */
function validateSpec(spec) {
  if (!spec || typeof spec !== 'object' || !ID_RE.test(spec.id)) throw new RangeError('Mã định danh động cơ phân tích không hợp lệ');
  if (typeof spec.version !== 'string' || !spec.version.trim() || spec.schema !== ENGINE_SCHEMA_VERSION) {
    throw new RangeError('Phiên bản hoặc lược đồ động cơ phân tích không khớp');
  }
  const cap = spec.capabilities;
  if (!cap || typeof cap !== 'object' || typeof cap.wasm !== 'boolean'
    || !Number.isInteger(cap.contextSignals) || cap.contextSignals < 0
    || !Number.isInteger(cap.featureDims) || cap.featureDims < 0) {
    throw new RangeError('Khai báo năng lực động cơ phân tích không hợp lệ');
  }
  for (const fn of FNS) if (typeof spec[fn] !== 'function') throw new TypeError(`Động cơ phân tích thiếu hàm bắt buộc: ${fn}`);
  return Object.isFrozen(spec) && Object.isFrozen(cap)
    ? spec
    : Object.freeze({ ...spec, capabilities: Object.freeze({ ...cap }) });
}

/** @param {readonly AnalysisEngineSpec[]} [initial] @returns {EngineRegistryLike} */
export function createEngineRegistry(initial = [DEFAULT_ENGINE]) {
  /** @type {Map<string, AnalysisEngineSpec>} */
  const map = new Map();
  /** @param {AnalysisEngineSpec} spec */
  const register = spec => {
    const clean = validateSpec(spec);
    if (map.has(clean.id)) throw new Error(`Động cơ phân tích đã tồn tại: ${clean.id}`);
    map.set(clean.id, clean);
    return clean;
  };
  for (const item of initial) register(item);
  /** @type {EngineRegistryLike} */
  const api = { register, get: id => map.get(id) ?? null, has: id => map.has(id), list: () => Object.freeze([...map.values()]) };
  return Object.freeze(api);
}

export const defaultEngineRegistry = createEngineRegistry();

/** @param {string} [id] @param {EngineRegistryLike} [registry] @returns {AnalysisEngineSpec} */
export function resolveEngine(id = DEFAULT_ENGINE_ID, registry = defaultEngineRegistry) {
  const found = registry.get(id);
  if (!found) throw new Error(`Không tìm thấy động cơ phân tích: ${id}`);
  return found;
}

/** @param {AnalysisEngineSpec} engine @param {{ fast?: boolean | undefined, total: number, hits: number }} stats @returns {EngineRunMeta} */
export const summarizeEngineRun = (engine, { fast, total, hits }) => Object.freeze({
  id: engine.id,
  version: engine.version,
  schema: engine.schema,
  accelerated: Boolean(fast),
  candidatesScanned: total,
  hitsReturned: hits,
  featureDims: engine.capabilities.featureDims,
});

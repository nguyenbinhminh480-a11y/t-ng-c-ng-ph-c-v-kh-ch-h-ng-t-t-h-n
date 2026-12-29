// Hợp đồng và sổ đăng ký động cơ phân tích thuần hàm (nền móng mở rộng AI độc quyền).
import { LEAD, NAMES, differ } from './context.js';
import { scan } from './match.js';
import {
  CTX_LEN,
  DEFAULT_ENGINE_ID,
  ENGINE_SCHEMA_VERSION,
  FEATURE_VECTOR_DIMS,
  extractFeatures,
  prepare,
  score,
} from './score.js';

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,47}$/;
const FNS = /** @type {const} */ (['extractFeatures', 'prepare', 'scan', 'score', 'leadBars', 'explainMisses']);

export { DEFAULT_ENGINE_ID, ENGINE_SCHEMA_VERSION, FEATURE_VECTOR_DIMS, extractFeatures };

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

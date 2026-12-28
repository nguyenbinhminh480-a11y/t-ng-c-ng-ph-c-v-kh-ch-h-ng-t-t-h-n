// Kiểm định danh mục kho nến (data/manifest.json) trước khi dùng.
import { ErrorCode, MOST, codedError, sane } from './candles.js';
import { nests, timeOf } from './frame.js';

const FORMAT = 2;
/** @param {unknown} v @param {number} [from] @param {number} [to] @returns {v is number} */
const whole = (v, from = 0, to = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isSafeInteger(v) && v >= from && v <= to;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const obj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const FILE = /^[a-z0-9]+\/[a-z0-9]+-\d+\.bin$/;
const HASH = /^[0-9a-f]{16}$/;
const ASSET = /^[A-Z0-9]{1,16}$/;
const TF = /^\d+[mhdwM]$/;

const ROOT_KEYS = new Set(['format', 'block', 'overlap', 'built', 'assets']);
const ASSET_KEYS = new Set(['digits', 'tf']);
const TF_KEYS = new Set(['start', 'step', 'count', 'idle', 'end', 'binanceFrom', 'close', 'blocks', 'seam', 'derivedFrom']);
const BLOCK_KEYS = new Set(['file', 'hash', 'bytes']);

/** @param {Record<string, unknown>} rec @param {Set<string>} allowed @param {string} where @param {((msg: string) => void) | undefined} onWarn */
function warnExtra(rec, allowed, where, onWarn) {
  if (!onWarn) return;
  const extra = Object.keys(rec).filter(k => !allowed.has(k));
  if (extra.length) onWarn(`Danh mục dữ liệu nến có trường thừa tại ${where}: ${extra.join(', ')}`);
}

/** @param {string} text @param {readonly string[]} [tfs] @param {(msg: string) => void} [onWarn] @returns {Manifest} */
export function catalog(text, tfs = [], onWarn) {
  /** @type {(ok: unknown, what: string) => asserts ok} */
  const need = (ok, what) => {
    if (!ok) throw codedError('Danh mục dữ liệu nến không hợp lệ hoặc đang bị gián đoạn. Hãy thử lại sau ít phút.', ErrorCode.BROKEN, new Error(what));
  };
  /** @type {unknown} */
  let man = null;
  try {
    man = JSON.parse(text);
  } catch { /* kiểm định ở dưới */ }
  need(obj(man), 'không đọc được');
  warnExtra(man, ROOT_KEYS, 'gốc danh mục', onWarn);
  need(whole(man['format'], 1), 'thiếu phiên bản định dạng');
  if (man['format'] !== FORMAT) {
    throw codedError('Kho nến trên máy chủ đã đổi cách ghi mà trang này còn là bản cũ. Hãy tải lại trang.', ErrorCode.OLD);
  }
  const { block, overlap, built, assets } = man;
  need(whole(block, 1) && whole(overlap) && whole(built, 1), 'thiếu cỡ khối hoặc ngày dựng');
  need(obj(assets) && Object.keys(assets).length, 'không có đồng nào');
  /** @type {Set<string>} */ const seen = new Set();
  /** @type {Record<string, ManifestAsset>} */ const out = {};
  for (const [name, a] of Object.entries(assets)) {
    need(ASSET.test(name) && obj(a) && whole(a['digits'], 0, 8) && obj(a['tf']) && Object.keys(a['tf']).length, name);
    warnExtra(a, ASSET_KEYS, name, onWarn);
    const tfMap = a['tf'];
    for (const tf of tfs) need(Object.hasOwn(tfMap, tf), `${name} thiếu khung ${tf}`);
    /** @type {Record<string, ManifestTf>} */ const tfOut = {};
    for (const [tf, t] of Object.entries(tfMap)) {
      const at = `${name} ${tf}`, endErr = `${at}, chỗ đổi sàn hoặc mốc kết thúc`;
      need(TF.test(tf) && obj(t), at);
      warnExtra(t, TF_KEYS, at, onWarn);
      const { count, idle, start, step, binanceFrom: bf, close, end, seam: raw, derivedFrom: rawFrom, blocks: blks } = t;
      need(
        whole(count, 1) && whole(idle, 0, count) && whole(start) && whole(step) && step % 60000 === 0
        && (tf === '1M' ? step === 0 : step > 0) && whole(bf, 0, count) && whole(close, 1, MOST),
        at,
      );
      /** @type {OhlcTuple | undefined} */ let seam;
      if (raw !== undefined) {
        need(Array.isArray(raw) && raw.length === 4 && bf > 0, endErr);
        const [o, h, l, c] = /** @type {unknown[]} */ (raw);
        need(whole(o, 1, MOST) && whole(h, 1, MOST) && whole(l, 1, MOST) && whole(c, 1, MOST) && sane(o, h, l, c), endErr);
        seam = [o, h, l, c];
      }
      need(whole(end, start + 1) && timeOf({ start, step }, count) === end, endErr);
      /** @type {string | undefined} */ let derivedFrom;
      /** @type {ManifestBlock[]} */ const list = [];
      if (rawFrom !== undefined) {
        need(typeof rawFrom === 'string' && TF.test(rawFrom) && rawFrom !== tf, `${at}, khung nền`);
        need(Array.isArray(blks) && blks.length === 0, `${at}, khung dẫn xuất phải có blocks rỗng`);
        derivedFrom = rawFrom;
      } else {
        need(Array.isArray(blks) && blks.length === Math.ceil(count / block), `${at}, số khối`);
        for (const b of blks) {
          need(obj(b), `${at}, tên tệp`);
          warnExtra(b, BLOCK_KEYS, `${at} block`, onWarn);
          const { file, hash, bytes } = b;
          need(typeof file === 'string' && FILE.test(file) && typeof hash === 'string' && HASH.test(hash) && whole(bytes, 1), `${at}, tên tệp`);
          need(!seen.has(file), `${at}, trùng tên tệp ${file}`);
          seen.add(file);
          list.push({ file, hash, bytes });
        }
      }
      tfOut[tf] = {
        start, step, count, idle, end, binanceFrom: bf, close, blocks: list,
        ...(derivedFrom !== undefined && { derivedFrom }),
        ...(seam && { seam }),
      };
    }
    for (const [tf, m] of Object.entries(tfOut)) {
      if (m.derivedFrom === undefined) continue;
      const base = tfOut[m.derivedFrom];
      need(base && base.derivedFrom === undefined && base.blocks.length > 0 && nests(base, m), `${name} ${tf}, khung nền ${m.derivedFrom}`);
    }
    out[name] = { digits: a['digits'], tf: tfOut };
  }
  return { format: FORMAT, block, overlap, built, assets: out };
}

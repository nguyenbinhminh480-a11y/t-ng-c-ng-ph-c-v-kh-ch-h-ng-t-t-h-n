// Kiểm định danh mục kho nến (data/manifest.json) trước khi dùng.
import { ErrorCode, MOST, codedError, sane } from './candles.js';
import { timeOf } from './frame.js';

const FORMAT = 1;
/** @param {unknown} v @param {number} [from] @param {number} [to] @returns {v is number} */
const whole = (v, from = 0, to = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isSafeInteger(v) && v >= from && v <= to;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const obj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const FILE = /^[a-z0-9]+\/[a-z0-9]+-\d+\.bin$/;
const HASH = /^[0-9a-f]{16}$/;
const ASSET = /^[A-Z0-9]{1,16}$/;
const TF = /^\d+[mhdwM]$/;

/** @param {string} text @param {readonly string[]} [tfs] @returns {Manifest} */
export function catalog(text, tfs = []) {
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
  need(whole(man['format'], 1), 'thiếu phiên bản định dạng');
  if (man['format'] !== FORMAT) {
    throw codedError('Kho nến trên máy chủ đã đổi cách ghi mà trang này còn là bản cũ. Hãy tải lại trang.', ErrorCode.OLD);
  }
  const block = man['block'];
  const overlap = man['overlap'];
  const built = man['built'];
  const assets = man['assets'];
  need(whole(block, 1) && whole(overlap) && whole(built, 1), 'thiếu cỡ khối hoặc ngày dựng');
  need(obj(assets) && Object.keys(assets).length, 'không có đồng nào');
  /** @type {Set<string>} */
  const seenFiles = new Set();
  for (const [name, a] of Object.entries(assets)) {
    need(ASSET.test(name) && obj(a) && whole(a['digits'], 0, 8) && obj(a['tf']) && Object.keys(a['tf']).length, name);
    const tfMap = a['tf'];
    for (const tf of tfs) need(Object.hasOwn(tfMap, tf), `${name} thiếu khung ${tf}`);
    for (const [tf, t] of Object.entries(tfMap)) {
      const at = `${name} ${tf}`;
      need(
        TF.test(tf) && obj(t) && whole(t['count'], 1) && whole(t['idle'], 0, t['count'])
        && whole(t['start']) && whole(t['step']) && t['step'] % 60000 === 0
        && (tf === '1M' ? t['step'] === 0 : t['step'] > 0)
        && whole(t['binanceFrom'], 0, t['count']) && whole(t['close'], 1, MOST),
        at,
      );
      const start = t['start'];
      const step = t['step'];
      const count = t['count'];
      const seam = t['seam'];
      const validSeam = seam === undefined || (
        name === 'BTC' && Array.isArray(seam) && seam.length === 4
        && whole(seam[0], 1, MOST) && whole(seam[1], 1, MOST)
        && whole(seam[2], 1, MOST) && whole(seam[3], 1, MOST)
        && sane(seam[0], seam[1], seam[2], seam[3]) && t['binanceFrom'] > 0
      );
      need(whole(t['end'], start + 1) && timeOf({ start, step }, count) === t['end'] && validSeam, `${at}, chỗ đổi sàn hoặc mốc kết thúc`);
      const blocks = t['blocks'];
      need(Array.isArray(blocks) && blocks.length === Math.ceil(count / block), `${at}, số khối`);
      for (const b of blocks) {
        need(
          obj(b) && typeof b['file'] === 'string' && FILE.test(b['file'])
          && typeof b['hash'] === 'string' && HASH.test(b['hash']) && whole(b['bytes'], 1),
          `${at}, tên tệp`,
        );
        need(!seenFiles.has(b['file']), `${at}, trùng tên tệp ${b['file']}`);
        seenFiles.add(b['file']);
      }
    }
  }
  return /** @type {Manifest} */ (/** @type {unknown} */ (man));
}

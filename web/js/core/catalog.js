// Danh mục của kho nến (data/manifest.json): kiểm cho kỹ trước khi dùng, vì mọi ngày giờ trên trang và mọi tệp tải về đều dựa vào nó.
import { MOST, sane } from './candles.js';

const FORMAT = 1; // cách ghi tệp nến mà trang này đọc được. Đổi core/codec.js thì tăng cả ở đây lẫn trong tools/build.py
/** @param {unknown} v @param {number} [from] @param {number} [to] @returns {v is number} */
const whole = (v, from = 0, to = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isSafeInteger(v) && v >= from && v <= to;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const obj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const FILE = /^[a-z0-9]+\/[a-z0-9]+-\d+\.bin$/, HASH = /^[0-9a-f]{16}$/;
const ASSET = /^[A-Z0-9]{1,16}$/, TF = /^\d+[mhdwM]$/; // tên đồng và tên khung thành chữ trên trang, thành địa chỉ hỏi sàn và thành khoá tra cứu

/** Chữ trong tệp -> danh mục. tfs: những khung mà đồng nào cũng phải có.
 * @param {string} text @param {readonly string[]} [tfs] @returns {Manifest} */
export function catalog(text, tfs = []) {
  /** what: hỏng ở đâu, chỉ dành cho người sửa trang. @type {(ok: unknown, what: string) => asserts ok} */
  const need = (ok, what) => { if (!ok) throw Object.assign(new Error('Danh mục dữ liệu nến không hợp lệ hoặc đang bị gián đoạn. Hãy thử lại sau ít phút.', { cause: new Error(what) }), { code: 'broken' }); };
  /** @type {unknown} */
  let man = null;
  try { man = JSON.parse(text); } catch { /* rơi vào dòng dưới */ }
  need(obj(man), 'không đọc được');
  if ((man['format'] ?? 1) !== FORMAT) throw Object.assign(new Error('Kho nến trên máy chủ đã đổi cách ghi mà trang này còn là bản cũ. Hãy tải lại trang.'), { code: 'old' });
  const block = man['block'], overlap = man['overlap'], built = man['built'], assets = man['assets'];
  need(whole(block, 1) && whole(overlap) && whole(built, 1), 'thiếu cỡ khối hoặc ngày dựng');
  need(obj(assets) && Object.keys(assets).length, 'không có đồng nào');
  for (const [name, a] of Object.entries(assets)) {
    need(ASSET.test(name) && obj(a) && whole(a['digits'], 0, 8) && obj(a['tf']) && Object.keys(a['tf']).length, name);
    const tfMap = a['tf'];
    for (const tf of tfs) need(Object.hasOwn(tfMap, tf), `${name} thiếu khung ${tf}`);
    for (const [tf, t] of Object.entries(tfMap)) {
      const at = `${name} ${tf}`;
      need(TF.test(tf) && obj(t) && whole(t['count'], 1) && whole(t['start']) && whole(t['step']) && t['step'] % 60000 === 0 && whole(t['binanceFrom'], 0, t['count']) && whole(t['close'], 1, MOST), at);
      const seam = t['seam'];
      const validSeam = seam === undefined || (Array.isArray(seam) && seam.length === 4 && whole(seam[0], 1) && whole(seam[1], 1) && whole(seam[2], 1) && whole(seam[3], 1) && sane(seam[0], seam[1], seam[2], seam[3]) && t['binanceFrom'] > 0);
      need(whole(t['end'], t['start'] + 1) && validSeam, `${at}, chỗ đổi sàn`);
      const blocks = t['blocks'];
      need(Array.isArray(blocks) && blocks.length === Math.ceil(t['count'] / block), `${at}, số khối`);
      need(blocks.every((/** @type {unknown} */ b) => obj(b) && typeof b['file'] === 'string' && FILE.test(b['file']) && typeof b['hash'] === 'string' && HASH.test(b['hash']) && whole(b['bytes'], 1)), `${at}, tên tệp`);
    }
  }
  return /** @type {Manifest} */ (/** @type {unknown} */ (man));
}

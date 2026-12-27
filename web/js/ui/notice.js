// Báo lỗi cho người dùng ở ô #error, và ghi vào sổ của trang (service/journal.js).
import { $, put } from './dom.js';
import { oops } from '../service/journal.js';

/** Câu nào có chữ riêng của tiếng Việt là do chính trang này viết cho người dùng đọc. Còn lại là lời của trình duyệt: tiếng Anh, nói về mã,
 * không giúp gì cho họ. Xét câu chữ chứ không xét loại lỗi: lỗi lập trình trong worker sang tới đây thì chỉ còn là Error.
 * @param {unknown} e */
export const ours = e => {
  const msg = typeof e === 'object' && e !== null && 'message' in e ? /** @type {{ message?: unknown }} */ (e).message : undefined;
  return typeof msg === 'string' && /[ăâđêôơưạ-ỹ]/i.test(msg);
};
/** @type {string | null} */
let source = null; // lời đang hiện là của việc nào

/** from: tên việc gặp lỗi, để khi chính việc đó chạy lại được thì gỡ đúng lời của nó.
 * @param {unknown} e @param {string | null} [from] */
export function fail(e, from = null) {
  const err = typeof e === 'object' && e !== null
    ? /** @type {{ name?: unknown, message?: unknown }} */ (e)
    : null;
  if (err?.name === 'AbortError') return; // người dùng vừa bấm dừng
  const box = $('error');
  const mine = ours(e);
  if (!mine) console.error(e);
  oops(e, from ?? 'màn chính');
  put(box, mine && typeof err?.message === 'string' ? err.message : 'Trang gặp lỗi ngoài dự kiến. Hãy tải lại trang.');
  box.hidden = false;
  source = from;
}
/** Không nói from thì gỡ lời đang hiện, bất kể của việc nào.
 * @param {string | null} [from] */
export function clear(from = source) {
  if (from !== source) return;
  $('error').hidden = true;
  source = null;
}

// Báo lỗi cho người dùng ở ô #error, và ghi vào sổ của trang (service/journal.js).
import { isUserFacing } from '../core/candles.js';
import { $, put } from './dom.js';
import { oops } from '../service/journal.js';

/** Chỉ hiện nguyên văn những lỗi được đánh dấu tường minh cho người dùng (UserError hoặc userFacing: true truyền qua worker).
 * @param {unknown} e */
export const ours = e => isUserFacing(e);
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

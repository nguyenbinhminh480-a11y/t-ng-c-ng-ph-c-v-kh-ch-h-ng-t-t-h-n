// Báo lỗi ở màn đang xem. Câu của trình duyệt (tiếng Anh, nói về mã) không giúp gì cho người dùng nên chỉ ghi vào sổ (journal.js) và bảng điều khiển.
import { $, h } from './dom.js';
import { oops } from '../service/journal.js';

const OURS = /^(Error|RangeError|ReadError)$/; // lỗi do chính trang này viết ra, có câu tiếng Việt cho người dùng
const BOXES = ['error', 'ar-error', 'dv-error'];
export const reload = () => h('button', { onclick: () => location.reload() }, 'Tải lại trang'); // trang đã cài ra màn hình chính thì không có nút tải lại của trình duyệt

export function fail(e) {
  if (e?.name === 'AbortError') return;
  const box = BOXES.map($).find(b => !b.closest('main').hidden), ours = OURS.test(e?.name), text = ours ? e.message : 'Trang gặp lỗi ngoài dự kiến. Hãy tải lại trang.';
  if (!ours) console.error(e);
  oops(e, location.hash || 'màn đầu');
  box.replaceChildren(text, ...ours && !/tải lại trang/i.test(text) ? [] : [' ', reload()]);
  box.hidden = false;
}
export const clear = () => { for (const b of BOXES) $(b).hidden = true; };

// Vẽ một mảng của màn hình. Mảng hỏng (hay gặp nhất: điện thoại hết bộ nhớ dành cho hình vẽ) thì chỉ mình nó dừng và nói ra,
// các mảng khác vẫn chạy. Lần vẽ sau mà được thì lời báo tự mất.
export function panel(id, draw) {
  const box = $(id), told = box.querySelector(':scope>.broken');
  try { draw(); told?.remove(); } catch (e) {
    oops(e, id);
    if (!told) box.prepend(h('p.alert.broken', { role: 'alert' }, 'Phần này vừa gặp lỗi nên tạm dừng, các phần khác vẫn dùng được. ', h('button', { onclick: () => panel(id, draw) }, 'Thử lại')));
  }
}

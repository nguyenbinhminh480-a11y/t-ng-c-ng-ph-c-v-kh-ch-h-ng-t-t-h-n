// Trang vừa có bản mới: báo ở một dải nhỏ nổi dưới đáy, không đẩy gì đi chỗ khác và không tự nạp lại lúc người dùng đang xem.
// Bỏ qua cũng không sao: lần mở trang sau tự dùng bản mới (io/edition.js).
import { $, h } from './dom.js';

/** @param {() => unknown} swap */
export function offer(swap) {
  const box = $('fresh');
  box.replaceChildren(
    h('span', null, 'Có bản mới'),
    h('button.main', { onclick: () => { box.replaceChildren('Đang đổi sang bản mới…'); void swap(); } }, 'Dùng ngay'),
    h('button.quiet', { 'aria-label': 'Để lần sau', onclick: () => box.replaceChildren() }, '✕'),
  );
}

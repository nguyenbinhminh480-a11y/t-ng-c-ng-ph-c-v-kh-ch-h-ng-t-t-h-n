// Báo lỗi ở màn đang xem. Câu của trình duyệt (tiếng Anh, nói về mã) không giúp gì cho người dùng nên chỉ ghi vào bảng điều khiển.
import { $ } from './dom.js';

const OURS = /^(Error|RangeError|ReadError)$/; // lỗi do chính trang này viết ra, có câu tiếng Việt cho người dùng
export function fail(e) {
  if (e?.name === 'AbortError') return;
  const box = $($('view-archive').hidden ? 'error' : 'ar-error'), ours = OURS.test(e?.name);
  if (!ours) console.error(e);
  box.textContent = ours ? e.message : 'Trang gặp lỗi ngoài dự kiến. Hãy tải lại trang.';
  box.hidden = false;
}
export const clear = () => { $('error').hidden = $('ar-error').hidden = true; };

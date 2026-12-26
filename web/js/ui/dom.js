// Những việc nhỏ mà phần giao diện nào cũng cần: tìm và dựng phần tử, nhóm nút, ô nhập số, theo một con trỏ.
import { parseIntRange } from './format.js';

export const $ = id => document.getElementById(id);

// Dựng một phần tử: h('button.quiet', { onclick }, 'chữ', phần tử con, ...). Trang không ghép chuỗi HTML ở đâu cả, nên dữ liệu
// lấy từ ngoài vào (danh mục, lời của sàn, tên người dùng đặt) không bao giờ thành mã chạy được.
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name);
  if (name === 'button') el.type = 'button';
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) if (v != null) { if (k.startsWith('on')) el[k] = v; else el.setAttribute(k, v); }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}

// Chỉ ghi khi thật sự đổi, để trình đọc màn hình không đọc đi đọc lại phần cập nhật liên tục, và trình duyệt khỏi tính lại cả trang mỗi nhịp.
export const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
export const attr = (el, name, v) => { if (el.getAttribute(name) !== String(v)) el.setAttribute(name, v); };
export const hide = (el, off) => { if (el.hidden !== !!off) el.hidden = !!off; };

// Nhóm nút bật tắt. list: [[giá trị, chữ trên nút, tên đầy đủ]]; on(giá trị): nút có đang bật không.
// Chỉ dựng lại khi danh sách đổi: thay nút đang được chọn bằng nút mới thì người dùng bàn phím mất chỗ đang đứng.
const chip = (key, [v, text, name]) => h('button', { [`data-${key}`]: v, 'aria-label': name && `${text}, ${name}` }, text);
function renew(box, key, list, build, on) {
  const sign = JSON.stringify(list);
  if (box.drawn !== sign) { box.drawn = sign; box.replaceChildren(...list.map(build)); }
  for (const b of box.querySelectorAll(`[data-${key}]`)) attr(b, 'aria-pressed', on(b.dataset[key]));
}
export const chips = (box, key, list, on) => renew(box, key, list, x => chip(key, x), on);
// Như trên, chia theo nhóm có tên: [[tên nhóm, danh sách nút]].
export const groupedChips = (box, key, groups, on) => renew(box, key, groups, ([label, list]) => h('div.fg-group', null, h('span.fg-label', null, label), h('div.fg-grid', null, list.map(x => chip(key, x)))), on);
export const onChip = (box, key, f) => { box.onclick = e => { const b = e.target.closest(`[data-${key}]`); if (b) f(b.dataset[key], e); }; };

// Ô nhập một số nguyên từ min trở lên. now(): số đang dùng; set(số): người dùng vừa đổi, gọi ngay trong lúc gõ. none: ô trống nghĩa là số này;
// không có none thì ô trống là chưa gõ xong. Gõ dở hay gõ sai thì số đang dùng giữ nguyên, và rời ô là ô hiện lại đúng số đó.
// -> hàm ghi lại số đang dùng lên ô, trừ lúc người dùng đang gõ
export function numberBox(box, { min, none = null, now, set }) {
  const face = v => v === none ? '' : String(v), take = v => { if (v !== now()) set(v); };
  const typed = () => box.value.trim() ? parseIntRange(box.value, 0) : none;
  box.oninput = () => { const v = typed(); if (v !== null && v >= min) take(v); };
  box.onchange = box.onblur = () => { const v = typed(), to = v === null ? now() : Math.max(min, v); box.value = face(to); take(to); };
  box.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } };
  return () => { if (document.activeElement !== box) box.value = face(now()); };
}

// Theo một con trỏ từ lúc chạm đến lúc nhấc. done(cách): 'tap' chạm tại chỗ, 'drag' đã kéo đi, 'cancel' trình duyệt cắt ngang để cuộn trang.
// Mọi thao tác kéo phải đi qua đây: nó dọn sạch bộ nghe cả khi xong lẫn khi bị huỷ.
export function track(el, { pointerId, pointerType, clientX, clientY }, move, done) {
  const off = new AbortController(), on = (type, f) => el.addEventListener(type, e => { if (e.pointerId === pointerId) f(e); }, { signal: off.signal });
  let far = false;
  on('pointermove', e => { far ||= Math.hypot(e.clientX - clientX, e.clientY - clientY) > (pointerType === 'mouse' ? 2 : 8); if (far) move(e); });
  on('pointerup', () => { off.abort(); done(far ? 'drag' : 'tap'); });
  on('pointercancel', () => { off.abort(); done('cancel'); });
}
export const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

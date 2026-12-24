// Những việc nhỏ trên trang mà màn nào cũng cần.
export const $ = id => document.getElementById(id);

// Dựng một phần tử: h('button.quiet', { onclick }, 'chữ', phần tử con, ...). Trang không ghép chuỗi HTML ở đâu cả, nên dữ liệu
// lấy từ ngoài vào (tên mẫu đã lưu, danh mục, lời của sàn) không bao giờ thành mã chạy được.
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name);
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) if (v != null) { if (k.startsWith('on')) el[k] = v; else el.setAttribute(k, v); }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}

// Chỉ ghi khi chữ thật sự đổi, để trình đọc màn hình không đọc đi đọc lại phần cập nhật liên tục.
export const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

// Nhóm nút bật tắt. list: [[giá trị, chữ trên nút, tên đầy đủ]]; on(giá trị): nút có đang bật không.
// Chỉ dựng lại khi danh sách đổi: thay nút đang được chọn bằng nút mới thì người dùng bàn phím mất chỗ đang đứng.
export const chips = (box, key, list, on) => {
  const sign = JSON.stringify(list);
  if (!box.drawn) box.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) reveal(box, e.target); }); // chỉ khi đi bằng phím: đang chạm mà hàng chạy đi thì lại trúng chip khác
  if (box.drawn !== sign) { box.drawn = sign; box.replaceChildren(...list.map(([v, text, name]) => h('button', { [`data-${key}`]: v, 'aria-label': name && `${text}, ${name}` }, String(text)))); }
  for (const b of box.children) b.setAttribute('aria-pressed', on(b.dataset[key]));
};

// Hàng chip trượt ngang trên điện thoại: cuộn cho chip b hiện ra trọn vẹn nếu nó đang khuất. Không nói b thì là chip đang chọn.
export const reveal = (box, b = box.querySelector('[aria-pressed=true]')) => {
  const at = b?.offsetLeft - box.offsetLeft;
  if (b && (at < box.scrollLeft || at + b.offsetWidth > box.scrollLeft + box.clientWidth)) box.scrollLeft = at - (box.clientWidth - b.offsetWidth) / 2;
};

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

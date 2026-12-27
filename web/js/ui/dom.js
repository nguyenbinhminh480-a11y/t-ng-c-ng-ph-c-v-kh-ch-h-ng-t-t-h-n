// Những việc nhỏ mà phần giao diện nào cũng cần: tìm và dựng phần tử, nhóm nút, ô nhập số, theo một con trỏ.
import { parseIntRange } from './format.js';

/** @param {string} id @returns {HTMLElement} */
export const $ = id => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Không tìm thấy phần tử giao diện #${id}`);
  return el;
};

/** @typedef {Node | string | false | null | undefined} ChildItem */
/** Dựng một phần tử: h('button.quiet', { onclick }, 'chữ', phần tử con, ...). Trang không ghép chuỗi HTML ở đâu cả, nên dữ liệu
 * lấy từ ngoài vào (danh mục, lời của sàn, tên người dùng đặt) không bao giờ thành mã chạy được.
 * @param {string} tag @param {Record<string, unknown> | null} [props] @param {...(ChildItem | ChildItem[])} kids @returns {HTMLElement} */
export function h(tag, props, ...kids) {
  const [name = 'div', ...cls] = tag.split('.');
  const el = document.createElement(name);
  if (name === 'button') /** @type {HTMLButtonElement} */ (el).type = 'button';
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v != null) {
      if (k.startsWith('on')) Reflect.set(el, k, v);
      else el.setAttribute(k, String(v));
    }
  }
  /** @type {Array<Node | string>} */
  const flat = [];
  for (const item of kids) {
    if (Array.isArray(item)) {
      for (const c of item) if (c != null && c !== false) flat.push(c);
    } else if (item != null && item !== false) {
      flat.push(item);
    }
  }
  el.append(...flat);
  return el;
}

/** Chỉ ghi khi thật sự đổi, để trình đọc màn hình không đọc đi đọc lại phần cập nhật liên tục, và trình duyệt khỏi tính lại cả trang mỗi nhịp.
 * @param {Element} el @param {string} text */
export const put = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
};
/** @param {Element} el @param {string} name @param {string | number | boolean} v */
export const attr = (el, name, v) => {
  const s = String(v);
  if (el.getAttribute(name) !== s) el.setAttribute(name, s);
};
/** @param {HTMLElement} el @param {unknown} off */
export const hide = (el, off) => {
  if (el.hidden !== !!off) el.hidden = !!off;
};

/** @type {WeakMap<HTMLElement, string>} */
const drawn = new WeakMap();
/** @type {WeakMap<HTMLElement, readonly unknown[]>} */
const drawnRef = new WeakMap();
/** @param {string} key @param {ChipItem} item */
const chip = (key, [v, text, name]) => h('button', { [`data-${key}`]: v, 'aria-label': name ? `${text}, ${name}` : null }, text);
/** @template T @param {HTMLElement} box @param {string} key @param {readonly T[]} list @param {(item: T) => HTMLElement} build @param {(v: string) => boolean} on */
function renew(box, key, list, build, on) {
  const unchanged = Object.isFrozen(list) && drawnRef.get(box) === list;
  if (!unchanged) {
    const sign = JSON.stringify(list);
    if (drawn.get(box) !== sign) {
      drawn.set(box, sign);
      box.replaceChildren(...list.map(build));
    }
    if (Object.isFrozen(list)) drawnRef.set(box, list);
  }
  for (const b of box.querySelectorAll(`[data-${key}]`)) {
    const hEl = /** @type {HTMLElement} */ (b);
    attr(hEl, 'aria-pressed', on(hEl.dataset[key] ?? ''));
  }
}
/** @param {HTMLElement} box @param {string} key @param {readonly ChipItem[]} list @param {(v: string) => boolean} on */
export const chips = (box, key, list, on) => renew(box, key, list, x => chip(key, x), on);
/** @param {HTMLElement} box @param {string} key @param {readonly ChipGroup[]} groups @param {(v: string) => boolean} on */
export const groupedChips = (box, key, groups, on) => renew(
  box,
  key,
  groups,
  ([label, list]) => h('div.fg-group', null, h('span.fg-label', null, label), h('div.fg-grid', null, list.map(x => chip(key, x)))),
  on,
);
/** @param {HTMLElement} box @param {string} key @param {(v: string, e: MouseEvent) => void} f */
export const onChip = (box, key, f) => {
  box.onclick = e => {
    const target = e.target;
    const b = target && 'closest' in target
      ? /** @type {HTMLElement | null} */ (/** @type {Element} */ (target).closest(`[data-${key}]`))
      : null;
    if (b && b.dataset[key] !== undefined) f(b.dataset[key], e);
  };
};

/** Ô nhập một số nguyên từ min trở lên. now(): số đang dùng; set(số): người dùng vừa đổi, gọi ngay trong lúc gõ. none: ô trống nghĩa là số này;
 * không có none thì ô trống là chưa gõ xong. Gõ dở hay gõ sai thì số đang dùng giữ nguyên, và rời ô là ô hiện lại đúng số đó.
 * -> hàm ghi lại số đang dùng lên ô, trừ lúc người dùng đang gõ
 * @param {HTMLInputElement} box @param {{ min: number, none?: number | null, now: () => number, set: (v: number) => void }} opts @returns {() => void} */
export function numberBox(box, { min, none = null, now, set }) {
  /** @param {number} v */
  const face = v => v === none ? '' : String(v);
  /** @param {number} v */
  const take = v => {
    if (v !== now()) set(v);
  };
  const typed = () => box.value.trim() ? parseIntRange(box.value, 0) : none;
  box.oninput = () => {
    const v = typed();
    if (v !== null && v >= min) take(v);
  };
  box.onchange = box.onblur = () => {
    const v = typed();
    const to = v === null ? now() : Math.max(min, v);
    box.value = face(to);
    take(to);
  };
  box.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      box.blur();
    }
  };
  return () => {
    if (document.activeElement !== box) box.value = face(now());
  };
}

/** Đi xa hơn chừng này điểm mới là kéo, gần hơn là chạm tại chỗ: ngón tay thật không bao giờ đứng yên hẳn. @param {string} type kiểu con trỏ */
export const slop = type => type === 'mouse' ? 2 : 8;
/** Theo một con trỏ từ lúc chạm đến lúc nhấc. done(cách): 'tap' chạm tại chỗ, 'drag' đã kéo đi, 'cancel' trình duyệt cắt ngang để cuộn trang.
 * Mọi thao tác kéo phải đi qua đây: nó dọn sạch bộ nghe cả khi xong lẫn khi bị huỷ.
 * @param {HTMLElement} el @param {PointerEvent} start @param {(e: PointerEvent) => void} move @param {(how: 'tap' | 'drag' | 'cancel') => void} done */
export function track(el, { pointerId, pointerType, clientX, clientY }, move, done) {
  const off = new AbortController();
  /** @param {'pointermove' | 'pointerup' | 'pointercancel'} type @param {(e: PointerEvent) => void} f */
  const on = (type, f) => el.addEventListener(type, e => {
    if (e.pointerId === pointerId) f(e);
  }, { signal: off.signal });
  let far = false;
  on('pointermove', e => {
    far ||= Math.hypot(e.clientX - clientX, e.clientY - clientY) > slop(pointerType);
    if (far) move(e);
  });
  on('pointerup', () => {
    off.abort();
    done(far ? 'drag' : 'tap');
  });
  on('pointercancel', () => {
    off.abort();
    done('cancel');
  });
}
/** @type {Record<string, readonly [number, number]>} */
export const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

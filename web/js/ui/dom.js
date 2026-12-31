// Tiện ích DOM an toàn (không ghép HTML), nhóm chip, ô số, kéo thả và khoá phóng to di động.
/** @param {unknown} raw @param {number} min @param {number} [max] @returns {number | null} */
export function parseIntRange(raw, min, max = Infinity) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const val = Number(text);
  if (!Number.isSafeInteger(val)) return Number.isFinite(max) ? max : null;
  return Math.min(max, Math.max(min, val));
}

/** @param {string} id @returns {HTMLElement} */
export const $ = id => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Không tìm thấy phần tử giao diện #${id}`);
  return el;
};

/** @typedef {Node | string | false | null | undefined} ChildItem */
/** @param {string} tag @param {Record<string, unknown> | null} [props] @param {...(ChildItem | ChildItem[])} kids @returns {HTMLElement} */
export function h(tag, props, ...kids) {
  const [name = 'div', ...cls] = tag.split('.');
  const el = document.createElement(name);
  if (name === 'button') /** @type {HTMLButtonElement} */ (el).type = 'button';
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v !== null && v !== undefined) {
      if (/^on/i.test(k)) { if (typeof v === 'function') Reflect.set(el, k.toLowerCase(), v); }
      else el.setAttribute(k, String(v));
    }
  }
  /** @type {Array<Node | string>} */ const flat = [];
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) flat.push(c);
  el.append(...flat);
  return el;
}

/** @param {Element} el @param {string} text */
export const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
/** @param {Element} el @param {string} name @param {string | number | boolean} v */
export const attr = (el, name, v) => { const s = String(v); if (el.getAttribute(name) !== s) el.setAttribute(name, s); };
/** @param {HTMLElement} el @param {unknown} off */
export const hide = (el, off) => { if (el.hidden !== !!off) el.hidden = !!off; };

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
  box, key, groups,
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

/** @param {HTMLInputElement} box @param {{ min: number, none?: number | null, now: () => number, set: (v: number) => void }} opts @returns {() => void} */
export function numberBox(box, { min, none = null, now, set }) {
  /** @param {number} v */
  const face = v => v === none ? '' : String(v);
  /** @param {number} v */
  const take = v => { if (v !== now()) set(v); };
  const typed = () => box.value.trim() ? parseIntRange(box.value, 0) : none;
  box.oninput = () => { const v = typed(); if (v !== null && v >= min) take(v); };
  box.onchange = box.onblur = () => {
    const v = typed();
    const to = v === null ? now() : Math.max(min, v);
    box.value = face(to);
    take(to);
  };
  box.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); box.blur(); }
  };
  return () => { if (document.activeElement !== box) box.value = face(now()); };
}

/** @param {string} type */
export const slop = type => type === 'mouse' ? 2 : 8;
/** @param {HTMLElement} el @param {PointerEvent} start @param {(e: PointerEvent) => void} move @param {(how: 'tap' | 'drag' | 'cancel') => void} done */
export function track(el, { pointerId, pointerType, clientX, clientY }, move, done) {
  const off = new AbortController();
  /** @param {'pointermove' | 'pointerup' | 'pointercancel'} type @param {(e: PointerEvent) => void} f */
  const on = (type, f) => el.addEventListener(type, e => { if (e.pointerId === pointerId) f(e); }, { signal: off.signal });
  let far = false;
  on('pointermove', e => {
    far ||= Math.hypot(e.clientX - clientX, e.clientY - clientY) > slop(pointerType);
    if (far) move(e);
  });
  on('pointerup', () => { off.abort(); done(far ? 'drag' : 'tap'); });
  on('pointercancel', () => { off.abort(); done('cancel'); });
}
/** Giữ con trỏ an toàn, bỏ qua khi con trỏ đã huỷ hoặc sự kiện tổng hợp. @param {Element} el @param {number} id */
export const holdPointer = (el, id) => {
  try { el.setPointerCapture?.(id); } catch { /* con trỏ đã huỷ hoặc không còn hoạt động */ }
};
/** @type {Record<string, readonly [number, number]>} */
export const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Chuyển cảnh mượt bằng View Transitions API gốc; tự lùi về đồng bộ khi tắt hiệu ứng hoặc chưa hỗ trợ.
 * @param {() => void} run */
export function viewTransition(run) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function'
    || globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches) {
    run();
    return;
  }
  try {
    document.startViewTransition(run);
  } catch {
    run();
  }
}

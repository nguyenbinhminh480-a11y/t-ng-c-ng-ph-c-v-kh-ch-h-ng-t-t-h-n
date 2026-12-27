// Bảng nổi: đặt cạnh nút mở nó, lật lên khi hết chỗ, đóng khi bấm ra ngoài hay bấm Esc. Mỗi lúc chỉ mở một bảng.
/** @param {{ top: number, bottom: number, left: number, right: number }} anchor @param {{ width: number, height: number }} panel
 * @param {number} vw @param {number} vh @param {{ align?: 'start' | 'end', gap?: number, pad?: number }} [opts] */
export function placePopover(anchor, panel, vw, vh, { align = 'start', gap = 6, pad = 8 } = {}) {
  const w = Math.min(panel.width, Math.max(0, vw - 2 * pad));
  const rawLeft = align === 'end' ? anchor.right - w : anchor.left;
  const left = Math.round(Math.max(pad, Math.min(vw - pad - w, rawLeft)));
  const below = Math.max(0, vh - anchor.bottom - gap - pad);
  const above = Math.max(0, anchor.top - gap - pad);
  const flip = panel.height > below && above > below;
  const maxHeight = Math.max(120, Math.floor(flip ? above : below));
  const h = Math.min(panel.height, maxHeight);
  const rawTop = flip ? anchor.top - gap - h : anchor.bottom + gap;
  const top = Math.round(Math.max(pad, Math.min(vh - pad - h, rawTop)));
  return { top, left, maxHeight, placement: flip ? 'top' : 'bottom' };
}

/** @type {Set<PopoverApi>} */
const active = new Set();
let wired = false;
let placeFrame = 0;
function schedulePlace() {
  if (placeFrame || !active.size) return;
  placeFrame = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(() => { placeFrame = 0; for (const p of active) p.place(); })
    : (queueMicrotask(() => { placeFrame = 0; for (const p of active) p.place(); }), 1);
}
function wireGlobals() {
  if (wired) return;
  wired = true;
  document.addEventListener('pointerdown', e => {
    const target = e.target;
    for (const p of active) {
      if (!(target instanceof Node) || (!p.panel.contains(target) && !p.trigger.contains(target))) p.close(false);
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !active.size) return;
    const last = [...active].at(-1);
    if (!last) return;
    e.preventDefault();
    e.stopPropagation();
    last.close(true);
  }, true);
  addEventListener('resize', schedulePlace, { passive: true });
  addEventListener('scroll', e => {
    const target = e.target;
    for (const p of active) {
      if (!(target instanceof Node) || !p.panel.contains(target)) { schedulePlace(); break; }
    }
  }, { passive: true, capture: true });
  globalThis.visualViewport?.addEventListener('resize', schedulePlace, { passive: true });
  globalThis.visualViewport?.addEventListener('scroll', schedulePlace, { passive: true });
}

/** @param {PopoverApi | null} [except] */
export function closePopovers(except = null) {
  for (const p of active) if (p !== except) p.close(false);
}

/** @param {HTMLElement} trigger @param {HTMLElement} panel @param {{ align?: 'start' | 'end', onOpen?: () => void, onClose?: () => void }} [opts] @returns {PopoverApi} */
export function bindPopover(trigger, panel, { align = 'start', onOpen, onClose } = {}) {
  wireGlobals();
  const hasNative = typeof panel.showPopover === 'function';
  if (hasNative) panel.setAttribute('popover', 'manual');
  else panel.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'dialog');
  /** @type {PopoverApi} */
  const api = {
    trigger,
    panel,
    openNow: false,
    place() {
      if (!api.openNow) return;
      const vv = globalThis.visualViewport;
      const vw = vv ? Math.round(vv.width) : innerWidth;
      const vh = vv ? Math.round(vv.height) : innerHeight;
      const scrollTop = panel.scrollTop;
      panel.style.maxWidth = `${Math.max(200, vw - 16)}px`;
      panel.style.maxHeight = '';
      const pos = placePopover(trigger.getBoundingClientRect(), panel.getBoundingClientRect(), vw, vh, { align });
      panel.style.top = `${pos.top}px`;
      panel.style.left = `${pos.left}px`;
      panel.style.maxHeight = `${pos.maxHeight}px`;
      panel.dataset['placement'] = pos.placement;
      if (scrollTop) panel.scrollTop = scrollTop;
    },
    open() {
      if (api.openNow) return;
      closePopovers(api);
      api.openNow = true;
      active.add(api);
      trigger.setAttribute('aria-expanded', 'true');
      panel.style.visibility = 'hidden';
      if (hasNative) panel.showPopover();
      else panel.hidden = false;
      panel.classList.add('is-open');
      api.place();
      panel.style.visibility = '';
      onOpen?.();
    },
    close(refocus = false) {
      if (!api.openNow) return;
      api.openNow = false;
      active.delete(api);
      trigger.setAttribute('aria-expanded', 'false');
      panel.classList.remove('is-open');
      if (hasNative) {
        try { panel.hidePopover(); } catch { /* đã đóng */ }
      } else {
        panel.hidden = true;
      }
      onClose?.();
      if (refocus) trigger.focus({ preventScroll: true });
    },
    toggle() {
      if (api.openNow) api.close(false);
      else api.open();
    },
  };
  trigger.addEventListener('click', e => {
    e.stopPropagation();
    api.toggle();
  });
  return api;
}

// Dời một khung nhìn (view.js) bằng mọi cách quen tay: vuốt hoặc kéo, nhấc tay thì trôi thêm theo đà; chụm hai ngón, hoặc giữ Ctrl rồi lăn chuột, để phóng;
// lăn ngang; phím mũi tên, cộng, trừ; chạm dải thu nhỏ dưới đáy để nhảy; chạm hai lần để xem trọn. Vuốt dọc vẫn là cuộn trang: touch-action trong style.css giao hướng đó cho trình duyệt.
import { holdPointer, slop, track, WAY } from './dom.js';

const COAST = 325, REST = 60, TWICE = 320; // mili giây: đà tắt dần trong chừng này; đứng tay chừng này rồi mới nhấc thì không trôi; hai lần chạm liền nhau
const FASTEST = 4; // điểm mỗi mili giây
/** @type {Record<string, number>} */
const ZOOM = { '+': 1.25, '=': 1.25, '-': 0.8, _: 0.8 };

/** Một ngón đang chạm: chỗ của nó lúc này, những chỗ vừa đi qua [lúc nào, hoành độ] để biết nó đi nhanh cỡ nào, đã đi quá ngưỡng chạm chưa, từ đầu tới giờ có một mình không.
 * @typedef {{ x: number, y: number, trail: Array<[number, number]>, moved: boolean, alone: boolean }} Finger */

/** el: phần tử nghe, là chính canvas hay danh sách chứa nhiều canvas. foot: dải thu nhỏ và hàng giờ cao mấy điểm, tính từ đáy canvas.
 * paint(moving): vẽ lại, mỗi khung hình nhiều nhất một lần; moving: còn đang chuyển động, nên chỉ cần vẽ những hình đang ở trên màn. ends: phím Home, End có đưa tới hai đầu dãy không.
 * @param {HTMLElement} el @param {import('./view.js').View} view @param {{ foot: number, paint: (moving: boolean) => void, ends?: boolean, signal?: AbortSignal }} opts */
export function steer(el, view, { foot, paint, ends = false, signal }) {
  /** những ngón đang chạm @type {Map<number, Finger>} */
  const fingers = new Map();
  let frame = 0; // khung hình đã hẹn
  /** đà đang trôi: trôi tổng cộng bao xa, đã trôi bao nhiêu, từ lúc nào, ở lượt nào của khung nhìn @type {{ far: number, gone: number, since: number, turn: number } | null} */
  let glide = null;
  /** lần chạm trước @type {{ x: number, y: number, now: number } | null} */
  let last = null;
  /** @type {AddEventListenerOptions} */
  const opt = signal ? { signal } : {};
  /** @type {AddEventListenerOptions} */
  const active = signal ? { passive: false, signal } : { passive: false };
  const soon = () => { if (!signal?.aborted) frame ||= requestAnimationFrame(tick); };
  signal?.addEventListener('abort', () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    glide = null;
    fingers.clear();
  }, { once: true });
  function tick() {
    frame = 0;
    if (signal?.aborted) return;
    if (glide?.turn !== view.turn) glide = null;
    if (glide) {
      const to = glide.far * (1 - Math.exp((glide.since - performance.now()) / COAST)), free = view.pan(to - glide.gone);
      glide.gone = to;
      if (!free || Math.abs(glide.far - to) < 4) glide = null; // còn chưa tới 4 điểm là đang nhích chưa tới 0,2 điểm mỗi khung hình: mắt đã thấy đứng yên
    }
    paint(!!glide || fingers.size > 0);
    if (glide) soon();
  }
  /** Canvas mà sự kiện này rơi vào. @param {Event} e */
  const under = e => (e.target && 'closest' in e.target ? /** @type {Element} */ (e.target).closest('canvas') : null);

  el.addEventListener('pointerdown', e => {
    const canvas = under(e);
    if (!canvas || e.button) return;
    if (e.isPrimary) fingers.clear(); // ngón đầu tiên của một lượt chạm mới: ngón nào còn sót lại là do trình duyệt quên báo đã nhấc
    const hand = e.pointerType !== 'mouse', box = canvas.getBoundingClientRect(), x0 = e.clientX - box.left, y0 = e.clientY - box.top;
    /** @type {Finger} */
    const me = { x: x0, y: y0, trail: [[performance.now(), x0]], moved: false, alone: !fingers.size };
    const low = view.part < 1 && y0 > box.height - foot, middle = (view.left + view.vis / 2 - view.from) / (view.to - view.from) * box.width;
    const hold = Math.abs(x0 - middle) * 2 < view.part * box.width ? x0 - middle : 0; // cầm trúng ô sáng thì giữ nguyên chỗ cầm
    for (const f of fingers.values()) f.alone = false;
    glide = null; fingers.set(e.pointerId, me); holdPointer(canvas, e.pointerId);
    track(el, e, m => {
      if (signal?.aborted) return;
      const x = m.clientX - box.left, y = m.clientY - box.top, t = performance.now(), other = [...fingers.values()].find(f => f !== me);
      if (!me.moved && !other && hand && Math.abs(y - me.y) > Math.abs(x - me.x)) fingers.delete(e.pointerId); // vuốt dọc: của trang
      if (!fingers.has(e.pointerId)) return;
      // Hình bắt đầu đi từ đúng chỗ ngón tay vượt ngưỡng chạm: tính từ chỗ đặt tay thì hình giật một đoạn bằng cái ngưỡng đó, tính từ chỗ này thì mất đoạn đã vuốt.
      // Vuốt thật nhanh, hay máy đang bận, thì trình duyệt gộp cả cú vuốt thành một lần báo duy nhất; Safari bị điều khiển tự động lúc nào cũng vậy.
      if (!me.moved) { const part = Math.min(1, slop(e.pointerType) / Math.hypot(x - me.x, y - me.y)); me.x += (x - me.x) * part; me.y += (y - me.y) * part; }
      if (low && !other) view.jump((x - hold) / box.width);
      else if (other) {
        /** @param {number} a @param {number} b */
        const wide = (a, b) => Math.max(24, Math.hypot(a - other.x, b - other.y)), was = (me.x + other.x) / 2, mid = (x + other.x) / 2;
        view.pan(mid - was); view.zoom(wide(x, y) / wide(me.x, me.y), mid); me.trail = [[t, x]]; other.trail = [];
      } else { view.pan(x - me.x); me.trail = [...me.trail.filter(([at]) => t - at < 100), [t, x]]; }
      me.x = x; me.y = y; me.moved = true;
      soon();
    }, how => {
      if (signal?.aborted) return;
      const now = performance.now(), start = me.trail[0], end = me.trail.at(-1);
      fingers.delete(e.pointerId);
      let changed = me.moved;
      if (how === 'tap') changed = me.alone && tap(me, now, low, box.width);
      else if (how === 'drag' && hand && !low && !fingers.size && start && end && end[0] > start[0] && now - end[0] < REST && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
        const speed = (end[1] - start[1]) / (end[0] - start[0]);
        glide = { far: Math.max(-FASTEST, Math.min(FASTEST, speed)) * COAST, gone: 0, since: now, turn: view.turn };
      }
      if (changed) soon();
    });
  }, opt);
  // Vuốt ngang và chụm là của hình, chỉ khoá cục bộ trên canvas để không chặn phóng to toàn trang (WCAG 1.4.4).
  el.addEventListener('touchmove', e => {
    if (!under(e)) return;
    if (((e.touches?.length ?? 0) > 1 || fingers.size > 1 || [...fingers.values()].some(f => f.moved)) && e.cancelable !== false) e.preventDefault();
  }, active);
  /** @param {Event} e */
  const stopPinch = e => { if (under(e) && e.cancelable !== false) e.preventDefault(); };
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(ev, stopPinch, active);

  /** Chạm tại chỗ. -> có làm hình đổi không @param {Finger} at @param {number} now @param {boolean} low @param {number} width */
  function tap({ x, y }, now, low, width) {
    const twice = !low && last && now - last.now < TWICE && Math.hypot(x - last.x, y - last.y) < 30;
    last = twice || low ? null : { x, y, now };
    if (low) view.jump(x / width); else if (twice) view.toggle(x);
    return low || !!twice;
  }

  el.addEventListener('wheel', e => {
    const canvas = under(e), unit = e.deltaMode ? 16 : 1, side = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (!canvas) return;
    if (e.ctrlKey || e.metaKey) view.zoom(Math.exp(-Math.max(-50, Math.min(50, e.deltaY * unit)) / 100), e.clientX - canvas.getBoundingClientRect().left); else if (side) view.pan(-side * unit); else return;
    e.preventDefault(); glide = null; soon();
  }, active);

  el.addEventListener('keydown', e => {
    const way = WAY[e.key]?.[0], k = ZOOM[e.key], end = !ends ? -1 : e.key === 'Home' ? 0 : e.key === 'End' ? 1 : -1;
    if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
    if (way) view.pan(-way * view.width * (e.shiftKey ? 0.9 : 0.15)); else if (k) view.zoom(k); else if (end >= 0) view.jump(end); else return;
    e.preventDefault(); glide = null; soon();
  }, opt);
}

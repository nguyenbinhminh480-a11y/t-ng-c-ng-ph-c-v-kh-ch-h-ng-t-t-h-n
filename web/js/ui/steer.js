// Dời một khung nhìn (view.js) bằng mọi cách quen tay: vuốt hoặc kéo, nhấc tay thì trôi thêm theo đà; chụm hai ngón, hoặc giữ Ctrl rồi lăn chuột, để phóng;
// lăn ngang; phím mũi tên, cộng, trừ; chạm dải thu nhỏ dưới đáy để nhảy; chạm hai lần để xem trọn. Vuốt dọc vẫn là cuộn trang: touch-action trong style.css giao hướng đó cho trình duyệt.
import { track, WAY } from './dom.js';

const COAST = 325, REST = 60, TWICE = 320; // mili giây: đà tắt dần trong chừng này; đứng tay chừng này rồi mới nhấc thì không trôi; hai lần chạm liền nhau
const FASTEST = 4, ZOOM = { '+': 1.25, '=': 1.25, '-': 0.8, _: 0.8 }; // điểm mỗi mili giây

// el: phần tử nghe, là chính canvas hay danh sách chứa nhiều canvas. foot: dải thu nhỏ và hàng giờ cao mấy điểm, tính từ đáy canvas.
// paint(moving): vẽ lại, mỗi khung hình nhiều nhất một lần; moving: còn đang chuyển động, nên chỉ cần vẽ những hình đang ở trên màn. ends: phím Home, End có đưa tới hai đầu dãy không.
export function steer(el, view, { foot, paint, ends = false }) {
  const fingers = new Map(); // những ngón đang chạm -> chỗ của nó lúc này
  let frame = 0, glide = null, last = null; // khung hình đã hẹn; đà đang trôi; lần chạm trước
  const soon = () => { frame ||= requestAnimationFrame(tick); };
  function tick() {
    frame = 0;
    if (glide?.turn !== view.turn) glide = null;
    if (glide) {
      const to = glide.far * (1 - Math.exp((glide.since - performance.now()) / COAST)), free = view.pan(to - glide.gone);
      glide.gone = to;
      if (!free || Math.abs(glide.far - to) < 4) glide = null; // còn chưa tới 4 điểm là đang nhích chưa tới 0,2 điểm mỗi khung hình: mắt đã thấy đứng yên
    }
    paint(!!glide || fingers.size > 0);
    if (glide) soon();
  }

  el.addEventListener('pointerdown', e => {
    const canvas = e.target.closest('canvas');
    if (!canvas || e.button) return;
    if (e.isPrimary) fingers.clear(); // ngón đầu tiên của một lượt chạm mới: ngón nào còn sót lại là do trình duyệt quên báo đã nhấc
    const hand = e.pointerType !== 'mouse', box = canvas.getBoundingClientRect(), me = { x: e.clientX - box.left, y: e.clientY - box.top, trail: [], moved: false, alone: !fingers.size }, low = view.part < 1 && me.y > box.height - foot;
    const middle = (view.left + view.vis / 2 - view.from) / (view.to - view.from) * box.width, hold = Math.abs(me.x - middle) * 2 < view.part * box.width ? me.x - middle : 0; // cầm trúng ô sáng thì giữ nguyên chỗ cầm
    for (const f of fingers.values()) f.alone = false;
    glide = null; fingers.set(e.pointerId, me); canvas.setPointerCapture(e.pointerId);
    track(el, e, m => {
      const x = m.clientX - box.left, y = m.clientY - box.top, t = performance.now(), other = [...fingers.values()].find(f => f !== me);
      if (!me.moved && !other && hand && Math.abs(y - me.y) > Math.abs(x - me.x)) fingers.delete(e.pointerId); // vuốt dọc: của trang
      if (!fingers.has(e.pointerId)) return;
      if (low && !other) view.jump((x - hold) / box.width);
      else if (!me.moved) me.trail = [[t, x]]; // qua ngưỡng chạm rồi mới tính từ đây, để hình không giật một đoạn bằng cái ngưỡng đó
      else if (other) {
        const wide = (a, b) => Math.max(24, Math.hypot(a - other.x, b - other.y)), was = (me.x + other.x) / 2, mid = (x + other.x) / 2;
        view.pan(mid - was); view.zoom(wide(x, y) / wide(me.x, me.y), mid); me.trail = [[t, x]]; other.trail = [];
      } else { view.pan(x - me.x); me.trail.push([t, x]); while (t - me.trail[0][0] > 100) me.trail.shift(); }
      Object.assign(me, { x, y, moved: true });
      soon();
    }, how => {
      const now = performance.now(), [t, x] = me.trail[0] ?? [now, me.x], since = me.trail.at(-1)?.[0] ?? -Infinity;
      fingers.delete(e.pointerId);
      let changed = me.moved;
      if (how === 'tap') changed = me.alone && tap(me, now, low, box.width);
      else if (how === 'drag' && hand && !low && !fingers.size && now - since < REST && since > t && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
        const speed = (me.x - x) / (since - t);
        glide = { far: Math.max(-FASTEST, Math.min(FASTEST, speed)) * COAST, gone: 0, since: now, turn: view.turn };
      }
      if (changed) soon();
    });
  });
  // Vuốt ngang và chụm là của hình, phải nói cho trình duyệt biết. Không thì Chrome tưởng trang đang trôi theo đà, và lần chạm kế tiếp vào bất cứ nút nào cũng bị coi là chạm để dừng đà.
  el.addEventListener('touchmove', e => { if (fingers.size > 1 || [...fingers.values()].some(f => f.moved)) e.preventDefault(); }, { passive: false });

  // Chạm tại chỗ. -> có làm hình đổi không
  function tap({ x, y }, now, low, width) {
    const twice = !low && last && now - last.now < TWICE && Math.hypot(x - last.x, y - last.y) < 30;
    last = twice || low ? null : { x, y, now };
    if (low) view.jump(x / width); else if (twice) view.toggle(x);
    return low || !!twice;
  }

  el.addEventListener('wheel', e => {
    const canvas = e.target.closest('canvas'), unit = e.deltaMode ? 16 : 1, side = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (!canvas) return;
    if (e.ctrlKey || e.metaKey) view.zoom(Math.exp(-Math.max(-50, Math.min(50, e.deltaY * unit)) / 100), e.clientX - canvas.getBoundingClientRect().left); else if (side) view.pan(-side * unit); else return;
    e.preventDefault(); glide = null; soon();
  }, { passive: false });

  el.addEventListener('keydown', e => {
    const way = WAY[e.key]?.[0], k = ZOOM[e.key], end = ends && { Home: 0, End: 1 }[e.key];
    if (e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
    if (way) view.pan(-way * view.width * (e.shiftKey ? 0.9 : 0.15)); else if (k) view.zoom(k); else if (end === 0 || end === 1) view.jump(end); else return;
    e.preventDefault(); glide = null; soon();
  });
}

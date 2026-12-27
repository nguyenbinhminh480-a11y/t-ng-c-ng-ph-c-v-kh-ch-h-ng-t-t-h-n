// Khung nhìn trượt trên dãy nến dài: nến không bao giờ bé tới mức không ra dáng, vuốt đi đâu cũng không lạc ra ngoài dãy, và đang xem chỗ nào thì đứng yên ở chỗ đó.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLEAR, EASY, View } from '../web/js/ui/view.js';
import { steer } from '../web/js/ui/steer.js';
import { dice } from './draw-chart.js';

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} khác ${b}`);
const lay = (view, n, ahead, width) => view.lay({ to: n + ahead, width, pin: n });

test('mẫu dài mấy, màn hẹp mấy thì mỗi nến vẫn đủ rộng để nhìn ra dáng; dãy nào vừa khổ thì hiện trọn', () => {
  for (const width of [262, 332, 374, 607, 1400]) for (const n of [1, 5, 40, 64, 100, 300, 700, 5000]) for (const ahead of [1, 12, n, 600]) {
    const view = lay(new View(), n, ahead, width), all = n + ahead, at = `${n}+${ahead} nến, rộng ${width}`;
    assert.ok(view.step >= CLEAR, `${at}: mỗi nến chỉ rộng ${view.step.toFixed(2)} điểm`);
    if (width / all >= CLEAR) near(view.vis, all, `${at}: vừa khổ thì phải hiện trọn`); else { assert.equal(view.step, EASY); assert.ok(view.left <= n && view.left + view.vis >= n, `${at}: chỗ nối giữa đoạn giống và phần sau đó phải nằm trong hình`); }
    assert.ok(view.left >= 0 && view.left + view.vis <= all + 1e-9, `${at}: hở ra ngoài dãy`);
  }
});

test('vuốt bao nhiêu thì hình đi đúng bấy nhiêu, tới hai đầu dãy thì dừng, và nến nào cũng tới xem được', () => {
  const view = lay(new View(), 300, 300, 374), from = view.left;
  assert.equal(view.moved, false); assert.ok(view.pan(60)); near(view.left, from - 60 / view.step, 'kéo sang phải thì thấy nến cũ hơn'); assert.ok(view.moved);
  view.pan(-60); near(view.left, from, 'kéo trả lại thì về chỗ cũ');
  assert.ok(view.pan(1e6)); assert.equal(view.left, 0); assert.equal(view.pan(5), false, 'hết nến cũ thì báo là không đi được nữa, để đà trôi dừng lại');
  view.pan(-1e6); near(view.left + view.vis, 600, 'tới cuối dãy'); assert.equal(view.pan(-5), false);
  const rnd = dice(11); for (let k = 0; k < 2000; k++) { if (rnd() < 0.5) view.pan((rnd() - 0.5) * 900); else view.zoom(0.5 + rnd() * 1.5, rnd() * 374); assert.ok(view.left >= 0 && view.left + view.vis <= 600 + 1e-9 && view.step > 0, `bước ${k}`); }
});

test('phóng thì nến nằm dưới ngón tay đứng yên; thu nhỏ hết cỡ là thấy cả dãy', () => {
  const view = lay(new View(), 200, 200, 374), under = x => view.left + x / view.step;
  for (const [k, x] of [[1.5, 100], [1.3, 300], [0.7, 187], [2, 10]]) { const was = under(x); view.zoom(k, x); near(under(x), was, `phóng ${k} lần quanh ${x}`); }
  view.zoom(1e-9, 200); near(view.vis, 400, 'thu nhỏ hết cỡ'); assert.equal(view.left, 0);
  view.zoom(1e9, 200); assert.ok(view.step <= 40 && view.step >= 20, `phóng to hết cỡ thì một nến rộng ${view.step} điểm`);
});

test('nến trực tiếp: chưa vuốt thì luôn đứng ở nến mới nhất; đã vuốt về trước thì nến mới tới cũng không làm hình nhúc nhích', () => {
  // Trang giữ 320 nến gần nhất: có nến mới thì cây cũ nhất bị bỏ, nên cả dãy dời đi một ô.
  const view = new View(), at = base => view.lay({ from: base, to: base + 322.5, width: 380, show: 300 });
  at(1000); assert.equal(view.step, EASY); near(view.left + view.vis, 1322.5, 'nến mới nhất sát mép phải'); at(1001); near(view.left + view.vis, 1323.5, 'có nến mới thì đi theo');
  view.pan(600); const was = view.left; for (let k = 2; k < 40; k++) { at(1000 + k); near(view.left, was, 'đang xem quá khứ mà hình tự trôi'); }
  view.pan(-1e6); assert.equal(view.moved, false, 'vuốt trở lại tới nến mới nhất thì lại đi theo nến mới'); at(1100); near(view.left + view.vis, 1422.5, 'nến mới nhất');
  view.pan(900); view.home(); assert.equal(view.moved, false); near(view.left + view.vis, 1422.5, 'nút về nến mới nhất');
  // Kho đưa thêm nến cũ vào đầu dãy: đang xem đâu vẫn ở đó, và vuốt được xa hơn.
  view.pan(1e6); near(view.left, 1100, 'hết nến đang có'); view.lay({ from: 100, to: 1422.5, width: 380, show: 300 }); near(view.left, 1100, 'thêm nến cũ'); view.pan(1e6); near(view.left, 100, 'đi tiếp được');
});

test('chạm hai lần: xem cả đoạn, chạm lần nữa thì về cỡ dễ nhìn; đoạn vốn đã hiện trọn thì phóng to quanh chỗ chạm', () => {
  const long = lay(new View(), 300, 300, 374), { step, left } = long;
  long.toggle(100); near(long.vis, 600, 'cả đoạn'); long.toggle(100); near(long.step, step, 'về cỡ cũ'); near(long.left, left, 'về chỗ cũ');
  long.pan(200); long.toggle(100); near(long.left, left, 'đã vuốt đi thì chạm hai lần là về chỗ ban đầu');
  const short = lay(new View(), 40, 40, 374), was = short.left + 300 / short.step; short.toggle(300); assert.ok(short.step > 8); near(short.left + 300 / short.step, was, 'quanh chỗ chạm'); short.toggle(5); near(short.vis, 80, 'về trọn đoạn');
  const live = new View(); live.lay({ from: 50, to: 372.5, width: 380, show: 300 }); live.toggle(9); near(live.vis, 300, 'trọn mẫu, không phải trọn mọi nến đang giữ'); near(live.left + live.vis, 372.5, 'vẫn ở nến mới nhất');
});

test('xoay ngang máy, đổi số nến: khung nhìn tự chọn lại, chỗ đã vuốt tới thì giữ', () => {
  const view = lay(new View(), 100, 100, 374); assert.equal(view.step, EASY); lay(view, 100, 100, 900); near(view.vis, 200, 'màn rộng thì hiện trọn'); lay(view, 100, 100, 374);
  view.pan(150); const was = view.left; lay(view, 100, 100, 800); near(view.left, Math.min(was, 200 - view.vis), 'giữ mép trái, trong phạm vi còn đi được'); view.reset(); lay(view, 100, 100, 374); assert.equal(view.moved, false); assert.equal(view.step, EASY);
});

// Phần tử giả nhận sự kiện con trỏ, và đồng hồ giả chạy từng khung hình 16 mili giây.
function stage(t, { width = 374, height = 150, n = 300, foot = 36, reduce = false } = {}) {
  const on = new Map(), old = { requestAnimationFrame: globalThis.requestAnimationFrame, performance: globalThis.performance, matchMedia: globalThis.matchMedia }, canvas = { getBoundingClientRect: () => ({ left: 10, top: 20, width, height }), setPointerCapture() {}, closest: () => canvas };
  let now = 0, wait = null; const paints = [], view = lay(new View(), n, n, width);
  Object.assign(globalThis, { requestAnimationFrame: f => { wait = f; return 1; }, matchMedia: () => ({ matches: reduce }) }); Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: { now: () => now } }); t.after(() => { Object.assign(globalThis, old); });
  const el = { addEventListener(type, f, { signal } = {}) { const all = on.get(type) ?? on.set(type, new Set()).get(type); all.add(f); signal?.addEventListener('abort', () => all.delete(f)); } };
  const frames = (count = 1) => { let k = 0; for (; k < count && wait; k++) { now += 16; const f = wait; wait = null; f(now); } return k; };
  const send = (type, props = {}) => { const e = { target: canvas, button: 0, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 0, clientY: 60, deltaX: 0, deltaY: 0, deltaMode: 0, stopped: false, preventDefault() { this.stopped = true; }, ...props }; for (const f of on.get(type) ?? []) f(e); return e; };
  steer(el, view, { foot, paint: moving => { paints.push(moving); lay(view, n, n, width); } });
  const swipe = (from, to, steps = 6, id = 1) => { send('pointerdown', { clientX: from, pointerId: id }); for (let k = 1; k <= steps; k++) { send('pointermove', { clientX: from + (to - from) * k / steps, pointerId: id }); frames(); } };
  return { view, send, frames, swipe, paints, el, canvas, idle: () => frames(1000), pass: ms => { now += ms; } };
}

test('vuốt: hình đi theo ngón tay, nhấc tay lúc đang nhanh thì trôi thêm rồi dừng hẳn, dừng tay rồi mới nhấc thì đứng yên', t => {
  const { view, send, swipe, frames, idle, paints, pass } = stage(t), from = view.left;
  swipe(200, 260, 10); const gone = (from - view.left) * view.step; assert.ok(gone > 47.9 && gone <= 60, `ngón tay đi 60 điểm, hình đi ${gone.toFixed(1)}`); // 8 điểm đầu để biết là vuốt chứ không phải chạm
  pass(200); send('pointerup', { clientX: 260 }); idle(); near((from - view.left) * view.step, gone, 'đã dừng tay thì không trôi'); assert.equal(paints.at(-1), false, 'xong thì phải báo để vẽ nốt mọi hình');
  const was = view.left; swipe(300, 150, 5); const held = view.left; send('pointerup', { clientX: 150 }); const count = idle(); assert.ok((view.left - held) * view.step > 150, `chỉ trôi thêm ${((view.left - held) * view.step).toFixed(0)} điểm`); assert.ok(count > 30 && count < 200, `trôi trong ${count} khung hình`); assert.ok(view.left > was); assert.equal(paints.at(-1), false);
  swipe(100, 300, 4); send('pointerup', { clientX: 300 }); frames(3); send('pointerdown', { clientX: 200 }); const stop = view.left; idle(); near(view.left, stop, 'đang trôi mà chạm vào thì đứng lại ngay'); send('pointerup', { clientX: 200 });
  frames(5); assert.equal(frames(), 0, 'đứng yên rồi thì không được vẽ thêm khung hình nào');
});

test('vuốt nhanh tới mức trình duyệt gộp cả cú vuốt thành một lần báo thì hình vẫn đi đủ, và vẫn trôi theo đà', t => {
  for (const [kind, slop] of [['touch', 8], ['mouse', 2]]) {
    const { view, send, frames, idle, pass } = stage(t), hand = { pointerType: kind }, was = view.left;
    send('pointerdown', { ...hand, clientX: 100 }); pass(40); send('pointermove', { ...hand, clientX: 220, clientY: 66 }); frames();
    near((was - view.left) * view.step, 120 - slop * 120 / Math.hypot(120, 6), kind); const held = view.left; send('pointerup', { ...hand, clientX: 220, clientY: 66 }); idle();
    if (kind === 'touch') assert.ok((held - view.left) * view.step > 300, `ngón tay đi 3 điểm mỗi mili giây mà chỉ trôi thêm ${((held - view.left) * view.step).toFixed(0)} điểm`); else near(view.left, held, 'chuột thì buông là đứng');
  }
});

test('vuốt dọc là của trang: hình đứng yên và không chặn cuộn; vuốt ngang là của hình: chặn, để trình duyệt khỏi tưởng trang đang trôi mà nuốt mất lần chạm kế tiếp', t => {
  const { view, send, frames, idle } = stage(t), was = view.left, go = (x, y) => { send('pointermove', { clientX: x, clientY: y }); const { stopped } = send('touchmove'); frames(); return stopped; };
  send('pointerdown', { clientX: 200, clientY: 60 }); assert.equal(go(203, 63), false, 'chưa qua ngưỡng chạm'); for (const [x, y] of [[205, 75], [212, 100], [260, 130]]) assert.equal(go(x, y), false, 'vuốt dọc mà bị chặn thì trang không cuộn được'); send('pointerup', { clientX: 260, clientY: 130 }); idle(); near(view.left, was, 'vuốt dọc');
  send('pointerdown', { clientX: 200, clientY: 60 }); assert.equal(go(212, 66), true); assert.equal(go(240, 120), true, 'đã nhận là vuốt ngang thì giữ tới lúc nhấc tay'); near((was - view.left) * view.step, 40 - 8 * 12 / Math.hypot(12, 6), 'vuốt ngang'); send('pointercancel'); idle();
  send('pointerdown', { pointerId: 1, clientX: 150, clientY: 60 }); send('pointerdown', { pointerId: 2, clientX: 200, clientY: 60, isPrimary: false }); assert.equal(send('touchmove').stopped, true, 'hai ngón là chụm, không phải cuộn trang');
});

test('đang trôi mà bấm về nến mới nhất hay đổi sang dãy khác thì đà cũ phải bỏ, không kéo hình đi tiếp', t => {
  for (const act of ['home', 'reset']) {
    const { view, send, swipe, frames, idle } = stage(t); swipe(100, 300, 4); send('pointerup', { clientX: 300 }); frames(3); assert.ok(view.moved);
    view[act](); lay(view, 300, 300, 374); const rest = view.left; idle(); near(view.left, rest, act); assert.equal(view.moved, false, act);
  }
});

test('máy đặt giảm chuyển động thì không trôi theo đà; trình duyệt cắt ngang để cuộn trang thì thôi ngay', t => {
  const { view, send, swipe, idle } = stage(t, { reduce: true }); swipe(300, 150, 3); const held = view.left; send('pointerup', { clientX: 150 }); idle(); near(view.left, held, 'giảm chuyển động');
  swipe(100, 200, 3); const cut = view.left; send('pointercancel'); send('pointermove', { clientX: 300 }); idle(); near(view.left, cut, 'đã bị cắt ngang mà vẫn đi theo ngón tay');
});

test('chụm hai ngón thì phóng quanh giữa hai ngón; nhấc một ngón thì ngón kia kéo tiếp, không giật', t => {
  const { view, send, frames, idle } = stage(t), step = view.step, move = (id, x) => { send('pointermove', { pointerId: id, clientX: x, isPrimary: id === 1 }); frames(); };
  send('pointerdown', { pointerId: 1, clientX: 160 }); send('pointerdown', { pointerId: 2, clientX: 220, isPrimary: false }); const mid = () => view.left + (190 - 10) / view.step, was = mid();
  for (let k = 1; k <= 10; k++) { move(1, 160 - 6 * k); move(2, 220 + 6 * k); } assert.ok(view.step > 2 * step, `mới phóng ${(view.step / step).toFixed(2)} lần`); assert.ok(Math.abs(mid() - was) < 1.5, `chỗ giữa hai ngón trôi mất ${(mid() - was).toFixed(2)} nến`);
  send('pointerup', { pointerId: 2, clientX: 280, isPrimary: false }); const left = view.left; move(1, 101); assert.ok(Math.abs(view.left - left) * view.step < 2, 'nhấc một ngón mà hình giật'); move(1, 131); near((left - view.left) * view.step, 31, 'ngón còn lại kéo tiếp'); send('pointerup', { pointerId: 1, clientX: 131 }); idle();
});

test('hình không đổi thì không vẽ lại: chạm một cái, hay chạm vào hình để cuộn trang, đều không tốn gì; kéo bằng chuột thì buông là đứng, không trôi', t => {
  const { view, send, idle, paints, pass, frames } = stage(t); send('pointerdown', { clientX: 200 }); send('pointerup', { clientX: 200 }); pass(900); send('pointerdown', { clientX: 200, clientY: 60 }); send('pointermove', { clientX: 202, clientY: 90 }); send('pointercancel'); idle(); assert.deepEqual(paints, []);
  const mouse = { pointerType: 'mouse', pointerId: 9 }; send('pointerdown', { ...mouse, clientX: 100 }); for (let k = 1; k <= 5; k++) { send('pointermove', { ...mouse, clientX: 100 + 40 * k, clientY: 60 + 50 * k }); frames(); } const held = view.left; assert.ok(view.moved, 'chuột kéo chéo vẫn là kéo'); send('pointerup', { ...mouse, clientX: 300 }); idle(); near(view.left, held, 'chuột'); assert.equal(paints.at(-1), false);
  // Đặt hai ngón rồi nhấc lên mà chưa chụm: đó không phải hai lần chạm.
  const { step } = view; pass(900); for (const id of [1, 2]) send('pointerdown', { pointerId: id, clientX: 150 + 10 * id, isPrimary: id === 1 }); for (const id of [1, 2]) send('pointerup', { pointerId: id, clientX: 150 + 10 * id, isPrimary: id === 1 }); idle(); assert.equal(view.step, step); near(view.left, held, 'hai ngón cùng chạm');
});

test('dải thu nhỏ: chạm đâu thì tới đó, kéo ô sáng thì đi theo tay; chạm hai lần trên nến thì xem cả đoạn', t => {
  const { view, send, idle, pass, frames } = stage(t), tap = (x, y) => { send('pointerdown', { clientX: x + 10, clientY: y + 20 }); send('pointerup', { clientX: x + 10, clientY: y + 20 }); idle(); };
  tap(374 / 4, 140); near(view.left + view.vis / 2, 150, 'một phần tư dải là một phần tư đoạn'); tap(0, 140); assert.equal(view.left, 0); tap(374, 140); near(view.left + view.vis, 600, 'cuối dải');
  tap(187, 140); send('pointerdown', { clientX: 197 + 5, clientY: 160 }); for (const x of [212, 230, 260]) { send('pointermove', { clientX: x, clientY: 160 }); frames(); } near(view.left + view.vis / 2, (260 - 10 - 5) / 374 * 600, 'ô sáng đi đúng theo tay, giữ nguyên chỗ đang cầm'); send('pointerup', { clientX: 260, clientY: 160 }); const rest = view.left; idle(); near(view.left, rest, 'kéo dải thì không trôi');
  view.reset(); lay(view, 300, 300, 374); pass(1000); tap(100, 40); near(view.vis, 374 / EASY, 'mới chạm một lần thì chưa làm gì'); pass(100); tap(103, 42); near(view.vis, 600, 'chạm hai lần'); pass(1000); tap(100, 40); near(view.vis, 600, 'chạm lần thứ ba, cách xa, là lần đầu của cặp mới'); pass(900); tap(100, 40); near(view.vis, 600, 'hai lần chạm cách nhau lâu thì không phải chạm đúp');
});

test('chuột và bàn phím làm được mọi việc ngón tay làm: lăn ngang thì dời, giữ Ctrl thì phóng, lăn dọc vẫn là cuộn trang', t => {
  const { view, send, idle, el } = stage(t), was = view.left;
  assert.equal(send('wheel', { deltaY: 100 }).stopped, false, 'lăn dọc phải để cho trang cuộn'); idle(); near(view.left, was, 'lăn dọc');
  assert.ok(send('wheel', { deltaX: 60 }).stopped); idle(); near((view.left - was) * view.step, 60, 'lăn sang phải thì xem nến mới hơn'); send('wheel', { deltaY: -60, shiftKey: true }); idle(); near(view.left, was, 'giữ Shift thì lăn dọc thành ngang');
  const { step } = view; assert.ok(send('wheel', { deltaY: -100, ctrlKey: true, clientX: 200 }).stopped); idle(); assert.ok(view.step > step); send('wheel', { deltaY: 100, ctrlKey: true, clientX: 200 }); idle(); near(view.step, step, 'lăn ngược lại thì về cỡ cũ');
  const key = (k, more) => send('keydown', { key: k, target: el, ...more }), at = view.left; assert.ok(key('ArrowLeft').stopped); idle(); assert.ok(view.left < at, 'mũi tên trái xem nến cũ hơn'); key('ArrowRight'); idle(); near(view.left, at, 'mũi tên phải trả lại'); key('+'); idle(); assert.ok(view.step > step); key('-'); idle(); near(view.step, step, 'cộng rồi trừ');
  assert.equal(key('ArrowUp').stopped, false); assert.equal(key('ArrowLeft', { altKey: true }).stopped, false, 'Alt + trái là quay lại trang trước, không được cướp'); assert.equal(send('keydown', { key: 'ArrowLeft', target: {} }).stopped, false, 'phím bấm ở phần tử khác');
  send('pointerdown', { button: 2, clientX: 100 }); send('pointermove', { clientX: 200 }); idle(); near(view.left, at, 'chuột phải không phải là kéo');
  assert.doesNotThrow(() => { send('pointerdown', { target: null }); send('pointerdown', { target: {} }); send('wheel', { target: {} }); }, 'đích sự kiện không phải Element (ví dụ Text node) không được gây TypeError');
});

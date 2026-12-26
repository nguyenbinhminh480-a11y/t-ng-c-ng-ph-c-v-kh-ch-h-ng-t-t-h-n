// Bản của trang. Service worker (sw.js) giữ trọn một bản trên máy; ở đây là việc bật nó, hỏi xem có bản mới chưa, và đổi sang bản mới.
// Chỉ có ở trang đã đóng dấu lúc đăng (tools/stamp.mjs). Chạy thử trong repo hay trên claude.ai thì mọi hàm ở đây không làm gì.
import { late, pull } from './net.js';
import { hidden, onWake } from './page.js';
import { hear, say as shout } from './tabs.js';
import { script } from './trust.js';

const EVERY = 36e5, TURN = 3000; // trang mở suốt ngày thì mỗi giờ hỏi lại một lần
export const version = globalThis.document?.documentElement.dataset.version;
const sw = version && navigator.serviceWorker, was = !!sw?.controller; // was: trang này được mở từ bản giữ trên máy
const TWICE = 'nạp lần nữa', twice = !!sw && !was && history.state === TWICE;
let turned = false;
if (twice) history.replaceState(null, '');
if (was) { // đổi bản thì tab nào cũng nạp lại, vì mã của hai bản không được trộn với nhau
  sw.addEventListener('controllerchange', () => { turned = true; location.reload(); });
  hear('bản', () => leave());
}

const entry = () => sw.getRegistration().catch(() => undefined);
export const held = async () => !!sw && !!(await entry())?.active; // đã giữ trọn một bản trên máy, nên mở lại được khi mất mạng
const install = () => sw.register(script('sw.js'), { updateViaCache: 'none' });
const past = (w, ...states) => new Promise(ok => {
  if (!states.includes(w.state)) { ok(w.state !== 'redundant'); return; }
  const see = () => {
    if (states.includes(w.state)) return;
    w.removeEventListener('statechange', see);
    ok(w.state !== 'redundant');
  };
  w.addEventListener('statechange', see);
}); // chờ w qua khỏi những trạng thái này. -> false nếu nó bị bỏ
const done = w => past(w, 'installing');
const say = (w, what, ms = 2000) => late(new Promise(ok => { const { port1, port2 } = new MessageChannel(); port1.onmessage = e => ok(e.data); w.postMessage(what, [port2]); }), ms).catch(() => false);

// Bản chờ đã nhận lời lên thay. Thường chưa tới 1 giây sau là có controllerchange. Nhưng nếu đúng lúc đó trang còn đang xin tệp thì Chrome để
// bản cũ làm tiếp, có khi tới vài phút. Quá TURN thì bỏ hẳn bản cũ. Mất mạng thì để yên, trang cũ vẫn chạy.
async function turn() {
  await new Promise(ok => { setTimeout(ok, TURN); });
  if (turned) return;
  try { await pull(new URL('../../sw.js', import.meta.url), { cache: 'no-store' }, false); } catch { return; }
  await (await entry())?.unregister();
  shout('bản'); leave();
}
// Rời bản đã bỏ. Lần nạp này lấy thẳng từ máy chủ, có thể lẫn vài tệp cũ mà trình duyệt đang nhớ tạm, nên cài xong bản mới thì keep() nạp lần nữa.
function leave() { history.replaceState(TWICE, ''); location.reload(); }

// Lúc trang vừa mở: lần trước đã tải xong một bản mới, mà không có tab nào khác đang chạy bản cũ, thì đổi luôn.
export async function settle() {
  const next = was && (await entry())?.waiting;
  if (next && await say(next, 'đổi nếu một mình')) await turn();
}
// Bật việc giữ bản trên máy. onFresh(): vừa tải xong trọn một bản mới, chờ người dùng đồng ý.
export async function keep(onFresh) {
  if (!sw) return;
  const reg = await install();
  if (twice && await past(reg.installing ?? reg.waiting ?? reg.active, 'installing', 'installed', 'activating')) { location.reload(); return; }
  const tell = async w => { if (was && w && await done(w)) onFresh(); };
  tell(reg.installing ?? reg.waiting);
  reg.addEventListener('updatefound', () => tell(reg.installing));
  let last = was ? 0 : Date.now();
  const look = () => { if (!hidden() && Date.now() - last > EVERY) { last = Date.now(); reg.update().catch(() => {}); } }; // mất mạng thì lần sau hỏi lại
  look(); onWake(look); setInterval(look, 6e4);
}
export async function swap() {
  const next = (await entry())?.waiting;
  if (next && await say(next, 'đổi', 10000)) await turn(); else location.reload();
}
// Trang không mở được: nếu máy chủ đã có bản khác thì đổi sang đó ngay. -> false nếu không có.
export async function rescue() {
  const reg = was && await entry();
  if (!reg) return false;
  return late((async () => {
    await reg.update();
    const next = reg.installing ?? reg.waiting;
    if (!next || !await done(next) || !await say(next, 'đổi')) return false;
    turn();
    return true;
  })(), 20000).catch(() => false);
}

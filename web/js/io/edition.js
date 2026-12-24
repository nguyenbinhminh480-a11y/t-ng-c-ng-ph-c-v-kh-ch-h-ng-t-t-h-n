// Bản của trang. Service worker (sw.js) giữ trọn một bản trên máy; ở đây là việc bật nó, hỏi xem có bản mới chưa, và đổi sang bản mới.
// Chỉ có ở trang đã đóng dấu lúc đăng (tools/stamp.mjs). Chạy thử trong repo hay trên claude.ai thì mọi hàm ở đây không làm gì.
import { late } from './net.js';
import { onWake } from './page.js';

const EVERY = 36e5; // trang mở suốt ngày thì mỗi giờ hỏi lại một lần
export const version = globalThis.document?.documentElement.dataset.version;
const sw = version && navigator.serviceWorker, was = !!sw?.controller; // was: trang này được mở từ bản giữ trên máy
if (was) sw.addEventListener('controllerchange', () => location.reload()); // tab nào cũng nạp lại, vì mã của hai bản không được trộn với nhau

const entry = () => sw.getRegistration().catch(() => undefined);
export const held = async () => !!sw && !!(await entry())?.active; // đã giữ trọn một bản trên máy, nên mở lại được khi mất mạng
const done = w => new Promise(ok => { const see = () => { if (w.state !== 'installing') ok(w.state !== 'redundant'); }; w.addEventListener('statechange', see); see(); });
const say = (w, what) => late(new Promise(ok => { const { port1, port2 } = new MessageChannel(); port1.onmessage = e => ok(e.data); w.postMessage(what, [port2]); }), 2000).catch(() => false);

// Lúc trang vừa mở: lần trước đã tải xong một bản mới, mà không có tab nào khác đang chạy bản cũ, thì đổi luôn.
export async function settle() {
  const next = was && (await entry())?.waiting;
  if (next && await say(next, 'đổi nếu một mình')) await new Promise(ok => { setTimeout(ok, 3000); }); // trang được nạp lại trong lúc này
}
// Bật việc giữ bản trên máy. onFresh(): vừa tải xong trọn một bản mới, chờ người dùng đồng ý.
export async function keep(onFresh) {
  if (!sw) return;
  const reg = await sw.register(new URL('../../sw.js', import.meta.url), { updateViaCache: 'none' });
  const tell = async w => { if (was && w && await done(w)) onFresh(); };
  tell(reg.installing ?? reg.waiting);
  reg.addEventListener('updatefound', () => tell(reg.installing));
  let last = was ? 0 : Date.now();
  const look = () => { if (Date.now() - last > EVERY) { last = Date.now(); reg.update().catch(() => {}); } }; // mất mạng thì lần sau hỏi lại
  look(); onWake(look); setInterval(look, 6e4);
}
export async function swap() {
  const next = (await entry())?.waiting;
  if (!next || !await say(next, 'đổi')) location.reload();
}
// Trang không mở được: nếu máy chủ đã có bản khác thì đổi sang đó ngay. -> false nếu không có.
export async function rescue() {
  const reg = was && await entry();
  if (!reg) return false;
  return late((async () => {
    await reg.update();
    const next = reg.installing ?? reg.waiting;
    return !!next && await done(next) && say(next, 'đổi');
  })(), 20000).catch(() => false);
}

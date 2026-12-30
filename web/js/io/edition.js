// Bản của trang. Service worker (sw.js) giữ trọn một bản trên máy; ở đây là việc bật nó, hỏi xem có bản mới chưa, và đổi sang bản mới.
// @scar SCAR-SW-04 | Đau: tab mở lần đầu giữ was=false và onWake bị hãm 1 giờ nên không báo Có bản mới | Bẫy: khoá tell() theo was và dùng chung ngưỡng EVERY cho onWake
// @reflex Dùng (was || reg.active) cho tell(), tách ngưỡng WAKE=60s cho onWake và đợi next kích hoạt ở turn(next) | Canh: tests/ui-edition.test.js
// Chỉ có ở trang đã đóng dấu lúc đăng (tools/stamp.mjs). Chạy thử trong repo hay trên claude.ai thì mọi hàm ở đây không làm gì.
import { late, pull } from './net.js';
import { hidden, onWake } from './page.js';
import { hear, say as shout } from './tabs.js';
import { script } from './trust.js';

const EVERY = 36e5; // trang mở suốt ngày thì mỗi giờ hỏi lại một lần
const WAKE = 6e4; // quay lại tab hoặc vừa có mạng lại thì chỉ hãm tối đa 1 phút giữa hai lần hỏi
const TURN = 3000;
export const version = globalThis.document?.documentElement.dataset['version'];
const sw = version ? navigator.serviceWorker : undefined;
const was = !!sw?.controller; // was: trang này được mở từ bản giữ trên máy
const TWICE = 'nạp lần nữa';
const twice = !!sw && !was && history.state === TWICE;
let turned = false;
if (twice) history.replaceState(null, '');
if (sw) { // đổi bản thì tab nào cũng nạp lại, vì mã của hai bản không được trộn với nhau
  if (was) {
    sw.addEventListener('controllerchange', () => {
      turned = true;
      location.reload();
    });
  }
  hear('bản', () => leave());
}

const entry = () => sw ? sw.getRegistration().catch(() => undefined) : Promise.resolve(undefined);
export const held = async () => !!sw && !!(await entry())?.active; // đã giữ trọn một bản trên máy, nên mở lại được khi mất mạng
const install = () => {
  if (!sw) throw new Error('Trình duyệt không hỗ trợ chạy ngoại tuyến');
  return sw.register(script('sw.js'), { updateViaCache: 'none' });
};
/** @param {ServiceWorker} w @param {...ServiceWorkerState} states @returns {Promise<boolean>} */
const past = (w, ...states) => new Promise(ok => {
  if (!states.includes(w.state)) {
    ok(w.state !== 'redundant');
    return;
  }
  const see = () => {
    if (states.includes(w.state)) return;
    w.removeEventListener('statechange', see);
    ok(w.state !== 'redundant');
  };
  w.addEventListener('statechange', see);
}); // chờ w qua khỏi những trạng thái này. -> false nếu nó bị bỏ
/** @param {ServiceWorker} w */
const done = w => past(w, 'installing');

/** @param {ServiceWorker} w @param {string} what @param {number} [ms] @returns {Promise<boolean>} */
function say(w, what, ms = 2000) {
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise(ok => {
    port1.onmessage = e => ok(Boolean(e.data));
    w.postMessage(what, [port2]);
  });
  return late(reply, ms).catch(() => false).finally(() => port1.close());
}

// Bản chờ đã nhận lời lên thay. Thường chưa tới 1 giây sau là có controllerchange (hoặc bản mới kích hoạt trên tab mở lần đầu).
// Nhưng nếu đúng lúc đó trang còn đang xin tệp thì Chrome để bản cũ làm tiếp, có khi tới vài phút. Quá TURN thì bỏ hẳn bản cũ. Mất mạng thì để yên, trang cũ vẫn chạy.
/** @param {ServiceWorker | null} [next] */
async function turn(next) {
  await new Promise(ok => {
    const wait = setTimeout(ok, TURN);
    if (!was && next) {
      void (async () => {
        if (!await past(next, 'installed', 'activating') || turned) return;
        turned = true;
        clearTimeout(wait);
        location.reload();
        ok(undefined);
      })();
    }
  });
  if (turned) return;
  const swUrl = new URL('sw.js', globalThis.document?.baseURI ?? new URL('../../', import.meta.url));
  try {
    await pull(swUrl, { cache: 'no-store' }, false);
  } catch {
    return;
  }
  await (await entry())?.unregister();
  shout('bản');
  leave();
}

// Rời bản đã bỏ. Lần nạp này lấy thẳng từ máy chủ, có thể lẫn vài tệp cũ mà trình duyệt đang nhớ tạm, nên cài xong bản mới thì keep() nạp lần nữa.
function leave() {
  history.replaceState(TWICE, '');
  location.reload();
}

// Lúc trang vừa mở: lần trước đã tải xong một bản mới, mà không có tab nào khác đang chạy bản cũ, thì đổi luôn.
export async function settle() {
  const next = was ? (await entry())?.waiting : undefined;
  if (next && await say(next, 'đổi nếu một mình')) await turn(next);
}

/** Bật việc giữ bản trên máy. onFresh(): vừa tải xong trọn một bản mới, chờ người dùng đồng ý.
 * Trả về hàm huỷ để dọn lịch kiểm tra định kỳ và bộ nghe sự kiện khi cần thu hồi.
 * @param {() => void} onFresh @returns {Promise<() => void>} */
export async function keep(onFresh) {
  if (!sw) return () => {};
  const reg = await install();
  const current = reg.installing ?? reg.waiting ?? reg.active;
  if (twice && current && await past(current, 'installing', 'installed', 'activating')) {
    location.reload();
    return () => {};
  }
  let active = true;
  /** @type {ServiceWorker | null} */
  let notified = null;
  /** @param {ServiceWorker | null} w */
  const tell = async w => {
    if (!(was || reg.active) || !w || w === reg.active || w === notified) return;
    if (!await done(w) || !active || w === notified) return;
    notified = w;
    onFresh();
  };
  void tell(reg.installing ?? reg.waiting);
  const onUpdateFound = () => void tell(reg.installing);
  reg.addEventListener('updatefound', onUpdateFound);
  let last = was ? 0 : Date.now();
  /** @param {number} gap */
  const look = gap => {
    const now = Date.now();
    if (now < last) last = now;
    if (!hidden() && now - last >= gap) {
      last = now;
      reg.update().catch(() => {}); // mất mạng thì lần sau hỏi lại
    }
  };
  look(EVERY);
  const offWake = onWake(() => look(WAKE));
  const timer = setInterval(() => look(EVERY), 6e4);
  return () => {
    if (!active) return;
    active = false;
    clearInterval(timer);
    offWake();
    reg.removeEventListener?.('updatefound', onUpdateFound);
  };
}

export async function swap() {
  const next = (await entry())?.waiting;
  if (next && await say(next, 'đổi', 10000)) await turn(next);
  else location.reload();
}

// Trang không mở được: nếu máy chủ đã có bản khác thì đổi sang đó ngay. -> false nếu không có.
export async function rescue() {
  const reg = was ? await entry() : undefined;
  if (!reg) return false;
  return late((async () => {
    await reg.update();
    const next = reg.installing ?? reg.waiting;
    if (!next || !await done(next) || !await say(next, 'đổi')) return false;
    void turn(next);
    return true;
  })(), 20000).catch(() => false);
}

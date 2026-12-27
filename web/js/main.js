// Điểm vào của trang: dựng cổng đăng nhập bảo mật trước, chỉ nạp và mở giao diện chính sau khi xác thực thành công.
import * as edition from './io/edition.js';
import { thrifty } from './io/page.js';
import * as prefs from './io/prefs.js';
import { script } from './io/trust.js';
import { AuthService } from './service/auth.js';
import { oops } from './service/journal.js';
import { AuthGate } from './ui/auth-gate.js';

const worker = {
  url: script('js/worker.js'),
  here: async () => (await import('./service/jobs.js')).run,
};
const demo = async () => {
  try {
    const res = await fetch(new URL('../sample.webp', import.meta.url));
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
};
const free = () => (thrifty() ? 0 : 5e6);

/** @type {{ stop: () => void, resume: (reopen: boolean) => void } | null} */
let runtime = null;
let needsReopen = false;

addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));

/** @type {AuthGate | null} */
let gate = null;
const auth = new AuthService({
  onLock: reason => {
    runtime?.stop();
    if (reason === 'wipe') needsReopen = true;
    gate?.lock(reason);
  },
});

gate = new AuthGate(auth, {
  onUnlock: () => {
    if (!runtime) return;
    const reopen = needsReopen;
    needsReopen = false;
    runtime.resume(reopen);
  },
});

await edition.settle();
edition.keep(() => {
  void import('./ui/fresh.js').then(({ offer }) => offer(edition.swap)).catch(() => {});
}).catch(() => {});

await gate.waitUnlock();

// Phần lớn mã tải ở đây, sau khi đăng nhập. Thiếu một tệp thì để guard.js nói ra, nên tới đây mới báo là trang đã chạy được.
const { bootMatchScreen } = await import('./ui/match-screen.js').catch(e => {
  dispatchEvent(new ErrorEvent('error', { error: e }));
  throw e;
});
window.started?.();
runtime = await bootMatchScreen({
  prefs,
  demo,
  free,
  worker,
  dataUrl: new URL('../data/', import.meta.url),
  rescue: edition.rescue,
  isSignedIn: () => auth.signedIn,
});

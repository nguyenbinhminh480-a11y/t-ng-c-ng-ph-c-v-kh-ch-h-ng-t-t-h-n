// Điểm vào của trang: dựng cổng đăng nhập bảo mật trước, tải trước dữ liệu công khai ở nền khi nhập và chỉ mở giao diện chính sau khi xác thực thành công.
import * as edition from './io/edition.js';
import { hidden, thrifty } from './io/page.js';
import * as prefs from './io/prefs.js';
import { script } from './io/trust.js';
import { AuthService } from './service/auth.js';
import { oops } from './service/journal.js';
import { AuthGate } from './ui/auth-gate.js';

const worker = {
  url: script('js/worker.js'),
  here: async () => (await import('./service/jobs.js')).run,
};
const dataUrl = new URL('../data/', import.meta.url);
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
let settled = false;
let intentSeen = false;
/** @type {Promise<typeof import('./ui/match-screen.js')> | null} */
let matchModPromise = null;
/** @type {Promise<PrewarmedMatchData> | null} */
let prewarmPromise = null;

function loadMatchModule() {
  return matchModPromise ??= import('./ui/match-screen.js').catch(err => {
    matchModPromise = null;
    throw err;
  });
}

function startPrewarm() {
  if (!settled || runtime || auth.remainingLockMs() > 0) return null;
  if (!prewarmPromise) {
    prewarmPromise = loadMatchModule()
      .then(mod => mod.prewarmMatchData({ worker, dataUrl, prefetchLive: !thrifty() && !hidden() }))
      .catch(err => {
        prewarmPromise = null;
        throw err;
      });
    // Không hiện lỗi tải trước ở màn hình đăng nhập; nếu có lỗi tạm thời, bootMatchScreen sẽ tự mở lại sau khi đăng nhập.
    prewarmPromise.catch(() => {});
  }
  return prewarmPromise;
}

addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));

/** @type {AuthGate | null} */
let gate = null;
const auth = new AuthService({
  onLock: reason => {
    runtime?.stop();
    if (reason === 'wipe') {
      needsReopen = true;
      prewarmPromise = null;
    }
    gate?.lock(reason);
  },
});

gate = new AuthGate(auth, {
  onIntent: () => {
    intentSeen = true;
    startPrewarm();
  },
  onUnlock: () => {
    if (!runtime) return;
    const reopen = needsReopen;
    needsReopen = false;
    runtime.resume(reopen);
  },
});

window.started?.();
await edition.settle();
settled = true;
edition.keep(() => {
  void import('./ui/fresh.js').then(({ offer }) => offer(edition.swap)).catch(() => {});
}).catch(() => {});

if (intentSeen) {
  startPrewarm();
} else if (!auth.signedIn && auth.remainingLockMs() === 0) {
  const schedule = typeof requestIdleCallback === 'function'
    ? (/** @type {() => void} */ fn) => requestIdleCallback(fn, { timeout: 600 })
    : (/** @type {() => void} */ fn) => setTimeout(fn, 120);
  schedule(() => {
    if (!runtime && !auth.signedIn) startPrewarm();
  });
}

await gate.waitUnlock();

const pendingPrewarm = prewarmPromise;
prewarmPromise = null;
const { bootMatchScreen } = await loadMatchModule();
runtime = await bootMatchScreen({
  prefs,
  demo,
  free,
  worker,
  dataUrl,
  rescue: edition.rescue,
  isSignedIn: () => auth.signedIn,
  prewarmed: pendingPrewarm,
  onOnline: cb => addEventListener('online', cb),
});


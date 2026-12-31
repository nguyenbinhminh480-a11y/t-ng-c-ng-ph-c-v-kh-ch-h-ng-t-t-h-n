// Điểm vào: dựng cổng đăng nhập, tải trước nền và mở giao diện chính sau xác thực.
import * as edition from './io/edition.js';
import { hidden, thrifty } from './io/page.js';
import * as prefs from './io/prefs.js';
import { getPolicyError, script } from './io/trust.js';
import { AuthService } from './service/auth.js';
import { oops } from './service/journal.js';
import { AuthGate } from './ui/auth-gate.js';

const trustErr = getPolicyError();
if (trustErr) oops(trustErr, 'chính sách Trusted Types');

const worker = { url: script('js/worker.js'), here: async () => (await import('./service/jobs.js')).run };
const dataUrl = new URL('../data/', import.meta.url);
const demo = async () => {
  try { const res = await fetch(new URL('../sample.webp', import.meta.url), { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10_000) }); return res.ok ? await res.blob() : null; }
  catch { return null; }
};
const free = () => (thrifty() ? 0 : 5e6);

/** @type {{ stop: () => void, resume: (reopen: boolean) => void } | null} */ let runtime = null;
let needsReopen = false, settled = false, intentSeen = false;
/** @type {Promise<typeof import('./ui/match-screen.js')> | null} */ let matchModPromise = null;
/** @type {Promise<PrewarmedMatchData> | null} */ let prewarmPromise = null;

const loadMatchModule = () => (matchModPromise ??= import('./ui/match-screen.js').catch(err => { matchModPromise = null; throw err; }));

function startPrewarm() {
  if (!settled || runtime || auth.remainingLockMs() > 0) return null;
  if (!prewarmPromise) {
    prewarmPromise = loadMatchModule()
      .then(mod => mod.prewarmMatchData({ worker, dataUrl, prefetchLive: !thrifty() && !hidden() }))
      .catch(err => { prewarmPromise = null; throw err; });
    prewarmPromise.catch(() => {});
  }
  return prewarmPromise;
}

function dropPrewarm() {
  const stale = prewarmPromise;
  prewarmPromise = null;
  if (!stale) return;
  void (async () => {
    try {
      const warm = await stale;
      const shelves = new Set(Object.values(warm.stores).map(s => s.shelf).filter(Boolean));
      for (const shelf of shelves) shelf?.destroy?.();
      warm.feeds.destroy?.();
      warm.pool.stop();
      warm.reader.stop();
    } catch { /* phiên tải trước đã lỗi sẵn nên không còn tài nguyên cần dọn */ }
  })();
}

addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));

/** @type {AuthGate | null} */ let gate = null;
const auth = new AuthService({
  onLock: reason => {
    runtime?.stop();
    if (reason === 'wipe') { needsReopen = true; dropPrewarm(); }
    gate?.lock(reason);
  },
});

gate = new AuthGate(auth, {
  onIntent: () => { intentSeen = true; startPrewarm(); },
  onUnlock: () => {
    if (!runtime) return;
    const reopen = needsReopen;
    needsReopen = false;
    runtime.resume(reopen);
  },
});

await edition.settle();
settled = true;
edition.keep(() => { void import('./ui/fresh.js').then(({ offer }) => offer(edition.swap)).catch(() => {}); }).catch(() => {});

if (intentSeen) {
  startPrewarm();
} else if (!auth.signedIn && auth.remainingLockMs() === 0) {
  const schedule = typeof requestIdleCallback === 'function'
    ? (/** @type {() => void} */ fn) => requestIdleCallback(fn, { timeout: 600 })
    : (/** @type {() => void} */ fn) => setTimeout(fn, 120);
  schedule(() => { if (!runtime && !auth.signedIn) void loadMatchModule().catch(() => {}); });
}

await gate.waitUnlock();

// Phần lớn mã tải ở đây. Thiếu một tệp thì guard.js nói ra, nên tải xong mới báo là trang đã chạy được.
const { bootMatchScreen } = await loadMatchModule();
window.started?.();
let pendingPrewarm = null;
if (needsReopen) dropPrewarm();
else { pendingPrewarm = prewarmPromise; prewarmPromise = null; }
needsReopen = false;
runtime = await bootMatchScreen({
  prefs, demo, free, worker, dataUrl,
  rescue: edition.rescue,
  isSignedIn: () => auth.signedIn,
  prewarmed: pendingPrewarm,
  onOnline: cb => {
    addEventListener('online', cb);
    return () => removeEventListener('online', cb);
  },
  onReady: rt => {
    runtime = rt;
    if (!auth.signedIn) return;
    if (needsReopen) {
      needsReopen = false;
      rt.resume(true);
    }
  },
});
if (!auth.signedIn) runtime.stop();


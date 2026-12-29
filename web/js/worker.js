// Điểm vào của worker: nhận việc, trả kết quả. Việc gì, làm ra sao thì xem service/jobs.js.
import { isUserFacing } from './core/candles.js';
import { clearJobCache, gifts, run } from './service/jobs.js';

const IDLE_CLEANUP_MS = 30_000;
/** @type {ReturnType<typeof setTimeout> | null} */
let idleTimer = null;

const bumpIdleCleanup = () => {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
};

const scheduleIdleCleanup = () => {
  bumpIdleCleanup();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    clearJobCache();
  }, IDLE_CLEANUP_MS);
};

self.onmessage = async ({ data }) => {
  const req = /** @type {WorkerMessage} */ (data);
  if (req.call) { self.postMessage({ call: true }); return; } // trang gọi hỏi xem worker còn sống không
  bumpIdleCleanup();
  try {
    const ok = await run(req);
    const xfer = typeof ok === 'object' && ok !== null ? gifts(/** @type {{ folds?: Record<string, FoldRun>, runs?: FoldRun[], hits?: ScanHit[] }} */ (ok)) : [];
    self.postMessage({ id: req.id, ok }, xfer);
  } catch (e) {
    const err = typeof e === 'object' && e !== null ? /** @type {{ message?: unknown, name?: unknown, code?: unknown }} */ (e) : null;
    self.postMessage({
      id: req.id,
      error: (typeof err?.message === 'string' && err.message) || String(e),
      name: err?.name,
      code: err?.code,
      userFacing: isUserFacing(e),
    });
  } finally {
    scheduleIdleCleanup();
  }
};

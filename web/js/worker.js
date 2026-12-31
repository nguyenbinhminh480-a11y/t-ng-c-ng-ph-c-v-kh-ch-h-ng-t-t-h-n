// Điểm vào của worker: nhận việc, trả kết quả. Việc gì, làm ra sao thì xem service/jobs.js.
import { isUserFacing } from './core/candles.js';
/** @type {Promise<typeof import('./service/jobs.js')> | null} */ let jobs = null;
const loadJobs = () => (jobs ??= import('./service/jobs.js').catch(e => { jobs = null; throw e; }));

const IDLE_CLEANUP_MS = 30_000;
/** @type {ReturnType<typeof setTimeout> | null} */
let idleTimer = null;
let active = 0;

const bumpIdleCleanup = () => {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
};

const scheduleIdleCleanup = () => {
  if (active > 0) return;
  bumpIdleCleanup();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (active === 0 && jobs) void jobs.then(j => j.clearJobCache(), () => {});
  }, IDLE_CLEANUP_MS);
};

self.onmessage = async ({ data }) => {
  const req = /** @type {WorkerMessage} */ (data);
  if (typeof req !== 'object' || req === null) return; if (req.call) { self.postMessage({ call: true }); return; } // trang gọi hỏi xem worker còn sống không
  active++;
  bumpIdleCleanup();
  try {
    const { gifts, run } = await loadJobs(), ok = await run(req);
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
    active = Math.max(0, active - 1);
    if (active === 0) scheduleIdleCleanup();
  }
};

// Điểm vào của worker: nhận việc, trả kết quả. Việc gì, làm ra sao thì xem service/jobs.js.
import { run } from './service/jobs.js';

self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, ok: await run(data) }); }
  catch (e) { self.postMessage({ id: data.id, error: e.message || String(e), name: e.name, code: e.code }); }
};

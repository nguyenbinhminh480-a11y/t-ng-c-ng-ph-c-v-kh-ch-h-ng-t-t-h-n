// Điểm vào của worker: nhận việc, trả kết quả. Việc gì, làm ra sao thì xem service/jobs.js.
import { run, gifts } from './service/jobs.js';

self.onmessage = async ({ data }) => {
  if (data.call) { self.postMessage({ call: true }); return; } // trang gọi hỏi xem worker còn sống không
  try { const ok = await run(data); self.postMessage({ id: data.id, ok }, gifts(ok)); }
  catch (e) { self.postMessage({ id: data.id, error: e.message || String(e), name: e.name, code: e.code }); }
};

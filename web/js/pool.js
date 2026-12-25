// Nhóm worker. Không tạo được hoặc worker treo/hỏng thì chạy dự phòng ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng, và trang vẫn bấm được.
// Vượt trần 2 lượt tải × 20s + 1s chờ của net.js để mạng chậm không bị ngắt oan, nhưng worker bị OS giết ngầm không treo mãi.
export const DEFAULT_TIMEOUT_MS = 45_000;
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc chạy để dùng ngưỡng điểm mới nhất

export class Pool {
  constructor(size, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.size = Math.max(1, Math.floor(size) || 1);
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
    this.idle = []; this.all = new Set(); this.queue = []; this.next = 1; this.wait = new Map();
    this.broken = this.busy = false;
  }

  #failWorker(w, e) {
    e?.preventDefault?.();
    if (!this.all.has(w)) return;
    this.broken = true;
    this.all.delete(w); this.idle = this.idle.filter(x => x !== w);
    w.terminate?.();
    for (const [id, job] of this.wait) {
      if (job.w !== w) continue;
      clearTimeout(job.timer); job.timer = 0; job.w = null;
      this.wait.delete(id); this.queue.unshift(job);
    }
    this.#pump();
  }

  #spawn() {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.all.add(w);
    w.onmessage = ({ data }) => {
      if (!this.all.has(w)) return;
      const job = data && this.wait.get(data.id);
      if (!job || job.w !== w) return;
      clearTimeout(job.timer); job.timer = 0;
      this.wait.delete(data.id);
      this.idle.push(w);
      if (data.error) job.reject(Object.assign(new Error(data.error), { code: data.code })); else job.resolve(data.ok);
      this.#pump();
    };
    w.onerror = e => this.#failWorker(w, e); // tệp worker không nạp được hoặc gặp lỗi không bắt
    w.onmessageerror = e => this.#failWorker(w, e); // thông điệp trả về không giải mã được
    return w;
  }

  async #here() {
    if (this.busy) return;
    this.busy = true;
    for (let job; (job = this.queue.shift());) {
      try { const { run } = await import('./worker.js'); job.resolve(await run({ op: job.op, args: inputs(job) })); } catch (e) { job.reject(e); }
    }
    this.busy = this.broken = false; // lượt sau thử worker lần nữa, vì có thể chỉ do mạng chập chờn
  }

  #pump() {
    while (this.queue.length) {
      if (this.broken) return void this.#here();
      let w = this.idle.pop();
      if (!w) {
        if (this.all.size >= this.size) return;
        try { w = this.#spawn(); } catch { this.broken = true; continue; }
      }
      const job = this.queue.shift(), id = this.next++;
      let args;
      try { args = inputs(job); } catch (e) {
        if (this.all.has(w)) this.idle.push(w);
        job.reject(e);
        continue;
      }
      job.w = w;
      job.timer = this.timeoutMs > 0 ? setTimeout(() => this.#failWorker(w), this.timeoutMs) : 0;
      this.wait.set(id, job);
      try {
        w.postMessage({ id, op: job.op, args });
      } catch (e) {
        clearTimeout(job.timer); job.timer = 0;
        this.wait.delete(id);
        if (this.all.has(w)) this.idle.push(w);
        job.reject(e);
      }
    }
  }

  // soon: làm trước những việc đang đợi.
  run(op, args, soon) { return new Promise((resolve, reject) => { this.queue[soon ? 'unshift' : 'push']({ op, args, resolve, reject }); this.#pump(); }); }

  stop() {
    for (const w of this.all) w.terminate?.();
    for (const j of this.wait.values()) clearTimeout(j.timer);
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.idle = []; this.queue = []; this.wait.clear();
    if (!this.busy) this.broken = false;
  }
}

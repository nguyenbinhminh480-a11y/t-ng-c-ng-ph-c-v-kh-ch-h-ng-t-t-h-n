// Nhóm worker. Nơi nào không tạo được worker thì chạy ngay trên trang, chậm hơn nhưng vẫn đúng.
export class Pool {
  constructor(size) { this.size = size; this.idle = []; this.all = new Set(); this.queue = []; this.next = 1; this.wait = new Map(); }

  #spawn() {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.all.add(w);
    w.onmessage = ({ data }) => {
      const job = this.wait.get(data.id);
      if (!job) return;
      this.wait.delete(data.id);
      this.idle.push(w);
      if (data.error) job.reject(Object.assign(new Error(data.error), { code: data.code })); else job.resolve(data.ok);
      this.#pump();
    };
    w.onerror = e => { // tệp worker không nạp được
      e.preventDefault?.();
      this.broken = true;
      this.all.delete(w); this.idle = this.idle.filter(x => x !== w);
      for (const [id, job] of this.wait) if (job.w === w) { this.wait.delete(id); this.#inline(job); }
      this.#pump();
    };
    return w;
  }

  async #inline(job) {
    try { const { run } = await import('./worker.js'); job.resolve(await run(job)); } catch (e) { job.reject(e); }
  }

  #pump() {
    while (this.queue.length) {
      if (this.broken) { const j = this.queue.shift(); if (typeof j.args === "function") j.args = j.args(); this.#inline(j); continue; }
      let w = this.idle.pop();
      if (!w) {
        if (this.all.size >= this.size) return;
        try { w = this.#spawn(); } catch { this.broken = true; continue; }
      }
      const job = this.queue.shift(), id = this.next++;
      if (typeof job.args === 'function') job.args = job.args(); // tính vào lúc chạy để dùng ngưỡng điểm mới nhất
      job.w = w; this.wait.set(id, job);
      w.postMessage({ id, op: job.op, args: job.args });
    }
  }

  run(op, args) { return new Promise((resolve, reject) => { this.queue.push({ op, args, resolve, reject }); this.#pump(); }); }

  stop() {
    for (const w of this.all) w.terminate();
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.idle = []; this.queue = []; this.wait.clear();
  }
}

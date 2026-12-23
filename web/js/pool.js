// Nhóm worker. Không tạo được worker thì làm ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng, và trang vẫn bấm được.
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc chạy để dùng ngưỡng điểm mới nhất
export class Pool {
  constructor(size) { this.size = size; this.idle = []; this.all = new Set(); this.queue = []; this.next = 1; this.wait = new Map(); this.broken = this.busy = false; }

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
      for (const [id, job] of this.wait) if (job.w === w) { this.wait.delete(id); this.queue.unshift(job); }
      this.#pump();
    };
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
      job.w = w; this.wait.set(id, job);
      w.postMessage({ id, op: job.op, args: inputs(job) });
    }
  }

  // soon: làm trước những việc đang đợi.
  run(op, args, soon) { return new Promise((resolve, reject) => { this.queue[soon ? 'unshift' : 'push']({ op, args, resolve, reject }); this.#pump(); }); }

  stop() {
    for (const w of this.all) w.terminate();
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.idle = []; this.queue = []; this.wait.clear();
  }
}

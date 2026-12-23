// Nhóm worker, chia việc cho các nhân. Không tạo được worker thì làm ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng,
// và trang vẫn bấm được.
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc chạy để dùng ngưỡng điểm mới nhất
export class Pool {
  // url: tệp của worker. here(): nạp hàm run({ op, args }) để tự làm khi không có worker.
  constructor(size, { url, here }) { Object.assign(this, { size, url, here, idle: [], all: new Set(), queue: [], next: 1, wait: new Map(), broken: false, busy: false }); }

  #spawn() {
    const w = new Worker(this.url, { type: 'module' });
    this.all.add(w);
    w.onmessage = ({ data }) => {
      const job = this.wait.get(data.id);
      if (!job) return;
      this.wait.delete(data.id);
      this.idle.push(w);
      if (data.error) job.reject(Object.assign(new Error(data.error), { name: data.name ?? 'Error', code: data.code })); else job.resolve(data.ok);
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

  async #alone() {
    if (this.busy) return;
    this.busy = true;
    for (let job; (job = this.queue.shift());) {
      try { const run = await this.here(); job.resolve(await run({ op: job.op, args: inputs(job) })); } catch (e) { job.reject(e); }
    }
    this.busy = this.broken = false; // lượt sau thử worker lần nữa, vì có thể chỉ do mạng chập chờn
  }

  #pump() {
    while (this.queue.length) {
      if (this.broken) return void this.#alone();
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

  run(op, args) { return new Promise((resolve, reject) => { this.queue.push({ op, args, resolve, reject }); this.#pump(); }); }

  stop() {
    for (const w of this.all) w.terminate();
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.idle = []; this.queue = []; this.wait.clear();
  }
}

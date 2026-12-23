// Nhóm worker, chia việc cho các nhân. Không tạo được worker thì làm ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng,
// và trang vẫn bấm được.
// Hệ điều hành có thể giết worker mà không báo (điện thoại hết bộ nhớ), và một ảnh lạ có thể làm phép tính chạy mãi. Nên worker nào
// đang có việc thì được gọi hỏi đều đặn; im lặng quá lâu thì thay worker mới và giao lại việc, lần thứ hai vẫn thế thì báo lỗi.
const CALL = 5000, MISSES = 4;
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc chạy để dùng ngưỡng điểm mới nhất
export class Pool {
  // url: tệp của worker. here(): nạp hàm run({ op, args }) để tự làm khi không có worker.
  constructor(size, { url, here }) { Object.assign(this, { size, url, here, idle: [], all: new Map(), queue: [], next: 1, wait: new Map(), broken: false, busy: false, calling: 0 }); }

  #spawn() {
    const w = new Worker(this.url, { type: 'module' });
    this.all.set(w, 0); // số lần gọi liên tiếp mà chưa thấy trả lời
    w.onmessage = ({ data }) => {
      this.all.set(w, 0);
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
      this.#lose(w);
    };
    return w;
  }
  // Worker này hỏng: bỏ nó, việc nó đang làm về lại đầu hàng.
  #lose(w, hung) {
    w.terminate();
    this.all.delete(w); this.idle = this.idle.filter(x => x !== w);
    for (const [id, job] of this.wait) if (job.w === w) {
      this.wait.delete(id);
      if (hung && ++job.hung > 1) job.reject(Object.assign(new Error('Máy làm việc này quá lâu nên trang đã dừng lại. Hãy thử lại, hoặc đóng bớt ứng dụng khác.'), { code: 'hung' })); else this.queue.unshift(job);
    }
    this.#pump();
  }
  #call() {
    clearTimeout(this.calling);
    if (!this.wait.size) return;
    this.calling = setTimeout(() => {
      for (const w of new Set([...this.wait.values()].map(j => j.w))) {
        const missed = this.all.get(w) + 1;
        if (missed > MISSES) this.#lose(w, true); else { this.all.set(w, missed); w.postMessage({ call: true }); }
      }
      this.#call();
    }, CALL);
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
    const quiet = !this.wait.size;
    while (this.queue.length) {
      if (this.broken) return void this.#alone();
      let w = this.idle.pop();
      if (!w) {
        if (this.all.size >= this.size) break;
        try { w = this.#spawn(); } catch { this.broken = true; continue; }
      }
      const job = this.queue.shift(), id = this.next++;
      job.w = w; this.wait.set(id, job);
      w.postMessage({ id, op: job.op, args: inputs(job) });
    }
    if (!this.wait.size) clearTimeout(this.calling); else if (quiet) this.#call();
  }

  run(op, args) { return new Promise((resolve, reject) => { this.queue.push({ op, args, resolve, reject, hung: 0 }); this.#pump(); }); }

  stop() {
    clearTimeout(this.calling);
    for (const w of this.all.keys()) w.terminate();
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.idle = []; this.queue = []; this.wait.clear();
  }
}

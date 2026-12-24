// Nhóm worker, chia việc cho các nhân. Không tạo được worker thì làm ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng,
// và trang vẫn bấm được.
// Hệ điều hành có thể giết worker mà không báo (điện thoại hết bộ nhớ), và một ảnh lạ có thể làm phép tính chạy mãi. Nên worker nào
// đang có việc thì được gọi hỏi đều đặn; im lặng quá lâu thì thay worker mới và giao lại việc, lần thứ hai vẫn thế thì báo lỗi.
const CALL = 5000, MISSES = 4;
const DEEP = 2; // mỗi worker nhận sẵn chừng này việc: việc sau tải tệp trong lúc việc trước tính. So với nhận từng việc: nhanh hơn 8%, trang giữ thêm 17 MB nến gộp
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc giao để dùng ngưỡng điểm mới nhất
export class Pool {
  // url: tệp của worker. here(): nạp hàm run({ op, args }) để tự làm khi không có worker.
  constructor(size, { url, here }) { Object.assign(this, { size, url, here, all: new Map(), queue: [], next: 1, wait: new Map(), broken: false, busy: false, calling: 0 }); }

  #spawn() {
    const w = new Worker(this.url, { type: 'module' });
    const s = { jobs: 0, missed: 0 }; // số việc đang giữ, số lần gọi liên tiếp mà chưa thấy trả lời
    this.all.set(w, s);
    w.onmessage = ({ data }) => {
      s.missed = 0;
      const job = this.wait.get(data.id);
      if (!job) return;
      this.wait.delete(data.id);
      s.jobs--;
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
  // Worker sẽ nhận việc tiếp theo: worker đang rảnh, không có thì gọi thêm, đủ số rồi thì giao cho worker ít việc nhất. null là phải chờ.
  #next() {
    const [[w, s] = []] = [...this.all].sort(([, a], [, b]) => a.jobs - b.jobs);
    return s?.jobs === 0 ? w : this.all.size < this.size ? this.#spawn() : s.jobs < DEEP ? w : null;
  }
  // Worker này hỏng: bỏ nó, việc nó đang giữ về lại đầu hàng.
  #lose(w, hung) {
    w.terminate();
    this.all.delete(w);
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
        if (++this.all.get(w).missed > MISSES) this.#lose(w, true); else w.postMessage({ call: true });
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
      let w;
      try { w = this.#next(); } catch { this.broken = true; continue; }
      if (!w) break;
      const job = this.queue.shift(), id = this.next++;
      job.w = w; this.wait.set(id, job); this.all.get(w).jobs++;
      w.postMessage({ id, op: job.op, args: inputs(job) });
    }
    if (!this.wait.size) clearTimeout(this.calling); else if (quiet) this.#call();
  }

  // soon: làm trước những việc đang đợi.
  run(op, args, soon) { return new Promise((resolve, reject) => { this.queue[soon ? 'unshift' : 'push']({ op, args, resolve, reject, hung: 0 }); this.#pump(); }); }

  stop() {
    clearTimeout(this.calling);
    for (const w of this.all.keys()) w.terminate();
    const err = new DOMException('Đã dừng', 'AbortError');
    for (const j of [...this.queue, ...this.wait.values()]) j.reject(err);
    this.all.clear(); this.queue = []; this.wait.clear();
  }
}

// Nhóm worker, chia việc cho các nhân. Không tạo được worker thì làm ngay trên trang, lần lượt từng việc: chậm hơn nhưng vẫn đúng,
// và trang vẫn bấm được.
// Worker có thể chết mà không báo (điện thoại hết bộ nhớ), và một ảnh lạ có thể làm phép tính chạy mãi. Nên worker nào đang có việc thì
// được gọi hỏi đều đặn; im lặng quá lâu thì thay worker mới và giao lại việc. Gọi hỏi chứ không hẹn giờ cho từng việc: mạng chậm làm
// việc kéo dài mà worker vẫn sống thì không được bỏ oan.
const inputs = job => typeof job.args === 'function' ? job.args() : job.args; // tính vào lúc giao để dùng ngưỡng điểm mới nhất
export class Pool {
  // url: tệp của worker. here(): nạp hàm run({ op, args }) để tự làm khi không có worker.
  // rescue: việc làm hỏng hai worker liền thì trang tự làm. Không bật thì báo lỗi: việc có thể chạy mãi mà trang ôm vào thì trang đứng hình.
  // every, misses: mấy mili giây gọi hỏi một lần, và im lặng quá mấy lần thì coi như đã chết.
  // deep: mỗi worker nhận sẵn mấy việc, để việc sau tải tệp trong lúc việc trước tính. Hai so với một: nhanh hơn 8%, trang giữ thêm 17 MB nến gộp.
  constructor(size, { url, here, rescue = false, every = 5000, misses = 4, deep = 2 }) {
    Object.assign(this, { size: Math.max(1, Math.floor(size) || 1), url, here, rescue, every, misses, deep, all: new Map(), queue: [], next: 1, wait: new Map(), broken: false, busy: false, solo: null, calling: 0 });
  }

  #spawn() {
    const w = new Worker(this.url, { type: 'module' }), s = { jobs: 0, missed: 0 }; // số việc đang giữ, số lần gọi liên tiếp mà chưa thấy trả lời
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
    w.onerror = e => { e.preventDefault?.(); this.broken = true; this.#lose(w); }; // tệp worker không nạp được
    w.onmessageerror = () => this.#lose(w, true); // câu trả lời không đọc được
    return w;
  }
  // Worker sẽ nhận việc tiếp theo: worker đang rảnh, không có thì gọi thêm, đủ số rồi thì giao cho worker ít việc nhất. null là phải chờ.
  #next() {
    const [[w, s] = []] = [...this.all].sort(([, a], [, b]) => a.jobs - b.jobs);
    return s?.jobs === 0 ? w : this.all.size < this.size ? this.#spawn() : s.jobs < this.deep ? w : null;
  }
  #drop(w) { w.onmessage = w.onerror = w.onmessageerror = null; w.terminate(); this.all.delete(w); } // tin đến muộn từ worker đã bỏ thì không nhận nữa
  // Worker này hỏng: bỏ nó, việc nó đang giữ về lại đầu hàng. ill: có thể chính việc đang giữ làm nó hỏng.
  #lose(w, ill) {
    this.#drop(w);
    for (const [id, job] of this.wait) if (job.w === w) {
      this.wait.delete(id);
      const last = ill && ++job.ill > 1; // worker thứ hai cũng hỏng ở việc này
      if (last && !this.rescue) { job.reject(Object.assign(new Error('Máy làm việc này quá lâu nên trang đã dừng lại. Hãy thử lại, hoặc đóng bớt ứng dụng khác.'), { code: 'hung' })); continue; }
      this.broken ||= last;
      this.queue.unshift(job);
    }
    this.#pump();
  }
  #call() {
    clearTimeout(this.calling);
    if (!this.wait.size) return;
    this.calling = setTimeout(() => {
      for (const w of new Set([...this.wait.values()].map(j => j.w))) {
        if (++this.all.get(w).missed > this.misses) this.#lose(w, true); else w.postMessage({ call: true });
      }
      this.#call();
    }, this.every);
  }

  async #alone() {
    if (this.busy) return;
    this.busy = true;
    for (let job; (job = this.queue.shift());) {
      this.solo = job;
      try {
        const run = await this.here();
        if (this.solo !== job) continue; // đã bị stop() trong lúc nạp mã trên luồng chính
        job.resolve(await run({ op: job.op, args: inputs(job) }));
      } catch (e) { job.reject(e); } finally { if (this.solo === job) this.solo = null; }
    }
    this.busy = this.broken = false; // lượt sau thử worker lần nữa, vì có thể chỉ do mạng chập chờn
  }

  #pump() {
    const quiet = !this.wait.size;
    while (this.queue.length && !this.broken) {
      let w;
      try { w = this.#next(); } catch { this.broken = true; continue; }
      if (!w) break;
      const job = this.queue.shift(), id = this.next++;
      try { w.postMessage({ id, op: job.op, args: inputs(job) }); } catch (e) { job.reject(e); continue; } // đầu vào hỏng: chỉ bỏ việc này
      job.w = w; this.wait.set(id, job); this.all.get(w).jobs++;
    }
    if (this.broken) this.#alone();
    if (!this.wait.size) clearTimeout(this.calling); else if (quiet) this.#call();
  }

  // soon: làm trước những việc đang đợi.
  run(op, args, soon) { return new Promise((resolve, reject) => { this.queue[soon ? 'unshift' : 'push']({ op, args, resolve, reject, ill: 0 }); this.#pump(); }); }

  // op: chỉ bỏ loại việc đó, việc khác đang dở thì giao lại cho worker mới. Không nói thì bỏ hết.
  stop(op) {
    clearTimeout(this.calling);
    for (const w of this.all.keys()) this.#drop(w);
    const jobs = [...this.wait.values(), ...this.queue], gone = j => !op || j.op === op, err = new DOMException('Đã dừng', 'AbortError');
    this.wait.clear(); this.queue = jobs.filter(j => !gone(j));
    if (this.solo && gone(this.solo)) { this.solo.reject(err); this.solo = null; }
    for (const j of jobs) if (gone(j)) j.reject(err);
    if (this.queue.length) this.#pump();
  }
}

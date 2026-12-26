// Nhóm worker chia việc cho các nhân; không tạo được worker thì chạy dự phòng trên luồng chính; theo dõi nhịp tim để thay worker treo.
/** @param {PoolJob} job */
const inputs = job => typeof job.args === 'function' ? job.args() : job.args;

export class Pool {
  /** @type {Map<Worker, { jobs: number, missed: number }>} */ all = new Map();
  /** @type {PoolJob[]} */ queue = [];
  next = 1;
  /** @type {Map<number, PoolJob>} */ wait = new Map();
  broken = false; busy = false;
  /** @type {PoolJob | null} */ solo = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ calling;

  /** @param {number} size @param {PoolOpts} opts */
  constructor(size, { url, here, rescue = false, every = 5000, misses = 4, deep = 2 }) {
    this.size = Math.max(1, Math.floor(size) || 1);
    this.url = url; this.here = here; this.rescue = rescue; this.every = every; this.misses = misses; this.deep = deep;
  }

  #spawn() {
    const w = new Worker(/** @type {string | URL} */ (/** @type {unknown} */ (this.url)), { type: 'module' });
    const s = { jobs: 0, missed: 0 };
    this.all.set(w, s);
    w.onmessage = ({ data }) => {
      s.missed = 0;
      const msg = /** @type {{ id?: number, ok?: unknown, error?: string, name?: string, code?: string }} */ (data);
      const job = msg.id != null ? this.wait.get(msg.id) : undefined;
      if (!job || msg.id == null) return;
      this.wait.delete(msg.id); s.jobs--;
      if (msg.error) job.reject(Object.assign(new Error(msg.error), { name: msg.name ?? 'Error', code: msg.code })); else job.resolve(msg.ok);
      this.#pump();
    };
    w.onerror = e => { e.preventDefault?.(); this.broken = true; this.#lose(w); };
    w.onmessageerror = () => this.#lose(w, true);
    return w;
  }
  #next() {
    const top = [...this.all].sort(([, a], [, b]) => a.jobs - b.jobs)[0];
    if (top && top[1].jobs === 0) return top[0];
    if (this.all.size < this.size) return this.#spawn();
    return top && top[1].jobs < this.deep ? top[0] : null;
  }
  /** @param {Worker} w */
  #drop(w) { w.onmessage = w.onerror = w.onmessageerror = null; w.terminate(); this.all.delete(w); }
  /** @param {Worker} w @param {boolean} [ill] */
  #lose(w, ill = false) {
    this.#drop(w);
    for (const [id, job] of this.wait) if (job.w === w) {
      this.wait.delete(id);
      const last = ill && ++job.ill > 1;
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
      for (const w of new Set([...this.wait.values()].flatMap(j => j.w ? [j.w] : []))) {
        const st = this.all.get(w);
        if (!st) continue;
        if (++st.missed > this.misses) this.#lose(w, true); else w.postMessage({ call: true });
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
        if (this.solo !== job) continue;
        job.resolve(await run({ op: job.op, args: inputs(job) }));
      } catch (e) { job.reject(e); } finally { if (this.solo === job) this.solo = null; }
    }
    this.busy = this.broken = false;
  }
  #pump() {
    const quiet = !this.wait.size;
    while (this.queue.length && !this.broken) {
      let w;
      try { w = this.#next(); } catch { this.broken = true; continue; }
      if (!w) break;
      const job = this.queue.shift();
      if (!job) break;
      const id = this.next++;
      try { w.postMessage({ id, op: job.op, args: inputs(job) }); } catch (e) { job.reject(e); continue; }
      job.w = w; this.wait.set(id, job);
      const st = this.all.get(w);
      if (st) st.jobs++;
    }
    if (this.broken) void this.#alone();
    if (!this.wait.size) clearTimeout(this.calling); else if (quiet) this.#call();
  }
  /** @template [T=unknown] @param {PoolOp} op @param {unknown[] | (() => unknown[])} args @param {boolean} [soon] @returns {Promise<T>} */
  run(op, args, soon) {
    return new Promise((resolve, reject) => {
      this.queue[soon ? 'unshift' : 'push']({ op, args, resolve: /** @type {(v: unknown) => void} */ (resolve), reject, ill: 0 });
      this.#pump();
    });
  }
  /** @param {PoolOp} [op] */
  stop(op) {
    clearTimeout(this.calling);
    for (const w of this.all.keys()) this.#drop(w);
    const jobs = [...this.wait.values(), ...this.queue];
    /** @param {PoolJob} j */
    const gone = j => !op || j.op === op;
    const err = new DOMException('Đã dừng', 'AbortError');
    this.wait.clear(); this.queue = jobs.filter(j => !gone(j));
    if (this.solo && gone(this.solo)) { this.solo.reject(err); this.solo = null; }
    for (const j of jobs) if (gone(j)) j.reject(err);
    if (this.queue.length) this.#pump();
  }
}

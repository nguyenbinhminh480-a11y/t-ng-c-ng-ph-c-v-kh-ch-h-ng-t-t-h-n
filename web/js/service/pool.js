// Nhóm worker chia việc: hàng đợi Deque O(1), dự phòng luồng chính và giám sát nhịp tim.
// @scar SCAR-POOL-01 | Đau: worker đã stop() bắn lỗi muộn làm hỏng nhóm | Bẫy: quên gỡ listener
// @reflex Mọi đường bỏ worker đi qua #drop() trước terminate() | Canh: tests/pool.test.js
// @scar SCAR-POOL-02 | Đau: stop() bỏ sót việc đang chạy dự phòng #alone | Bẫy: chỉ huỷ queue
// @reflex Giữ tham chiếu this.solo và reject AbortError ngay | Canh: tests/pool.test.js
// @scar SCAR-POOL-03 | Đau: lỗi môi trường Worker bị reset broken=false | Bẫy: coi mọi lỗi là tạm
// @reflex Phân biệt permanentBroken với worker chết tạm | Canh: tests/pool.test.js
import { ErrorCode, codedError } from '../core/candles.js';
import { Deque } from '../core/ds.js';

const HUNG_MSG = 'Máy làm việc này quá lâu nên trang đã dừng lại. Hãy thử lại, hoặc đóng bớt ứng dụng khác.';
/** @param {PoolJob} job */
const inputs = job => (typeof job.args === 'function' ? job.args() : job.args);

export class Pool {
  /** @type {Map<Worker, { jobs: number, missed: number }>} */ all = new Map();
  /** @type {Deque<PoolJob>} */ queue = new Deque();
  next = 1;
  /** @type {Map<number, PoolJob>} */ wait = new Map();
  broken = false;
  #permanentBroken = false;
  busy = false;
  /** @type {PoolJob | null} */ solo = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ calling;

  /** @param {number} size @param {PoolOpts} opts */
  constructor(size, { url, here, rescue = false, every = 5000, misses = 4, deep = 2 }) {
    this.size = Math.max(1, Math.floor(size) || 1);
    this.url = url;
    this.here = here;
    this.rescue = rescue;
    this.every = every;
    this.misses = misses;
    this.deep = deep;
  }

  #spawn() {
    const w = new Worker(/** @type {string | URL} */ (/** @type {unknown} */ (this.url)), { type: 'module' });
    const s = { jobs: 0, missed: 0 };
    this.all.set(w, s);
    w.onmessage = ({ data }) => this.#onMessage(s, data);
    w.onerror = e => {
      e.preventDefault?.();
      this.broken = true;
      this.#lose(w);
    };
    w.onmessageerror = () => this.#lose(w, true);
    return w;
  }

  /** @param {{ jobs: number, missed: number }} s @param {unknown} data */
  #onMessage(s, data) {
    s.missed = 0; if (typeof data !== 'object' || data === null) return;
    const msg = /** @type {{ id?: number, ok?: unknown, error?: string, name?: string, code?: string, userFacing?: boolean }} */ (data);
    const id = msg.id;
    const job = id !== undefined ? this.wait.get(id) : undefined;
    if (!job || id === undefined) return;
    this.wait.delete(id);
    s.jobs--;
    if (msg.error) {
      /** @type {CodedError} */
      const err = Object.assign(new Error(msg.error), {
        name: msg.name ?? 'Error',
        code: msg.code,
        ...(msg.userFacing === true ? { userFacing: true } : {}),
      });
      job.reject(err);
    } else job.resolve(msg.ok);
    this.#pump();
  }

  /** Chọn worker ít việc nhất O(W) không cấp phát mảng. */
  #pick() {
    /** @type {Worker | null} */
    let best = null;
    let least = Infinity;
    for (const [w, s] of this.all) {
      if (s.jobs === 0) return w;
      if (s.jobs < least) {
        least = s.jobs;
        best = w;
      }
    }
    if (this.all.size < this.size) return this.#spawn();
    return least < this.deep ? best : null;
  }

  /** @param {Worker} w */
  #drop(w) {
    w.onmessage = null;
    w.onerror = null;
    w.onmessageerror = null;
    w.terminate();
    this.all.delete(w);
  }

  /** @param {Worker} w @param {boolean} [ill] */
  #lose(w, ill = false) {
    this.#drop(w);
    /** @type {PoolJob[]} */
    const back = [];
    for (const [id, job] of this.wait) {
      if (job.w !== w) continue;
      this.wait.delete(id);
      const last = ill && ++job.ill > 1;
      if (last && !this.rescue) {
        job.reject(codedError(HUNG_MSG, ErrorCode.HUNG));
        continue;
      }
      this.broken ||= last;
      back.push(job);
    }
    for (let i = back.length - 1; i >= 0; i--) this.queue.pushFront(/** @type {PoolJob} */ (back[i]));
    this.#pump();
  }

  #call() {
    clearTimeout(this.calling);
    if (!this.wait.size) return;
    this.calling = setTimeout(() => {
      /** @type {Set<Worker>} */
      const active = new Set();
      for (const j of this.wait.values()) if (j.w) active.add(j.w);
      for (const w of active) {
        const st = this.all.get(w);
        if (!st) continue;
        if (++st.missed > this.misses) this.#lose(w, true);
        else w.postMessage({ call: true });
      }
      this.#call();
    }, this.every);
  }

  async #alone() {
    if (this.busy) return;
    this.busy = true;
    for (let job = this.queue.popFront(); job; job = this.queue.popFront()) {
      this.solo = job;
      try {
        const run = await this.here();
        if (this.solo !== job) continue;
        const req = /** @type {WorkerRequest} */ ({ op: job.op, args: inputs(job) });
        job.resolve(await run(req));
      } catch (e) {
        job.reject(e);
      } finally {
        if (this.solo === job) this.solo = null;
      }
    }
    this.busy = false;
    if (!this.#permanentBroken) this.broken = false;
  }

  #pump() {
    const quiet = !this.wait.size;
    while (this.queue.length && !this.broken) {
      let w;
      try {
        if (typeof Worker !== 'function') {
          this.broken = true;
          continue;
        }
        w = this.#pick();
      } catch (e) {
        if (e instanceof Error && (e.name === 'SecurityError' || e.name === 'TypeError' || e.name === 'ReferenceError')) {
          this.#permanentBroken = true;
        }
        this.broken = true;
        continue;
      }
      if (!w) break;
      const job = this.queue.popFront();
      if (!job) break;
      const id = this.next++;
      try {
        const args = inputs(job), buf = job.op === 'read' && typeof job.args === 'function' ? /** @type {{ data?: { buffer?: unknown } } | undefined} */ (args[0])?.data?.buffer : undefined;
        w.postMessage({ id, op: job.op, args }, buf instanceof ArrayBuffer ? [buf] : []);
      } catch (e) {
        job.reject(e);
        continue;
      }
      job.w = w;
      this.wait.set(id, job);
      const st = this.all.get(w);
      if (st) st.jobs++;
    }
    if (this.broken) void this.#alone();
    if (!this.wait.size) clearTimeout(this.calling);
    else if (quiet) this.#call();
  }

  /** @template [T=unknown] @param {PoolOp} op @param {unknown[] | (() => unknown[])} args @param {boolean} [soon] @returns {Promise<T>} */
  run(op, args, soon = false) {
    return new Promise((resolve, reject) => {
      /** @type {PoolJob} */
      const job = { op, args, resolve: /** @type {(v: unknown) => void} */ (resolve), reject, ill: 0 };
      if (soon) this.queue.pushFront(job);
      else this.queue.pushBack(job);
      this.#pump();
    });
  }

  /** @param {PoolOp} [op] */
  stop(op) {
    clearTimeout(this.calling);
    for (const w of this.all.keys()) this.#drop(w);
    /** @param {PoolJob} j */
    const gone = j => !op || j.op === op;
    const err = new DOMException('Đã dừng', 'AbortError');
    const inFlight = [...this.wait.values()];
    this.wait.clear();
    const dropped = this.queue.drain(gone);
    for (let i = inFlight.length - 1; i >= 0; i--) {
      const j = /** @type {PoolJob} */ (inFlight[i]);
      if (gone(j)) j.reject(err);
      else this.queue.pushFront(j);
    }
    if (this.solo && gone(this.solo)) {
      this.solo.reject(err);
      this.solo = null;
    }
    for (const j of dropped) j.reject(err);
    if (this.queue.length) this.#pump();
  }
}

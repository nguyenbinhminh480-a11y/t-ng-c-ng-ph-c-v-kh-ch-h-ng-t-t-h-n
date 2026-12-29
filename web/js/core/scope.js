// Bộ quản lý vòng đời tài nguyên thuần ES2024 tương thích Symbol.dispose (0 phụ thuộc).
/** @type {typeof Symbol.dispose} */
export const DISPOSE = Symbol.dispose ?? /** @type {typeof Symbol.dispose} */ (Symbol.for('Symbol.dispose'));

/** @typedef {{ addEventListener(t: string, fn: never, o?: unknown): void, removeEventListener?(t: string, fn: never, o?: unknown): void }} EventLike */
/** @typedef {{ abort(reason?: unknown): void, readonly signal: AbortSignal }} AbortCtrlLike */

const G = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (globalThis));
/** @returns {AbortCtrlLike} */
function makeAbort() {
  const AC = /** @type {(new () => AbortCtrlLike) | undefined} */ (G['AbortController']);
  if (typeof AC === 'function') return new AC();
  let aborted = false;
  const sig = /** @type {AbortSignal} */ (/** @type {unknown} */ ({ get aborted() { return aborted; } }));
  return { signal: sig, abort() { aborted = true; } };
}

export class Scope {
  #ac = makeAbort();
  /** @type {Array<() => void>} */ #cleanups = [];
  #dead = false;

  get signal() { return this.#ac.signal; }
  get disposed() { return this.#dead; }

  /** @param {() => void} fn */
  add(fn) {
    if (this.#dead) { fn(); return fn; }
    this.#cleanups.push(fn);
    return fn;
  }

  /** @template E @param {EventLike | null | undefined} target @param {string} ev @param {(e: E) => void} fn @param {boolean | { capture?: boolean, passive?: boolean, once?: boolean }} [opts] */
  on(target, ev, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const addOpts = typeof opts === 'boolean' ? { capture, signal: this.#ac.signal } : { ...opts, signal: this.#ac.signal };
    const listener = /** @type {never} */ (fn);
    target.addEventListener(ev, listener, addOpts);
    if (typeof target.removeEventListener === 'function') {
      this.add(() => target.removeEventListener?.(ev, listener, capture));
    }
  }

  /** @template {{ disconnect(): void }} T @param {T} observer @returns {T} */
  observe(observer) {
    this.add(() => observer.disconnect());
    return observer;
  }

  /** Chạy khối khởi tạo; nếu ném lỗi giữa chừng thì tự cuộn ngược toàn bộ tài nguyên đã đăng ký.
   * @template T @param {(scope: Scope) => T} init @returns {T} */
  use(init) {
    try { return init(this); } catch (e) { this.destroy(); throw e; }
  }

  destroy() {
    if (this.#dead) return;
    this.#dead = true;
    /** @type {unknown[]} */ const errs = [];
    try { this.#ac.abort(); } catch (e) { errs.push(e); }
    for (let i = this.#cleanups.length - 1; i >= 0; i--) {
      try { this.#cleanups[i]?.(); } catch (e) { errs.push(e); }
    }
    this.#cleanups.length = 0;
    if (errs.length) throw new AggregateError(errs, 'Lỗi giải phóng Scope');
  }

  [DISPOSE]() { this.destroy(); }
}

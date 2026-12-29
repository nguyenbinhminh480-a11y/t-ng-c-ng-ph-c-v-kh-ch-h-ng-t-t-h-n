// Cấu trúc dữ liệu thuần hàm: Deque O(1), TopKHeap O(log K), SpacingFilter O(1), JobGraph DAG O(V+E).

const MIN_DEQUE_CAP = 16;

/** Hàng đợi hai đầu dùng bộ đệm vòng (lũy thừa của 2): thêm/rút hai đầu O(1), tự thu nhỏ khi thưa có độ trễ tránh rung. @template T */
export class Deque {
  /** @type {Array<T | undefined>} */ #buf = new Array(MIN_DEQUE_CAP);
  #head = 0;
  #size = 0;

  get length() { return this.#size; }
  get capacity() { return this.#buf.length; }

  /** @param {T} item */
  pushBack(item) {
    if (this.#size === this.#buf.length) this.#grow();
    this.#buf[(this.#head + this.#size) & (this.#buf.length - 1)] = item;
    this.#size++;
  }

  /** @param {T} item */
  pushFront(item) {
    if (this.#size === this.#buf.length) this.#grow();
    this.#head = (this.#head - 1) & (this.#buf.length - 1);
    this.#buf[this.#head] = item;
    this.#size++;
  }

  /** @returns {T | undefined} */
  popFront() {
    if (!this.#size) return undefined;
    const item = this.#buf[this.#head];
    this.#buf[this.#head] = undefined;
    this.#head = (this.#head + 1) & (this.#buf.length - 1);
    this.#size--;
    this.#maybeShrink();
    return item;
  }

  /** @returns {T | undefined} */
  popBack() {
    if (!this.#size) return undefined;
    const tail = (this.#head + this.#size - 1) & (this.#buf.length - 1);
    const item = this.#buf[tail];
    this.#buf[tail] = undefined;
    this.#size--;
    this.#maybeShrink();
    return item;
  }

  /** @returns {T | undefined} */
  peekFront() { return this.#size ? this.#buf[this.#head] : undefined; }

  clear() {
    this.#buf = new Array(MIN_DEQUE_CAP);
    this.#head = 0;
    this.#size = 0;
  }

  /** @param {(item: T) => boolean} match @returns {T[]} */
  drain(match) {
    /** @type {T[]} */
    const removed = [];
    for (let i = this.#size; i > 0; i--) {
      const item = /** @type {T} */ (this.popFront());
      if (match(item)) removed.push(item);
      else this.pushBack(item);
    }
    return removed;
  }

  *[Symbol.iterator]() {
    const mask = this.#buf.length - 1;
    for (let i = 0; i < this.#size; i++) {
      yield /** @type {T} */ (this.#buf[(this.#head + i) & mask]);
    }
  }

  #grow() {
    this.#resize(this.#buf.length * 2);
  }

  #maybeShrink() {
    if (this.#buf.length > MIN_DEQUE_CAP && this.#size <= (this.#buf.length >> 2)) {
      this.#resize(Math.max(MIN_DEQUE_CAP, this.#buf.length >> 1));
    }
  }

  /** @param {number} nextCap */
  #resize(nextCap) {
    const mask = this.#buf.length - 1;
    /** @type {Array<T | undefined>} */
    const next = new Array(nextCap);
    for (let i = 0; i < this.#size; i++) {
      next[i] = this.#buf[(this.#head + i) & mask];
    }
    this.#buf = next;
    this.#head = 0;
  }
}

/** Min-heap nhị phân giới hạn K phần tử: chèn O(log K), đọc ngưỡng tệ nhất O(1). @template T */
export class TopKHeap {
  /** @type {T[]} */ #items = [];
  /** @type {number} */ #limit;
  /** @type {(a: T, b: T) => boolean} */ #worse;

  /** @param {number} limit @param {(a: T, b: T) => boolean} isWorse */
  constructor(limit, isWorse) {
    this.#limit = limit > 0 ? Math.floor(limit) : 0;
    this.#worse = isWorse;
  }

  get size() { return this.#items.length; }
  get full() { return this.#limit > 0 && this.#items.length >= this.#limit; }
  /** @returns {T | undefined} */
  peek() { return this.#items[0]; }

  /** @param {T} item @returns {boolean} */
  push(item) {
    if (!this.#limit) return false;
    if (this.#items.length < this.#limit) {
      this.#items.push(item);
      this.#up(this.#items.length - 1);
      return true;
    }
    const worst = this.#items[0];
    if (worst !== undefined && !this.#worse(worst, item)) return false;
    this.#items[0] = item;
    this.#down(0);
    return true;
  }

  /** @returns {T[]} */
  toSortedArray() {
    return this.#items.toSorted((a, b) => (this.#worse(a, b) ? 1 : this.#worse(b, a) ? -1 : 0));
  }

  /** @param {number} i */
  #up(i) {
    const a = this.#items;
    const target = /** @type {T} */ (a[i]);
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pv = /** @type {T} */ (a[p]);
      if (!this.#worse(target, pv)) break;
      a[i] = pv;
      i = p;
    }
    a[i] = target;
  }

  /** @param {number} i */
  #down(i) {
    const a = this.#items;
    const n = a.length;
    const half = n >> 1;
    const target = /** @type {T} */ (a[i]);
    while (i < half) {
      let c = (i << 1) + 1;
      if (c + 1 < n && this.#worse(/** @type {T} */ (a[c + 1]), /** @type {T} */ (a[c]))) c++;
      const cv = /** @type {T} */ (a[c]);
      if (!this.#worse(cv, target)) break;
      a[i] = cv;
      i = c;
    }
    a[i] = target;
  }
}

/** Băm ô không gian bề rộng minGap: mỗi ô giữ tối đa 1 vị trí nên lọc không chồng lấn trong O(1).
 * Dùng WeakMap cho kho dạng đối tượng (GC tự thu hồi) và Map cho khoá nguyên thuỷ. */
export class SpacingFilter {
  /** @type {number} */ #gap;
  /** @type {WeakMap<object, Map<string, Map<number, number>>>} */ #objGroups = new WeakMap();
  /** @type {Map<unknown, Map<string, Map<number, number>>>} */ #primGroups = new Map();

  /** @param {number} minGap */
  constructor(minGap) {
    this.#gap = minGap > 0 ? minGap : 0;
  }

  /** @param {unknown} store @returns {boolean} */
  static #isObjectKey(store) {
    return (typeof store === 'object' && store !== null) || typeof store === 'function';
  }

  /** @param {unknown} store @param {string | undefined} tf @param {number} index */
  accept(store, tf, index) {
    if (!Number.isFinite(index)) return false;
    if (!this.#gap) return true;
    const tfKey = tf ?? '';
    let byTf;
    if (SpacingFilter.#isObjectKey(store)) {
      const obj = /** @type {object} */ (store);
      byTf = this.#objGroups.get(obj);
      if (!byTf) {
        byTf = new Map();
        this.#objGroups.set(obj, byTf);
      }
    } else {
      byTf = this.#primGroups.get(store);
      if (!byTf) {
        byTf = new Map();
        this.#primGroups.set(store, byTf);
      }
    }
    let buckets = byTf.get(tfKey);
    if (!buckets) {
      buckets = new Map();
      byTf.set(tfKey, buckets);
    }
    const cell = Math.floor(index / this.#gap);
    for (let b = cell - 1; b <= cell + 1; b++) {
      const taken = buckets.get(b);
      if (taken !== undefined && Math.abs(taken - index) < this.#gap) return false;
    }
    buckets.set(cell, index);
    return true;
  }

  /** Gỡ toàn bộ ô đã giữ của một store cụ thể. @param {unknown} store */
  unregister(store) {
    if (SpacingFilter.#isObjectKey(store)) this.#objGroups.delete(/** @type {object} */ (store));
    else this.#primGroups.delete(store);
  }

  /** Xoá sạch trạng thái đã giữ. */
  clear() {
    this.#objGroups = new WeakMap();
    this.#primGroups.clear();
  }
}

/** Đồ thị phụ thuộc DAG (O(V+E)): khối gộp khung đợi các khối gốc, chỗ nối hai khối đợi cả hai khối. @template TJob @template TPart @template [TNode=TJob] */
export class JobGraph {
  /** @type {Map<string, TJob>} */ #roots = new Map();
  /** @type {Map<TJob, Array<{ node: TNode, slot: number }>>} */ #edges = new Map();
  /** @type {Map<TNode, { left: number, parts: TPart[] }>} */ #pending = new Map();

  /** @param {string} key @param {TJob} job */
  registerRoot(key, job) { this.#roots.set(key, job); }

  /** @param {TNode} node @param {readonly string[]} rootKeys @returns {number} */
  addDependent(node, rootKeys) {
    let linked = 0;
    for (let slot = 0; slot < rootKeys.length; slot++) {
      const root = this.#roots.get(/** @type {string} */ (rootKeys[slot]));
      if (!root) continue;
      let list = this.#edges.get(root);
      if (!list) {
        list = [];
        this.#edges.set(root, list);
      }
      list.push({ node, slot });
      linked++;
    }
    if (linked > 0) this.#pending.set(node, { left: linked, parts: new Array(rootKeys.length) });
    return linked;
  }

  get pendingSize() { return this.#pending.size; }

  /** Hỏi partFor theo đúng thứ tự các nút đã được thêm vào root. @param {TJob} root @param {(node: TNode) => TPart | undefined} partFor @returns {Array<{ node: TNode, parts: TPart[] }>} */
  complete(root, partFor) {
    const list = this.#edges.get(root);
    if (!list) return [];
    /** @type {Array<{ node: TNode, parts: TPart[] }>} */
    const ready = [];
    for (const { node, slot } of list) {
      const state = this.#pending.get(node);
      if (!state) continue;
      const part = partFor(node);
      if (part !== undefined) state.parts[slot] = part;
      if (--state.left === 0) {
        this.#pending.delete(node);
        ready.push({ node, parts: state.parts });
      }
    }
    this.#edges.delete(root);
    return ready;
  }

  /** Khi một nút gốc hỏng, giải phóng dây chuyền toàn bộ nút phụ thuộc đang chờ trong #pending để tránh rò rỉ bộ nhớ.
   * @param {TJob} root @returns {TNode[]} danh sách nút phụ thuộc đã bị huỷ */
  fail(root) {
    const list = this.#edges.get(root);
    this.#edges.delete(root);
    if (!list) return [];
    /** @type {TNode[]} */
    const dropped = [];
    for (const { node } of list) {
      if (this.#pending.delete(node)) dropped.push(node);
    }
    return dropped;
  }

  /** Huỷ toàn bộ đồ thị phụ thuộc đang treo. */
  abort() {
    this.#roots.clear();
    this.#edges.clear();
    this.#pending.clear();
  }
}

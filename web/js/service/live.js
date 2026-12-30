// Nến trực tiếp: hỏi Binance 2 giây/lần, chia sẻ giữa các tab và tự nối khi mất mạng.
// @scar SCAR-LIVE-01 | Đau: tab lạnh nối hàng vạn nến phẳng giả | Bẫy: bridge không MAX_GAP
// @reflex Dùng mốc nến cuối tính near và kẹp bridge theo MAX_GAP | Canh: tests/live.test.js
// @scar SCAR-LIVE-02 | Đau: nến đang chạy bị tính là đã đóng | Bẫy: so theo lúc nhận
// @reflex Đếm giờ sàn bằng performance.now() theo lúc hỏi | Canh: tests/live.test.js
// @scar SCAR-LIVE-03 | Đau: vòng lặp #fill quay mãi không dừng | Bẫy: tin first tự giảm
// @reflex Bắt buộc first giảm nghiêm ngặt và hỗ trợ AbortSignal | Canh: tests/live.test.js
import { PAGE, klines, now, rest, resting, slowDown, slowed, sync } from '../io/binance.js';
import { hidden, onWake } from '../io/page.js';
import { alone, hear, say } from '../io/tabs.js';
import { ErrorCode, MAX_GAP, OHLC, UserError, isErrorCode } from '../core/candles.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { oops } from './journal.js';

const { OPEN, HIGH, LOW, CLOSE, STRIDE } = OHLC;
const BASE_KEEP = 320;
const BEAT = 2000;
const SLOWEST = 10_000; // đang hỏng thì giãn nhịp tới đây thôi: mạng về mà trình duyệt không báo thì người xem chỉ phải đợi bấy nhiêu
const NEAR_SLOTS = 900;
export const STALE_GRACE_MS = 60_000;

/** @param {StoreLike} store @param {string} tf @param {KlineRow} r */
const after = (store, tf, r) => store.timeOf(tf, store.slot(tf, r.t) + 1);

/** @param {StoreLike} store @param {string} tf @param {KlineRow | null | undefined} latest @param {number} clock */
export function isFeedStale(store, tf, latest, clock) {
  return !latest || !Number.isFinite(clock) || clock - after(store, tf, latest) > STALE_GRACE_MS;
}

/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} rows @param {KlineRow} next @param {number} bridged @returns {number} */
function bridge(store, tf, rows, next, bridged) {
  const tail = rows.at(-1);
  if (!tail) return bridged;
  const start = store.slot(tf, tail.t) + 1;
  const end = store.slot(tf, next.t);
  const gap = Math.max(0, end - start);
  if (bridged + gap > MAX_GAP) throw new UserError('Khoảng trống dữ liệu từ Binance quá lớn');
  const c = tail.px[CLOSE];
  for (let i = start; i < end; i++) {
    rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
  }
  return bridged + gap;
}

/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} current @param {KlineRow[]} closed @param {boolean} near @param {number} keep */
function mergeClosedRows(store, tf, current, closed, near, keep) {
  const firstClosed = closed[0];
  const lastClosed = closed.at(-1);
  if (!firstClosed || !lastClosed) return { rows: current.slice(-keep), bridged: 0 };
  const last = current.at(-1);
  const from = store.slot(tf, firstClosed.t);
  if (last && store.slot(tf, lastClosed.t) < store.slot(tf, last.t)) return { rows: current.slice(-keep), bridged: 0 };
  const rows = last && (near || from <= store.slot(tf, last.t) + 1)
    ? current.slice(0, current.findLastIndex(r => store.slot(tf, r.t) < from) + 1)
    : [];
  let bridged = 0;
  for (const r of closed) {
    bridged = bridge(store, tf, rows, r, bridged);
    rows.push(r);
  }
  return { rows: rows.slice(-keep), bridged };
}

/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} rows @param {KlineRow[]} page @param {KlineRow | null} [prevForm] */
function pickFormingRow(store, tf, rows, page, prevForm = null) {
  const tail = rows.at(-1);
  const last = tail ? store.slot(tf, tail.t) : -Infinity;
  const lastPage = page.at(-1);
  if (lastPage && store.slot(tf, lastPage.t) < last) {
    return prevForm && store.slot(tf, prevForm.t) > last ? prevForm : null;
  }
  return page.find(r => !r.closed && store.slot(tf, r.t) > last) ?? null;
}

/** @param {StoreLike} store @param {string} tf @param {StoreRange} range @returns {KlineRow[]} */
const rowsOf = (store, tf, { i, n, px, idle }) => Array.from({ length: n }, (_, k) => {
  const b = STRIDE * k;
  return {
    t: store.timeOf(tf, i + k),
    closed: true,
    idle: idle[k] ?? 0,
    px: /** @type {OhlcTuple} */ ([px[b + OPEN], px[b + HIGH], px[b + LOW], px[b + CLOSE]]),
  };
});

export class Feed {
  /** @type {KlineRow[]} */ rows = [];
  /** @type {KlineRow | null} */ form = null;
  live = false;
  stale = false;
  keep = BASE_KEEP;
  /** @type {Promise<boolean> | null} */ fillJob = null;
  /** @type {unknown} */ storedErr = null;
  asked = -Infinity;
  shared = -Infinity;
  /** @type {Promise<void> | null} */ #asking = null;

  /** @param {StoreLike} store @param {string} tf */
  constructor(store, tf) {
    this.store = store;
    this.tf = tf;
  }

  /** Khoá chỉ để nhường tab khác. Chính tab này đang hỏi dở, như lượt tải trước ở màn đăng nhập, thì chờ cùng lượt đó. */
  poll() {
    return this.#asking ??= alone(`nến ${this.store.asset}/${this.tf}`, () => this.#ask()).finally(() => { this.#asking = null; });
  }

  async #ask() {
    await sync();
    const { store, tf } = this;
    const last = this.rows.at(-1);
    const gap = last ? store.slot(tf, now()) - store.slot(tf, last.t) : Infinity;
    const near = last !== undefined && gap >= 0 && gap < NEAR_SLOTS;
    const query = near ? `startTime=${last.t}&limit=${PAGE}` : `limit=${Math.min(PAGE, this.keep + 1)}`;
    const got = await klines(store.asset, tf, query);
    this.#take(store.read(tf, got), got.asked, near);
    say('klines', { asset: store.asset, tf, ...got });
  }

  /** @param {RawKlinesResponse} got */
  heard(got) {
    const { store, tf } = this;
    const page = store.read(tf, got);
    const firstPage = page[0];
    const lastRow = this.rows.at(-1);
    if (!Number.isFinite(got.asked) || got.asked < this.asked || !firstPage || (this.live ? (lastRow !== undefined && firstPage.t > lastRow.t) : page.length < Math.min(PAGE, this.keep + 1))) return;
    const gap = lastRow ? store.slot(tf, got.asked) - store.slot(tf, lastRow.t) : Infinity;
    const near = lastRow !== undefined && gap >= 0 && gap < NEAR_SLOTS;
    this.#take(page, got.asked, near);
    this.shared = performance.now();
  }

  /** @param {KlineRow[]} page @param {number} asked @param {boolean} near */
  #take(page, asked, near) {
    const { store, tf } = this;
    const { rows, bridged } = mergeClosedRows(store, tf, this.rows, page.filter(r => r.closed), near, this.keep);
    const form = pickFormingRow(store, tf, rows, page, this.form);
    if (form) bridge(store, tf, rows, form, bridged);
    this.rows = rows.slice(-this.keep);
    this.form = form;
    this.asked = asked;
    this.stale = isFeedStale(store, tf, this.latest, asked);
    this.live ||= !!this.latest;
    if (this.latest) this.storedErr = null;
  }

  get latest() { return this.form ?? this.rows.at(-1); }
  get silent() { return this.stale && this.latest ? after(this.store, this.tf, this.latest) : null; }
  get dated() {
    if (!this.latest) return null;
    if (this.stale || !this.live) return after(this.store, this.tf, this.latest);
    return now() - this.asked > STALE_GRACE_MS ? this.asked : null;
  }
  get left() { return this.form ? after(this.store, this.tf, this.form) - now() : null; }

  async stored() {
    if (this.rows.length) {
      this.storedErr = null;
      return;
    }
    try {
      const { store, tf } = this;
      await store.recall(tf);
      const end = store.count(tf);
      const from = Math.max(0, end - this.keep);
      const rows = rowsOf(store, tf, await store.range(tf, from, end - from));
      if (!this.rows.length) this.rows = rows;
      this.storedErr = null;
    } catch (e) {
      if (!this.rows.length) this.storedErr = e;
      throw e;
    }
  }

  /** @param {number} want @param {{ refresh?: boolean, onRateLimit?: () => void, signal?: AbortSignal }} [opts] */
  ensure(want, { refresh = true, onRateLimit, signal } = {}) {
    if (signal?.aborted) return Promise.resolve(false);
    if (!Number.isSafeInteger(want) || want <= 0) return Promise.resolve(false);
    this.keep = Math.max(this.keep, want);
    if (!this.rows.length || this.rows.length >= this.keep) return Promise.resolve(false);
    return this.fillJob ??= this.#fill(refresh, onRateLimit, signal).finally(() => {
      this.fillJob = null;
    });
  }

  /** @param {boolean} refresh @param {(() => void) | undefined} onRateLimit @param {AbortSignal | undefined} signal */
  async #fill(refresh, onRateLimit, signal) {
    const { store, tf } = this;
    let grew = false;
    let prevFirst = Infinity;
    while (this.rows.length && this.rows.length < this.keep) {
      if (signal?.aborted) break;
      const headRow = this.rows[0];
      if (!headRow) break;
      const head = store.slot(tf, headRow.t);
      if (head <= 0) break;
      const from = Math.max(0, head - (this.keep - this.rows.length));
      if (head > store.count(tf)) { await store.recall(tf); if (signal?.aborted) break; }
      if (head > store.count(tf) && refresh) {
        await store.refresh(tf).catch(e => {
          if (slowed(e)) onRateLimit?.();
        });
      }
      if (signal?.aborted || head > store.count(tf)) break;
      const old = rowsOf(store, tf, await store.range(tf, from, head - from, signal));
      if (signal?.aborted) break;
      const first = this.rows[0]?.t;
      if (first === undefined || first >= prevFirst) break;
      prevFirst = first;
      const older = old.filter(r => r.t < first);
      const lastOlder = older.at(-1);
      if (!lastOlder || after(store, tf, lastOlder) !== first) break;
      this.rows = [...older, ...this.rows].slice(-this.keep);
      grew = true;
    }
    return grew;
  }
}

export class Feeds {
  /** @type {Map<string, Feed>} */ #all = new Map();
  /** @type {() => void} */ #off;

  /** @param {Record<string, StoreLike>} stores */
  constructor(stores) {
    this.stores = stores;
    this.#off = hear('klines', body => {
      if (typeof body !== 'object' || body === null) return;
      const msg = /** @type {{ asset?: unknown, tf?: unknown, raw?: unknown, asked?: unknown }} */ (body);
      if (typeof msg.asset !== 'string' || typeof msg.tf !== 'string' || typeof msg.asked !== 'number') return;
      try {
        this.#all.get(`${msg.asset}/${msg.tf}`)?.heard({ raw: msg.raw, asked: msg.asked });
      } catch { /* bỏ qua khác bản */ }
    });
  }

  destroy() {
    this.#off();
    this.#all.clear();
  }

  [DISPOSE]() { this.destroy(); }

  /** @param {string} asset @param {string} tf */
  of(asset, tf) {
    const k = `${asset}/${tf}`;
    let feed = this.#all.get(k);
    if (!feed) {
      const store = this.stores[asset];
      if (!store) throw new RangeError(`Không có đồng ${asset}`);
      feed = new Feed(store, tf);
      this.#all.set(k, feed);
    }
    return feed;
  }
}

export class Live {
  #scope = new Scope();
  /** @type {LiveFeedLike | null} */ focus = null;
  fails = 0;
  /** @type {boolean | null} */ ok = null;
  /** @type {'slow' | 'odd' | null} */ why = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ timer;
  busy = false;
  soon = false;

  /** @param {() => unknown} onBeat */
  constructor(onBeat) {
    this.onBeat = onBeat;
    this.#scope.add(onWake(() => this.wake(), this.#scope.signal));
    this.#scope.add(hear('rest', body => {
      if (typeof body === 'number') rest(body);
    }));
    this.#scope.add(() => {
      this.focus = null;
      clearTimeout(this.timer);
      this.timer = undefined;
    });
  }

  destroy() { this.#scope.destroy(); }
  [DISPOSE]() { this.destroy(); }

  get cooling() { return resting() > 0; }
  pauseForRateLimit() { slowDown(); }
  /** @param {LiveFeedLike | null | undefined} focus */
  set(focus) {
    const next = focus ?? null;
    if (next === this.focus) return;
    this.focus = next;
    this.wake();
  }
  wake() {
    this.soon = true;
    clearTimeout(this.timer);
    if (!this.busy) void this.#beat();
  }

  async #beat() {
    const { focus } = this;
    if (hidden() || !focus) return;
    if (this.cooling) {
      this.timer = setTimeout(() => void this.#beat(), resting());
      return;
    }
    this.busy = true;
    this.soon = false;
    /** @type {unknown} */
    let err = null;
    if (!(performance.now() - focus.shared < 0.75 * BEAT)) {
      try {
        await focus.poll();
      } catch (e) {
        err = e;
      }
    }
    const slow = slowed(err);
    if (slow) this.pauseForRateLimit();
    if (this.focus === focus) {
      this.ok = err ? false : focus.live || this.ok;
      this.why = slow ? 'slow' : isErrorCode(err, ErrorCode.ODD) ? 'odd' : null;
      this.fails = err ? this.fails + 1 : 0;
      Promise.resolve().then(() => this.onBeat()).catch(e => oops(e, 'nhịp hỏi sàn'));
    }
    this.busy = false;
    clearTimeout(this.timer);
    if (this.focus) {
      this.timer = setTimeout(() => void this.#beat(), this.soon ? 0 : Math.min(SLOWEST, BEAT * 2 ** this.fails));
    }
  }
}

// Nến trực tiếp: hỏi Binance 2 giây một lần; tự lành khi mất mạng/ngủ/tab treo bằng cách nối từ nến đã đóng gần nhất.
import { klines, now, rest, resting, slowDown, slowed, sync, PAGE } from '../io/binance.js';
import { hidden, onWake } from '../io/page.js';
import { hear, say, alone } from '../io/tabs.js';
import { oops } from './journal.js';

const BASE_KEEP = 320, BEAT = 2000, SLOWEST = 60000, NEAR_SLOTS = 900;
export const STALE_GRACE_MS = 60_000;
/** @param {StoreLike} store @param {string} tf @param {KlineRow} r */
const after = (store, tf, r) => store.timeOf(tf, store.slot(tf, r.t) + 1);

/** @param {StoreLike} store @param {string} tf @param {KlineRow | null | undefined} latest @param {number} clock */
export function isFeedStale(store, tf, latest, clock) {
  if (!latest || !Number.isFinite(clock)) return true;
  return clock - after(store, tf, latest) > STALE_GRACE_MS;
}

/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} current @param {KlineRow[]} closed @param {boolean} near @param {number} keep */
function mergeClosedRows(store, tf, current, closed, near, keep) {
  const firstClosed = closed[0], lastClosed = closed.at(-1);
  if (!firstClosed || !lastClosed) return current.slice(-keep);
  const last = current.at(-1), from = store.slot(tf, firstClosed.t);
  if (last && store.slot(tf, lastClosed.t) < store.slot(tf, last.t)) return current.slice(-keep);
  const rows = last && (near || from <= store.slot(tf, last.t) + 1) ? current.slice(0, current.findLastIndex(r => store.slot(tf, r.t) < from) + 1) : [];
  for (const r of closed) { bridge(store, tf, rows, r); rows.push(r); }
  return rows.slice(-keep);
}
/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} rows @param {KlineRow} next */
function bridge(store, tf, rows, next) {
  const tail = rows.at(-1);
  if (!tail) return;
  const end = store.slot(tf, next.t), c = tail.px[3];
  for (let i = store.slot(tf, tail.t) + 1; i < end; i++) rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
}
/** @param {StoreLike} store @param {string} tf @param {KlineRow[]} rows @param {KlineRow[]} page @param {KlineRow | null} [prevForm] */
function pickFormingRow(store, tf, rows, page, prevForm = null) {
  const tail = rows.at(-1), last = tail ? store.slot(tf, tail.t) : -Infinity, lastPage = page.at(-1);
  if (lastPage && store.slot(tf, lastPage.t) < last) return prevForm && store.slot(tf, prevForm.t) > last ? prevForm : null;
  return page.find(r => !r.closed && store.slot(tf, r.t) > last) ?? null;
}
/** @param {StoreLike} store @param {string} tf @param {StoreRange} range @returns {KlineRow[]} */
const rowsOf = (store, tf, { i, n, px, idle }) => Array.from({ length: n }, (_, k) => ({
  t: store.timeOf(tf, i + k), closed: true, idle: idle[k] ?? 0,
  px: /** @type {OhlcTuple} */ ([px[4 * k], px[4 * k + 1], px[4 * k + 2], px[4 * k + 3]]),
}));

export class Feed {
  /** @type {KlineRow[]} */ rows = [];
  /** @type {KlineRow | null} */ form = null;
  live = false; stale = false; keep = BASE_KEEP;
  /** @type {Promise<boolean> | null} */ fillJob = null;
  /** @type {unknown} */ storedErr = null;
  asked = -Infinity; shared = -Infinity;
  /** @param {StoreLike} store @param {string} tf */
  constructor(store, tf) { this.store = store; this.tf = tf; }

  poll() { return alone(`nến ${this.store.asset}/${this.tf}`, () => this.#ask()); }
  async #ask() {
    await sync();
    const { store, tf } = this, last = this.rows.at(-1), gap = last ? store.slot(tf, now()) - store.slot(tf, last.t) : Infinity;
    const near = last != null && gap >= 0 && gap < NEAR_SLOTS;
    const got = await klines(store.asset, tf, near ? `startTime=${last.t}&limit=${PAGE}` : `limit=${Math.min(PAGE, this.keep + 1)}`);
    this.#take(store.read(tf, got), got.asked, near);
    say('klines', { asset: store.asset, tf, ...got });
  }
  /** @param {RawKlinesResponse} got */
  heard(got) {
    const page = this.store.read(this.tf, got), firstPage = page[0], lastRow = this.rows.at(-1);
    if (got.asked < this.asked || !firstPage || (this.live ? (lastRow != null && firstPage.t > lastRow.t) : page.length <= this.keep)) return;
    this.#take(page, got.asked, true);
    this.shared = performance.now();
  }
  /** @param {KlineRow[]} page @param {number} asked @param {boolean} near */
  #take(page, asked, near) {
    const { store, tf } = this, rows = mergeClosedRows(store, tf, this.rows, page.filter(r => r.closed), near, this.keep);
    this.form = pickFormingRow(store, tf, rows, page, this.form);
    if (this.form) bridge(store, tf, rows, this.form);
    this.rows = rows.slice(-this.keep); this.asked = asked;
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
    if (this.rows.length) { this.storedErr = null; return; }
    try {
      const { store, tf } = this;
      await store.recall(tf);
      const end = store.count(tf), from = Math.max(0, end - this.keep), rows = rowsOf(store, tf, await store.range(tf, from, end - from));
      if (!this.rows.length) this.rows = rows;
      this.storedErr = null;
    } catch (e) { if (!this.rows.length) this.storedErr = e; throw e; }
  }
  /** @param {number} want @param {{ refresh?: boolean, onRateLimit?: () => void }} [opts] */
  async ensure(want, { refresh = true, onRateLimit } = {}) {
    if (!Number.isSafeInteger(want) || want <= 0) return false;
    this.keep = Math.max(this.keep, want);
    if (!this.rows.length || this.rows.length >= this.keep) return false;
    return this.fillJob ??= this.#fill(refresh, onRateLimit).finally(() => { this.fillJob = null; });
  }
  /** @param {boolean} refresh @param {(() => void) | undefined} onRateLimit */
  async #fill(refresh, onRateLimit) {
    const { store, tf } = this;
    let grew = false;
    while (this.rows.length && this.rows.length < this.keep) {
      const headRow = this.rows[0];
      if (!headRow) break;
      const head = store.slot(tf, headRow.t), from = Math.max(0, head - (this.keep - this.rows.length));
      if (head <= 0) break;
      if (head > store.count(tf) && refresh) await store.refresh(tf).catch(e => { if (slowed(e)) onRateLimit?.(); });
      if (head > store.count(tf)) break;
      const old = rowsOf(store, tf, await store.range(tf, from, head - from)), first = this.rows[0]?.t;
      if (first == null) break;
      const older = old.filter(r => r.t < first), lastOlder = older.at(-1);
      if (!lastOlder || after(store, tf, lastOlder) !== first) break;
      this.rows = [...older, ...this.rows].slice(-this.keep);
      grew = true;
    }
    return grew;
  }
}

export class Feeds {
  /** @type {Map<string, Feed>} */ #all = new Map();
  /** @param {Record<string, StoreLike>} stores */
  constructor(stores) {
    this.stores = stores;
    hear('klines', body => {
      if (typeof body !== 'object' || body === null) return;
      const msg = /** @type {{ asset?: unknown, tf?: unknown, raw?: unknown, asked?: unknown }} */ (body);
      if (typeof msg.asset !== 'string' || typeof msg.tf !== 'string' || typeof msg.asked !== 'number') return;
      try { this.#all.get(`${msg.asset}/${msg.tf}`)?.heard({ raw: msg.raw, asked: msg.asked }); } catch { /* bỏ qua nếu khác bản */ }
    });
  }
  /** @param {string} asset @param {string} tf */
  of(asset, tf) {
    const k = `${asset}/${tf}`;
    let feed = this.#all.get(k);
    if (!feed) {
      const store = this.stores[asset];
      if (!store) throw new RangeError(`Không có đồng ${asset}`);
      feed = new Feed(store, tf); this.#all.set(k, feed);
    }
    return feed;
  }
}

export class Live {
  /** @type {LiveFeedLike | null} */ focus = null;
  fails = 0;
  /** @type {boolean | null} */ ok = null;
  /** @type {'slow' | 'odd' | null} */ why = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ timer;
  busy = false; soon = false;
  /** @param {() => unknown} onBeat */
  constructor(onBeat) {
    this.onBeat = onBeat;
    onWake(() => this.wake());
    hear('rest', body => { if (typeof body === 'number') rest(body); });
  }
  get cooling() { return resting() > 0; }
  pauseForRateLimit() { slowDown(); }
  /** @param {LiveFeedLike | null | undefined} focus */
  set(focus) { const next = focus ?? null; if (next !== this.focus) { this.focus = next; this.wake(); } }
  wake() { this.soon = true; clearTimeout(this.timer); if (!this.busy) void this.#beat(); }

  async #beat() {
    const { focus } = this;
    if (hidden() || !focus) return;
    if (this.cooling) { this.timer = setTimeout(() => void this.#beat(), resting()); return; }
    this.busy = true; this.soon = false;
    /** @type {unknown} */
    let err = null;
    if (!(performance.now() - focus.shared < 0.75 * BEAT)) try { await focus.poll(); } catch (e) { err = e; }
    const slow = slowed(err);
    if (slow) this.pauseForRateLimit();
    if (this.focus === focus) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? /** @type {CodedError} */ (err).code : undefined;
      this.ok = err ? false : focus.live || this.ok;
      this.why = slow ? 'slow' : code === 'odd' ? 'odd' : null;
      this.fails = err ? this.fails + 1 : 0;
      (async () => this.onBeat())().catch(e => oops(e, 'nhịp hỏi sàn'));
    }
    this.busy = false;
    clearTimeout(this.timer);
    if (this.focus) this.timer = setTimeout(() => void this.#beat(), this.soon ? 0 : Math.min(SLOWEST, BEAT * 2 ** this.fails));
  }
}

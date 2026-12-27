// Kho nến phía trình duyệt, mỗi đồng một Store: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { cut, recall, remember } from '../io/blocks.js';
import { klines, parseKlines, PAGE } from '../io/binance.js';
import * as db from '../io/db.js';
import { pull, late, until } from '../io/net.js';
import { catalog } from '../core/catalog.js';
import { sane } from '../core/candles.js';
import { nests, slot, timeOf, weave } from '../core/frame.js';
import { LEFT, RIGHT } from '../core/match.js';
import { Shelf } from './shelf.js';

const EIGHT = '8h', MAX_GAP = 10_000; // chặn lấp nến phẳng giả vô hạn khi sàn trả mốc giờ lệch quá xa
/** @type {Map<string, { spans: BlockCutSpan[], job: Promise<BlockCutResult> }>} */
const asks = new Map();
/** @param {unknown} e */
const errCode = e => typeof e === 'object' && e !== null && 'code' in e ? /** @type {CodedError} */ (e).code : undefined;

/** @param {string | URL} base @param {readonly string[]} tfs @param {boolean} [opening] */
async function menu(base, tfs, opening = false) {
  const { href } = new URL('manifest.json', base), old = opening ? await recall(href) : null;
  try {
    const job = pull(href, { cache: 'no-cache' }, !old), text = new TextDecoder().decode(await (old ? late(job, 6000) : job)), man = catalog(text, tfs);
    void remember(href, text);
    return man;
  } catch (e) {
    if (!old || errCode(e) === 'old') throw e;
    return catalog(old, tfs);
  }
}

export class Store {
  block = 0; overlap = 0; built = 0; digits = 0;
  /** @type {Record<string, ManifestTf>} */ tf = {};
  /** @type {Record<string, StoreTailState>} */ tail = {};
  /** @type {Shelf | undefined} */ shelf;
  /** @type {(part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>} */ open = cut;
  /** @type {(seen: number) => Promise<boolean>} */ renew = async () => false;

  /** @param {string | URL} base @param {Manifest} manifest @param {string} asset */
  constructor(base, manifest, asset) { this.base = base; this.asset = asset; this.#adopt(manifest); }

  /** @param {string | URL} base @param {readonly string[]} tfs @param {(part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>} [open] */
  static async open(base, tfs, open = cut) {
    const man = await menu(base, tfs, true), shelf = new Shelf(base);
    /** @type {Record<string, Store>} */
    const all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    /** @type {Promise<boolean> | null} */
    let job = null;
    for (const s of Object.values(all)) {
      s.shelf = shelf; s.open = open;
      s.renew = async seen => s.built !== seen || (job ??= Store.#renew(all, base, tfs).finally(() => { job = null; }));
    }
    await Store.#shelve(all);
    return all;
  }
  /** @param {Record<string, Store>} all @param {string | URL} base @param {readonly string[]} tfs */
  static async #renew(all, base, tfs) {
    const man = await menu(base, tfs);
    if (Object.values(all).every(s => s.built === man.built)) return false;
    for (const [a, store] of Object.entries(all)) if (man.assets[a]) store.#adopt(man);
    await Store.#shelve(all);
    return true;
  }
  /** @param {Record<string, Store>} all */
  static async #shelve(all) {
    const every = Object.values(all), first = every[0];
    if (first?.shelf) await first.shelf.look(new Map(every.flatMap(s => Object.entries(s.tf).flatMap(([tf, m]) => m.blocks.map((x, b) => /** @type {[string, number]} */ ([s.url(tf, b), x.bytes]))))));
  }
  /** @param {string} tf */
  #meta(tf) { const m = this.tf[tf]; if (!m) throw new RangeError(`Không có khung ${tf}`); return m; }
  /** @param {string} tf */
  #tail(tf) { const t = this.tail[tf]; if (!t) throw new RangeError(`Không có phần nối khung ${tf}`); return t; }
  /** @param {Manifest} man */
  #adopt(man) {
    const was = this.tf, asset = man.assets[this.asset];
    if (!asset) throw new RangeError(`Không có đồng ${this.asset} trong danh mục`);
    this.block = man.block; this.overlap = man.overlap; this.built = man.built; this.digits = asset.digits; this.tf = asset.tf;
    for (const [tf, m] of Object.entries(this.tf)) {
      const t = this.tail[tf] ??= { px: [], idle: [], form: null, job: null, past: null, kept: 0 }, more = m.count - (was[tf]?.count ?? 0);
      const k = more < 0 ? Infinity : more;
      t.px.splice(0, 4 * k); t.idle.splice(0, k);
      if (k) t.kept = 0;
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null;
    }
  }
  /** @template T @param {() => Promise<T>} work @param {AbortSignal | undefined} signal */
  async #retry(work, signal) {
    const { built } = this;
    signal?.throwIfAborted();
    try { return await work(); } catch (e) { if (errCode(e) !== 'stale' || !await until(this.renew(built), signal)) throw e; }
    return work();
  }

  /** @param {string} tf */
  count(tf) { return this.#meta(tf).count + this.#tail(tf).idle.length; }
  /** @param {string} tf */
  size(tf) { return this.count(tf) + (this.#tail(tf).form ? 1 : 0); }
  /** @param {string} tf @param {number} i */
  timeOf(tf, i) { return timeOf(this.#meta(tf), i); }
  /** @param {string} tf @param {number} ms */
  slot(tf, ms) { return slot(this.#meta(tf), ms); }
  /** @param {string} tf @param {number} ms */
  indexOf(tf, ms) { return Math.max(0, Math.min(this.size(tf) - 1, this.slot(tf, ms))); }
  /** @param {string} tf @param {number} i */
  source(tf, i) { return i >= this.#meta(tf).binanceFrom ? `Binance ${this.asset}/USDT` : 'Bitstamp BTC/USD'; }
  /** @param {string} tf @param {number} b */
  url(tf, b) {
    const f = this.#meta(tf).blocks[b];
    if (!f) throw new RangeError(`Không có khối ${b} của khung ${tf}`);
    return new URL(`${f.file}?h=${f.hash}`, this.base).href;
  }
  /** @param {string} tf */
  bytes(tf) { return this.#meta(tf).blocks.reduce((s, b) => s + b.bytes, 0); }
  /** @param {string} tf @param {readonly string[]} tfs */
  #finer(tf, tfs) { const target = this.#meta(tf); return Object.keys(this.tf).filter(f => tfs.includes(f) && nests(this.#meta(f), target)); }
  /** @param {string[]} tfs */
  needs(tfs) { return tfs.filter(tf => !this.#finer(tf, tfs).length); }
  /** @param {string[]} tfs @param {boolean} [wide] */
  left(tfs, wide = false) {
    const all = this.needs(tfs);
    if (wide && !all.includes(EIGHT) && this.tf[EIGHT] && this.#via(EIGHT, 0, this.tf[EIGHT].count) === EIGHT) all.push(EIGHT);
    return all.flatMap(tf => this.#meta(tf).blocks.map((b, k) => this.shelf?.has(this.url(tf, k)) ? 0 : b.bytes)).reduce((a, b) => a + b, 0);
  }
  /** @param {string} tf @param {number} b */
  #part(tf, b) {
    const m = this.#meta(tf), blk = m.blocks[b];
    if (!blk) throw new RangeError(`Không có khối ${b} của khung ${tf}`);
    return { url: this.url(tf, b), hash: blk.hash, n: Math.min(this.block + this.overlap, m.count - b * this.block) };
  }
  /** @param {string} tf @param {number} b @param {number} [a] @param {number} [z] @param {string} [into] */
  async load(tf, b, a = 0, z = Infinity, into) {
    const part = this.#part(tf, b), { url, n } = part;
    let entry = asks.get(url);
    if (!entry) {
      /** @type {BlockCutSpan[]} */
      const spans = [];
      const job = Promise.resolve().then(() => { asks.delete(url); return this.open(part, spans); });
      entry = { spans, job }; asks.set(url, entry);
      job.then(x => this.shelf?.note(url, x.kept), () => {});
    }
    const k = entry.spans.push({ a, z: Math.min(z, n), first: b * this.block + a, ...(into ? { grid: this.#grid(tf), into: this.#grid(into) } : {}) }) - 1;
    const run = (await entry.job).runs[k];
    if (!run) throw new Error('Không đọc được đoạn nến từ khối dữ liệu');
    return { n: run.idle.length, ...run };
  }
  /** @param {string} tf */
  #grid(tf) { const { start, step } = this.#meta(tf); return { start, step }; }

  /** @param {string} tf @param {number} i @param {number} n @param {AbortSignal} [signal] */
  range(tf, i, n, signal) { return this.#retry(() => this.#range(tf, i, n, signal), signal); }
  /** @param {string} tf @param {number} i @param {number} n @param {AbortSignal} [signal] */
  async #range(tf, i, n, signal) {
    const end = Math.min(this.size(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Int32Array(n * 4), idle = new Uint8Array(n), fixed = this.#meta(tf).count, t = this.#tail(tf);
    const live = Math.max(from, fixed), closed = Math.min(end, fixed + t.idle.length), filed = Math.min(end, fixed);
    if (end > live) {
      px.set(t.px.slice((live - fixed) * 4, (closed - fixed) * 4), (live - from) * 4);
      idle.set(t.idle.slice(live - fixed, closed - fixed), live - from);
      if (end > closed && t.form) { px.set(t.form.px, (n - 1) * 4); idle[n - 1] = t.form.idle; }
    }
    if (filed > from) { const old = await until(this.#filed(tf, from, filed), signal); px.set(old.px); idle.set(old.idle); }
    return { i: from, n, px, idle };
  }
  /** @param {number} ms @param {AbortSignal} [signal] */
  async sessions(ms, signal) {
    const short = () => this.count(EIGHT) < this.slot(EIGHT, ms);
    try {
      if (short()) await until(this.refresh(EIGHT, 9000).catch(() => {}), signal);
      return short() ? null : { start: this.timeOf(EIGHT, 0), px: (await this.range(EIGHT, 0, this.count(EIGHT), signal)).px };
    } catch (e) { if (errCode(e) === 'stale' || signal?.aborted) throw e; return null; }
  }
  /** @param {string} tf @param {number} from @param {number} to */
  #via(tf, from, to) {
    /** @param {string} f */
    const ready = f => { const { list } = this.#under(f, tf, from, to); return (f === tf || list.length < 3) && list.every(b => this.shelf?.near(this.url(f, b))); };
    return [...this.#finer(tf, Object.keys(this.tf)), tf].findLast(ready) ?? tf;
  }
  /** @param {string} tf @param {number} from @param {number} to */
  async #filed(tf, from, to) {
    const via = this.#via(tf, from, to), { list, lo, hi } = this.#under(via, tf, from, to);
    const parts = await Promise.all(list.map(b => { const at = b * this.block; return this.load(via, b, Math.max(0, lo - at), Math.min(this.block, hi - at), via === tf ? undefined : tf); }));
    return weave(parts, from, to - from, via === tf ? null : this.#seam(tf) ?? null);
  }
  /** @param {string} f @param {string} tf @param {number} from @param {number} to */
  #under(f, tf, from, to) {
    const lo = Math.max(0, this.slot(f, this.timeOf(tf, from))), hi = this.slot(f, this.timeOf(tf, to)), b = Math.floor(lo / this.block);
    return { lo, hi, list: Array.from({ length: Math.ceil(hi / this.block) - b }, (_, k) => b + k) };
  }
  /** @param {string} tf */
  #seam(tf) { const { seam, binanceFrom } = this.#meta(tf); return seam ? { at: binanceFrom - 1, px: seam } : undefined; }

  /** @param {string} tf @param {number} [wait] */
  refresh(tf, wait) {
    const t = this.#tail(tf), job = t.job ??= this.#pull(tf).finally(() => { t.job = null; });
    return wait ? late(job, wait) : job;
  }
  /** @param {string} tf @param {RawKlinesResponse} got */
  read(tf, { raw, asked }) { return parseKlines(raw, this.digits, asked, t => this.timeOf(tf, this.slot(tf, t)) === t); }
  /** @param {string} tf */
  async #pull(tf) {
    await this.recall(tf);
    const t = this.#tail(tf), prevPx = t.px.slice(), prevIdle = t.idle.slice(), prevForm = t.form, prevCount = this.#meta(tf).count;
    let gap = 0;
    try {
      for (;;) {
        const from = Math.max(this.#meta(tf).count, this.count(tf) - 1);
        const page = this.read(tf, await klines(this.asset, tf, `startTime=${this.timeOf(tf, from)}&limit=${PAGE}`));
        if (this.count(tf) < from) continue;
        const meta = this.#meta(tf), fixed = meta.count, floor = Math.max(from, fixed);
        let at = this.count(tf);
        for (const r of page) {
          const i = this.slot(tf, r.t);
          if (i < floor) continue;
          gap += Math.max(0, i - at);
          if (gap > MAX_GAP) throw new Error('Khoảng trống dữ liệu từ Binance quá lớn');
          if (!r.closed && i === at) break;
          at = i + 1;
        }
        t.form = null;
        for (const r of page) {
          const i = this.slot(tf, r.t);
          if (i < floor) continue;
          while (this.count(tf) < i) { const c = t.px.at(-1) ?? meta.close; t.px.push(c, c, c, c); t.idle.push(1); }
          if (!r.closed && i === this.count(tf)) { t.form = r; break; }
          const k = i - fixed;
          for (let j = 0; j < 4; j++) t.px[4 * k + j] = r.px[j] ?? 0;
          t.idle[k] = r.idle;
        }
        if (t.form || page.length < PAGE || Math.max(this.#meta(tf).count, this.count(tf) - 1) <= from) break;
      }
    } catch (err) {
      const more = this.#meta(tf).count - prevCount;
      if (more >= 0) { t.px = prevPx.slice(4 * more); t.idle = prevIdle.slice(more); }
      else { t.px = []; t.idle = []; }
      t.form = prevForm && this.slot(tf, prevForm.t) === this.count(tf) ? prevForm : null;
      throw err;
    }
    this.#remember(tf);
  }
  /** @param {string} tf */
  recall(tf) { return this.#tail(tf).past ??= this.#recall(tf).catch(() => {}); }
  /** @param {string} tf */
  async #recall(tf) {
    const raw = await db.get('tail', `${this.asset}/${tf}`), t = this.#tail(tf);
    if (typeof raw !== 'object' || raw === null || t.idle.length) return;
    const r = /** @type {{ t?: unknown, digits?: unknown, px?: unknown, idle?: unknown }} */ (raw);
    if (typeof r.t !== 'number' || typeof r.digits !== 'number' || !(r.px instanceof Int32Array) || !(r.idle instanceof Uint8Array)) return;
    const skip = this.#meta(tf).count - this.slot(tf, r.t);
    if (!Number.isSafeInteger(r.t) || r.digits !== this.digits || !(skip >= 0) || this.timeOf(tf, this.slot(tf, r.t)) !== r.t) return;
    const { px, idle } = r, n = idle.length, close = this.#meta(tf).close;
    if (px.length !== 4 * n) return;
    for (let i = 0, prev = skip === 0 ? close : -1; i < n; i++) {
      const o = px[4 * i] ?? 0, h = px[4 * i + 1] ?? 0, l = px[4 * i + 2] ?? 0, c = px[4 * i + 3] ?? 0, id = idle[i] ?? 0;
      if (!sane(o, h, l, c) || id > 1) return;
      if (id && (o !== h || h !== l || l !== c || (prev > 0 && o !== prev))) return;
      prev = i + 1 === skip ? close : c;
    }
    t.px = [...px.subarray(4 * skip)]; t.idle = [...idle.subarray(skip)]; t.kept = t.idle.length;
  }
  /** @param {string} tf */
  #remember(tf) {
    const t = this.#tail(tf), n = t.idle.length;
    if (!n || n === t.kept) return;
    t.kept = n;
    db.put('tail', { t: this.timeOf(tf, this.#meta(tf).count), digits: this.digits, px: Int32Array.from(t.px), idle: Uint8Array.from(t.idle) }, `${this.asset}/${tf}`).catch(() => {});
  }

  /** @param {string} tf @param {string[]} [tfs] @returns {ScanJobSpec[]} */
  jobs(tf, tfs = [tf]) {
    const meta = this.#meta(tf), { px, idle, form } = this.#tail(tf), last = meta.blocks.length - 1;
    /** @param {string} f */
    const via = f => this.#finer(f, tfs).at(-1);
    /** @param {string} f @returns {string} */
    const rootOf = f => { const v = via(f); return v ? rootOf(v) : f; };
    const root = rootOf(tf);
    const into = Object.keys(this.tf).filter(f => f !== tf && tfs.includes(f) && rootOf(f) === tf).map(f => ({ tf: f, of: /** @type {string} */ (via(f)), ...this.#grid(f) }));
    const short = meta.count - last * this.block <= this.overlap;
    const tail = this.size(tf) > meta.count ? { px: Int32Array.from(form ? [...px, ...form.px] : px), idle: Uint8Array.from(form ? [...idle, form.idle] : idle), form: !!form } : undefined;
    return meta.blocks.map((_, b) => {
      const first = b * this.block, { url, hash, n } = this.#part(tf, b);
      return {
        store: this, tf, first, n,
        starts: b === last ? undefined : this.block,
        open: (b > 0 ? LEFT : 0) | (b < last ? RIGHT : 0),
        tail: b === last || (short && b === last - 1) ? tail : undefined,
        ...(root === tf ? { url, hash, grid: this.#grid(tf), into } : { root, under: this.#under(root, tf, first, first + n).list, seam: this.#seam(tf) }),
      };
    });
  }
}

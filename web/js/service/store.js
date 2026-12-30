// Kho nến phía trình duyệt: tải khối cần dùng, quản lý đuôi TailBuffer và nối nến mới từ Binance.
// @scar SCAR-STORE-01 | Đau: kho đổi bản lúc mở gây lệch 500 nến/giá 0 | Bẫy: không khớp hash
// @reflex Đối chiếu checksum và số nến từng khối với danh mục | Canh: tests/store-core.test.js
// @scar SCAR-STORE-02 | Đau: kho lùi bản điền nến phẳng giả hoặc mất tail | Bẫy: giữ t.kept cũ
// @reflex Chặn MAX_GAP và đặt lại t.kept khi danh mục đổi | Canh: tests/store-gap.test.js
// @scar SCAR-STORE-03 | Đau: máy hết chỗ vẫn báo đã lưu sẵn | Bẫy: nuốt lỗi QuotaExceeded
// @reflex Ghi nhận lỗi đĩa và giữ cờ full từ load() | Canh: tests/store-tail.test.js
import { cut, recall, remember } from '../io/blocks.js';
import { FINAL_MS, PAGE, klines, now, parseKlines, sync } from '../io/binance.js';
import * as db from '../io/db.js';
import { late, pull, until } from '../io/net.js';
import { ErrorCode, MAX_GAP, OHLC, TailBuffer, UserError, isErrorCode } from '../core/candles.js';
import { catalog } from '../core/catalog.js';
import { nests, slot, timeOf, weave } from '../core/frame.js';
import { LEFT, RIGHT } from '../core/match-hits.js';
import { note, oops } from './journal.js';
import { Shelf } from './shelf.js';

const { STRIDE } = OHLC;
const EIGHT = '8h';
/** @param {string} msg */
const warnCatalog = msg => note(msg, { bad: true });

/** @param {string | URL} base @param {readonly string[]} tfs @param {boolean} [opening] */
async function menu(base, tfs, opening = false) {
  const { href } = new URL('manifest.json', base);
  const old = opening ? await recall(href) : null;
  try {
    const job = pull(href, { cache: 'no-cache' }, !old);
    const text = new TextDecoder().decode(await (old ? late(job, 6000) : job));
    const man = catalog(text, tfs, warnCatalog);
    void remember(href, text);
    return man;
  } catch (e) {
    if (!old || isErrorCode(e, ErrorCode.OLD)) throw e;
    return catalog(old, tfs, warnCatalog);
  }
}

export class Store {
  block = 0;
  overlap = 0;
  built = 0;
  digits = 0;
  /** @type {Record<string, ManifestTf>} */ tf = {};
  /** @type {Record<string, TailBuffer>} */ tail = {};
  /** @type {Shelf | undefined} */ shelf;
  /** @type {(part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>} */ open = cut;
  /** @type {(seen: number) => Promise<boolean>} */ renew = () => Promise.resolve(false);
  /** Hàng đợi gộp lệnh cắt cùng khối trong một microtask, cô lập theo từng thực thể Store.
   * @type {Map<string, { spans: BlockCutSpan[], job: Promise<BlockCutResult> }>} */
  #asks = new Map();

  /** @param {string | URL} base @param {Manifest} manifest @param {string} asset */
  constructor(base, manifest, asset) {
    this.base = base;
    this.asset = asset;
    this.#adopt(manifest);
  }

  /** @param {string | URL} base @param {readonly string[]} tfs @param {(part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>} [open] */
  static async open(base, tfs, open = cut) {
    const man = await menu(base, tfs, true);
    /** @type {Record<string, Store>} */
    const all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    const shelf = new Shelf(base);
    /** @type {Promise<boolean> | null} */
    let job = null;
    const renewAll = () => (job ??= Store.#renew(all, base, tfs).finally(() => {
      job = null;
    }));
    for (const s of Object.values(all)) {
      s.shelf = shelf;
      s.open = open;
      s.renew = seen => (s.built !== seen ? Promise.resolve(true) : renewAll());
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
    const every = Object.values(all);
    const shelf = every[0]?.shelf;
    if (!shelf) return;
    /** @type {Map<string, number>} */
    const sizes = new Map();
    for (const s of every) {
      for (const [tf, m] of Object.entries(s.tf)) m.blocks.forEach((x, b) => sizes.set(s.url(tf, b), x.bytes));
    }
    await shelf.look(sizes);
  }

  /** @param {string} tf */
  #meta(tf) {
    const m = this.tf[tf];
    if (!m) throw new RangeError(`Không có khung ${tf}`);
    return m;
  }

  /** @param {string} tf */
  #tail(tf) {
    const t = this.tail[tf];
    if (!t) throw new RangeError(`Không có phần nối khung ${tf}`);
    return t;
  }

  /** @param {Manifest} man */
  #adopt(man) {
    const was = this.tf;
    const asset = man.assets[this.asset];
    if (!asset) throw new RangeError(`Không có đồng ${this.asset} trong danh mục`);
    this.block = man.block;
    this.overlap = man.overlap;
    this.built = man.built;
    this.digits = asset.digits;
    this.tf = asset.tf;
    for (const [tf, m] of Object.entries(this.tf)) {
      const t = this.tail[tf] ??= new TailBuffer();
      t.adoptShift(m.count - (was[tf]?.count ?? 0));
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null;
    }
  }

  /** @template T @param {() => Promise<T>} work @param {AbortSignal | undefined} signal */
  async #retry(work, signal) {
    const { built } = this;
    signal?.throwIfAborted();
    try {
      return await work();
    } catch (e) {
      if (!isErrorCode(e, ErrorCode.STALE) || !await until(this.renew(built), signal)) throw e;
    }
    return work();
  }

  /** @param {string} tf */
  count(tf) { return this.#meta(tf).count + this.#tail(tf).closedCount; }
  /** @param {string} tf */
  size(tf) { return this.#meta(tf).count + this.#tail(tf).totalCount; }
  /** @param {string} tf @param {number} i */
  timeOf(tf, i) { return timeOf(this.#meta(tf), i); }
  /** @param {string} tf @param {number} ms */
  slot(tf, ms) { return slot(this.#meta(tf), ms); }
  /** @param {string} tf @param {number} i */
  source(tf, i) { return i >= this.#meta(tf).binanceFrom ? `Binance ${this.asset}/USDT` : 'Bitstamp BTC/USD'; }
  /** @param {string} tf @param {number} b */
  url(tf, b) {
    const f = this.#meta(tf).blocks[b];
    if (!f) throw new RangeError(`Không có khối ${b} của khung ${tf}`);
    return new URL(`${f.file}?h=${f.hash}`, this.base).href;
  }
  /** Khung vật lý gốc chứa tệp .bin cho khung tf. @param {string} tf */
  #base(tf) { return this.#meta(tf).derivedFrom ?? tf; }
  /** Số khối logic (kể cả khung dẫn xuất không có tệp .bin riêng). @param {string} tf */
  #blockCount(tf) { return Math.ceil(this.#meta(tf).count / this.block); }
  /** @param {string} tf */
  bytes(tf) { return this.#meta(this.#base(tf)).blocks.reduce((s, b) => s + b.bytes, 0); }
  /** @param {string} tf @param {readonly string[]} tfs */
  #finer(tf, tfs) {
    const target = this.#meta(tf);
    return Object.keys(this.tf).filter(f => tfs.includes(f) && nests(this.#meta(f), target));
  }
  /** @param {string[]} tfs */
  needs(tfs) {
    const providers = [...new Set(tfs.map(tf => this.#base(tf)))];
    return providers.filter(p => !this.#finer(p, providers).length);
  }
  /** @param {string[]} tfs @param {boolean} [wide] */
  left(tfs, wide = false) {
    const all = this.needs(tfs);
    if (wide && this.tf[EIGHT]) {
      const eightVia = this.#via(EIGHT, 0, this.tf[EIGHT].count);
      if (!all.includes(eightVia)) all.push(eightVia);
    }
    let sum = 0;
    for (const tf of all) {
      const blocks = this.#meta(tf).blocks;
      for (let k = 0; k < blocks.length; k++) {
        if (!this.shelf?.has(this.url(tf, k))) sum += blocks[k]?.bytes ?? 0;
      }
    }
    return sum;
  }

  /** @param {string} tf @param {number} b */
  #part(tf, b) {
    const m = this.#meta(tf);
    const blk = m.blocks[b];
    if (!blk) throw new RangeError(`Không có khối ${b} của khung ${tf}`);
    return { url: this.url(tf, b), hash: blk.hash, n: Math.min(this.block + this.overlap, m.count - b * this.block) };
  }

  /** @param {string} tf @param {number} b @param {number} [a] @param {number} [z] @param {string} [into] */
  async load(tf, b, a = 0, z = Infinity, into) {
    const part = this.#part(tf, b);
    const { url, n } = part;
    let entry = this.#asks.get(url);
    if (!entry) {
      /** @type {BlockCutSpan[]} */
      const spans = [];
      const job = Promise.resolve().then(() => {
        this.#asks.delete(url);
        return this.open(part, spans);
      });
      entry = { spans, job };
      this.#asks.set(url, entry);
      job.then(x => this.shelf?.note(url, x.kept, x.kept === 'full' ? (this.tf[tf]?.blocks.map((_, k) => this.url(tf, k)) ?? []) : [])).catch(() => {});
    }
    const span = { a, z: Math.min(z, n), first: b * this.block + a, ...(into ? { grid: this.#grid(tf), into: this.#grid(into) } : {}) };
    const k = entry.spans.push(span) - 1;
    const run = (await entry.job).runs[k];
    if (!run) throw new Error('Không đọc được đoạn nến từ khối dữ liệu');
    return { n: run.idle.length, ...run };
  }

  /** @param {string} tf */
  #grid(tf) {
    const { start, step } = this.#meta(tf);
    return { start, step };
  }

  /** @param {string} tf @param {number} i @param {number} n @param {AbortSignal} [signal] */
  range(tf, i, n, signal) { return this.#retry(() => this.#range(tf, i, n, signal), signal); }

  /** @param {string} tf @param {number} i @param {number} n @param {AbortSignal} [signal] */
  async #range(tf, i, n, signal) {
    const end = Math.min(this.size(tf), i + n);
    const from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Int32Array(STRIDE * n);
    const idle = new Uint8Array(n);
    const fixed = this.#meta(tf).count;
    const t = this.#tail(tf);
    const live = Math.max(from, fixed);
    const closed = Math.min(end, fixed + t.closedCount);
    const filed = Math.min(end, fixed);
    if (end > live) {
      px.set(t.px.slice(STRIDE * (live - fixed), STRIDE * (closed - fixed)), STRIDE * (live - from));
      idle.set(t.idle.slice(live - fixed, closed - fixed), live - from);
      if (end > closed && t.form) {
        px.set(t.form.px, STRIDE * (n - 1));
        idle[n - 1] = t.form.idle;
      }
    }
    if (filed > from) {
      const old = await until(this.#filed(tf, from, filed), signal);
      px.set(old.px);
      idle.set(old.idle);
    }
    return { i: from, n, px, idle };
  }

  /** @param {number} ms @param {AbortSignal} [signal] */
  async sessions(ms, signal) {
    const short = () => this.count(EIGHT) < this.slot(EIGHT, ms);
    try {
      if (short()) await until(this.recall(EIGHT), signal); if (short()) await until(this.refresh(EIGHT, 9000).catch(() => {}), signal);
      if (short()) return null;
      return { start: this.timeOf(EIGHT, 0), px: (await this.range(EIGHT, 0, this.count(EIGHT), signal)).px };
    } catch (e) {
      if (isErrorCode(e, ErrorCode.STALE) || signal?.aborted) throw e;
      return null;
    }
  }

  /** @param {string} tf @param {number} from @param {number} to */
  #via(tf, from, to) {
    const base = this.#base(tf);
    /** @param {string} f */
    const ready = f => {
      const { list } = this.#under(f, tf, from, to);
      return (f === base || list.length < 3) && list.every(b => this.shelf?.near(this.url(f, b)));
    };
    const physical = [...this.#finer(tf, Object.keys(this.tf)), tf].filter(f => this.#meta(f).blocks.length > 0);
    return physical.findLast(ready) ?? base;
  }

  /** @param {string} tf @param {number} from @param {number} to */
  async #filed(tf, from, to) {
    const via = this.#via(tf, from, to);
    const { list, lo, hi } = this.#under(via, tf, from, to);
    const parts = await Promise.all(list.map(b => {
      const at = b * this.block;
      return this.load(via, b, Math.max(0, lo - at), Math.min(this.block, hi - at), via === tf ? undefined : tf);
    }));
    return weave(parts, from, to - from, via === tf ? null : (this.#seam(tf) ?? null));
  }

  /** @param {string} f @param {string} tf @param {number} from @param {number} to */
  #under(f, tf, from, to) {
    const lo = Math.max(0, this.slot(f, this.timeOf(tf, from)));
    const hi = this.slot(f, this.timeOf(tf, to));
    const b = Math.floor(lo / this.block);
    return { lo, hi, list: Array.from({ length: Math.ceil(hi / this.block) - b }, (_, k) => b + k) };
  }

  /** @param {string} tf */
  #seam(tf) {
    const { seam, binanceFrom } = this.#meta(tf);
    return seam ? { at: binanceFrom - 1, px: seam } : undefined;
  }

  /** @param {string} tf @param {number} [wait] */
  refresh(tf, wait) {
    const t = this.#tail(tf);
    const job = t.job ??= this.#pull(tf).finally(() => {
      t.job = null;
    });
    return wait ? late(job, wait) : job;
  }

  /** Nối tới nến đóng mới nhất, chỉ hỏi sàn khi còn có thể có gì mới; running: cần cả nến đang chạy thì lần nào cũng phải hỏi.
   * Không hỏi thì nến đang chạy giữ từ lượt trước đã cũ, bỏ đi.
   * @param {string} tf @param {number} wait @param {boolean} running @returns {Promise<boolean>} có phải hỏi sàn không */
  catchUp(tf, wait, running) {
    const work = async () => {
      await this.recall(tf); // trước cả việc so giờ: mất mạng thì vẫn còn nến cất trên máy mà so
      await sync();
      if (running || !this.#settled(tf)) {
        await this.refresh(tf);
        return true;
      }
      this.#tail(tf).form = null;
      return false;
    };
    return late(work(), wait);
  }

  /** Đã có đủ nến đóng tới giờ sàn lúc này, và lần hỏi gần nhất đủ muộn để nến cuối là số chốt. @param {string} tf */
  #settled(tf) {
    const count = this.count(tf);
    return this.slot(tf, now()) === count && this.#tail(tf).asked >= this.timeOf(tf, count) + FINAL_MS;
  }

  /** @param {string} tf @param {RawKlinesResponse} got */
  read(tf, { raw, asked }) { return parseKlines(raw, this.digits, asked, t => this.timeOf(tf, this.slot(tf, t)) === t); }

  /** @param {string} tf @param {readonly KlineRow[]} page @param {number} floor @param {number} gap */
  #checkGap(tf, page, floor, gap) {
    let at = this.count(tf);
    for (const r of page) {
      const i = this.slot(tf, r.t);
      if (i < floor) continue;
      gap += Math.max(0, i - at);
      if (gap > MAX_GAP) throw new UserError('Khoảng trống dữ liệu từ Binance quá lớn');
      if (!r.closed && i === at) break;
      at = i + 1;
    }
    return gap;
  }

  /** @param {string} tf @param {readonly KlineRow[]} page @param {number} floor */
  #applyPage(tf, page, floor) {
    const meta = this.#meta(tf);
    const t = this.#tail(tf);
    t.form = null;
    for (const r of page) {
      const i = this.slot(tf, r.t);
      if (i < floor) continue;
      while (this.count(tf) < i) t.appendFlat(t.px.at(-1) ?? meta.close);
      if (!r.closed && i === this.count(tf)) {
        t.form = r;
        break;
      }
      t.setClosed(i - meta.count, r.px, r.idle);
    }
  }

  /** @param {string} tf */
  async #pull(tf) {
    await this.recall(tf);
    const t = this.#tail(tf);
    const snap = t.snapshot();
    const prevCount = this.#meta(tf).count;
    let gap = 0;
    try {
      for (;;) {
        const from = Math.max(this.#meta(tf).count, this.count(tf) - 1);
        const got = await klines(this.asset, tf, `startTime=${this.timeOf(tf, from)}&limit=${PAGE}`);
        const page = this.read(tf, got);
        if (this.count(tf) < from) continue;
        const floor = Math.max(from, this.#meta(tf).count);
        gap = this.#checkGap(tf, page, floor, gap);
        this.#applyPage(tf, page, floor);
        t.asked = t.form ? got.asked : -Infinity;
        if (t.form || page.length < PAGE || Math.max(this.#meta(tf).count, this.count(tf) - 1) <= from) break;
      }
    } catch (err) {
      t.restore(snap, this.#meta(tf).count - prevCount);
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null;
      throw err;
    }
    this.#remember(tf);
  }

  /** @param {string} tf */
  recall(tf) {
    return this.#tail(tf).past ??= this.#recall(tf).catch(e => {
      oops(e, `đọc đuôi nến ${this.asset}/${tf}`);
    });
  }

  /** @param {string} tf */
  async #recall(tf) {
    const raw = await db.get('tail', `${this.asset}/${tf}`);
    const meta = this.#meta(tf);
    this.#tail(tf).loadPersisted(raw, this.digits, meta.close, t => {
      const i = this.slot(tf, t);
      return this.timeOf(tf, i) === t ? meta.count - i : null;
    });
  }

  /** @param {string} tf */
  #remember(tf) {
    const t = this.#tail(tf);
    const n = t.closedCount;
    if (!n || n === t.kept) return;
    const prev = t.kept;
    t.kept = n;
    const rec = { t: this.timeOf(tf, this.#meta(tf).count), digits: this.digits, px: Int32Array.from(t.px), idle: Uint8Array.from(t.idle) };
    db.put('tail', rec, `${this.asset}/${tf}`).catch(() => {
      if (t.kept === n) t.kept = prev;
    });
  }

  /** @param {string} tf @param {string[]} [tfs] @returns {ScanJobSpec[]} */
  jobs(tf, tfs = [tf]) {
    const meta = this.#meta(tf);
    const blockCount = this.#blockCount(tf);
    const last = blockCount - 1;
    const roots = this.needs(tfs);
    const active = Object.keys(this.tf).filter(f => roots.includes(f) || tfs.includes(f));
    /** @param {string} f */
    const via = f => (roots.includes(f) ? undefined : this.#finer(f, active).at(-1));
    /** @param {string} f @returns {string} */
    const rootOf = f => {
      const v = via(f);
      return v ? rootOf(v) : f;
    };
    const root = rootOf(tf);
    const into = active
      .filter(f => f !== tf && rootOf(f) === tf)
      .map(f => {
        const g = this.#grid(f);
        return { tf: f, of: /** @type {string} */ (via(f)), start: g.start, step: g.step };
      });
    const feedOnly = !tfs.includes(tf);
    const short = meta.count - last * this.block <= this.overlap;
    const tail = feedOnly ? undefined : this.#tail(tf).toCandleTail();
    return Array.from({ length: blockCount }, (_, b) => {
      const first = b * this.block;
      const n = Math.min(this.block + this.overlap, meta.count - first);
      const starts = b === last ? undefined : this.block;
      const open = (b > 0 ? LEFT : 0) | (b < last ? RIGHT : 0);
      const tailArg = !feedOnly && (b === last || (short && b === last - 1)) ? tail : undefined;
      if (root === tf) {
        const { url, hash } = this.#part(tf, b);
        return {
          store: this, tf, first, n, starts: feedOnly ? 0 : starts, open: feedOnly ? 0 : open,
          tail: tailArg, url, hash, grid: this.#grid(tf), into, ...(feedOnly && { feedOnly: true }),
        };
      }
      return {
        store: this, tf, first, n, starts, open, tail: tailArg,
        root, under: this.#under(root, tf, first, first + n).list, seam: this.#seam(tf),
      };
    });
  }
}

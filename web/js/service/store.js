// Kho nến phía trình duyệt: tải khối cần dùng, quản lý đuôi TailBuffer và nối nến mới từ Binance.
// @scar SCAR-STORE-01 | Đau: kho đổi bản lúc mở gây lệch 500 nến/giá 0 | Bẫy: không khớp hash
// @reflex Đối chiếu checksum và số nến từng khối với danh mục | Canh: tests/store-core.test.js
// @scar SCAR-STORE-02 | Đau: kho lùi bản điền nến phẳng giả hoặc mất tail | Bẫy: giữ t.kept cũ
// @reflex Chặn MAX_GAP và đặt lại t.kept khi danh mục đổi | Canh: tests/store-gap.test.js
// @scar SCAR-STORE-03 | Đau: máy hết chỗ vẫn báo đã lưu sẵn | Bẫy: nuốt lỗi QuotaExceeded
// @reflex Ghi nhận lỗi đĩa và giữ cờ full từ load() | Canh: tests/store-tail.test.js
import { cut } from '../io/blocks.js';
import { FINAL_MS, PAGE, klines, now, parseKlines, sync } from '../io/binance.js';
import { late, until } from '../io/net.js';
import { ErrorCode, OHLC, TailBuffer, isErrorCode } from '../core/candles.js';
import { nests, slot, timeOf, weave } from '../core/frame.js';
import { Shelf } from './shelf.js';
import { applyKlinePage, buildScanJobs, checkKlineGap, fetchMenu, indexShelfSizes, recallTail, rememberTail } from './store-cache.js';

const { STRIDE } = OHLC;
const EIGHT = '8h';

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
    const man = await fetchMenu(base, tfs, true);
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
    await indexShelfSizes(all);
    return all;
  }

  /** @param {Record<string, Store>} all @param {string | URL} base @param {readonly string[]} tfs */
  static async #renew(all, base, tfs) {
    const man = await fetchMenu(base, tfs);
    if (Object.values(all).every(s => s.built === man.built)) return false;
    for (const [a, store] of Object.entries(all)) if (man.assets[a]) store.#adopt(man);
    await indexShelfSizes(all);
    return true;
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
      if (short()) await until(this.recall(EIGHT), signal);
      if (short()) await until(this.refresh(EIGHT, 9000).catch(() => {}), signal);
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

  /** @param {string} tf */
  async #pull(tf) {
    await this.recall(tf);
    const t = this.#tail(tf);
    const snap = t.snapshot();
    const prevCount = this.#meta(tf).count;
    let gap = 0;
    /** @param {number} ts */
    const slotOf = ts => this.slot(tf, ts);
    try {
      for (;;) {
        const from = Math.max(this.#meta(tf).count, this.count(tf) - 1);
        const got = await klines(this.asset, tf, `startTime=${this.timeOf(tf, from)}&limit=${PAGE}`);
        const page = this.read(tf, got);
        if (this.count(tf) < from) continue;
        const floor = Math.max(from, this.#meta(tf).count);
        gap = checkKlineGap(this.count(tf), page, floor, gap, slotOf);
        applyKlinePage(this.#meta(tf), t, () => this.count(tf), page, floor, slotOf);
        t.asked = t.form ? got.asked : -Infinity;
        if (t.form || page.length < PAGE || Math.max(this.#meta(tf).count, this.count(tf) - 1) <= from) break;
      }
    } catch (err) {
      t.restore(snap, this.#meta(tf).count - prevCount);
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null;
      throw err;
    }
    rememberTail(this.asset, tf, this.digits, this.#meta(tf), t, i => this.timeOf(tf, i));
  }

  /** @param {string} tf */
  recall(tf) {
    return recallTail(this.asset, tf, this.digits, this.#meta(tf), this.#tail(tf), ts => this.slot(tf, ts), i => this.timeOf(tf, i));
  }

  /** @param {string} tf @param {string[]} [tfs] @returns {ScanJobSpec[]} */
  jobs(tf, tfs = [tf]) {
    return buildScanJobs(this, {
      block: this.block,
      overlap: this.overlap,
      tf: this.tf,
      meta: k => this.#meta(k),
      blockCount: k => this.#blockCount(k),
      needs: list => this.needs(list),
      finer: (k, list) => this.#finer(k, list),
      grid: k => this.#grid(k),
      tail: k => this.#tail(k),
      part: (k, b) => this.#part(k, b),
      under: (f, k, from, to) => this.#under(f, k, from, to),
      seam: k => this.#seam(k),
    }, tf, tfs);
  }
}

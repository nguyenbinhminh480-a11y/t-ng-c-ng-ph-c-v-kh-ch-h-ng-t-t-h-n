// Kho nến phía trình duyệt, mỗi đồng một Store: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { block } from '../io/blocks.js';
import { klines, parse } from '../io/binance.js';
import * as db from '../io/db.js';
import { pull, late } from '../io/net.js';
import { catalog } from '../core/catalog.js';
import { sane } from '../core/candles.js';
import { Shelf } from './shelf.js';

const UNIX_MONTH = ms => { const d = new Date(ms); return (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth(); };
const cache = new Map(); // khối đã giải nén, chung cho mọi đồng
const menu = async (base, tfs) => catalog(new TextDecoder().decode(await pull(new URL('manifest.json', base), { cache: 'no-cache' })), tfs);

export class Store {
  constructor(base, manifest, asset) {
    Object.assign(this, { base, asset, tail: {} });
    this.#adopt(manifest);
  }

  // tfs: những khung mà đồng nào cũng phải có. -> { BTC: Store, ETH: Store, ... }
  static async open(base, tfs) {
    const man = await menu(base, tfs), shelf = new Shelf(base), all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    let job = null;
    // Tệp nến không khớp danh mục có số hiệu seen: lấy danh mục mới. -> false nếu danh mục vẫn thế, tức là máy chủ đang cập nhật dở.
    for (const s of Object.values(all)) Object.assign(s, { shelf, renew: async seen => s.built !== seen || (job ??= Store.#renew(all, base, tfs).finally(() => { job = null; })) });
    await Store.#shelve(all);
    return all;
  }
  static async #renew(all, base, tfs) {
    const man = await menu(base, tfs);
    if (Object.values(all).every(s => s.built === man.built)) return false;
    for (const a in all) if (man.assets[a]) all[a].#adopt(man);
    await Store.#shelve(all);
    return true;
  }
  static async #shelve(all) {
    const every = Object.values(all);
    await every[0].shelf.look(new Map(every.flatMap(s => Object.keys(s.tf).flatMap(tf => s.tf[tf].blocks.map((x, b) => [s.url(tf, b), x.bytes])))));
  }
  // tail: khung -> nến đã đóng mới hơn tệp tĩnh, và nến đang chạy.
  #adopt(man) {
    const was = this.tf ?? {};
    Object.assign(this, { block: man.block, overlap: man.overlap, built: man.built, ...man.assets[this.asset] });
    for (const tf in this.tf) {
      const t = this.tail[tf] ??= { px: [], idle: [], form: null, job: null, past: null, kept: 0 }, more = this.tf[tf].count - (was[tf]?.count ?? 0);
      const k = more < 0 ? Infinity : more; // kho dài ra: bỏ phần đã nằm trong tệp; kho bị lùi lại: bỏ hết vì không còn liền với tệp
      t.px.splice(0, 4 * k); t.idle.splice(0, k);
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null; // nến từng đang chạy nay đã nằm trong tệp
    }
  }
  async #retry(work) {
    const { built } = this;
    try { return await work(); } catch (e) { if (e.code !== 'stale' || !await this.renew(built)) throw e; }
    return work();
  }

  count(tf) { return this.tf[tf].count + this.tail[tf].idle.length; } // nến đã đóng
  size(tf) { return this.count(tf) + (this.tail[tf].form ? 1 : 0); } // kể cả nến đang chạy
  timeOf(tf, i) {
    const t = this.tf[tf];
    if (t.step) return t.start + i * t.step;
    const m = UNIX_MONTH(t.start) + i;
    return Date.UTC(1970 + Math.floor(m / 12), m % 12, 1);
  }
  slot(tf, ms) {
    const t = this.tf[tf];
    return t.step ? Math.floor((ms - t.start) / t.step) : UNIX_MONTH(ms) - UNIX_MONTH(t.start);
  }
  indexOf(tf, ms) { return Math.max(0, Math.min(this.size(tf) - 1, this.slot(tf, ms))); }
  source(tf, i) { return i >= this.tf[tf].binanceFrom ? `Binance ${this.asset}/USDT` : 'Bitstamp BTC/USD'; }
  url(tf, b) { const f = this.tf[tf].blocks[b]; return new URL(`${f.file}?h=${f.hash}`, this.base).href; }
  bytes(tf) { return this.tf[tf].blocks.reduce((s, b) => s + b.bytes, 0); }
  // Số byte còn phải tải để có đủ khung tf trên máy.
  left(tf) { return this.tf[tf].blocks.reduce((s, b, k) => s + (this.shelf.has(this.url(tf, k)) ? 0 : b.bytes), 0); }

  // Những gì cần để tải và kiểm khối b.
  #part(tf, b) {
    const { unit, hash } = this.tf[tf].blocks[b];
    return { url: this.url(tf, b), unit, hash, n: Math.min(this.block + this.overlap, this.tf[tf].count - b * this.block) };
  }
  load(tf, b) {
    const part = this.#part(tf, b), { url } = part;
    if (!cache.has(url)) {
      const job = block(part);
      job.then(x => { if (x.kept === true) this.shelf.note(url, true); }, () => cache.delete(url));
      cache.set(url, job);
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    return cache.get(url);
  }

  // Nến [i, i+n) của khung tf, tự cắt ở hai đầu kho; nến cuối cùng có thể là nến đang chạy. -> { i, n, px, idle }
  range(tf, i, n) { return this.#retry(() => this.#range(tf, i, n)); }
  async #range(tf, i, n) {
    const end = Math.min(this.size(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Float64Array(n * 4), idle = new Uint8Array(n), fixed = this.tf[tf].count, t = this.tail[tf];
    const live = Math.max(from, fixed), closed = Math.min(end, fixed + t.idle.length);
    if (end > live) {
      px.set(t.px.slice((live - fixed) * 4, (closed - fixed) * 4), (live - from) * 4);
      idle.set(t.idle.slice(live - fixed, closed - fixed), live - from);
      if (end > closed) { px.set(t.form.px, (n - 1) * 4); idle[n - 1] = t.form.idle; }
    }
    for (let at = from; at < Math.min(end, fixed);) {
      const b = Math.floor(at / this.block), blk = await this.load(tf, b);
      const off = at - b * this.block, take = Math.min(this.block - off, Math.min(end, fixed) - at);
      px.set(blk.px.subarray(off * 4, (off + take) * 4), (at - from) * 4);
      idle.set(blk.idle.subarray(off, off + take), at - from);
      at += take;
    }
    return { i: from, n, px, idle };
  }

  // Nối các nến mới hơn kho tĩnh và nến đang chạy. Gọi bao nhiêu lần cũng được. wait: chờ tối đa bấy nhiêu mili giây.
  refresh(tf, wait) {
    const t = this.tail[tf], job = t.job ??= this.#pull(tf).finally(() => { t.job = null; });
    return wait ? late(job, wait) : job;
  }
  // Câu trả lời thô của sàn, do tab này hay tab khác hỏi, thành các nến đã kiểm.
  read(tf, { raw, asked }) { return parse(raw, this.digits, asked, t => this.timeOf(tf, this.slot(tf, t)) === t); }
  async #pull(tf) {
    await this.recall(tf);
    const t = this.tail[tf];
    for (;;) {
      // Hỏi lại cả nến vừa đóng: ngay sau giờ đóng, số của sàn có thể chưa chốt.
      const from = Math.max(this.tf[tf].count, this.count(tf) - 1);
      const page = this.read(tf, await klines(this.asset, tf, `startTime=${this.timeOf(tf, from)}&limit=1000`));
      const fixed = this.tf[tf].count; // đọc sau khi chờ, vì danh mục có thể vừa đổi
      t.form = null;
      for (const r of page) {
        const i = this.slot(tf, r.t);
        if (i < Math.max(from, fixed)) continue;
        while (this.count(tf) < i) { const c = t.px.at(-1) ?? this.tf[tf].close; t.px.push(c, c, c, c); t.idle.push(1); } // sàn ngừng, không có nến
        if (!r.closed) { t.form = r; break; }
        const k = i - fixed;
        for (let j = 0; j < 4; j++) t.px[4 * k + j] = r.px[j];
        t.idle[k] = r.idle;
      }
      if (t.form || page.length < 1000) break; // sau nến đang chạy thì không còn gì để hỏi
    }
    this.#remember(tf);
  }

  // Phần nối được giữ trên máy cho lần mở trang sau: đỡ phải hỏi lại sàn từ đầu, và khi mất mạng vẫn có nến mới hơn tệp.
  recall(tf) { return this.tail[tf].past ??= this.#recall(tf).catch(() => {}); }
  async #recall(tf) {
    const r = await db.get('tail', `${this.asset}/${tf}`), t = this.tail[tf], skip = r && this.tf[tf].count - this.slot(tf, r.t);
    if (!r || t.idle.length || r.digits !== this.digits || !(skip >= 0) || this.timeOf(tf, this.slot(tf, r.t)) !== r.t) return; // khác bước giá, hoặc không liền với tệp
    const { px, idle } = r, n = idle.length;
    for (let i = 0; i < n; i++) if (!sane(px[4 * i], px[4 * i + 1], px[4 * i + 2], px[4 * i + 3])) return;
    t.px = [...px.subarray(4 * skip)]; t.idle = [...idle.subarray(skip)]; t.kept = t.idle.length;
  }
  #remember(tf) {
    const t = this.tail[tf], n = t.idle.length;
    if (!n || n === t.kept) return;
    t.kept = n;
    db.put('tail', { t: this.timeOf(tf, this.tf[tf].count), digits: this.digits, px: Int32Array.from(t.px), idle: Uint8Array.from(t.idle) }, `${this.asset}/${tf}`).catch(() => {}); // không giữ được thì lần sau hỏi lại sàn
  }

  // Danh sách việc quét cho worker: mỗi khối một việc, khối cuối kèm nến mới và nến đang chạy.
  jobs(tf) {
    const meta = this.tf[tf], { px, idle, form } = this.tail[tf], last = meta.blocks.length - 1;
    const short = meta.count - last * this.block <= this.overlap; // khối cuối nằm trọn trong phần chồng của khối áp chót
    const tail = this.size(tf) > meta.count ? { px: Float64Array.from(form ? [...px, ...form.px] : px), idle: Uint8Array.from(form ? [...idle, form.idle] : idle), form: !!form } : undefined;
    return meta.blocks.map((f, b) => ({
      store: this, tf, first: b * this.block, bytes: f.bytes, ...this.#part(tf, b),
      starts: b === last ? undefined : this.block,
      tail: b === last || (short && b === last - 1) ? tail : undefined,
    }));
  }
}

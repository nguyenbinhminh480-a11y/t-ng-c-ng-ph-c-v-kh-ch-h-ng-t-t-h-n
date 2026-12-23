// Kho nến phía trình duyệt, mỗi đồng một Store: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { block, prune } from './codec.js';
import { klines } from './binance.js';

const UNIX_MONTH = ms => { const d = new Date(ms); return (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth(); };
const cache = new Map(); // khối đã giải nén, chung cho mọi đồng

export class Store {
  constructor(base, manifest, asset) {
    Object.assign(this, { base, asset, block: manifest.block, overlap: manifest.overlap, built: manifest.built, ...manifest.assets[asset] });
    this.tail = {}; // khung -> nến đã đóng mới hơn tệp tĩnh, và nến đang chạy
    for (const tf in this.tf) this.tail[tf] = { px: [], idle: [], form: null, job: null };
  }

  // -> { BTC: Store, ETH: Store, ... }
  static async open(base) {
    const res = await fetch(new URL('manifest.json', base), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Không tải được danh mục nến (${res.status})`);
    const man = await res.json(), all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    const saved = await prune(Object.values(all).flatMap(s => Object.keys(s.tf).flatMap(tf => s.tf[tf].blocks.map((_, b) => s.url(tf, b)))));
    for (const s of Object.values(all)) s.saved = saved;
    return all;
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
  left(tf) { return this.tf[tf].blocks.reduce((s, b, k) => s + (this.saved?.has(this.url(tf, k)) ? 0 : b.bytes), 0); }

  load(tf, b) {
    const url = this.url(tf, b);
    if (!cache.has(url)) {
      const job = block({ url, unit: this.tf[tf].blocks[b].unit });
      job.catch(() => cache.delete(url));
      cache.set(url, job);
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    return cache.get(url);
  }

  // Nến [i, i+n) của khung tf, tự cắt ở hai đầu kho; nến cuối cùng có thể là nến đang chạy. -> { i, n, px, idle }
  async range(tf, i, n) {
    const end = Math.min(this.size(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Float32Array(n * 4), idle = new Uint8Array(n), fixed = this.tf[tf].count, t = this.tail[tf];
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

  // Nối các nến mới hơn kho tĩnh và nến đang chạy. Gọi bao nhiêu lần cũng được.
  refresh(tf) {
    const t = this.tail[tf];
    return t.job ??= this.#pull(tf).finally(() => { t.job = null; });
  }
  async #pull(tf) {
    const t = this.tail[tf], fixed = this.tf[tf].count;
    for (;;) {
      // Hỏi lại cả nến vừa đóng: ngay sau giờ đóng, số của sàn có thể chưa chốt.
      const from = Math.max(fixed, this.count(tf) - 1);
      const page = await klines(this.asset, this.digits, tf, `startTime=${this.timeOf(tf, from)}&limit=1000`);
      t.form = null;
      for (const r of page) {
        const i = this.slot(tf, r.t);
        if (i < from) continue;
        while (this.count(tf) < i) { const c = t.px.at(-1) ?? this.tf[tf].close; t.px.push(c, c, c, c); t.idle.push(1); } // sàn ngừng, không có nến
        if (!r.closed) { t.form = r; break; }
        const k = i - fixed;
        for (let j = 0; j < 4; j++) t.px[4 * k + j] = r.px[j];
        t.idle[k] = r.idle;
      }
      if (page.length < 1000) return;
    }
  }

  // Danh sách việc quét cho worker: mỗi khối một việc, khối cuối kèm nến mới và nến đang chạy.
  jobs(tf) {
    const meta = this.tf[tf], { px, idle, form } = this.tail[tf], last = meta.blocks.length - 1;
    const short = meta.count - last * this.block <= this.overlap; // khối cuối nằm trọn trong phần chồng của khối áp chót
    const tail = this.size(tf) > meta.count ? { px: Float32Array.from(form ? [...px, ...form.px] : px), idle: Uint8Array.from(form ? [...idle, form.idle] : idle) } : undefined;
    return meta.blocks.map((f, b) => ({
      store: this, tf, first: b * this.block, bytes: f.bytes, url: this.url(tf, b), unit: f.unit,
      starts: b === last ? undefined : this.block,
      tail: b === last || (short && b === last - 1) ? tail : undefined,
    }));
  }
}

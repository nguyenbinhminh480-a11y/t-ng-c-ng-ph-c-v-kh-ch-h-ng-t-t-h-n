// Kho nến phía trình duyệt: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { decode } from './codec.js';

export const API = 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT';
const UNIX_MONTH = ms => { const d = new Date(ms); return (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth(); };

export class Store {
  constructor(base, manifest) {
    Object.assign(this, { base, block: manifest.block, overlap: manifest.overlap, tf: manifest.tf, built: manifest.built });
    this.cache = new Map();
    this.tail = {}; // khung -> { px: number[], idle: number[] } nến mới hơn tệp tĩnh
    for (const tf in this.tf) this.tail[tf] = { px: [], idle: [], at: 0 };
  }

  static async open(base) {
    const res = await fetch(new URL('manifest.json', base), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Không tải được danh mục nến (${res.status})`);
    return new Store(base, await res.json());
  }

  count(tf) { return this.tf[tf].count + this.tail[tf].idle.length; }
  timeOf(tf, i) {
    const t = this.tf[tf];
    if (t.step) return t.start + i * t.step;
    const m = UNIX_MONTH(t.start) + i;
    return Date.UTC(1970 + Math.floor(m / 12), m % 12, 1);
  }
  indexOf(tf, ms) {
    const t = this.tf[tf];
    const i = t.step ? Math.floor((ms - t.start) / t.step) : UNIX_MONTH(ms) - UNIX_MONTH(t.start);
    return Math.max(0, Math.min(this.count(tf) - 1, i));
  }
  source(tf, i) { return i >= this.tf[tf].binanceFrom ? 'Binance BTC/USDT' : 'Bitstamp BTC/USD'; }
  url(tf, b) { const f = this.tf[tf].blocks[b]; return new URL(`${f.file}?h=${f.hash}`, this.base).href; }
  bytes(tf) { return this.tf[tf].blocks.reduce((s, b) => s + b.bytes, 0); }

  load(tf, b) {
    const key = `${tf}/${b}`;
    if (!this.cache.has(key)) {
      const job = fetch(this.url(tf, b)).then(r => {
        if (!r.ok) throw new Error(`Không tải được dữ liệu nến (${r.status})`);
        return r.arrayBuffer();
      }).then(decode);
      job.catch(() => this.cache.delete(key));
      this.cache.set(key, job);
      if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value);
    }
    return this.cache.get(key);
  }

  // Nến [i, i+n) của khung tf, tự cắt ở hai đầu kho. -> { i, n, px, idle }
  async range(tf, i, n) {
    const end = Math.min(this.count(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Float32Array(n * 4), idle = new Uint8Array(n), fixed = this.tf[tf].count;
    for (let at = from; at < Math.min(end, fixed);) {
      const b = Math.floor(at / this.block), blk = await this.load(tf, b);
      const off = at - b * this.block, take = Math.min(this.block - off, Math.min(end, fixed) - at);
      px.set(blk.px.subarray(off * 4, (off + take) * 4), (at - from) * 4);
      idle.set(blk.idle.subarray(off, off + take), at - from);
      at += take;
    }
    const live = Math.max(from, fixed);
    if (end > live) {
      const t = this.tail[tf];
      px.set(t.px.slice((live - fixed) * 4, (end - fixed) * 4), (live - from) * 4);
      idle.set(t.idle.slice(live - fixed, end - fixed), live - from);
    }
    return { i: from, n, px, idle };
  }

  // Lấy nến đã đóng mới hơn kho tĩnh. Gọi lại được nhiều lần; trả về số nến thêm.
  async refresh(tf, now = Date.now()) {
    const t = this.tail[tf];
    if (this.timeOf(tf, this.count(tf) + 1) > now) return 0; // nến kế tiếp chưa đóng
    if (t.job) return t.job;
    return t.job = this.#pull(tf, now).finally(() => { t.job = null; });
  }

  async #pull(tf, now) {
    const t = this.tail[tf], before = t.idle.length;
    let last = t.px.length ? t.px[t.px.length - 1] : null;
    if (last === null) { const r = await this.range(tf, this.count(tf) - 1, 1); last = r.px[3]; }
    for (;;) {
      const res = await fetch(`${API}&interval=${tf}&limit=1000&startTime=${this.timeOf(tf, this.count(tf))}`);
      if (!res.ok) throw new Error(`Binance trả lời ${res.status}`);
      const page = await res.json();
      for (const r of page) {
        if (r[6] >= now) return t.idle.length - before;
        const i = this.#rawIndex(tf, r[0]);
        if (i < this.count(tf)) continue;
        while (this.count(tf) < i) { t.px.push(last, last, last, last); t.idle.push(1); }
        const c = [1, 2, 3, 4].map(k => Math.round(r[k] * 100));
        t.px.push(...c); t.idle.push(+r[5] === 0 ? 1 : 0);
        last = c[3];
      }
      if (page.length < 1000) return t.idle.length - before;
    }
  }
  #rawIndex(tf, ms) {
    const t = this.tf[tf];
    return t.step ? Math.floor((ms - t.start) / t.step) : UNIX_MONTH(ms) - UNIX_MONTH(t.start);
  }

  // Danh sách việc quét cho worker: mỗi khối một việc, khối cuối kèm nến mới.
  jobs(tf) {
    const meta = this.tf[tf], tail = this.tail[tf], last = meta.blocks.length - 1;
    const short = meta.count - last * this.block <= this.overlap; // khối cuối nằm trọn trong phần chồng của khối áp chót
    return meta.blocks.map((f, b) => ({
      tf, first: b * this.block, bytes: f.bytes, url: this.url(tf, b),
      starts: b === last ? undefined : this.block,
      tail: tail.idle.length && (b === last || (short && b === last - 1)) ? { px: Float32Array.from(tail.px), idle: Uint8Array.from(tail.idle) } : undefined,
    }));
  }
}

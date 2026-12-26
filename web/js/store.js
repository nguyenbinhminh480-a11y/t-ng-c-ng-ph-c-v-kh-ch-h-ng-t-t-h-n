// Kho nến phía trình duyệt, mỗi đồng một Store: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { block, prune } from './codec.js';
import { klines } from './binance.js';
import { fold, nests, slot, timeOf, weave } from './frame.js';
import { pull } from './net.js';

const cache = new Map(), got = new Set(); // khối đã giải nén, và địa chỉ mọi tệp đã tải từ lúc mở trang, chung cho mọi đồng
const BAD_MENU = 'Danh mục dữ liệu nến không hợp lệ hoặc đang bị gián đoạn. Hãy thử lại sau ít phút.';
const KLINE_LIMIT = 1000;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const ASSET_RE = /^[A-Za-z0-9]{1,16}$/;
const TF_RE = /^\d+[mhdwM]$/;
const FILE_RE = /^[a-z0-9][a-z0-9._/-]*$/i;
const HASH_RE = /^[0-9a-f]{16}$/i;
const safeKey = (k, re) => re.test(k) && !(k in Object.prototype);
const isSeam = v => v === undefined || (Array.isArray(v) && v.length === 4 && v.every(Number.isFinite));

export function parseManifest(bytes) {
  let man;
  try {
    man = JSON.parse(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes));
  } catch (cause) {
    throw new Error(BAD_MENU, { cause });
  }
  if (!isObj(man) || !isInt(man.block, 1) || !isInt(man.overlap, 0) || !Number.isFinite(man.built) || !isObj(man.assets)) {
    throw new Error(BAD_MENU);
  }
  const assets = Object.entries(man.assets);
  if (!assets.length) throw new Error(BAD_MENU);
  for (const [asset, a] of assets) {
    if (!safeKey(asset, ASSET_RE) || !isObj(a) || !isInt(a.digits, 0) || !isObj(a.tf)) throw new Error(BAD_MENU);
    const tfs = Object.entries(a.tf);
    if (!tfs.length) throw new Error(BAD_MENU);
    for (const [tf, m] of tfs) {
      if (!safeKey(tf, TF_RE) || !isObj(m) || !Number.isFinite(m.start) || !Number.isFinite(m.step) || m.step < 0 || !isInt(m.count, 0) || !isSeam(m.seam) || !Array.isArray(m.blocks)) {
        throw new Error(BAD_MENU);
      }
      if (m.blocks.length < Math.ceil(m.count / man.block)) throw new Error(BAD_MENU);
      for (const b of m.blocks) {
        if (!isObj(b) || typeof b.file !== 'string' || !FILE_RE.test(b.file) || b.file.split('/').includes('..') || typeof b.hash !== 'string' || !HASH_RE.test(b.hash) || !Number.isFinite(b.bytes) || b.bytes < 0) {
          throw new Error(BAD_MENU);
        }
      }
    }
  }
  return man;
}

const menu = async base => parseManifest(await pull(new URL('manifest.json', base), { cache: 'no-cache' }));
const raceAbort = (p, signal) => {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  let off;
  const stop = new Promise((_, no) => {
    off = () => no(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    signal.addEventListener('abort', off, { once: true });
  });
  return Promise.race([p, stop]).finally(() => signal.removeEventListener('abort', off));
};

export class Store {
  constructor(base, manifest, asset) {
    Object.assign(this, { base, asset, tail: {} });
    this.#adopt(manifest);
  }

  // -> { BTC: Store, ETH: Store, ... }
  static async open(base) {
    const man = await menu(base), all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    let job = null;
    // Tệp nến không khớp danh mục có số hiệu seen: lấy danh mục mới. -> false nếu danh mục vẫn thế, tức là máy chủ đang cập nhật dở.
    for (const s of Object.values(all)) s.renew = async seen => s.built !== seen || (job ??= Store.#renew(all, base).finally(() => { job = null; }));
    await Store.#shelve(all);
    return all;
  }
  static async #renew(all, base) {
    const man = await menu(base);
    if (Object.values(all).every(s => s.built === man.built)) return false;
    for (const a in all) if (man.assets[a]) all[a].#adopt(man);
    await Store.#shelve(all);
    return true;
  }
  static async #shelve(all) {
    const saved = await prune(Object.values(all).flatMap(s => Object.keys(s.tf).flatMap(tf => s.tf[tf].blocks.map((_, b) => s.url(tf, b)))));
    for (const s of Object.values(all)) s.saved = saved;
  }
  // tail: khung -> nến đã đóng mới hơn tệp tĩnh, và nến đang chạy.
  #adopt(man) {
    const was = this.tf ?? {};
    Object.assign(this, { block: man.block, overlap: man.overlap, built: man.built, ...man.assets[this.asset] });
    for (const tf in this.tf) {
      const t = this.tail[tf] ??= { px: [], idle: [], form: null, job: null }, more = this.tf[tf].count - (was[tf]?.count ?? 0);
      const k = more < 0 ? Infinity : more; // kho dài ra: bỏ phần đã nằm trong tệp; kho bị lùi lại: bỏ hết vì không còn liền với tệp
      t.px.splice(0, 4 * k); t.idle.splice(0, k);
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null; // nến từng đang chạy nay đã nằm trong tệp
    }
  }
  async #retry(work, signal) {
    if (signal?.aborted) throw signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const { built } = this;
    try { return await work(); } catch (e) {
      if (e?.name === 'AbortError' || signal?.aborted) throw e;
      if (e.code !== 'stale' || !await raceAbort(this.renew(built), signal)) throw e;
    }
    return work();
  }

  count(tf) { return this.tf[tf].count + this.tail[tf].idle.length; } // nến đã đóng
  size(tf) { return this.count(tf) + (this.tail[tf].form ? 1 : 0); } // kể cả nến đang chạy
  timeOf(tf, i) { return timeOf(this.tf[tf], i); }
  slot(tf, ms) { return slot(this.tf[tf], ms); }
  indexOf(tf, ms) { return Math.max(0, Math.min(this.size(tf) - 1, this.slot(tf, ms))); }
  source(tf, i) { return i >= this.tf[tf].binanceFrom ? `Binance ${this.asset}/USDT` : 'Bitstamp BTC/USD'; }
  url(tf, b) { const f = this.tf[tf].blocks[b]; return new URL(`${f.file}?h=${f.hash}`, this.base).href; }
  bytes(tf) { return this.tf[tf].blocks.reduce((s, b) => s + b.bytes, 0); }
  // Những khung trong tfs gộp lại được thành khung tf, từ nhỏ tới lớn.
  #finer(tf, tfs) { return Object.keys(this.tf).filter(f => tfs.includes(f) && nests(this.tf[f], this.tf[tf])); }
  // Cùng tìm trong các khung tfs thì phải tải những khung nào, và còn bao nhiêu byte chưa có trên máy. Khung nào không kể ra thì gộp được từ khung nhỏ hơn.
  needs(tfs) { return tfs.filter(tf => !this.#finer(tf, tfs).length); }
  left(tfs) { return this.needs(tfs).flatMap(tf => this.tf[tf].blocks.map((b, k) => this.saved?.has(this.url(tf, k)) ? 0 : b.bytes)).reduce((a, b) => a + b, 0); }

  // Những gì cần để tải và kiểm khối b.
  #part(tf, b) {
    const { hash } = this.tf[tf].blocks[b];
    return { url: this.url(tf, b), hash, n: Math.min(this.block + this.overlap, this.tf[tf].count - b * this.block) };
  }
  // Đã tải tệp này. stored = true chỉ khi tệp thật sự nằm trong Cache Storage (không bị hết chỗ hay lỗi ghi).
  // saved: những tệp đang nằm trong Cache Storage, null nếu trình duyệt cấm lưu trữ.
  mark(url, stored = false) {
    got.add(url);
    if (stored) this.saved?.add(url);
    else this.saved?.delete(url);
  }
  load(tf, b) {
    const part = this.#part(tf, b), { url } = part;
    if (!cache.has(url)) {
      const job = block(part).then(blk => { this.mark(url, blk.stored); return blk; });
      job.catch(() => cache.delete(url));
      cache.set(url, job);
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    return cache.get(url);
  }

  // Nến [i, i+n) của khung tf, tự cắt ở hai đầu kho; nến cuối cùng có thể là nến đang chạy. -> { i, n, px, idle }
  range(tf, i, n, signal) { return this.#retry(() => this.#range(tf, i, n, signal), signal); }
  async #range(tf, i, n, signal) {
    if (signal?.aborted) throw signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const end = Math.min(this.size(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Float64Array(n * 4), idle = new Uint8Array(n), fixed = this.tf[tf].count, t = this.tail[tf];
    const live = Math.max(from, fixed), closed = Math.min(end, fixed + t.idle.length), kept = Math.min(end, fixed);
    if (end > live) {
      px.set(t.px.slice((live - fixed) * 4, (closed - fixed) * 4), (live - from) * 4);
      idle.set(t.idle.slice(live - fixed, closed - fixed), live - from);
      if (end > closed) { px.set(t.form.px, (n - 1) * 4); idle[n - 1] = t.form.idle; }
    }
    if (kept > from) { const old = await this.#stored(tf, from, kept, signal); px.set(old.px); idle.set(old.idle); }
    return { i: from, n, px, idle };
  }
  // Nến [from, to) nằm trong tệp. Chưa có tệp của khung này mà máy đã có khung nhỏ hơn thì gộp từ đó, miễn là chỉ phải mở một hai khối.
  async #stored(tf, from, to, signal) {
    const ready = f => { const { list } = this.#under(f, tf, from, to); return (f === tf || list.length < 3) && list.map(b => this.url(f, b)).every(u => got.has(u) || this.saved?.has(u)); };
    const via = [...this.#finer(tf, Object.keys(this.tf)), tf].findLast(ready) ?? tf, { list, lo, hi } = this.#under(via, tf, from, to);
    const parts = await raceAbort(Promise.all(list.map(async b => {
      const { px, idle } = await this.load(via, b), at = b * this.block, a = Math.max(0, lo - at), z = Math.min(this.block, hi - at), run = { first: at + a, px: px.subarray(4 * a, 4 * z), idle: idle.subarray(a, z) };
      return via === tf ? run : fold(run, this.tf[via], this.tf[tf]);
    })), signal);
    return weave(parts, from, to - from, via === tf ? null : this.#seam(tf));
  }
  // Những nến [lo, hi) của khung f nằm trong các nến [from, to) của khung tf, và chúng ở những khối nào.
  #under(f, tf, from, to) {
    const lo = Math.max(0, this.slot(f, this.timeOf(tf, from))), hi = this.slot(f, this.timeOf(tf, to)), b = Math.floor(lo / this.block);
    return { lo, hi, list: Array.from({ length: Math.ceil(hi / this.block) - b }, (_, k) => b + k) };
  }
  #seam(tf) { const { seam, binanceFrom } = this.tf[tf]; return seam && { at: binanceFrom - 1, px: seam }; }

  // Nối các nến mới hơn kho tĩnh và nến đang chạy. Gọi bao nhiêu lần cũng được.
  refresh(tf) {
    const t = this.tail[tf];
    return t.job ??= this.#pull(tf).finally(() => { t.job = null; });
  }
  async #pull(tf) {
    const t = this.tail[tf];
    for (;;) {
      // Hỏi lại cả nến vừa đóng: ngay sau giờ đóng, số của sàn có thể chưa chốt.
      const from = Math.max(this.tf[tf].count, this.count(tf) - 1);
      const page = await klines(this.asset, this.digits, tf, `startTime=${this.timeOf(tf, from)}&limit=${KLINE_LIMIT}`);
      const fixed = this.tf[tf].count; // đọc sau khi chờ, vì danh mục có thể vừa đổi
      t.form = null;
      for (const r of page) {
        const i = this.slot(tf, r.t);
        if (i < Math.max(from, fixed)) continue;
        while (this.count(tf) < i) { const c = t.px.at(-1) ?? this.tf[tf].close; t.px.push(c, c, c, c); t.idle.push(1); } // sàn ngừng, không có nến
        // Chỉ đặt t.form tại đúng vị trí count(tf): nến vừa đóng hỏi lại có thể tạm mang !closed khi đồng hồ lệch nhẹ, tuyệt đối không nhân đôi vào t.form.
        if (!r.closed && i === this.count(tf)) { t.form = r; return; }
        const k = i - fixed;
        for (let j = 0; j < 4; j++) t.px[4 * k + j] = r.px[j];
        t.idle[k] = r.idle;
      }
      if (page.length < KLINE_LIMIT || Math.max(this.tf[tf].count, this.count(tf) - 1) <= from) return;
    }
  }

  // Danh sách việc quét cho worker: mỗi khối một việc, khối cuối kèm nến mới và nến đang chạy. tfs: các khung cùng tìm.
  // Khung phải tải: việc có url, và into: những khung lớn hơn cần gộp luôn từ khối đó, mỗi khung gộp từ khung of.
  // Khung gộp: việc không có url mà có under: những khối của khung root phải quét xong trước.
  jobs(tf, tfs = [tf]) {
    const meta = this.tf[tf], { px, idle, form } = this.tail[tf], last = meta.blocks.length - 1, grid = f => ({ start: this.tf[f].start, step: this.tf[f].step });
    const via = f => this.#finer(f, tfs).at(-1), rootOf = f => via(f) ? rootOf(via(f)) : f, root = rootOf(tf);
    const into = Object.keys(this.tf).filter(f => f !== tf && tfs.includes(f) && rootOf(f) === tf).map(f => ({ tf: f, of: via(f), ...grid(f) }));
    const short = meta.count - last * this.block <= this.overlap; // khối cuối nằm trọn trong phần chồng của khối áp chót
    const tail = this.size(tf) > meta.count ? { px: Float64Array.from(form ? [...px, ...form.px] : px), idle: Uint8Array.from(form ? [...idle, form.idle] : idle), form: !!form } : undefined;
    return meta.blocks.map((_, b) => {
      const first = b * this.block, { url, hash, n } = this.#part(tf, b);
      return {
        store: this, tf, first, n,
        starts: b === last ? undefined : this.block,
        tail: b === last || (short && b === last - 1) ? tail : undefined,
        ...(root === tf ? { url, hash, grid: grid(tf), into } : { root, under: this.#under(root, tf, first, first + n).list, seam: this.#seam(tf) }),
      };
    });
  }
}

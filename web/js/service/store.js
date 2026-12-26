// Kho nến phía trình duyệt, mỗi đồng một Store: tải khối cần dùng, nối thêm nến mới nhất từ Binance.
import { cut, recall, remember } from '../io/blocks.js';
import { klines, parseKlines, PAGE } from '../io/binance.js';
import * as db from '../io/db.js';
import { pull, late, until } from '../io/net.js';
import { catalog } from '../core/catalog.js';
import { sane } from '../core/candles.js';
import { nests, slot, timeOf, weave } from '../core/frame.js';
import { Shelf } from './shelf.js';

const EIGHT = '8h'; // khung mà ba nến là trọn một ngày: mỗi nến là một phiên
const asks = new Map(); // khối sắp mở -> những đoạn cần lấy ra, chung cho mọi đồng
// Danh mục mới nhất. opening: đang mở trang, nên không lấy được thì dùng danh mục của lần mở trước: nến cũ hơn nhưng vẫn đúng, và phần
// mới hơn thì hỏi sàn. Còn khi tệp nến vừa không khớp danh mục đang giữ thì bản cũ không giúp gì, phải nói rõ là không lấy được.
async function menu(base, tfs, opening) {
  const { href } = new URL('manifest.json', base), old = opening ? await recall(href) : null;
  try {
    const job = pull(href, { cache: 'no-cache' }, !old), text = new TextDecoder().decode(await (old ? late(job, 6000) : job)), man = catalog(text, tfs);
    remember(href, text);
    return man;
  } catch (e) {
    if (!old || e.code === 'old') throw e;
    return catalog(old, tfs);
  }
}

export class Store {
  constructor(base, manifest, asset) {
    Object.assign(this, { base, asset, tail: {} });
    this.#adopt(manifest);
  }

  // tfs: những khung mà đồng nào cũng phải có. open: ai mở khối nến (xem cut trong io/blocks.js). Trang giao cho worker, vì mỗi khối mất 12 mili giây,
  // máy chậm thì gấp mấy lần, mà vẽ 20 đoạn giống có khi phải mở hai mươi khối. -> { BTC: Store, ETH: Store, ... }
  static async open(base, tfs, open = cut) {
    const man = await menu(base, tfs, true), shelf = new Shelf(base), all = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(base, man, a)]));
    let job = null;
    // Tệp nến không khớp danh mục có số hiệu seen: lấy danh mục mới. -> false nếu danh mục vẫn thế, tức là máy chủ đang cập nhật dở.
    for (const s of Object.values(all)) Object.assign(s, { shelf, open, renew: async seen => s.built !== seen || (job ??= Store.#renew(all, base, tfs).finally(() => { job = null; })) });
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
      if (k) t.kept = 0; // mốc đầu của phần nối vừa đổi theo danh mục mới, cần ghi lại vào IndexedDB
      if (t.form && this.slot(tf, t.form.t) !== this.count(tf)) t.form = null; // nến từng đang chạy nay đã nằm trong tệp
    }
  }
  async #retry(work, signal) {
    const { built } = this;
    signal?.throwIfAborted();
    try { return await work(); } catch (e) { if (e?.code !== 'stale' || !await until(this.renew(built), signal)) throw e; }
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
  // wide: kể cả các phiên 8 giờ mà tín hiệu bối cảnh cần, xem sessions.
  left(tfs, wide = false) {
    const all = this.needs(tfs);
    if (wide && !all.includes(EIGHT) && this.#via(EIGHT, 0, this.tf[EIGHT].count) === EIGHT) all.push(EIGHT);
    return all.flatMap(tf => this.tf[tf].blocks.map((b, k) => this.shelf?.has(this.url(tf, k)) ? 0 : b.bytes)).reduce((a, b) => a + b, 0);
  }

  // Những gì cần để tải và kiểm khối b.
  #part(tf, b) { return { url: this.url(tf, b), hash: this.tf[tf].blocks[b].hash, n: Math.min(this.block + this.overlap, this.tf[tf].count - b * this.block) }; }
  // Nến [a, z) của khối b; có into thì gộp luôn thành khung đó. Nhiều đoạn của một khối được xin cùng lúc thì chỉ mở khối một lần.
  async load(tf, b, a = 0, z = Infinity, into) {
    const part = this.#part(tf, b), { url, n } = part, spans = asks.get(url)?.spans ?? [];
    const k = spans.push({ a, z: Math.min(z, n), first: b * this.block + a, ...into && { grid: this.#grid(tf), into: this.#grid(into) } }) - 1;
    if (!k) {
      const job = Promise.resolve().then(() => { asks.delete(url); return this.open(part, spans); });
      asks.set(url, { spans, job }); job.then(x => this.shelf.note(url, x.kept === true), () => {});
    }
    const run = (await asks.get(url).job).runs[k];
    return { n: run.idle.length, ...run };
  }
  #grid(tf) { const { start, step } = this.tf[tf]; return { start, step }; }

  // Nến [i, i+n) của khung tf, tự cắt ở hai đầu kho; nến cuối cùng có thể là nến đang chạy. signal: báo thôi, không chờ nữa. -> { i, n, px, idle }
  range(tf, i, n, signal) { return this.#retry(() => this.#range(tf, i, n, signal), signal); }
  async #range(tf, i, n, signal) {
    const end = Math.min(this.size(tf), i + n), from = Math.max(0, i);
    n = Math.max(0, end - from);
    const px = new Int32Array(n * 4), idle = new Uint8Array(n), fixed = this.tf[tf].count, t = this.tail[tf];
    const live = Math.max(from, fixed), closed = Math.min(end, fixed + t.idle.length), filed = Math.min(end, fixed);
    if (end > live) {
      px.set(t.px.slice((live - fixed) * 4, (closed - fixed) * 4), (live - from) * 4);
      idle.set(t.idle.slice(live - fixed, closed - fixed), live - from);
      if (end > closed) { px.set(t.form.px, (n - 1) * 4); idle[n - 1] = t.form.idle; }
    }
    if (filed > from) { const old = await until(this.#filed(tf, from, filed), signal); px.set(old.px); idle.set(old.idle); } // khối đang tải thì cứ tải tiếp: chỗ khác có thể cũng đang chờ
    return { i: from, n, px, idle };
  }
  // Các phiên 8 giờ đã đóng, gồm mọi phiên đóng trước nến mở lúc ms, cho tín hiệu đỉnh đáy phiên trước và hôm trước (core/context.js).
  // -> { start, px }, hoặc null khi không lấy được đủ: thà không xét còn hơn so với phiên cũ
  async sessions(ms, signal) {
    const short = () => this.count(EIGHT) < this.slot(EIGHT, ms);
    try {
      if (short()) await until(this.refresh(EIGHT, 9000).catch(() => {}), signal); // hỏi không được thì có thể vẫn đủ nhờ phần nối giữ trên máy
      return short() ? null : { start: this.timeOf(EIGHT, 0), px: (await this.range(EIGHT, 0, this.count(EIGHT), signal)).px };
    } catch (e) { if (e.code === 'stale' || signal?.aborted) throw e; return null; }
  }
  // Mở khung nào để có nến [from, to) của khung tf: chưa có tệp của khung này mà máy đã có khung nhỏ hơn thì gộp từ đó, miễn là chỉ phải mở một hai khối.
  #via(tf, from, to) {
    const ready = f => { const { list } = this.#under(f, tf, from, to); return (f === tf || list.length < 3) && list.every(b => this.shelf?.near(this.url(f, b))); };
    return [...this.#finer(tf, Object.keys(this.tf)), tf].findLast(ready) ?? tf;
  }
  // Nến [from, to) nằm trong tệp.
  async #filed(tf, from, to) {
    const via = this.#via(tf, from, to), { list, lo, hi } = this.#under(via, tf, from, to);
    const parts = await Promise.all(list.map(b => { const at = b * this.block; return this.load(via, b, Math.max(0, lo - at), Math.min(this.block, hi - at), via === tf ? undefined : tf); }));
    return weave(parts, from, to - from, via === tf ? null : this.#seam(tf));
  }
  // Những nến [lo, hi) của khung f nằm trong các nến [from, to) của khung tf, và chúng ở những khối nào.
  #under(f, tf, from, to) {
    const lo = Math.max(0, this.slot(f, this.timeOf(tf, from))), hi = this.slot(f, this.timeOf(tf, to)), b = Math.floor(lo / this.block);
    return { lo, hi, list: Array.from({ length: Math.ceil(hi / this.block) - b }, (_, k) => b + k) };
  }
  // Nến chứa lúc đổi sàn: lấy theo danh mục chứ không gộp.
  #seam(tf) { const { seam, binanceFrom } = this.tf[tf]; return seam && { at: binanceFrom - 1, px: seam }; }

  // Nối các nến mới hơn kho tĩnh và nến đang chạy. Gọi bao nhiêu lần cũng được. wait: chờ tối đa bấy nhiêu mili giây.
  refresh(tf, wait) {
    const t = this.tail[tf], job = t.job ??= this.#pull(tf).finally(() => { t.job = null; });
    return wait ? late(job, wait) : job;
  }
  // Câu trả lời thô của sàn, do tab này hay tab khác hỏi, thành các nến đã kiểm.
  read(tf, { raw, asked }) { return parseKlines(raw, this.digits, asked, t => this.timeOf(tf, this.slot(tf, t)) === t); }
  async #pull(tf) {
    await this.recall(tf);
    const t = this.tail[tf];
    for (;;) {
      // Hỏi lại cả nến vừa đóng: ngay sau giờ đóng, số của sàn có thể chưa chốt.
      const from = Math.max(this.tf[tf].count, this.count(tf) - 1);
      const page = this.read(tf, await klines(this.asset, tf, `startTime=${this.timeOf(tf, from)}&limit=${PAGE}`));
      if (this.count(tf) < from) continue; // danh mục vừa lùi bản trong lúc chờ sàn: lấy lại từ cuối kho mới thay vì điền nến phẳng giả
      const fixed = this.tf[tf].count; // đọc sau khi chờ, vì danh mục có thể vừa đổi
      t.form = null;
      for (const r of page) {
        const i = this.slot(tf, r.t);
        if (i < Math.max(from, fixed)) continue;
        while (this.count(tf) < i) { const c = t.px.at(-1) ?? this.tf[tf].close; t.px.push(c, c, c, c); t.idle.push(1); } // sàn ngừng, không có nến
        // Nến đang chạy chỉ có thể là nến kế tiếp. Nến vừa đóng được hỏi lại mà giờ sàn đo hơi chậm thì cũng mang dấu "chưa đóng": ghi vào chỗ cũ, không chép thành hai.
        if (!r.closed && i === this.count(tf)) { t.form = r; break; }
        const k = i - fixed;
        for (let j = 0; j < 4; j++) t.px[4 * k + j] = r.px[j];
        t.idle[k] = r.idle;
      }
      if (t.form || page.length < PAGE || Math.max(this.tf[tf].count, this.count(tf) - 1) <= from) break; // tới nến đang chạy, hết nến, hoặc sàn trả mãi một trang cũ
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

  // Danh sách việc quét cho worker: mỗi khối một việc, khối cuối kèm nến mới và nến đang chạy. tfs: các khung cùng tìm.
  // Khung phải tải: việc có url, và into: những khung lớn hơn cần gộp luôn từ khối đó, mỗi khung gộp từ khung of.
  // Khung gộp: việc không có url mà có under: những khối của khung root phải quét xong trước.
  jobs(tf, tfs = [tf]) {
    const meta = this.tf[tf], { px, idle, form } = this.tail[tf], last = meta.blocks.length - 1;
    const via = f => this.#finer(f, tfs).at(-1), rootOf = f => via(f) ? rootOf(via(f)) : f, root = rootOf(tf);
    const into = Object.keys(this.tf).filter(f => f !== tf && tfs.includes(f) && rootOf(f) === tf).map(f => ({ tf: f, of: via(f), ...this.#grid(f) }));
    const short = meta.count - last * this.block <= this.overlap; // khối cuối nằm trọn trong phần chồng của khối áp chót
    const tail = this.size(tf) > meta.count ? { px: Int32Array.from(form ? [...px, ...form.px] : px), idle: Uint8Array.from(form ? [...idle, form.idle] : idle), form: !!form } : undefined;
    return meta.blocks.map((_, b) => {
      const first = b * this.block, { url, hash, n } = this.#part(tf, b);
      return {
        store: this, tf, first, n,
        starts: b === last ? undefined : this.block,
        tail: b === last || (short && b === last - 1) ? tail : undefined,
        ...(root === tf ? { url, hash, grid: this.#grid(tf), into } : { root, under: this.#under(root, tf, first, first + n).list, seam: this.#seam(tf) }),
      };
    });
  }
}

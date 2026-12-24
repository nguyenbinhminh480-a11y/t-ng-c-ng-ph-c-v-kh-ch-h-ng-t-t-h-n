// Nến trực tiếp: hỏi Binance 2 giây một lần, bằng nhịp đẩy của luồng kline WebSocket ("2000ms for the other intervals",
// developers.binance.com, Spot WebSocket Streams), tốn 2 trong 6000 điểm mỗi phút cho một lần hỏi. Cách này tự lành sau
// mọi sự cố (mất mạng, máy ngủ, tab bị treo): lần hỏi kế tiếp luôn lấy lại từ nến đã đóng gần nhất, nên không có chỗ hổng
// và không có kết nối chết ngầm.
import { klines, now, sync } from '../io/binance.js';
import { hear, say, alone } from '../io/tabs.js';
import { hidden, onWake } from '../io/page.js';
import { oops } from './journal.js';
import { prepare, scan, MAX_LEN } from '../core/match.js';

const KEEP = MAX_LEN + 20, BEAT = 2000, TURN = 4, REST = 60000, QUIET = 60000;

// Những nến gần nhất của một đồng ở một khung, kể cả nến đang chạy. Không cần tải kho nến.
// silent: giờ đóng của nến cuối cùng khi sàn đã ngừng ra nến mới (bảo trì); null khi sàn chạy bình thường.
// shared: lúc một tab khác hỏi sàn giúp dãy này.
export class Feed {
  constructor(store, tf) { Object.assign(this, { store, tf, rows: [], form: null, live: false, silent: null, asked: -Infinity, shared: -Infinity }); }

  // Hai tab cùng cần một dãy nến thì chỉ một tab hỏi, tab kia nhận qua heard().
  poll() { return alone(`nến ${this.store.asset}/${this.tf}`, () => this.#ask()); }
  async #ask() {
    await sync();
    const { store, tf } = this, { step } = store.tf[tf], last = this.rows.at(-1);
    const near = last && step && now() - last.t < 900 * step; // cách quá xa thì lấy lại từ đầu
    // Nến đã đóng gần nhất được hỏi lại, phòng khi sàn sửa số ngay sau giờ đóng.
    const got = await klines(store.asset, tf, near ? `startTime=${last.t}&limit=1000` : `limit=${KEEP + 1}`);
    this.#take(store.read(tf, got), got.asked);
    say('klines', { asset: store.asset, tf, ...got });
  }
  heard(got) {
    const page = this.store.read(this.tf, got), last = this.rows.at(-1);
    if (got.asked <= this.asked || !page.length || (this.live ? page[0].t > last.t : page.length <= KEEP)) return; // cũ hơn, hoặc không liền với dãy đang có
    this.#take(page, got.asked);
    this.shared = performance.now();
  }
  #take(page, asked) {
    const { store, tf } = this, next = r => store.timeOf(tf, store.slot(tf, r.t) + 1), first = page[0]?.t ?? Infinity, last = this.rows.at(-1);
    const rows = last && (first <= last.t || first === Infinity) ? this.rows.filter(r => r.t < first) : [];
    this.form = null;
    for (const r of page) {
      for (let i = rows.length && store.slot(tf, rows.at(-1).t) + 1; i && i < store.slot(tf, r.t); i++) { // sàn ngừng: nến phẳng như trong kho
        const c = rows.at(-1).px[3]; rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
      }
      if (!r.closed) { this.form = r; break; }
      rows.push(r);
    }
    this.rows = rows.slice(-KEEP);
    const end = !this.form && this.rows.length ? next(this.rows.at(-1)) : Infinity;
    this.silent = asked - end > QUIET ? end : null;
    this.live = true; this.asked = asked;
  }

  // Không gọi được Binance: tạm dùng các nến mới nhất trong kho.
  async stored() {
    if (this.rows.length) return;
    const { store, tf } = this;
    await store.recall(tf);
    const r = await store.range(tf, store.count(tf) - KEEP, KEEP);
    if (!this.rows.length) this.rows = Array.from({ length: r.n }, (_, k) => ({ t: store.timeOf(tf, r.i + k), closed: true, idle: r.idle[k], px: [...r.px.subarray(4 * k, 4 * k + 4)] }));
  }

  // Còn bao nhiêu mili giây nữa thì nến đang chạy đóng; null khi chưa có nến đang chạy.
  left() { const { store, tf, form } = this; return form && store.timeOf(tf, store.slot(tf, form.t) + 1) - now(); }

  // Đoạn giống mẫu nhất trong hai đoạn mới nhất: kết thúc ở nến đang chạy và ở nến vừa đóng. -> { score, t } | null
  match(q) {
    const rows = (this.form ? [...this.rows, this.form] : this.rows).slice(-q.n - 1);
    if (rows.length < q.n) return null;
    const [hit] = scan(q, { px: rows.flatMap(r => r.px), idle: rows.map(r => r.idle), n: rows.length }, rows.length, 1, -1);
    return hit ? { score: hit.score, t: rows[hit.i].t } : null;
  }
}

// Mọi dãy nến trực tiếp của trang, mỗi dãy một Feed dùng chung, kể cả phần do tab khác hỏi giúp.
export class Feeds {
  #all = new Map();
  constructor(stores) {
    this.stores = stores;
    hear('klines', ({ asset, tf, ...got }) => { try { this.#all.get(`${asset}/${tf}`)?.heard(got); } catch { /* tab kia chạy bản khác: tự hỏi lấy */ } });
  }
  // Sàn đã ngừng ra nến từ lúc nào; null khi sàn chạy bình thường, hoặc chưa hỏi được.
  get silent() { return [...this.#all.values()].find(f => f.silent)?.silent ?? null; }
  of(asset, tf) {
    const k = `${asset}/${tf}`;
    if (!this.#all.has(k)) this.#all.set(k, new Feed(this.stores[asset], tf));
    return this.#all.get(k);
  }
}

// Nhịp hỏi: focus được hỏi mỗi nhịp, ring được hỏi xoay vòng. Mỗi phần tử chỉ cần có poll().
// ok: nhịp vừa rồi có số mới không; không thì why: 'slow' (sàn bảo hỏi chậm lại), 'odd' (sàn trả về nến vô lý), null (mạng).
export class Live {
  constructor(onBeat) {
    Object.assign(this, { onBeat, focus: null, ring: [], at: 0, fails: 0, rest: -Infinity, ok: null, why: null, timer: 0, busy: false, soon: false });
    onWake(() => this.wake());
    hear('rest', ms => { this.rest = performance.now() + ms; });
  }
  set(focus, ring) {
    if (focus === this.focus && ring === this.ring) return;
    Object.assign(this, { focus, ring });
    this.wake();
  }
  wake() { this.soon = true; clearTimeout(this.timer); if (!this.busy) this.#beat(); }

  async #beat() {
    const { focus, ring } = this, rest = this.rest - performance.now();
    if (hidden() || !(focus || ring.length)) return; // nghỉ, wake() sẽ gọi dậy
    if (rest > 0) { this.timer = setTimeout(() => this.#beat(), rest); return; }
    this.busy = true; this.soon = false;
    // Lần đầu lấy hết một lượt cho bảng đầy ngay; sau đó, và cả khi đang mất mạng, mỗi nhịp chỉ hỏi vài dãy.
    // Các tab cùng mở chung nhau một nhịp: dãy nào tab khác vừa hỏi giúp thì tab này bớt đi từng ấy lần hỏi.
    const helped = (f, ms) => performance.now() - f.shared < ms, share = Math.max(0, TURN - ring.filter(f => helped(f, 1.5 * BEAT)).length);
    const empty = ring.filter(f => !f.live), turn = empty.length && !this.fails ? empty : Array.from({ length: Math.min(share, ring.length) }, () => ring[this.at++ % ring.length]);
    const first = focus && !helped(focus, 0.75 * BEAT), res = await Promise.allSettled([...new Set(first ? [focus, ...turn] : turn)].map(f => f.poll()));
    const good = !res.length || res.some(r => r.status === 'fulfilled'), slow = res.some(r => [418, 429].includes(r.reason?.status));
    this.ok = first ? res[0].status === 'fulfilled' : !!focus || good;
    this.why = this.ok ? null : slow ? 'slow' : res.find(r => r.reason)?.reason.code ?? null;
    this.fails = good ? 0 : this.fails + 1;
    if (slow) { this.rest = performance.now() + REST; say('rest', REST); } // sàn bảo hỏi chậm lại: tính theo địa chỉ mạng, nên mọi tab cùng nghỉ
    (async () => this.onBeat())().catch(e => oops(e, 'nhịp hỏi sàn')); // không chờ: phần vẽ có thể đang đợi tải một khối nến
    this.busy = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#beat(), this.soon ? 0 : Math.min(REST, BEAT * 2 ** this.fails));
  }
}

export const quick = sample => { try { return prepare(sample); } catch { return null; } };

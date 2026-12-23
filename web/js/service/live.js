// Nến trực tiếp: hỏi Binance 2 giây một lần, bằng nhịp đẩy của luồng kline WebSocket ("2000ms for the other intervals",
// developers.binance.com, Spot WebSocket Streams), tốn 2 trong 6000 điểm mỗi phút cho một lần hỏi. Cách này tự lành sau
// mọi sự cố (mất mạng, máy ngủ, tab bị treo): lần hỏi kế tiếp luôn lấy lại từ nến đã đóng gần nhất, nên không có chỗ hổng
// và không có kết nối chết ngầm.
import { klines, now } from '../io/binance.js';
import { prepare, scan, MAX_LEN } from '../core/match.js';
import { hidden, onWake } from '../io/page.js';

const KEEP = MAX_LEN + 20, BEAT = 2000, TURN = 4, REST = 60000;

// Những nến gần nhất của một đồng ở một khung, kể cả nến đang chạy. Không cần tải kho nến.
export class Feed {
  constructor(store, tf) { Object.assign(this, { store, tf, rows: [], form: null, live: false }); }

  async poll() {
    const { store, tf } = this, { step } = store.tf[tf], last = this.rows.at(-1);
    const near = last && step && now() - last.t < 900 * step; // cách quá xa thì lấy lại từ đầu
    // Nến đã đóng gần nhất được hỏi lại, phòng khi sàn sửa số ngay sau giờ đóng.
    const page = await klines(store.asset, store.digits, tf, near ? `startTime=${last.t}&limit=1000` : `limit=${KEEP + 1}`);
    const rows = near ? this.rows.slice(0, -1) : [];
    for (const r of page.filter(x => x.closed)) {
      for (let i = rows.length && store.slot(tf, rows.at(-1).t) + 1; i && i < store.slot(tf, r.t); i++) { // sàn ngừng: nến phẳng như trong kho
        const c = rows.at(-1).px[3]; rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
      }
      rows.push(r);
    }
    this.rows = rows.slice(-KEEP);
    this.form = page.find(r => !r.closed) ?? null;
    this.live = true;
  }

  // Không gọi được Binance: tạm dùng các nến mới nhất trong kho.
  async stored() {
    if (this.rows.length) return;
    const { store, tf } = this, r = await store.range(tf, store.count(tf) - KEEP, KEEP);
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

// Nhịp hỏi: focus được hỏi mỗi nhịp, ring được hỏi xoay vòng. Mỗi phần tử chỉ cần có poll().
export class Live {
  constructor(onBeat) {
    Object.assign(this, { onBeat, focus: null, ring: [], at: 0, fails: 0, rest: 0, ok: null, timer: 0, busy: false, soon: false });
    onWake(() => this.wake());
  }
  set(focus, ring) {
    if (focus === this.focus && ring === this.ring) return;
    Object.assign(this, { focus, ring });
    this.wake();
  }
  wake() { this.soon = true; clearTimeout(this.timer); if (!this.busy) this.#beat(); }

  async #beat() {
    const { focus, ring } = this, rest = this.rest - Date.now();
    if (hidden() || !(focus || ring.length)) return; // nghỉ, wake() sẽ gọi dậy
    if (rest > 0) { this.timer = setTimeout(() => this.#beat(), rest); return; }
    this.busy = true; this.soon = false;
    // Lần đầu lấy hết một lượt cho bảng đầy ngay; sau đó, và cả khi đang mất mạng, mỗi nhịp chỉ hỏi vài dãy.
    const empty = ring.filter(f => !f.live), turn = empty.length && !this.fails ? empty : Array.from({ length: Math.min(TURN, ring.length) }, () => ring[this.at++ % ring.length]);
    const res = await Promise.allSettled([...new Set(focus ? [focus, ...turn] : turn)].map(f => f.poll()));
    this.ok = focus ? res[0].status === 'fulfilled' : res.some(r => r.status === 'fulfilled');
    this.fails = res.some(r => r.status === 'fulfilled') ? 0 : this.fails + 1;
    if (res.some(r => [418, 429].includes(r.reason?.status))) this.rest = Date.now() + REST; // sàn bảo hỏi chậm lại
    (async () => this.onBeat())().catch(e => console.error(e)); // không chờ: phần vẽ có thể đang đợi tải một khối nến
    this.busy = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#beat(), this.soon ? 0 : Math.min(REST, BEAT * 2 ** this.fails));
  }
}

export const quick = sample => { try { return prepare(sample); } catch { return null; } };

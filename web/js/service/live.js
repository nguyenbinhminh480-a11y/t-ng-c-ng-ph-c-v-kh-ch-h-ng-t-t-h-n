// Nến trực tiếp: hỏi Binance 2 giây một lần, bằng nhịp đẩy của luồng kline WebSocket ("2000ms for the other intervals",
// developers.binance.com, Spot WebSocket Streams), tốn 2 trong 6000 điểm mỗi phút cho một lần hỏi. Cách này tự lành sau
// mọi sự cố (mất mạng, máy ngủ, tab bị treo): lần hỏi kế tiếp luôn lấy lại từ nến đã đóng gần nhất, nên không có chỗ hổng
// và không có kết nối chết ngầm.
import { klines, now, rest, resting, slowDown, slowed, sync, PAGE } from '../io/binance.js';
import { hidden, onWake } from '../io/page.js';
import { hear, say, alone } from '../io/tabs.js';
import { oops } from './journal.js';

const BASE_KEEP = 320, BEAT = 2000, SLOWEST = 60000, NEAR_SLOTS = 900;
export const STALE_GRACE_MS = 60_000; // quá 1 phút sau giờ đóng của nến mới nhất mà sàn chưa mở nến tiếp theo
const after = (store, tf, r) => store.timeOf(tf, store.slot(tf, r.t) + 1); // giờ đóng của nến r, đúng cả khung tháng 1M có step = 0

// Kiểm tra dãy nến trực tiếp có bị sàn ngừng cập nhật hay không.
export function isFeedStale(store, tf, latest, clock) {
  if (!latest || !Number.isFinite(clock)) return true;
  return clock - after(store, tf, latest) > STALE_GRACE_MS;
}

// Gộp các nến đã đóng từ sàn vào dãy hiện tại theo slot: giữ thứ tự tăng dần tuyệt đối, không trùng lặp,
// không cắt lùi khi gặp phản hồi cũ và giữ nguyên phần lịch sử ensure() đã nạp khi có giao nhau.
export function mergeClosedRows(store, tf, current, closed, near, keep) {
  if (!closed.length) return current.slice(-keep);
  const last = current.at(-1), from = store.slot(tf, closed[0].t);
  if (last && store.slot(tf, closed.at(-1).t) < store.slot(tf, last.t)) return current.slice(-keep);
  const rows = last && (near || from <= store.slot(tf, last.t) + 1) ? current.slice(0, current.findLastIndex(r => store.slot(tf, r.t) < from) + 1) : [];
  for (const r of closed) { bridge(store, tf, rows, r); rows.push(r); }
  return rows.slice(-keep);
}
// Giữa nến cuối của rows và nến next mà sàn không trả về nến nào, tức là không có giao dịch: thêm nến phẳng như trong kho.
function bridge(store, tf, rows, next) {
  for (let i = rows.length ? store.slot(tf, rows.at(-1).t) + 1 : Infinity; i < store.slot(tf, next.t); i++) {
    const c = rows.at(-1).px[3]; rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
  }
}

// Chọn nến đang chạy hợp lệ từ trang klines: luôn đứng sau nến đã đóng cuối cùng trong rows,
// không nhân đôi nến biên khi đồng hồ lệch nhẹ và không lùi về quá khứ khi gặp phản hồi cũ.
export function pickFormingRow(store, tf, rows, page, prevForm = null) {
  const last = rows.length ? store.slot(tf, rows.at(-1).t) : -Infinity;
  if (page.length && store.slot(tf, page.at(-1).t) < last) return prevForm && store.slot(tf, prevForm.t) > last ? prevForm : null;
  return page.find(r => !r.closed && store.slot(tf, r.t) > last) ?? null;
}

const rowsOf = (store, tf, { i, n, px, idle }) => Array.from({ length: n }, (_, k) => ({ t: store.timeOf(tf, i + k), closed: true, idle: idle[k], px: [...px.subarray(4 * k, 4 * k + 4)] }));

// Những nến gần nhất của một đồng ở một khung, kể cả nến đang chạy. Tự mở rộng sâu hơn từ kho khi mẫu cần nhiều nến.
// live: đã có nến từ sàn; stale: sàn đã ngừng ra nến mới (bảo trì); storedErr: kho nến cũng không đọc được.
// asked: giờ sàn của lần hỏi gần nhất; shared: lúc một tab khác hỏi sàn giúp dãy này.
export class Feed {
  constructor(store, tf) { Object.assign(this, { store, tf, rows: [], form: null, live: false, stale: false, keep: BASE_KEEP, fillJob: null, storedErr: null, asked: -Infinity, shared: -Infinity }); }

  // Hai tab cùng cần một dãy nến thì chỉ một tab hỏi, tab kia nhận qua heard().
  poll() { return alone(`nến ${this.store.asset}/${this.tf}`, () => this.#ask()); }
  async #ask() {
    await sync();
    const { store, tf } = this, last = this.rows.at(-1), gap = last ? store.slot(tf, now()) - store.slot(tf, last.t) : Infinity;
    const near = gap >= 0 && gap < NEAR_SLOTS; // cách quá xa thì lấy lại từ đầu; tính theo slot để đúng cả khung tháng 1M (step = 0)
    // Nến đã đóng gần nhất được hỏi lại, phòng khi sàn sửa số ngay sau giờ đóng.
    const got = await klines(store.asset, tf, near ? `startTime=${last.t}&limit=${PAGE}` : `limit=${Math.min(PAGE, this.keep + 1)}`);
    this.#take(store.read(tf, got), got.asked, near);
    say('klines', { asset: store.asset, tf, ...got });
  }
  // Tab khác vừa hỏi sàn và kể lại. Cũ hơn, hoặc không liền với dãy đang có, thì bỏ qua.
  heard(got) {
    const page = this.store.read(this.tf, got);
    if (got.asked < this.asked || !page.length || (this.live ? page[0].t > this.rows.at(-1)?.t : page.length <= this.keep)) return;
    this.#take(page, got.asked, true);
    this.shared = performance.now();
  }
  #take(page, asked, near) {
    const { store, tf } = this, rows = mergeClosedRows(store, tf, this.rows, page.filter(r => r.closed), near, this.keep);
    this.form = pickFormingRow(store, tf, rows, page, this.form);
    if (this.form) bridge(store, tf, rows, this.form); // sàn vừa mở lại sau bảo trì: quãng nghỉ vào mẫu ngay, không đợi nến đầu tiên đóng
    this.rows = rows.slice(-this.keep);
    this.asked = asked;
    this.stale = isFeedStale(store, tf, this.latest, asked);
    this.live ||= !!this.latest;
    if (this.latest) this.storedErr = null;
  }
  get latest() { return this.form ?? this.rows.at(-1); }
  // Giờ đóng của nến cuối cùng khi sàn đã ngừng ra nến mới; null khi sàn chạy bình thường.
  get silent() { return this.stale && this.latest ? after(this.store, this.tf, this.latest) : null; }
  // Giá đang hiện là giá của lúc nào, khi nó không còn là giá bây giờ: sàn đã nghỉ, mới chỉ có nến trong kho, hay mất mạng đã quá một phút.
  get dated() {
    if (!this.latest) return null;
    if (this.stale || !this.live) return after(this.store, this.tf, this.latest);
    return now() - this.asked > STALE_GRACE_MS ? this.asked : null;
  }
  // Còn bao nhiêu mili giây nữa thì nến đang chạy đóng; null khi chưa có nến đang chạy.
  get left() { return this.form && after(this.store, this.tf, this.form) - now(); }

  // Không gọi được Binance: tạm dùng các nến mới nhất trong kho.
  async stored() {
    if (this.rows.length) { this.storedErr = null; return; }
    try {
      const { store, tf } = this;
      await store.recall(tf);
      const end = store.count(tf), from = Math.max(0, end - this.keep), rows = rowsOf(store, tf, await store.range(tf, from, end - from));
      if (!this.rows.length) this.rows = rows;
      this.storedErr = null;
    } catch (e) {
      if (!this.rows.length) this.storedErr = e;
      throw e;
    }
  }

  // Bổ sung nến lịch sử phía trước khi người dùng chọn mẫu dài hơn số nến đang giữ trong bộ nhớ.
  // Lặp tuần tự nếu mục tiêu keep tăng trong lúc đang tải, và chỉ nối khi liền mạch từng nến với đầu dãy hiện tại.
  // refresh: được hỏi sàn để lấp quãng giữa kho và dãy đang có không; onRateLimit(): sàn vừa bảo hỏi chậm lại.
  async ensure(want, { refresh = true, onRateLimit } = {}) {
    this.keep = Math.max(this.keep, Math.floor(want) || 0);
    if (!this.rows.length || this.rows.length >= this.keep) return false;
    return this.fillJob ??= this.#fill(refresh, onRateLimit).finally(() => { this.fillJob = null; });
  }
  async #fill(refresh, onRateLimit) {
    const { store, tf } = this;
    let grew = false;
    while (this.rows.length && this.rows.length < this.keep) {
      const head = store.slot(tf, this.rows[0].t), from = Math.max(0, head - (this.keep - this.rows.length));
      if (head <= 0) break;
      if (head > store.count(tf) && refresh) await store.refresh(tf).catch(e => { if (slowed(e)) onRateLimit?.(); });
      if (head > store.count(tf)) break; // ngoại tuyến còn khoảng hổng giữa kho và nến trực tiếp: không nối gãy
      const old = rowsOf(store, tf, await store.range(tf, from, head - from)), first = this.rows[0]?.t, older = old.filter(r => r.t < first);
      if (!older.length || after(store, tf, older.at(-1)) !== first) break;
      this.rows = [...older, ...this.rows].slice(-this.keep);
      grew = true;
    }
    return grew;
  }
}

// Mọi dãy nến trực tiếp của trang, mỗi dãy một Feed dùng chung, kể cả phần do tab khác hỏi giúp.
export class Feeds {
  #all = new Map();
  constructor(stores) {
    this.stores = stores;
    hear('klines', ({ asset, tf, ...got }) => { try { this.#all.get(`${asset}/${tf}`)?.heard(got); } catch { /* tab kia chạy bản khác: tự hỏi lấy */ } });
  }
  of(asset, tf) {
    const k = `${asset}/${tf}`;
    if (!this.#all.has(k)) this.#all.set(k, new Feed(this.stores[asset], tf));
    return this.#all.get(k);
  }
}

// Nhịp hỏi sàn cho dãy nến đang mở: đều 2 giây, nghỉ khi ẩn tab, giãn khi mất mạng, tạm dừng khi bị giới hạn 418/429.
// ok: nhịp vừa rồi có số mới không; không thì why: 'slow' (sàn bảo hỏi chậm lại), 'odd' (sàn trả về nến vô lý), null (mạng).
export class Live {
  constructor(onBeat) {
    Object.assign(this, { onBeat, focus: null, fails: 0, ok: null, why: null, timer: 0, busy: false, soon: false });
    onWake(() => this.wake());
    hear('rest', rest); // tab khác vừa bị sàn bảo hỏi chậm lại
  }
  get cooling() { return resting() > 0; } // đang phải nghỉ, chưa được hỏi sàn
  pauseForRateLimit() { slowDown(); }
  set(focus) {
    if (focus === this.focus) return;
    this.focus = focus ?? null;
    this.wake();
  }
  wake() { this.soon = true; clearTimeout(this.timer); if (!this.busy) this.#beat(); }

  async #beat() {
    const { focus } = this;
    if (hidden() || !focus) return; // nghỉ, wake() sẽ gọi dậy
    if (this.cooling) { this.timer = setTimeout(() => this.#beat(), resting()); return; }
    this.busy = true; this.soon = false;
    let err = null;
    if (!(performance.now() - focus.shared < 0.75 * BEAT)) try { await focus.poll(); } catch (e) { err = e; } // tab khác vừa hỏi giúp thì khỏi hỏi
    const slow = slowed(err);
    this.ok = err ? false : focus.live || this.ok; // nhường cho tab khác hỏi mà chưa nhận được gì thì chưa biết là được hay không
    this.why = slow ? 'slow' : err?.code === 'odd' ? 'odd' : null;
    this.fails = err ? this.fails + 1 : 0;
    if (slow) this.pauseForRateLimit();
    (async () => this.onBeat())().catch(e => oops(e, 'nhịp hỏi sàn')); // không chờ: phần vẽ có thể đang đợi tải một khối nến
    this.busy = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#beat(), this.soon ? 0 : Math.min(SLOWEST, BEAT * 2 ** this.fails));
  }
}

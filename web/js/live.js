// Nến trực tiếp: hỏi Binance 2 giây một lần, bằng nhịp đẩy của luồng kline WebSocket ("2000ms for the other intervals",
// developers.binance.com, Spot WebSocket Streams), tốn 2 trong 6000 điểm mỗi phút cho một lần hỏi. Cách này tự lành sau
// mọi sự cố (mất mạng, máy ngủ, tab bị treo): lần hỏi kế tiếp luôn lấy lại từ nến đã đóng gần nhất, nên không có chỗ hổng
// và không có kết nối chết ngầm.
import { klines, now } from './binance.js';

const BASE_KEEP = 320, BEAT = 2000, REST = 60000, NEAR_SLOTS = 900, KLINE_LIMIT = 1000;
const RATE_LIMIT_STATUSES = [418, 429];
const isRateLimit = err => Boolean(err && RATE_LIMIT_STATUSES.includes(err.status));
export const STALE_GRACE_MS = 60_000; // quá 1 phút sau giờ đóng của nến mới nhất mà sàn chưa mở nến tiếp theo

// Kiểm tra dãy nến trực tiếp có bị sàn ngừng cập nhật hay không (đúng cho mọi khung kể cả 1M có step = 0).
export function isFeedStale(store, tf, latest, clock) {
  if (!latest || !Number.isFinite(clock)) return true;
  const validUntil = store.timeOf(tf, store.slot(tf, latest.t) + 1);
  return clock - validUntil > STALE_GRACE_MS;
}

// Gộp các nến đã đóng từ sàn vào dãy hiện tại theo slot: giữ thứ tự tăng dần tuyệt đối, không trùng lặp,
// không cắt lùi khi gặp phản hồi cũ và giữ nguyên phần lịch sử ensure() đã nạp khi có giao nhau.
export function mergeClosedRows(store, tf, current, closed, near, keep) {
  if (!closed.length) return current.slice(-keep);
  const curLast = current.at(-1);
  if (curLast && store.slot(tf, closed.at(-1).t) < store.slot(tf, curLast.t)) return current.slice(-keep);
  const firstSlot = store.slot(tf, closed[0].t);
  let rows;
  if (!curLast) {
    rows = [];
  } else if (near || firstSlot <= store.slot(tf, curLast.t) + 1) {
    let cut = current.length;
    while (cut > 0 && store.slot(tf, current[cut - 1].t) >= firstSlot) cut--;
    rows = current.slice(0, cut);
  } else {
    rows = [];
  }
  for (const r of closed) {
    const nextSlot = store.slot(tf, r.t);
    if (rows.length) {
      for (let i = store.slot(tf, rows.at(-1).t) + 1; i < nextSlot; i++) { // sàn ngừng: nến phẳng như trong kho
        const c = rows.at(-1).px[3];
        rows.push({ t: store.timeOf(tf, i), closed: true, idle: 1, px: [c, c, c, c] });
      }
    }
    rows.push(r);
  }
  return rows.slice(-keep);
}

// Chọn nến đang chạy hợp lệ từ trang klines: luôn đứng sau nến đã đóng cuối cùng trong rows,
// không nhân đôi nến biên khi đồng hồ lệch nhẹ và không lùi về quá khứ khi gặp phản hồi cũ.
export function pickFormingRow(store, tf, rows, page, prevForm = null) {
  const curLast = rows.at(-1);
  const lastSlot = curLast ? store.slot(tf, curLast.t) : -Infinity;
  if (curLast && page.length && store.slot(tf, page.at(-1).t) < lastSlot) {
    return prevForm && store.slot(tf, prevForm.t) > lastSlot ? prevForm : null;
  }
  return page.find(r => !r.closed && store.slot(tf, r.t) > lastSlot) ?? null;
}

// Những nến gần nhất của một đồng ở một khung, kể cả nến đang chạy. Tự mở rộng sâu hơn từ kho khi mẫu cần nhiều nến.
export class Feed {
  constructor(store, tf) { Object.assign(this, { store, tf, rows: [], form: null, live: false, stale: false, keep: BASE_KEEP, fillJob: null, storedErr: null }); }

  async poll() {
    const { store, tf } = this, last = this.rows.at(-1);
    const gap = last ? store.slot(tf, now()) - store.slot(tf, last.t) : Infinity;
    const near = gap >= 0 && gap < NEAR_SLOTS; // cách quá xa thì lấy lại từ đầu; tính theo slot để đúng cả khung tháng 1M (step = 0)
    // Nến đã đóng gần nhất được hỏi lại, phòng khi sàn sửa số ngay sau giờ đóng.
    const page = await klines(store.asset, store.digits, tf, near ? `startTime=${last.t}&limit=${KLINE_LIMIT}` : `limit=${Math.min(KLINE_LIMIT, this.keep + 1)}`);
    const closed = page.filter(r => r.closed);
    this.rows = mergeClosedRows(store, tf, this.rows, closed, near, this.keep);
    this.form = pickFormingRow(store, tf, this.rows, page, this.form);
    this.stale = isFeedStale(store, tf, this.form ?? this.rows.at(-1), now());
    this.live ||= this.rows.length > 0 || this.form !== null;
    if (this.rows.length || this.form) this.storedErr = null;
  }

  // Không gọi được Binance: tạm dùng các nến mới nhất trong kho.
  async stored() {
    if (this.rows.length) { this.storedErr = null; return; }
    try {
      const { store, tf } = this, r = await store.range(tf, Math.max(0, store.count(tf) - this.keep), this.keep);
      if (!this.rows.length) this.rows = Array.from({ length: r.n }, (_, k) => ({ t: store.timeOf(tf, r.i + k), closed: true, idle: r.idle[k], px: [...r.px.subarray(4 * k, 4 * k + 4)] }));
      this.storedErr = null;
    } catch (e) {
      if (!this.rows.length) this.storedErr = e;
      throw e;
    }
  }

  // Bổ sung nến lịch sử phía trước khi người dùng chọn mẫu dài hơn số nến đang giữ trong bộ nhớ.
  // Lặp tuần tự nếu mục tiêu keep tăng trong lúc đang tải, và chỉ nối khi liền mạch từng nến với đầu dãy hiện tại.
  async ensure(want, { refresh = true, onRateLimit } = {}) {
    const need = Math.max(BASE_KEEP, Math.floor(want) || 0);
    if (need > this.keep) this.keep = need;
    if (!this.rows.length || this.rows.length >= this.keep) return false;
    if (this.fillJob) return this.fillJob;
    this.fillJob = (async () => {
      const { store, tf } = this;
      let grew = false;
      while (this.rows.length > 0 && this.rows.length < this.keep) {
        const head = this.rows[0], firstSlot = store.slot(tf, head.t);
        if (firstSlot <= 0) break;
        const from = Math.max(0, firstSlot - (this.keep - this.rows.length)), count = firstSlot - from;
        if (count <= 0) break;
        if (firstSlot > store.count(tf)) {
          if (!refresh) break;
          try { await store.refresh(tf); } catch (e) { if (isRateLimit(e)) onRateLimit?.(); }
        }
        if (firstSlot > store.count(tf)) break; // ngoại tuyến còn khoảng hổng giữa kho và nến trực tiếp: không nối gãy
        const r = await store.range(tf, from, count);
        if (!r.n || !this.rows.length) break;
        const curHead = this.rows[0], curSlot = store.slot(tf, curHead.t), older = [];
        for (let k = 0; k < r.n; k++) {
          const t = store.timeOf(tf, r.i + k);
          if (t >= curHead.t) break;
          older.push({ t, closed: true, idle: r.idle[k], px: [...r.px.subarray(4 * k, 4 * k + 4)] });
        }
        if (!older.length || store.slot(tf, older.at(-1).t) + 1 !== curSlot) break;
        this.rows = [...older, ...this.rows].slice(-this.keep);
        grew = true;
      }
      return grew;
    })().finally(() => { this.fillJob = null; });
    return this.fillJob;
  }
}

// Nhịp hỏi sàn cho dãy nến đang mở: đều 2 giây, nghỉ khi ẩn tab, giãn khi mất mạng, tạm dừng khi bị giới hạn 418/429.
export class Live {
  constructor(onBeat) {
    Object.assign(this, { onBeat, focus: null, fails: 0, rest: 0, ok: null, timer: 0, busy: false, soon: false });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    addEventListener('online', () => this.wake());
  }
  get cooling() { return this.rest > Date.now(); }
  pauseForRateLimit() { this.rest = Date.now() + REST; }
  set(focus) {
    if (focus === this.focus) return;
    this.focus = focus ?? null;
    this.wake();
  }
  wake() { this.soon = true; clearTimeout(this.timer); if (!this.busy) this.#beat(); }

  async #beat() {
    const { focus } = this, rest = this.rest - Date.now();
    if (document.hidden || !focus) return; // nghỉ, wake() sẽ gọi dậy
    if (rest > 0) { this.timer = setTimeout(() => this.#beat(), rest); return; }
    this.busy = true; this.soon = false;
    let err = null;
    try { await focus.poll(); } catch (e) { err = e; }
    this.ok = !err;
    this.fails = err ? this.fails + 1 : 0;
    if (isRateLimit(err)) this.pauseForRateLimit(); // sàn bảo hỏi chậm lại
    (async () => this.onBeat())().catch(e => console.error(e)); // không chờ: phần vẽ có thể đang đợi tải một khối nến
    this.busy = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#beat(), this.soon ? 0 : Math.min(REST, BEAT * 2 ** this.fails));
  }
}

// Nguồn mẫu trực tiếp: những nến mới nhất trên sàn, cập nhật liên tục.
import { $, attr, numberBox, put } from './dom.js';
import { drawLive } from './draw.js';
import { TF_NAME, countdown, liveStatus, pct, pctClass, price, since } from './format.js';
import { AssetPicker, TimeframePicker } from './pickers.js';
import { LEAD } from '../core/context.js';
import { CTX_LEN, MIN_LEN, contextMeta } from '../core/score.js';

export class LiveSample {
  /** @type {string | null} */ #grown = null; // lần xin thêm nến cũ gần nhất: chỗ hổng không lấp được thì đừng xin mãi
  /** @type {() => void} */ #len; // hàm ghi lại ô số nến
  /** @type {boolean | null} */ ok = null; // lần hỏi sàn gần nhất được không, null: chưa hỏi lần nào
  /** @type {Record<string, StoreLike>} */ stores;
  /** @type {(asset: string, tf: string) => LiveFeedLike} */ feedOf;
  /** @type {(pick: { asset: string, tf: string, len: number }, moved: boolean) => void} */ onPick;
  /** @type {() => boolean} */ canRefresh;
  /** @type {() => void} */ onRateLimit;
  /** @type {string} */ asset;
  /** @type {string} */ tf;
  /** @type {number} */ len;
  /** @type {AssetPicker} */ assetPicker;
  /** @type {TimeframePicker} */ tfPicker;
  frameSig = '';

  /** pick: { asset, tf, len } của lần trước. onPick(lựa chọn, vừa sang dãy nến khác): mẫu vừa đổi.
   * canRefresh(): lúc này có được hỏi sàn thêm không; onRateLimit(): sàn vừa bảo hỏi chậm lại.
   * @param {Record<string, StoreLike>} stores @param {(asset: string, tf: string) => LiveFeedLike} feedOf
   * @param {{ asset?: unknown, tf?: unknown, len?: unknown }} pick @param {(pick: { asset: string, tf: string, len: number }, moved: boolean) => void} onPick
   * @param {{ canRefresh?: () => boolean, onRateLimit?: () => void }} [opts] */
  constructor(stores, feedOf, pick, onPick, { canRefresh = () => true, onRateLimit = () => {} } = {}) {
    const names = Object.keys(stores), { asset, tf, len } = pick;
    this.stores = stores;
    this.feedOf = feedOf;
    this.onPick = onPick;
    this.canRefresh = canRefresh;
    this.onRateLimit = onRateLimit;
    this.asset = typeof asset === 'string' && names.includes(asset) ? asset : (names[0] ?? '');
    this.tf = typeof tf === 'string' && Object.hasOwn(TF_NAME, tf) ? tf : '5m';
    this.len = typeof len === 'number' && Number.isSafeInteger(len) && len >= MIN_LEN ? len : 40;
    this.assetPicker = new AssetPicker($('lv-asset-btn'), $('lv-asset-pop'), $('lv-assets'), names, v => this.#set({ asset: v }));
    this.tfPicker = new TimeframePicker($('lv-tf-btn'), $('lv-tf-pop'), $('lv-tf-grid'), v => this.#set({ tf: v }));
    this.#len = numberBox(/** @type {HTMLInputElement} */ ($('lv-len')), { min: MIN_LEN, now: () => this.len, set: v => this.#set({ len: v }) });
    const parent = $('lv-chart').parentElement;
    if (parent) new ResizeObserver(() => this.paint()).observe(parent);
    this.#controls();
  }
  get feed() { return this.feedOf(this.asset, this.tf); }
  get n() { return Math.min(this.len, this.feed.rows.length); }
  get name() { return `${this.asset} ${TF_NAME[this.tf] ?? this.tf}`; }
  get last() { return this.feed.rows.at(-1); }
  get key() { return this.last ? `${this.asset}/${this.tf}/${this.n}/${this.last.t}` : undefined; } // đổi khi mẫu đổi, kể cả khi vừa có nến mới
  get empty() { return !this.feed.rows.length && !this.feed.form; }
  get ready() { return !!this.key || this.ok === false; } // chưa có nến nào vì không gọi được sàn thì vẫn cho bấm Tìm, để người dùng tự thử lại
  get summary() { return `${this.n || this.len} nến`; }
  sample() { return this.feed.rows.slice(-this.n).flatMap(r => r.px); }

  // Có nến để làm mẫu chưa; chưa thì lấy tạm từ kho. -> false nếu người dùng đã sang dãy khác trong lúc chờ
  async load() {
    const { feed } = this;
    if (this.key) return true;
    await feed.stored();
    if (this.feed !== feed) return false;
    this.show();
    return true;
  }
  /** before: chỉ so với quá khứ, bỏ những đoạn trùng thời gian với chính mẫu. around: đủ nến để đọc tín hiệu bối cảnh, xem search().
   * @returns {SampleTaken | null} */
  take() {
    const { feed: { rows }, n, key, tf } = this, at = rows.length - n;
    const atRow = rows[at], store = this.stores[this.asset], back = rows.slice(-(LEAD + 1)), firstBack = back[0];
    if (!key || !atRow || !store || !firstBack) return null;
    const px = this.sample(), meta = contextMeta(px, rows.slice(Math.max(0, at - CTX_LEN), at).flatMap(r => r.px), true);
    return { px, meta, before: atRow.t, key, realPrice: true, around: { store, tf, first: store.slot(tf, firstBack.t), px: back.flatMap(r => r.px) } };
  }

  /** @param {Partial<{ asset: string, tf: string, len: number }>} pick */
  #set(pick) {
    const was = this.feed;
    if (pick.asset !== undefined) this.asset = pick.asset;
    if (pick.tf !== undefined) this.tf = pick.tf;
    if (pick.len !== undefined && Number.isSafeInteger(pick.len) && pick.len >= MIN_LEN) this.len = pick.len;
    this.#controls(); this.show(); this.#grow(true);
    this.#tell(this.feed !== was);
  }
  /** @param {boolean} moved */
  #tell(moved) { const { asset, tf, len } = this; this.onPick({ asset, tf, len }, moved); }
  /** Mẫu dài hơn số nến đang có thì lấy thêm nến cũ từ kho. @param {boolean} [force] */
  #grow(force = false) {
    const { feed, len: want } = this, head = feed.rows[0];
    if (want <= feed.rows.length || !head) return;
    const refresh = this.canRefresh(), key = `${this.asset}/${this.tf}/${want}/${head.t}/${refresh}`;
    if (!force && key === this.#grown) return;
    this.#grown = key;
    feed.ensure(want, { refresh, onRateLimit: this.onRateLimit }).then(grew => { if (grew && this.feed === feed) { this.show(); this.#tell(false); } }).catch(() => {}); // lấy không được thì so bằng số nến đang có
  }
  #controls() { this.assetPicker.set(this.asset); this.tfPicker.set(this.tf); this.#len(); }

  show() { this.paint(true); }
  /** @param {boolean} [force] */
  paint(force = false) {
    const { feed, n, stores, asset, tf } = this, { rows, form } = feed, canvas = /** @type {HTMLCanvasElement} */ ($('lv-chart'));
    this.tick();
    if (rows.length && this.len > rows.length) this.#grow();
    if (!canvas.clientWidth) return;
    const store = stores[asset];
    if (!store) return;
    const digits = store.digits, cur = (form ?? rows.at(-1))?.px, more = Math.min(80, Math.max(8, Math.round(n * 0.3)));
    const shown = cur ? price(cur[3], digits) : '';
    put($('lv-num'), shown || (feed.storedErr ? 'Chưa có dữ liệu' : 'Đang tải…'));
    put($('lv-unit'), shown ? ' USDT' : '');
    const sig = `${canvas.clientWidth}x${canvas.clientHeight}|${asset}|${tf}|${n}|${rows.at(-1)?.t ?? ''}|${form ? form.px.join(',') : ''}`;
    if (!force && sig === this.frameSig) return;
    this.frameSig = sig;
    drawLive(canvas, rows.slice(-n - more, -n || undefined).flatMap(r => r.px), this.sample(), form?.px);
    attr(canvas, 'aria-label', `Biểu đồ ${this.name}, ${n} nến gần nhất`);
  }

  // Dòng nhỏ dưới giá, gọi mỗi giây: nến đang chạy đổi bao nhiêu và bao lâu nữa thì đóng. Giá đã cũ thì thay bằng lời nói rõ là giá của lúc nào.
  tick() {
    const { dated, stale, left, latest } = this.feed, cur = latest?.px, move = cur && cur[0] > 0 && dated === null ? (cur[3] / cur[0] - 1) * 100 : NaN, up = pctClass(move);
    const el = $('lv-left'), wait = left == null ? '' : countdown(left / 1000), old = dated !== null ? `${stale ? 'sàn nghỉ từ' : 'giá lúc'} ${since(dated)}` : '';
    put($('lv-move'), pct(move)); if ($('lv-move').className !== up) $('lv-move').className = up;
    put(el, old || wait); attr(el, 'data-old', !!old);
    attr(el, 'title', old ? 'Chưa có giá mới hơn' : 'Thời gian còn lại tới lúc đóng nến');
    if (wait && !old) attr(el, 'aria-label', `Đóng nến sau ${wait}`); else el.removeAttribute('aria-label');
  }
  /** Chấm tình trạng cạnh giá. ok: nhịp hỏi sàn vừa rồi được không. @param {boolean | null} ok */
  state(ok) {
    const { feed } = this, [state, text] = liveStatus(ok, feed.live, feed.stale, this.empty && !!feed.storedErr), dot = $('lv-state');
    this.ok = ok;
    attr(dot, 'data-state', state); attr(dot, 'title', text); if (dot.firstElementChild) put(dot.firstElementChild, text);
  }
}

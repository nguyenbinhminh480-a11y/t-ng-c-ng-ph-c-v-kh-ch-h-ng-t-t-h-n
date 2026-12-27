// Nguồn mẫu trực tiếp: các nến mới nhất trên sàn, cập nhật liên tục và nạp ngược từ kho khi thiếu độ dài.
import { $, attr, hide, numberBox, put } from './dom.js';
import { FOOT, drawLive } from './draw.js';
import { TF_NAME, countdown, liveStatus, pct, pctClass, price, since } from './format.js';
import { AssetPicker, TimeframePicker } from './pickers.js';
import { steer } from './steer.js';
import { View } from './view.js';
import { OHLC } from '../core/candles.js';
import { LEAD } from '../core/context.js';
import { CTX_LEN, MIN_LEN, contextMeta } from '../core/score.js';

const { OPEN, CLOSE } = OHLC;
const MAX_HELD = 20000; // vuốt về quá khứ thì giữ nhiều nhất bấy nhiêu nến
const GROW_BY = 1500; // mỗi lần lấy thêm chừng này

export class LiveSample {
  /** @type {Set<string>} */ #asked = new Set(); // những lần đã xin thêm nến cũ: chỗ hổng không lấp được thì đừng xin mãi
  /** @type {() => void} */ #len;
  view = new View(); // đang xem chỗ nào của dãy nến
  /** @type {boolean | null} */ ok = null;
  /** @type {Record<string, StoreLike>} */ stores;
  /** @type {(asset: string, tf: string) => LiveFeedLike} */ feedOf;
  /** @type {(pick: LivePick, moved: boolean) => void} */ onPick;
  /** @type {() => boolean} */ canRefresh;
  /** @type {() => void} */ onRateLimit;
  /** @type {string} */ asset;
  /** @type {string} */ tf;
  /** @type {number} */ len;
  /** @type {AssetPicker} */ assetPicker;
  /** @type {TimeframePicker} */ tfPicker;
  frameSig = '';

  /** @param {Record<string, StoreLike>} stores @param {(asset: string, tf: string) => LiveFeedLike} feedOf
   * @param {LivePickInput} pick @param {(pick: LivePick, moved: boolean) => void} onPick @param {LiveSampleAsk} [opts] */
  constructor(stores, feedOf, pick, onPick, { canRefresh = () => true, onRateLimit = () => {} } = {}) {
    const names = Object.keys(stores);
    const { asset, tf, len } = pick;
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
    steer($('lv-chart'), this.view, { foot: FOOT, paint: () => this.draw(), ends: true });
    $('lv-now').onclick = () => {
      this.view.home();
      this.draw();
      $('lv-chart').focus({ preventScroll: true });
    };
    this.#controls();
  }

  get feed() { return this.feedOf(this.asset, this.tf); }
  get n() { return Math.min(this.len, this.feed.rows.length); }
  get name() { return `${this.asset} ${TF_NAME[this.tf] ?? this.tf}`; }
  get last() { return this.feed.rows.at(-1); }
  get key() { return this.last ? `${this.asset}/${this.tf}/${this.n}/${this.last.t}` : undefined; }
  get empty() { return !this.feed.rows.length && !this.feed.form; }
  get ready() { return !!this.key || this.ok === false; }
  get summary() { return `${this.n || this.len} nến`; }
  sample() { return this.feed.rows.slice(-this.n).flatMap(r => r.px); }

  async load() {
    const { feed } = this;
    if (this.key) return true;
    await feed.stored();
    if (this.feed !== feed) return false;
    this.show();
    return true;
  }

  /** @returns {SampleTaken | null} */
  take() {
    const { feed: { rows }, n, key, tf } = this;
    const at = rows.length - n;
    const atRow = rows[at];
    const store = this.stores[this.asset];
    const back = rows.slice(-(LEAD + 1));
    const firstBack = back[0];
    if (!key || !atRow || !store || !firstBack) return null;
    const px = this.sample();
    const beforePx = rows.slice(Math.max(0, at - CTX_LEN), at).flatMap(r => r.px);
    return {
      px,
      meta: contextMeta(px, beforePx, true),
      before: atRow.t,
      key,
      realPrice: true,
      around: { store, tf, first: store.slot(tf, firstBack.t), px: back.flatMap(r => r.px) },
    };
  }

  /** @param {Partial<LivePick>} pick */
  #set(pick) {
    const was = this.feed;
    if (pick.asset !== undefined) this.asset = pick.asset;
    if (pick.tf !== undefined) this.tf = pick.tf;
    if (pick.len !== undefined && Number.isSafeInteger(pick.len) && pick.len >= MIN_LEN) this.len = pick.len;
    this.view.reset();
    this.#asked.clear();
    this.#controls();
    this.show();
    this.#grow();
    this.#tell(this.feed !== was);
  }

  /** @param {boolean} moved */
  #tell(moved) {
    const { asset, tf, len } = this;
    this.onPick({ asset, tf, len }, moved);
  }

  /** Mẫu dài hơn số nến đang có, hay người xem vuốt về gần hết, thì lấy thêm nến cũ từ kho; lấy không được thì so bằng số nến đang có.
   * @param {number} [want] */
  #grow(want = this.len) {
    const { feed, n } = this;
    const head = feed.rows[0];
    if (want <= feed.rows.length || !head) return;
    const refresh = this.canRefresh();
    const key = `${this.asset}/${this.tf}/${want}/${head.t}/${refresh}`;
    if (this.#asked.has(key)) return;
    this.#asked.add(key);
    void (async () => {
      try {
        const grew = await feed.ensure(want, { refresh, onRateLimit: this.onRateLimit });
        if (this.feed !== feed) return;
        this.show();
        if (grew && this.n !== n) this.#tell(false);
      } catch { /* giữ nến đang có khi kho tạm lỗi */ }
    })();
  }

  #controls() {
    this.assetPicker.set(this.asset);
    this.tfPicker.set(this.tf);
    this.#len();
  }

  show() { this.paint(true); }

  /** @param {boolean} [force] */
  paint(force = false) {
    const { feed, n, stores, asset, tf } = this;
    const { rows, form } = feed;
    const canvas = /** @type {HTMLCanvasElement} */ ($('lv-chart'));
    this.tick();
    if (rows.length && this.len > rows.length) this.#grow();
    if (!canvas.clientWidth) return;
    const store = stores[asset];
    if (!store) return;
    const cur = (form ?? rows.at(-1))?.px;
    const shown = cur ? price(cur[CLOSE], store.digits) : '';
    put($('lv-num'), shown || (feed.storedErr ? 'Chưa có dữ liệu' : 'Đang tải…'));
    put($('lv-unit'), shown ? ' USDT' : '');
    const sig = `${canvas.clientWidth}x${canvas.clientHeight}|${asset}|${tf}|${n}|${rows.at(-1)?.t ?? ''}|${form ? form.px.join(',') : ''}`;
    if (!force && sig === this.frameSig) return;
    this.frameSig = sig;
    this.draw();
    attr(canvas, 'aria-label', `Biểu đồ ${this.name}, ${n} nến gần nhất. Mũi tên trái, phải để xem nến cũ hơn, mới hơn; phím cộng, trừ để phóng; End để về nến mới nhất.`);
  }

  /** Vẽ phần nến đang thấy qua khung nhìn. Ô của từng nến tính theo vị trí thật trong lịch sử, nên có nến mới hay lấy thêm nến cũ thì chỗ đang xem vẫn đứng yên. */
  draw() {
    const { feed, n, asset, tf, view } = this;
    const { rows, form } = feed;
    const store = this.stores[asset];
    const head = rows[0];
    if (!store) return;
    drawLive(/** @type {HTMLCanvasElement} */ ($('lv-chart')), {
      rows,
      form: form?.px,
      n,
      digits: store.digits,
      more: Math.min(80, Math.max(8, Math.round(n * 0.3))),
      first: head ? store.slot(tf, head.t) : 0,
    }, view);
    hide($('lv-now'), !view.moved);
    if (view.moved && view.left - view.from < 2 * view.vis) this.#grow(Math.max(this.len, Math.min(MAX_HELD, rows.length + GROW_BY)));
  }

  tick() {
    const { dated, stale, left, latest } = this.feed;
    const cur = latest?.px;
    const move = cur && cur[OPEN] > 0 && dated === null ? (cur[CLOSE] / cur[OPEN] - 1) * 100 : Number.NaN;
    const up = pctClass(move);
    const el = $('lv-left');
    const wait = left === null ? '' : countdown(left / 1000);
    const old = dated !== null ? `${stale ? 'sàn nghỉ từ' : 'giá lúc'} ${since(dated)}` : '';
    put($('lv-move'), pct(move));
    if ($('lv-move').className !== up) $('lv-move').className = up;
    put(el, old || wait);
    attr(el, 'data-old', !!old);
    attr(el, 'title', old ? 'Chưa có giá mới hơn' : 'Thời gian còn lại tới lúc đóng nến');
    if (wait && !old) attr(el, 'aria-label', `Đóng nến sau ${wait}`);
    else el.removeAttribute('aria-label');
  }

  /** @param {boolean | null} ok */
  state(ok) {
    const { feed } = this;
    const [state, text] = liveStatus(ok, feed.live, feed.stale, this.empty && !!feed.storedErr);
    const dot = $('lv-state');
    this.ok = ok;
    attr(dot, 'data-state', state);
    attr(dot, 'title', text);
    if (dot.firstElementChild) put(dot.firstElementChild, text);
  }
}

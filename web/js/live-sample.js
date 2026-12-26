// Nguồn mẫu trực tiếp của mục đối chiếu: những nến mới nhất trên sàn, cập nhật liên tục.
import { drawLive } from './draw.js';
import { now } from './binance.js';
import { MIN_LEN, CTX_LEN, contextMeta } from './match.js';
import { TF_NAME, price, pct, pctClass, put, countdown, parseIntRange } from './format.js';
import { AssetPicker, TimeframePicker } from './popover.js';

const $ = id => document.getElementById(id);

export class LiveSample {
  constructor(stores, feedOf, pick, onPick, opts = {}) {
    const names = Object.keys(stores), { asset, tf, len } = pick;
    Object.assign(this, {
      stores, feedOf, onPick,
      canRefresh: opts.canRefresh ?? (() => true),
      onRateLimit: opts.onRateLimit ?? (() => {}),
      growKey: null,
      asset: names.includes(asset) ? asset : names[0],
      tf: Object.hasOwn(TF_NAME, tf) ? tf : '5m',
      len: Number.isSafeInteger(len) && len >= MIN_LEN ? len : 40,
    });
    this.assetPicker = new AssetPicker($('lv-asset-btn'), $('lv-asset-pop'), $('lv-assets'), names, v => this.#set({ asset: v }));
    this.tfPicker = new TimeframePicker($('lv-tf-btn'), $('lv-tf-pop'), $('lv-tf-grid'), v => this.#set({ tf: v }));
    const box = $('lv-len');
    box.oninput = () => {
      const s = box.value.trim();
      if (!/^\d+$/.test(s)) return;
      const v = Number(s);
      if (Number.isSafeInteger(v) && v >= MIN_LEN && v !== this.len) this.#set({ len: v });
    };
    const commit = () => {
      const v = parseIntRange(box.value, MIN_LEN) ?? this.len;
      box.value = String(v);
      if (v !== this.len) this.#set({ len: v });
    };
    box.onchange = box.onblur = commit;
    box.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } };
    new ResizeObserver(() => this.paint()).observe($('lv-chart').parentElement);
    this.#controls();
  }
  get feed() { return this.feedOf(this.asset, this.tf); }
  get n() { return Math.min(this.len, this.feed.rows.length); }
  get name() { return `${this.asset} ${TF_NAME[this.tf]}`; }
  get last() { return this.feed.rows.at(-1); }
  get key() { return this.last && `${this.asset}/${this.tf}/${this.n}/${this.last.t}`; }
  get summary() { return `${this.n || this.len} nến`; }
  sample() { return this.feed.rows.slice(-this.n).flatMap(r => r.px); }
  meta() {
    const rows = this.feed.rows, n = this.n;
    if (!n) return null;
    const before = rows.slice(Math.max(0, rows.length - n - CTX_LEN), rows.length - n).flatMap(r => r.px);
    return contextMeta(this.sample(), before, true);
  }

  select(asset, tf) {
    const next = {};
    if (Object.hasOwn(this.stores, asset)) next.asset = asset;
    if (Object.hasOwn(TF_NAME, tf)) next.tf = tf;
    if (Object.keys(next).length) this.#set(next);
  }
  #set(pick) {
    const was = this.feed;
    Object.assign(this, pick);
    this.#controls(); this.show(); this.#grow(true);
    this.onPick({ asset: this.asset, tf: this.tf, len: this.len }, this.feed !== was);
  }
  #grow(force = false) {
    const feed = this.feed, want = this.len;
    if (want <= feed.rows.length || !feed.rows.length) return;
    const refresh = this.canRefresh();
    const key = `${this.asset}/${this.tf}/${want}/${feed.rows[0].t}/${refresh}`;
    if (!force && key === this.growKey) return;
    this.growKey = key;
    feed.ensure(want, { refresh, onRateLimit: this.onRateLimit }).then(grew => {
      if (grew && this.feed === feed) {
        this.show();
        this.onPick({ asset: this.asset, tf: this.tf, len: this.len }, false);
      }
    }).catch(() => {});
  }
  #controls() {
    this.assetPicker.set(this.asset);
    this.tfPicker.set(this.tf);
    const box = $('lv-len');
    box.min = String(MIN_LEN);
    box.removeAttribute('max');
    if (document.activeElement !== box) box.value = String(this.len);
  }

  show() { this.paint(true); }
  paint(force = false) {
    const { feed, n, stores, asset, tf } = this, { rows, form } = feed, canvas = $('lv-chart');
    this.tick();
    if (rows.length && this.len > rows.length) this.#grow();
    if (!canvas.clientWidth) return;
    const digits = stores[asset].digits, cur = (form ?? rows.at(-1))?.px, more = Math.min(80, Math.max(8, Math.round(n * 0.3)));
    const shown = cur ? price(cur[3], digits) : '';
    put($('lv-num'), shown || (feed.storedErr ? 'Chưa có dữ liệu' : 'Đang tải…'));
    put($('lv-unit'), shown ? ' USDT' : '');
    const move = cur && cur[0] > 0 ? (cur[3] / cur[0] - 1) * 100 : NaN;
    put($('lv-move'), pct(move));
    const mv = pctClass(move);
    if ($('lv-move').className !== mv) $('lv-move').className = mv;
    const sig = `${canvas.clientWidth}x${canvas.clientHeight}|${asset}|${tf}|${n}|${rows.at(-1)?.t ?? ''}|${form ? form.px.join(',') : ''}`;
    if (!force && sig === this.frameSig) return;
    this.frameSig = sig;
    drawLive(canvas, rows.slice(-n - more, -n || undefined).flatMap(r => r.px), this.sample(), form?.px);
    const label = `Biểu đồ ${this.name}, ${n} nến gần nhất`;
    if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label);
  }

  // Đếm ngược tới giờ đóng nến, gọi mỗi giây.
  tick() {
    const { form } = this.feed, store = this.stores[this.asset], el = $('lv-left');
    if (!form) { put(el, ''); el.removeAttribute('aria-label'); return; }
    const txt = countdown((store.timeOf(this.tf, store.slot(this.tf, form.t) + 1) - now()) / 1000);
    put(el, txt);
    const label = `Đóng nến sau ${txt}`;
    if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
  }
}

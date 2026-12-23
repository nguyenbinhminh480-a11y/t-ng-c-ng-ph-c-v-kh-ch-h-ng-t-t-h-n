// Nguồn mẫu thứ hai của mục đối chiếu: những nến mới nhất trên sàn, cập nhật liên tục.
import { drawLive } from './draw.js';
import { now } from './binance.js';
import { MIN_LEN, MAX_LEN } from './match.js';
import { TF_NAME, price, pct, when, reveal } from './format.js';

const $ = id => document.getElementById(id), LENS = [20, 30, 40, 60, 100, 150];

export class LiveSample {
  // feedOf(đồng, khung) -> Feed; onPick(lựa chọn, có đổi dãy nến không) được gọi khi người dùng đổi đồng, khung hoặc số nến.
  // pick: lựa chọn lần trước đọc từ trình duyệt, phần nào không hợp lệ thì dùng mặc định.
  constructor(stores, feedOf, pick, onPick) {
    const names = Object.keys(stores), { asset, tf, len } = pick;
    Object.assign(this, { stores, feedOf, onPick, asset: names.includes(asset) ? asset : names[0], tf: Object.hasOwn(TF_NAME, tf) ? tf : '5m', len: Number.isInteger(len) && len >= MIN_LEN && len <= MAX_LEN ? len : 40 });
    $('lv-assets').innerHTML = Object.keys(stores).map(a => `<button data-asset="${a}">${a}</button>`).join('');
    $('lv-tfs').innerHTML = Object.entries(TF_NAME).map(([k, v]) => `<button data-tf="${k}" aria-label="${v}">${k}</button>`).join('');
    $('lv-assets').onclick = e => { const a = e.target.dataset.asset; if (a) this.#set({ asset: a }); };
    $('lv-tfs').onclick = e => { const { tf } = e.target.dataset; if (tf) this.#set({ tf }); };
    $('lv-len').oninput = () => this.#set({ len: +$('lv-len').value });
    $('lv-lens').onclick = e => { const n = +e.target.dataset.len; if (n) this.#set({ len: n }); };
    new ResizeObserver(() => this.paint()).observe($('lv-chart').parentElement);
    this.#controls();
  }
  get feed() { return this.feedOf(this.asset, this.tf); }
  get n() { return Math.min(this.len, this.feed.rows.length); }
  get name() { return `${this.asset} ${TF_NAME[this.tf]}`; }
  get last() { return this.feed.rows.at(-1); }
  // Đổi khi có nến mới đóng hoặc người dùng chọn khác: khi đó kết quả cũ không còn là của mẫu này.
  get key() { return this.last && `${this.asset}/${this.tf}/${this.n}/${this.last.t}`; }
  sample() { return this.feed.rows.slice(-this.n).flatMap(r => r.px); }

  #set(pick) {
    const was = this.feed;
    Object.assign(this, pick);
    this.#controls(); this.show();
    this.onPick({ asset: this.asset, tf: this.tf, len: this.len }, this.feed !== was);
  }
  #controls() {
    for (const b of $('lv-assets').children) b.setAttribute('aria-pressed', b.dataset.asset === this.asset);
    for (const b of $('lv-tfs').children) b.setAttribute('aria-pressed', b.dataset.tf === this.tf);
    const most = this.feed.rows.length || MAX_LEN;
    $('lv-len').min = MIN_LEN; $('lv-len').max = Math.min(MAX_LEN, most); $('lv-len').value = this.len;
    $('lv-lens').innerHTML = LENS.filter(n => n <= most).map(n => `<button data-len="${n}" aria-pressed="${n === this.len}">${n}</button>`).join('');
  }

  show() { this.paint(); reveal($('lv-tfs')); } // gọi khi khung nhìn vừa hiện ra hoặc vừa đổi lựa chọn
  paint() {
    const { feed, n, stores, asset, tf } = this, { rows, form } = feed, canvas = $('lv-chart');
    this.tick();
    if (!canvas.clientWidth) return;
    if (rows.length && +$('lv-len').max !== Math.min(MAX_LEN, rows.length)) this.#controls();
    const digits = stores[asset].digits, cur = (form ?? rows.at(-1))?.px, more = Math.max(8, Math.round(n * 0.3));
    $('lv-price').textContent = cur ? `${price(cur[3], digits)} USDT` : 'Đang lấy nến…';
    $('lv-move').textContent = cur ? pct((cur[3] / cur[0] - 1) * 100) : '';
    $('lv-move').className = !cur || cur[3] === cur[0] ? '' : cur[3] > cur[0] ? 'up' : 'down';
    $('lv-len-text').textContent = n ? `${n} nến đã đóng gần nhất, từ ${when(tf, rows.at(-n).t)}` : 'những nến đã đóng gần nhất';
    drawLive(canvas, rows.slice(-n - more, -n || undefined).flatMap(r => r.px), this.sample(), form?.px);
    canvas.setAttribute('aria-label', `Biểu đồ ${this.name}, ${n} nến gần nhất`);
  }

  // Đếm ngược tới giờ đóng nến, gọi mỗi giây.
  tick() {
    const { form } = this.feed, store = this.stores[this.asset];
    if (!form) { $('lv-left').textContent = ''; return; }
    const s = Math.max(0, Math.round((store.timeOf(this.tf, store.slot(this.tf, form.t) + 1) - now()) / 1000)), two = v => String(v).padStart(2, '0');
    $('lv-left').textContent = `đóng nến sau ${s >= 86400 ? `${Math.floor(s / 86400)} ngày ` : ''}${s >= 3600 ? `${two(Math.floor(s / 3600) % 24)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  }
}

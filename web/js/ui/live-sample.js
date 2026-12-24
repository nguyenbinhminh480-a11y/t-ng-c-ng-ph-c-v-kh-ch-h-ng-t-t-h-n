// Nguồn mẫu thứ hai: những nến mới nhất trên sàn, cập nhật liên tục.
import { drawLive } from './draw.js';
import { $, put, reveal, chips } from './dom.js';
import { panel } from './notice.js';
import { MIN_LEN, MAX_LEN } from '../core/match.js';
import { TF_NAME, TF_CHIPS, price, pct, when, clock, day } from './format.js';

const LENS = [20, 30, 40, 60, 100, 150];

export class LiveSample {
  // feedOf(đồng, khung) -> Feed; onPick(lựa chọn, có đổi dãy nến không) được gọi khi người dùng đổi đồng, khung hoặc số nến.
  // pick: lựa chọn lần trước đọc từ trình duyệt, phần nào không hợp lệ thì dùng mặc định.
  constructor(stores, feedOf, pick, onPick) {
    const names = Object.keys(stores), { asset, tf, len } = pick;
    Object.assign(this, { stores, feedOf, onPick, asset: names.includes(asset) ? asset : names[0], tf: Object.hasOwn(TF_NAME, tf) ? tf : '5m', len: Number.isInteger(len) && len >= MIN_LEN && len <= MAX_LEN ? len : 40 });
    $('lv-assets').onclick = e => { const a = e.target.dataset.asset; if (a) this.#set({ asset: a }); };
    $('lv-tfs').onclick = e => { const t = e.target.dataset.tf; if (t) this.#set({ tf: t }); };
    $('lv-len').oninput = () => this.#set({ len: +$('lv-len').value });
    $('lv-lens').onclick = e => { const n = +e.target.dataset.len; if (n) this.#set({ len: n }); };
    new ResizeObserver(() => this.paint()).observe($('lv-chart').parentElement);
    this.#controls();
  }
  open = true;
  hint = 'Chọn đồng, khung và số nến rồi bấm “Tìm đoạn giống”.';
  get ready() { return !!this.key; }
  get title() { return `${this.asset} ${TF_NAME[this.tf]} đến ${when(this.tf, this.last.t)}`; }
  get feed() { return this.feedOf(this.asset, this.tf); }
  get n() { return Math.min(this.len, this.feed.rows.length); }
  get last() { return this.feed.rows.at(-1); }
  // Đổi khi có nến mới đóng hoặc người dùng chọn khác: khi đó kết quả cũ không còn là của mẫu này.
  get key() { return this.last && `${this.asset}/${this.tf}/${this.n}/${this.last.t}`; }
  get px() { return this.feed.rows.slice(-this.n).flatMap(r => r.px); }
  // before: mẫu chỉ được so với quá khứ, nên bỏ những đoạn trùng thời gian với chính nó.
  sample() {
    const { key, n, tf, last, feed } = this;
    return key ? { px: this.px, key, before: feed.rows.at(-n).t, text: `Mẫu: ${n} nến ${this.asset} ${TF_NAME[tf]}, đến nến ${when(tf, last.t)}.` } : null;
  }

  #set(pick) {
    const was = this.feed;
    Object.assign(this, pick);
    this.#controls(); this.draw();
    this.onPick({ asset: this.asset, tf: this.tf, len: this.len }, this.feed !== was);
  }
  #controls() {
    chips($('lv-assets'), 'asset', Object.keys(this.stores).map(a => [a, a]), a => a === this.asset);
    chips($('lv-tfs'), 'tf', TF_CHIPS, t => t === this.tf);
    const most = this.feed.rows.length || MAX_LEN;
    $('lv-len').min = MIN_LEN; $('lv-len').max = Math.min(MAX_LEN, most); $('lv-len').value = this.len;
    chips($('lv-lens'), 'len', LENS.filter(n => n <= most).map(n => [n, n]), n => +n === this.len);
  }

  draw() { this.paint(); reveal($('lv-tfs')); } // gọi khi khung nhìn vừa hiện ra hoặc vừa đổi lựa chọn
  paint() { panel('by-live', () => this.#paint()); }
  #paint() {
    const { feed, n, stores, asset, tf } = this, { rows, form } = feed, canvas = $('lv-chart');
    this.tick();
    if (!canvas.clientWidth) return;
    if (rows.length && +$('lv-len').max !== Math.min(MAX_LEN, rows.length)) this.#controls();
    const digits = stores[asset].digits, cur = (form ?? rows.at(-1))?.px, more = Math.max(8, Math.round(n * 0.3));
    $('lv-price').textContent = cur ? `${price(cur[3], digits)} USDT` : 'Đang lấy nến…';
    $('lv-move').textContent = cur ? pct((cur[3] / cur[0] - 1) * 100) : '';
    $('lv-move').className = !cur || cur[3] === cur[0] ? '' : cur[3] > cur[0] ? 'up' : 'down';
    $('lv-len-text').textContent = n ? `${n} nến đã đóng gần nhất, từ ${when(tf, rows.at(-n).t)}` : 'những nến đã đóng gần nhất';
    drawLive(canvas, rows.slice(-n - more, -n || undefined).flatMap(r => r.px), this.px, form?.px);
    canvas.setAttribute('aria-label', `Biểu đồ ${asset} ${TF_NAME[tf]}, ${n} nến gần nhất`);
  }
  // ok, why: như Live trong service/live.js.
  state(ok, why) {
    const { silent, live } = this.feed;
    put($('lv-state'), ok && silent ? `Sàn chưa ra nến mới từ ${clock(silent)} ${day(silent)}, có thể đang bảo trì` : ok ? 'Trực tiếp'
      : why === 'slow' ? 'Sàn bảo hỏi chậm lại, một phút nữa thử tiếp' : why === 'odd' ? 'Sàn trả về nến không hợp lệ nên trang không dùng, đang hỏi lại'
      : live ? 'Mất kết nối, đang thử lại' : 'Không gọi được Binance, đang dùng nến mới nhất trong kho');
    $('lv-state').className = ok && !silent ? 'on' : '';
  }

  // Đếm ngược tới giờ đóng nến, gọi mỗi giây.
  tick() {
    const left = this.feed.left();
    if (left == null) { $('lv-left').textContent = ''; return; }
    const s = Math.max(0, Math.round(left / 1000)), two = v => String(v).padStart(2, '0');
    $('lv-left').textContent = `đóng nến sau ${s >= 86400 ? `${Math.floor(s / 86400)} ngày ` : ''}${s >= 3600 ? `${two(Math.floor(s / 3600) % 24)}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  }
}

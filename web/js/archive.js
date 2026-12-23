// Màn Kho nến: xem mọi nến của mọi khung, tải dần khi kéo.
import * as LWC from '../vendor/lightweight-charts-5.4.0.mjs';
import { ink } from './draw.js';
import { TF_NAME, when, usd, dec, int, mb, zone, day } from './format.js';

const $ = id => document.getElementById(id), STEP = 1500;

export class Archive {
  constructor(store, onError) {
    Object.assign(this, { store, onError, tf: '1d', from: 0, to: 0, data: [], span: null });
    const fmt = t => when(this.tf, t * 1000);
    this.chart = LWC.createChart($('chart'), {
      autoSize: true, localization: { locale: 'vi-VN', timeFormatter: fmt, priceFormatter: v => usd(v * 100) },
      timeScale: { timeVisible: true, rightOffset: 4, minBarSpacing: 1, tickMarkFormatter: (t, kind) => kind === 0 ? String(new Date(t * 1000).getUTCFullYear()) : kind < 3 ? fmt(t).slice(0, this.tf === '1M' ? 7 : 5) : fmt(t).slice(-5) },
      crosshair: { mode: 0 },
    });
    this.series = this.chart.addSeries(LWC.CandlestickSeries, { borderVisible: false });
    this.marks = LWC.createSeriesMarkers(this.series, []);
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => this.#more(r));
    this.chart.subscribeCrosshairMove(p => { if (p.logical != null) this.#show(this.from + Math.max(0, Math.min(this.data.length - 1, p.logical))); });
    this.theme();
    $('ar-tfs').innerHTML = Object.keys(TF_NAME).map(k => `<button data-tf="${k}" aria-label="${TF_NAME[k]}">${k}</button>`).join('');
    $('ar-tfs').onclick = e => {
      const tf = e.target.dataset.tf; if (!tf) return;
      const r = this.chart.timeScale().getVisibleLogicalRange(), mid = this.data.length && r ? store.timeOf(this.tf, this.from + Math.round(Math.min(r.to, this.data.length - 1))) : Infinity;
      this.go(tf, mid);
    };
    $('ar-go').onsubmit = e => { e.preventDefault(); const t = $('ar-date').valueAsNumber; if (t) this.go(this.tf, t, 'middle'); };
    $('ar-last').onclick = () => this.go(this.tf, Infinity);
    $('ar-date').max = new Date().toISOString().slice(0, 10);
  }

  theme() {
    const [panel, text, line, up, down, grid] = ink(['--panel', '--ink', '--line', '--up', '--down', '--veil']);
    this.chart.applyOptions({ layout: { background: { color: panel }, textColor: text, fontFamily: 'Inter, sans-serif', fontSize: 13 }, grid: { vertLines: { visible: false }, horzLines: { color: grid } }, rightPriceScale: { borderColor: line } });
    this.chart.applyOptions({ timeScale: { borderColor: line } });
    this.series.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down });
    this.colors = { text };
  }

  // Tới thời điểm ms của khung tf. span = [i, n] để đánh dấu một đoạn.
  async go(tf, ms, place = 'end', span = null) {
    const job = this.job = {}, { store } = this;
    this.tf = tf; this.span = span;
    for (const b of $('ar-tfs').children) b.setAttribute('aria-pressed', b.dataset.tf === tf);
    try {
      let fresh = true;
      await Promise.race([store.refresh(tf), new Promise((_, no) => setTimeout(no, 6000))]).catch(() => { fresh = false; });
      if (job !== this.job) return;
      const at = ms === Infinity ? store.count(tf) - 1 : store.indexOf(tf, ms);
      const from = Math.max(0, at - STEP), to = Math.min(store.count(tf), at + STEP);
      const r = await store.range(tf, from, to - from);
      if (job !== this.job) return;
      this.from = from; this.to = to; this.data = this.#rows(r);
      this.busy = true;
      this.series.setData(this.data);
      this.#mark();
      const wide = span ? span[1] * 1.6 : Math.max(40, Math.min(160, $('chart').clientWidth / 9)), k = at - from;
      const right = span ? k + span[1] * 1.9 : place === 'middle' ? k + wide / 2 : k + 4;
      this.chart.timeScale().setVisibleLogicalRange({ from: span ? k - span[1] * 0.4 : right - wide, to: right });
      this.busy = false;
      this.#show(at);
      const m = store.tf[tf];
      $('ar-info').textContent = `Khung ${TF_NAME[tf]}: ${int(store.count(tf))} nến, từ ${when(tf, store.timeOf(tf, 0))} đến ${when(tf, store.timeOf(tf, store.count(tf) - 1))}, dữ liệu nén ${mb(store.bytes(tf))}. `
        + `Trước ${day(store.timeOf(tf, m.binanceFrom))} là nến Bitstamp BTC/USD, từ đó về sau là nến Binance BTC/USDT. Giờ hiển thị theo máy bạn (${zone()}); nến từ 1 ngày trở lên theo ngày UTC.`
        + (fresh ? '' : ' Hiện không gọi được Binance để lấy nến mới hơn.');
    } catch (e) { this.onError(e); }
  }

  #rows({ i, n, px }) {
    const out = new Array(n);
    for (let k = 0; k < n; k++) out[k] = { time: this.store.timeOf(this.tf, i + k) / 1000, open: px[4 * k] / 100, high: px[4 * k + 1] / 100, low: px[4 * k + 2] / 100, close: px[4 * k + 3] / 100 };
    return out;
  }

  #mark() {
    if (!this.span) return this.marks.setMarkers([]);
    const [i, n] = this.span, color = this.colors.text, t = k => this.store.timeOf(this.tf, k) / 1000;
    this.marks.setMarkers([[i, 'Đầu đoạn giống'], [i + n - 1, 'Cuối đoạn giống']].filter(([k]) => k >= this.from && k < this.to)
      .map(([k, text]) => ({ time: t(k), position: 'aboveBar', shape: 'arrowDown', color, text })));
  }

  async #more(r) {
    if (!r || this.busy || !this.data.length) return;
    const left = r.from < 100 && this.from > 0, right = r.to > this.data.length - 100 && this.to < this.store.count(this.tf);
    if (!left && !right) return;
    this.busy = true;
    const { tf, job } = this;
    try {
      const a = left ? Math.max(0, this.from - STEP) : this.to, b = left ? this.from : Math.min(this.store.count(tf), this.to + STEP);
      const rows = this.#rows(await this.store.range(tf, a, b - a));
      if (tf !== this.tf || job !== this.job) return;
      const v = this.chart.timeScale().getVisibleLogicalRange();
      this.data = left ? [...rows, ...this.data] : [...this.data, ...rows];
      if (left) this.from = a; else this.to = b;
      this.series.setData(this.data);
      this.#mark();
      if (left) this.chart.timeScale().setVisibleLogicalRange({ from: v.from + rows.length, to: v.to + rows.length });
    } catch (e) { this.onError(e); } finally { this.busy = false; }
  }

  async #show(i) {
    if (this.shown === `${this.tf}/${i}`) return;
    this.shown = `${this.tf}/${i}`;
    const { tf, store } = this, r = await store.range(tf, i, 1).catch(() => null);
    if (!r || this.shown !== `${tf}/${i}`) return;
    const [o, h, l, c] = r.px, all = h - l, part = v => all ? `${dec(v / all * 100)}%` : '0%';
    const kind = r.idle[0] ? 'Không có giao dịch' : c > o ? 'Nến tăng' : c < o ? 'Nến giảm' : 'Đóng bằng mở';
    const cells = [['Mở', usd(o)], ['Cao', usd(h)], ['Thấp', usd(l)], ['Đóng', usd(c)], ['Thân', part(Math.abs(c - o))], ['Râu trên', part(h - Math.max(o, c))], ['Râu dưới', part(Math.min(o, c) - l)], ['Biên độ', `${dec(all / o * 100)}%`]];
    $('candle').innerHTML = `<h2>${when(tf, store.timeOf(tf, i))}<small><span class="${c > o ? 'up' : c < o ? 'down' : ''}">${kind}</span> · khung ${TF_NAME[tf]} · ${store.source(tf, i)}</small></h2>`
      + `<dl>${cells.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }
}

// Màn Kho nến: xem mọi nến của mọi đồng, mọi khung. Tải dần khi kéo, nến cuối chạy theo sàn.
import * as LWC from '../vendor/lightweight-charts-5.4.0.mjs';
import { ink } from './draw.js';
import { TF_NAME, when, price, dec, int, mb, zone, day, reveal } from './format.js';

const $ = id => document.getElementById(id), STEP = 1500;

export class Archive {
  constructor(stores, onError, onFine) {
    Object.assign(this, { stores, onError, onFine, asset: Object.keys(stores)[0], tf: '1d', from: 0, to: 0, at: 0, data: [], span: null, job: null, ready: null, busy: false });
    const fmt = t => when(this.tf, t * 1000);
    this.chart = LWC.createChart($('chart'), {
      autoSize: true, localization: { locale: 'vi-VN', timeFormatter: fmt },
      timeScale: { timeVisible: true, rightOffset: 4, minBarSpacing: 1, tickMarkFormatter: (t, kind) => kind === 0 ? String(new Date(t * 1000).getUTCFullYear()) : kind < 3 ? fmt(t).slice(0, this.tf === '1M' ? 7 : 5) : fmt(t).slice(-5) },
      crosshair: { mode: 0 },
    });
    this.series = this.chart.addSeries(LWC.CandlestickSeries, { borderVisible: false });
    this.marks = LWC.createSeriesMarkers(this.series, []);
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => this.#more(r));
    this.chart.subscribeCrosshairMove(p => { if (p.logical != null) this.#show(this.from + Math.max(0, Math.min(this.data.length - 1, p.logical))); });
    this.theme();
    $('ar-assets').innerHTML = Object.keys(stores).map(a => `<button data-asset="${a}">${a}</button>`).join('');
    $('ar-tfs').innerHTML = Object.keys(TF_NAME).map(k => `<button data-tf="${k}" aria-label="${TF_NAME[k]}">${k}</button>`).join('');
    $('ar-assets').onclick = e => { const { asset } = e.target.dataset; if (asset) this.go({ asset, ms: this.#edge() }); };
    $('ar-tfs').onclick = e => { const { tf } = e.target.dataset; if (tf) this.go({ tf, ms: this.#edge() }); };
    $('ar-go').onsubmit = e => { e.preventDefault(); const ms = $('ar-date').valueAsNumber; if (ms) this.go({ ms, place: 'middle' }); };
    $('ar-last').onclick = () => this.go({});
    $('ar-date').max = new Date().toISOString().slice(0, 10);
  }
  get store() { return this.stores[this.asset]; }

  // Thời điểm ở mép phải biểu đồ, để đổi đồng hay đổi khung vẫn ở đúng chỗ đang xem.
  #edge() {
    const r = this.chart.timeScale().getVisibleLogicalRange(), k = r && Math.round(r.to);
    return !this.data.length || !r || this.from + k >= this.store.size(this.tf) - 1 ? Infinity : this.store.timeOf(this.tf, this.from + Math.max(0, k));
  }

  theme() {
    const [panel, text, line, up, down, grid] = ink(['--panel', '--ink', '--line', '--up', '--down', '--veil']);
    this.chart.applyOptions({ layout: { background: { color: panel }, textColor: text, fontFamily: 'Inter, sans-serif', fontSize: 13 }, grid: { vertLines: { visible: false }, horzLines: { color: grid } }, rightPriceScale: { borderColor: line } });
    this.chart.applyOptions({ timeScale: { borderColor: line } });
    this.series.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down });
    this.colors = { text };
  }

  // Tới thời điểm ms (mặc định: mới nhất). n > 0: đánh dấu đoạn n nến bắt đầu từ đó.
  async go({ asset = this.asset, tf = this.tf, ms = Infinity, place = 'end', n = 0 }) {
    const job = this.job = {};
    Object.assign(this, { asset, tf, span: null });
    const { store } = this;
    for (const b of $('ar-assets').children) b.setAttribute('aria-pressed', b.dataset.asset === asset);
    for (const b of $('ar-tfs').children) b.setAttribute('aria-pressed', b.dataset.tf === tf);
    reveal($('ar-tfs'));
    $('ar-date').min = new Date(store.timeOf('1m', 0)).toISOString().slice(0, 10);
    try {
      let fresh = true;
      await Promise.race([store.refresh(tf), new Promise((_, no) => setTimeout(no, 6000))]).catch(() => { fresh = false; });
      if (job !== this.job) return;
      const size = store.size(tf), at = ms === Infinity ? size - 1 : store.indexOf(tf, ms);
      const from = Math.max(0, at - STEP), r = await store.range(tf, from, Math.min(size, at + STEP) - from);
      if (job !== this.job) return;
      this.busy = true;
      Object.assign(this, { from, to: from + r.n, data: this.#rows(r), span: n ? [at, n] : null });
      this.series.applyOptions({ priceFormat: { type: 'custom', minMove: 10 ** -store.digits, formatter: v => this.#usd(v) } });
      this.series.setData(this.data);
      this.#dress();
      const wide = n ? n * 2.3 : Math.max(40, Math.min(160, $('chart').clientWidth / 9)), k = at - from;
      const right = Math.min(n ? k + n * 1.9 : place === 'middle' ? k + wide / 2 : k + 4, size - from + 3); // không để trống sau nến mới nhất
      this.chart.timeScale().setVisibleLogicalRange({ from: right - wide, to: right });
      this.busy = false; this.ready = job; this.onFine();
      this.#show(at);
      const live = store.tf[tf].binanceFrom;
      $('ar-info').textContent = `${asset}, khung ${TF_NAME[tf]}: ${int(store.count(tf))} nến đã đóng, từ ${when(tf, store.timeOf(tf, 0))} đến ${when(tf, store.timeOf(tf, store.count(tf) - 1))}, dữ liệu nén ${mb(store.bytes(tf))}. `
        + (live ? `Trước ${day(store.timeOf(tf, live))} là nến Bitstamp BTC/USD, từ đó về sau là nến Binance ${asset}/USDT.` : `Nến Binance ${asset}/USDT từ ngày niêm yết.`)
        + ` Giờ hiển thị theo máy bạn (${zone()}); nến từ 1 ngày trở lên theo ngày UTC.` + (fresh ? '' : ' Hiện không gọi được Binance để lấy nến mới hơn.');
    } catch (e) {
      if (job !== this.job) return;
      Object.assign(this, { data: [], from: 0, to: 0, html: '', busy: false }); // đừng để nến của lựa chọn cũ dưới tên của lựa chọn mới
      this.series.setData([]); this.marks.setMarkers([]);
      $('candle').innerHTML = $('ar-info').textContent = '';
      this.onError(e);
    }
  }

  // Gọi mỗi nhịp khi màn này đang mở: nếu biểu đồ đang chạm đến nến mới nhất thì vẽ tiếp theo sàn.
  async poll() {
    const { job, store, tf } = this, size = store.size(tf);
    await store.refresh(tf);
    if (job !== this.job || this.ready !== job || this.busy || this.to < size) return;
    this.busy = true;
    try {
      const from = Math.max(this.from, this.to - 2), rows = this.#rows(await store.range(tf, from, store.size(tf) - from));
      if (job !== this.job || !rows.length) return;
      const last = this.data.at(-1).time, tip = this.at >= this.to - 1;
      for (const b of rows) this.series.update(b, b.time < last);
      this.data.splice(from - this.from, Infinity, ...rows);
      this.to = from + rows.length;
      this.#show(tip ? this.to - 1 : this.at);
    } finally { this.busy = false; }
  }

  #usd(v) { return price(v * 10 ** this.store.digits, this.store.digits); }
  #rows({ i, n, px, idle }) {
    const k = 10 ** this.store.digits;
    return Array.from({ length: n }, (_, j) => ({ time: this.store.timeOf(this.tf, i + j) / 1000, open: px[4 * j] / k, high: px[4 * j + 1] / k, low: px[4 * j + 2] / k, close: px[4 * j + 3] / k, idle: idle[j] }));
  }

  // Mũi tên ở hai đầu đoạn giống; vạch giá hiện tại chỉ hiện khi biểu đồ có nến mới nhất.
  #dress() {
    const edge = this.to >= this.store.size(this.tf), [i, n] = this.span ?? [], t = k => this.store.timeOf(this.tf, k) / 1000;
    this.series.applyOptions({ priceLineVisible: edge, lastValueVisible: edge });
    this.marks.setMarkers(!n ? [] : [[i, 'Đầu đoạn giống'], [i + n - 1, 'Cuối đoạn giống']].filter(([k]) => k >= this.from && k < this.to)
      .map(([k, text]) => ({ time: t(k), position: 'aboveBar', shape: 'arrowDown', color: this.colors.text, text })));
  }

  async #more(r) {
    if (!r || this.busy || !this.data.length) return;
    const { tf, job, store } = this, size = store.size(tf);
    const left = r.from < 100 && this.from > 0, right = r.to > this.data.length - 100 && this.to < size;
    if (!left && !right) return;
    this.busy = true;
    try {
      const a = left ? Math.max(0, this.from - STEP) : this.to, b = left ? this.from : Math.min(size, this.to + STEP);
      const rows = this.#rows(await store.range(tf, a, b - a));
      if (job !== this.job) return;
      const v = this.chart.timeScale().getVisibleLogicalRange();
      this.data = left ? [...rows, ...this.data] : [...this.data, ...rows];
      if (left) this.from = a; else this.to = a + rows.length;
      this.series.setData(this.data);
      this.#dress();
      if (left) this.chart.timeScale().setVisibleLogicalRange({ from: v.from + rows.length, to: v.to + rows.length });
    } catch (e) { this.onError(e); } finally { this.busy = false; }
  }

  #show(i) {
    const { tf, store } = this, b = this.data[i - this.from];
    if (!b) return;
    this.at = i;
    const { open: o, high: h, low: l, close: c } = b, all = h - l, part = v => `${dec(all ? v / all * 100 : 0)}%`, running = i >= store.count(tf);
    const kind = (b.idle ? 'Không có giao dịch' : c > o ? 'Nến tăng' : c < o ? 'Nến giảm' : 'Đóng bằng mở') + (running ? ', đang chạy' : '');
    const cells = [['Mở', this.#usd(o)], ['Cao', this.#usd(h)], ['Thấp', this.#usd(l)], ['Đóng', this.#usd(c)], ['Thân', part(Math.abs(c - o))], ['Râu trên', part(h - Math.max(o, c))], ['Râu dưới', part(Math.min(o, c) - l)], ['Biên độ', `${dec(all / o * 100)}%`]];
    const html = `<h2>${when(tf, store.timeOf(tf, i))}<small><span class="${c > o ? 'up' : c < o ? 'down' : ''}">${kind}</span> · ${this.asset} ${TF_NAME[tf]} · ${store.source(tf, i)}</small></h2>`
      + `<dl>${cells.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
    if (html === this.html) return;
    $('candle').setAttribute('aria-live', running ? 'off' : 'polite'); // nến đang chạy đổi liên tục, đừng đọc mãi
    $('candle').innerHTML = this.html = html;
  }
}

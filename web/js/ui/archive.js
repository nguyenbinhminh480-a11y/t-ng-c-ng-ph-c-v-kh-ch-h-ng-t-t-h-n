// Màn Kho nến: xem mọi nến của mọi đồng, mọi khung. Tải dần khi kéo, nến cuối chạy theo sàn.
import * as LWC from '../../vendor/lightweight-charts-5.4.0.mjs';
import { FONT, hollow, ink } from './draw.js';
import { $, h, reveal, chips } from './dom.js';
import { TF_NAME, TF_CHIPS, when, price, dec, int, mb, zone, day, shapeName } from './format.js';
import { looks } from '../core/shape.js';

const STEP = 1500, RULER = 20; // RULER: gọi tên dáng một nến thì so với bấy nhiêu nến tính tới nó

export class Archive {
  constructor(stores, onError, onFine) {
    Object.assign(this, { stores, onError, onFine, asset: Object.keys(stores)[0], tf: '1d', from: 0, to: 0, at: 0, data: [], span: null, job: null, ready: null, busy: false, keys: false });
    const fmt = t => when(this.tf, t * 1000);
    this.chart = LWC.createChart($('chart'), {
      autoSize: true, layout: { attributionLogo: false }, // logo chèn bằng chuỗi HTML nên bị chính sách của trang chặn; tên TradingView ghi ở cuối màn
      localization: { locale: 'vi-VN', timeFormatter: fmt },
      timeScale: { timeVisible: true, rightOffset: 4, minBarSpacing: 1, tickMarkFormatter: (t, kind) => kind === 0 ? String(new Date(t * 1000).getUTCFullYear()) : kind < 3 ? fmt(t).slice(0, this.tf === '1M' ? 7 : 5) : fmt(t).slice(-5) },
      crosshair: { mode: 0 },
    });
    this.series = this.chart.addSeries(LWC.CandlestickSeries, { borderVisible: false });
    this.marks = LWC.createSeriesMarkers(this.series, []);
    // keys: đang đi từng nến bằng bàn phím. Thư viện giữ chữ thập theo chỗ trên màn hình, nên mỗi lần biểu đồ cuộn nó trượt sang nến
    // bên cạnh và kéo theo cả phần tả nến. Phải đặt lại ngay lúc cuộn.
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(r => { if (this.keys) this.#aim(); this.#more(r); });
    this.chart.subscribeCrosshairMove(p => { if (p.sourceEvent) this.keys = false; if (p.logical != null) this.#show(this.from + Math.max(0, Math.min(this.data.length - 1, p.logical))); });
    this.theme();
    $('ar-assets').onclick = e => { const { asset } = e.target.dataset; if (asset) this.go({ asset, ms: this.#edge() }); };
    $('ar-tfs').onclick = e => { const { tf } = e.target.dataset; if (tf) this.go({ tf, ms: this.#edge() }); };
    $('ar-go').onsubmit = e => { e.preventDefault(); const ms = $('ar-date').valueAsNumber; if (ms) this.go({ ms, place: 'middle' }); };
    $('ar-last').onclick = () => this.go({});
    $('chart').onkeydown = e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], zoom = { '+': 0.8, '=': 0.8, '-': 1.25 }[e.key];
      if (!this.data.length || e.ctrlKey || e.metaKey || e.altKey || !(step || zoom)) return;
      e.preventDefault();
      if (step) this.#step(e.shiftKey ? 10 * step : step); else this.#zoom(zoom);
    };
    $('chart').onblur = () => { this.keys = false; this.chart.clearCrosshairPosition(); };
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
    this.chart.applyOptions({ layout: { background: { color: panel }, textColor: text, fontFamily: FONT.slice(FONT.indexOf(' ') + 1), fontSize: parseInt(FONT) }, grid: { vertLines: { visible: false }, horzLines: { color: grid } }, rightPriceScale: { borderColor: line, minimumWidth: 88 } });
    this.chart.applyOptions({ timeScale: { borderColor: line } });
    // Nến tăng rỗng thì vạch giá cuối không mượn màu ruột của nó được nữa.
    this.series.applyOptions({ upColor: hollow() ? panel : up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: hollow(), borderUpColor: up, borderDownColor: down, priceLineColor: hollow() ? text : '' });
    this.colors = { text };
  }

  // Tới thời điểm ms (mặc định: mới nhất). n > 0: đánh dấu đoạn n nến bắt đầu từ đó.
  async go({ asset = this.asset, tf = this.tf, ms = Infinity, place = 'end', n = 0 }) {
    const job = this.job = {};
    Object.assign(this, { asset, tf, span: null });
    const { store } = this;
    chips($('ar-assets'), 'asset', Object.keys(this.stores).map(a => [a, a]), a => a === asset);
    chips($('ar-tfs'), 'tf', TF_CHIPS, t => t === tf);
    reveal($('ar-tfs'));
    $('ar-date').min = new Date(store.timeOf('1m', 0)).toISOString().slice(0, 10);
    try {
      let fresh = true;
      await store.refresh(tf, 6000).catch(() => { fresh = false; });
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
      Object.assign(this, { data: [], from: 0, to: 0, sign: '', busy: false }); // đừng để nến của lựa chọn cũ dưới tên của lựa chọn mới
      this.series.setData([]); this.marks.setMarkers([]);
      $('candle').replaceChildren(); $('ar-info').textContent = '';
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

  // Bàn phím: đi k nến kể từ nến đang xem, chữ thập đi theo và biểu đồ cuộn cho thấy nến đó.
  #step(k) {
    const x = Math.max(0, Math.min(this.data.length - 1, this.at + k - this.from)), scale = this.chart.timeScale(), { from, to } = scale.getVisibleLogicalRange(), off = Math.min(0, x - 2 - from) || Math.max(0, x + 2 - to);
    if (off) scale.setVisibleLogicalRange({ from: from + off, to: to + off });
    this.keys = true; this.#show(this.from + x); this.#aim();
  }
  #aim() { const b = this.data[this.at - this.from]; if (b) this.chart.setCrosshairPosition(b.close, b.time, this.series); }
  // Giữ nến đang xem đứng yên trên màn hình.
  #zoom(k) {
    const scale = this.chart.timeScale(), { from, to } = scale.getVisibleLogicalRange(), x = Math.max(from, Math.min(to, this.at - this.from));
    scale.setVisibleLogicalRange({ from: x - (x - from) * k, to: x + (to - x) * k });
  }

  // Dáng của nến i. Nằm trong đoạn giống đang đánh dấu thì đo bằng cả đoạn, đúng như lúc tìm; không thì bằng những nến gần nhất.
  #shape(i) {
    const [a, n] = this.span ?? [], own = i >= a && i < a + n, from = own ? a : Math.max(0, i - RULER + 1), size = own ? n : i - from + 1, rows = this.data.slice(from - this.from, from - this.from + size);
    if (from < this.from || rows.length < size) return ''; // phần trước chưa tải tới: thà không nói
    const k = 10 ** this.store.digits, px = rows.flatMap(b => [b.open, b.high, b.low, b.close].map(v => Math.round(v * k)));
    return `${shapeName(looks(px, 0, size)[i - from])} (so với ${own ? 'cả đoạn giống' : `${size} nến gần nhất`})`;
  }

  #show(i) {
    const { tf, store } = this, b = this.data[i - this.from];
    if (!b) return;
    this.at = i;
    const { open: o, high, low, close: c } = b, all = high - low, part = v => `${dec(all ? v / all * 100 : 0)}%`, running = i >= store.count(tf);
    const kind = (b.idle ? 'Không có giao dịch' : c > o ? 'Nến tăng' : c < o ? 'Nến giảm' : 'Đóng bằng mở') + (running ? ', đang chạy' : '');
    const cells = [['Mở', this.#usd(o)], ['Cao', this.#usd(high)], ['Thấp', this.#usd(low)], ['Đóng', this.#usd(c)], ['Thân', part(Math.abs(c - o))], ['Râu trên', part(high - Math.max(o, c))], ['Râu dưới', part(Math.min(o, c) - low)], ['Biên độ', `${dec(all / o * 100)}%`]];
    const shape = b.idle ? '' : this.#shape(i), time = when(tf, store.timeOf(tf, i)), from = `${this.asset} ${TF_NAME[tf]} · ${store.source(tf, i)}`, sign = JSON.stringify([time, from, kind, cells, shape]);
    if (sign === this.sign) return;
    this.sign = sign;
    $('candle').setAttribute('aria-live', running ? 'off' : 'polite'); // nến đang chạy đổi liên tục, đừng đọc mãi
    $('candle').replaceChildren(
      h('h2', null, time, h('small', null, h('span', { class: c > o ? 'up' : c < o ? 'down' : null }, kind), ` · ${from}`), h('small', null, shape && `Dáng: ${shape}`)),
      h('dl', null, cells.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))));
  }
}

// Sàn giả cho kiểm thử: trả lời /time và /klines như Binance, nến sinh từ một công thức giá, giờ sàn do bài kiểm thử đặt.
const BASE = { BTC: 46000, ETH: 1500, BNB: 600, SOL: 59, LINK: 7.6 };
const price = (a, t) => {
  const s = t / 60000, k = a.charCodeAt(0) + a.length;
  return BASE[a] * (1 + 0.02 * Math.sin(s / 190 + k) + 0.008 * Math.sin(s / 47 + 2 * k) + 0.003 * Math.sin(s / 7 + 3 * k) + 0.001 * Math.sin(s * 1.3 + k));
};

export class FakeBinance {
  // now(): giờ sàn. paint['ETH/5m'] = { from: số ô nến, px: [o,h,l,c,...] } thay nến công thức bằng nến cho sẵn; holes: Set các ô không có nến.
  // halt: từ lúc này sàn ngừng khớp lệnh, không sinh nến nữa; twist(rows): bóp méo câu trả lời.
  constructor(manifest, now) { Object.assign(this, { man: manifest, now, paint: {}, holes: {}, calls: [], status: 200, halt: Infinity, twist: null }); }
  meta(a, tf) { return this.man.assets[a].tf[tf]; }
  open(a, tf, i) {
    const m = this.meta(a, tf);
    if (m.step) return m.start + i * m.step;
    const d = new Date(m.start);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1);
  }
  slot(a, tf, ms) {
    const m = this.meta(a, tf), months = t => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
    return m.step ? Math.floor((ms - m.start) / m.step) : months(ms) - months(m.start);
  }
  candle(a, tf, i) {
    const t = this.open(a, tf, i), next = this.open(a, tf, i + 1), end = Math.min(next, this.now(), this.halt), p = this.paint[`${a}/${tf}`], k = p ? i - p.from : -1;
    let v;
    if (k >= 0 && 4 * k < p.px.length) v = p.px.slice(4 * k, 4 * k + 4);
    else { const s = Array.from({ length: 9 }, (_, j) => price(a, t + (end - t) * j / 8)); v = [s[0], Math.max(...s), Math.min(...s), s[8]]; }
    const d = this.man.assets[a].digits;
    return [t, ...v.map(x => x.toFixed(d)), '12.5', next - 1];
  }
  reply(url) {
    const q = url.searchParams;
    this.calls.push(url.href);
    if (this.status !== 200) return { status: this.status, body: { code: -1003, msg: 'Too much request weight used' } };
    if (url.pathname.endsWith('/time')) return { status: 200, body: { serverTime: this.now() } };
    const a = q.get('symbol').replace('USDT', ''), tf = q.get('interval'), limit = +(q.get('limit') ?? 500), last = this.slot(a, tf, Math.min(this.now(), this.halt, +(q.get('endTime') ?? Infinity)));
    let i = last - limit + 1;
    if (q.has('startTime')) { const t = +q.get('startTime'); i = this.slot(a, tf, t); if (this.open(a, tf, i) < t) i++; }
    const rows = [];
    for (; i <= last && rows.length < limit; i++) if (!this.holes[`${a}/${tf}`]?.has(i)) rows.push(this.candle(a, tf, i));
    return { status: 200, body: this.twist?.(rows) ?? rows };
  }
}

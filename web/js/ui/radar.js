// Bảng "Giống mẫu ngay lúc này": mỗi ô là độ giống giữa mẫu và những nến mới nhất của một đồng ở một khung.
import { $, h, put } from './dom.js';
import { panel } from './notice.js';
import { TF_NAME, whole } from './format.js';
import { hot } from '../core/stats.js';
import { quick } from '../service/live.js';

const WATCH = ['5m', '15m', '1h', '4h'], name = f => `${f.store.asset} ${TF_NAME[f.tf]}`;

export class Radar {
  // onOpen(dãy nến, lúc bắt đầu, số nến): xem đoạn trong một ô.
  constructor(assets, feedOf, onOpen) {
    this.rows = WATCH.map(tf => assets.map(a => ({ feed: feedOf(a, tf), found: null, n: 0, box: h('button', { 'data-key': `${a}/${tf}` }) })));
    this.cells = this.rows.flat();
    this.feeds = this.cells.map(c => c.feed);
    for (const c of this.cells) c.box.onclick = () => { if (c.found) onOpen(c.feed, c.found.t, c.n); };
    $('radar-grid').replaceChildren(
      h('thead', null, h('tr', null, h('td'), assets.map(a => h('th', { scope: 'col' }, a)))),
      h('tbody', null, this.rows.map((row, k) => h('tr', null, h('th', { scope: 'row' }, TF_NAME[WATCH[k]]), row.map(c => h('td', null, c.box))))));
  }

  // sample: [mở, cao, thấp, đóng, ...] hoặc null; own: dãy nến đang làm mẫu, không so với chính nó; ok: lần hỏi sàn vừa rồi có được không.
  update(sample, own, ok) { panel('radar', () => this.#update(sample, own, ok)); }
  #update(sample, own, ok) {
    const q = sample && quick(sample), off = ok === false && !this.feeds.some(f => f.live);
    let best = null;
    for (const c of this.cells) {
      const { feed, box } = c, m = c.found = q && feed !== own ? feed.match(q) : null;
      c.n = q?.n ?? 0;
      put(box, feed === own ? 'mẫu' : m ? whole(m.score) : feed.live ? '–' : '…'); // –: chưa có mẫu, hoặc nến gần đây không đủ để so
      box.disabled = !m;
      box.className = m && m.score >= hot(q.n) ? 'hot' : '';
      box.setAttribute('aria-label', `${name(feed)}: ${feed === own ? 'đang làm mẫu' : m ? `giống ${whole(m.score)}` : 'chưa có'}`);
      if (m && m.score > (best?.found.score ?? -Infinity)) best = c;
    }
    $('radar-grid').hidden = off;
    put($('radar-note'), off ? 'Trang này không gọi được Binance nên chưa so được mẫu với nến đang chạy.'
      : !q ? 'Có mẫu thì bảng này so mẫu với nến đang chạy của từng đồng.' : !best ? 'Đang lấy nến từ Binance…'
      : `${best.found.score >= hot(q.n) ? `${name(best.feed)} đang giống mẫu nhất, ${whole(best.found.score)}.` : 'Chưa có đồng nào giống mẫu rõ rệt.'} Ô đậm (từ ${Math.ceil(hot(q.n) * 100)}%) là mức hiếm khi trùng hợp. Chạm vào ô để xem.`);
  }
}

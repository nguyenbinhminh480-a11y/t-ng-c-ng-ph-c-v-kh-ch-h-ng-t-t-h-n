// Bảng "Giống mẫu ngay lúc này": mỗi ô là độ giống giữa mẫu và những nến mới nhất của một đồng ở một khung.
import { TF_NAME, whole, put } from './format.js';

export const WATCH = ['5m', '15m', '1h', '4h'];
// Từ mức này trở lên là giống bất thường. Đo trên hàng triệu cặp đoạn ngẫu nhiên của BTC 5 phút và 4 giờ: với mẫu n nến,
// cả bảng 20 ô chỉ khoảng 5% khả năng tình cờ có một ô chạm tới. Mẫu càng ngắn càng dễ giống nhau tình cờ.
export const hot = n => 0.56 + 0.72 / Math.sqrt(n);

export class Radar {
  constructor(table, assets, feedOf, onOpen) {
    this.cells = new Map();
    this.feeds = WATCH.flatMap(tf => assets.map(a => feedOf(a, tf)));
    table.innerHTML = `<thead><tr><td></td>${assets.map(a => `<th scope="col">${a}</th>`).join('')}</tr></thead><tbody>${
      WATCH.map(tf => `<tr><th scope="row">${TF_NAME[tf]}</th>${assets.map(a => `<td><button data-key="${a}/${tf}"></button></td>`).join('')}</tr>`).join('')}</tbody>`;
    for (const b of table.querySelectorAll('button')) this.cells.set(b.dataset.key, b);
    table.onclick = e => { const f = this.feeds.find(f => this.#key(f) === e.target.dataset.key), m = f && this.found.get(f); if (m) onOpen(f, m.t); };
    this.found = new Map();
  }
  #key(f) { return `${f.store.asset}/${f.tf}`; }

  // q: mẫu đã qua prepare(); own: dãy nến đang làm mẫu, không so với chính nó. -> ô giống nhất
  paint(q, own) {
    let best = null;
    for (const f of this.feeds) {
      const m = q && f !== own ? f.match(q) : null, cell = this.cells.get(this.#key(f));
      this.found.set(f, m);
      put(cell, f === own ? 'mẫu' : m ? whole(m.score) : f.live ? '–' : '…'); // –: nến gần đây không đủ để so
      cell.disabled = !m;
      cell.className = m && m.score >= hot(q.n) ? 'hot' : '';
      cell.setAttribute('aria-label', `${f.store.asset} ${TF_NAME[f.tf]}: ${f === own ? 'đang làm mẫu' : m ? `giống ${whole(m.score)}` : 'chưa có'}`);
      if (m && (!best || m.score > best.score)) best = { ...m, n: q.n, feed: f };
    }
    return best;
  }
}

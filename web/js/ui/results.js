// Kết quả của một lượt tìm: tóm tắt, mốc để so, và danh sách đoạn giống.
import { $, h } from './dom.js';
import { fail, panel } from './notice.js';
import { drawHit } from './draw.js';
import { TF_NAME, when, int, pct, score, dec } from './format.js';
import { aftermath, chance } from '../service/search.js';
import { unlike } from '../core/shape.js';

const at = x => `${x.store.asset} ${TF_NAME[x.tf]}`, tone = v => v > 0 ? 'up' : v < 0 ? 'down' : null;

export class Results {
  // onOpen(đồng, khung, lúc bắt đầu, số nến): xem một đoạn trong kho nến.
  constructor(onOpen) {
    Object.assign(this, { found: null, turn: null, near: new Set() });
    $('ahead').onchange = () => { if (this.found) this.show(this.found).catch(fail); };
    $('hits').onclick = e => { const x = this.found?.hits[e.target.dataset.hit]; if (x) onOpen(x.store.asset, x.tf, x.store.timeOf(x.tf, x.i), x.n); };
    new ResizeObserver(() => this.paint()).observe($('hits'));
    // Chỉ vẽ những hình cách tầm mắt chưa tới một màn hình, đi xa hơn thì trả lại bộ nhớ: điện thoại dành cho hình vẽ rất ít chỗ.
    this.eye = new IntersectionObserver(list => { for (const { target: c, isIntersecting: on } of list) if (on) this.near.add(c); else { this.near.delete(c); c.width = c.height = 1; } this.paint(list.filter(e => e.isIntersecting).map(e => e.target)); }, { rootMargin: '100% 0px' });
    addEventListener('beforeprint', () => this.paint([...$('hits').querySelectorAll('canvas')]));
  }

  // found: kết quả của search() kèm { sample, n, text, secs }. watch: đồng hồ bấm giờ của lượt tìm.
  // -> false nếu trong lúc lấy nến thì mẫu đã đổi, hoặc vừa đổi số nến xem tiếp.
  async show(found, watch) {
    const turn = this.turn = {}, ahead = +$('ahead').value || found.n, hits = await aftermath(found.hits, found.n, ahead);
    if (turn !== this.turn) return false;
    watch?.lap('nến sau đó');
    this.found = { ...found, ahead, hits: hits.map(x => ({ ...x, odd: unlike(found.sample, x.px, found.n) })) }; // odd: những nến trái dáng với mẫu
    this.#draw();
    watch?.lap('vẽ');
    return true;
  }

  // Đang tìm mà chưa có gì để xem: đừng để lời nhắc "đưa ảnh vào" đứng đó.
  wait(on) { if (!this.found) { $('sum-title').textContent = on ? 'Đang tìm…' : 'Chưa có kết quả'; $('sum-text').hidden = on; } }

  clear(hint) {
    this.turn = {}; this.found = null; this.eye.disconnect(); this.near.clear();
    $('hits').replaceChildren();
    for (const id of ['caveat', 'ahead-row', 'sum-bar', 'sum-shape', 'sum-from']) $(id).hidden = true;
    $('sum-title').textContent = 'Chưa có kết quả';
    $('sum-text').textContent = hint; $('sum-text').hidden = false;
  }

  #draw() {
    const { hits, n, total, secs, text, ahead, rise } = this.found;
    const full = hits.filter(x => x.full), up = full.filter(x => x.then.change > 0), down = full.filter(x => x.then.change < 0), rest = hits.length - up.length - down.length;
    for (const id of ['caveat', 'ahead-row', 'sum-bar', 'sum-shape']) $(id).hidden = !hits.length;
    $('sum-from').hidden = !text; $('sum-from').textContent = text ?? ''; $('sum-text').hidden = false;
    if (!hits.length) { $('sum-title').textContent = 'Không có đoạn nào giống'; $('sum-text').textContent = 'Thử rút ngắn mẫu, thêm đồng hoặc thêm khung thời gian.'; $('hits').replaceChildren(); return; }
    $('sum-base').textContent = baseline([...up, ...down], up.length, ahead, rise);
    const [top] = hits, mid = [...full].sort((a, b) => a.then.change - b.then.change)[full.length >> 1];
    $('sum-title').textContent = top.score > 0.97 && !top.odd.length ? `Khớp gần như hoàn toàn: ${top.store.asset} ${when(top.tf, top.store.timeOf(top.tf, top.i))}` : `Giống nhất ${score(top.score)}: ${at(top)}`;
    $('sum-text').textContent = `${hits.length} đoạn giống nhất trong ${int(total)} nến (${dec(secs)} giây). ${ahead} nến sau đó`
      + (mid ? `, mức thay đổi ở giữa là ${pct(mid.then.change)}:` : ' thì chưa có đủ dữ liệu.');
    $('sum-bar').replaceChildren(...[['u', up.length, 'tăng'], ['d', down.length, 'giảm'], ['n', rest, 'chưa đủ nến']].filter(x => x[1]).map(([cls, k, t]) => {
      const part = h(`span.${cls}`, null, `${k} ${t}`);
      part.style.flex = k;
      return part;
    }));
    const clean = hits.filter(x => !x.odd.length).length;
    $('sum-shape').textContent = clean === hits.length ? 'Không đoạn nào có nến trái dáng với mẫu.'
      : `${clean ? `${clean} đoạn không có nến nào trái dáng với mẫu. Ở các đoạn còn lại, v` : 'V'}ạch dưới đáy hình chỉ ra nến trái dáng: doji gặp nến thân lớn, nhấn chìm gặp nến nằm trong, thân lớn trái màu, râu dài trái phía.`;
    $('hits').replaceChildren(...hits.map((x, k) => {
      const [from, to] = [0, n - 1].map(j => when(x.tf, x.store.timeOf(x.tf, x.i + j))), o = x.then, fit = `${n - x.odd.length}/${n}`;
      return h('li.card', null,
        h('div', null, h('div.score', null, score(x.score)), h('div.where', null, h('b', null, at(x)), h('span', null, from), h('span', null, `đến ${to}`), h('span', null, `Khớp dáng ${fit}`))),
        h('canvas', { role: 'img', 'data-at': k, 'aria-label': `Đoạn giống ${score(x.score)}, ${at(x)}, bắt đầu ${from}, khớp dáng ${fit} nến${x.odd.length ? `, trái dáng ở nến ${x.odd.slice(0, 5).map(j => j + 1).join(', ')}${x.odd.length > 5 ? '…' : ''}` : ''}` }),
        h('div.then', null, o ? [h('b', { class: tone(o.change) }, pct(o.change)), h('span', null, `sau ${o.bars} nến`), h('span', null, `cao nhất ${pct(o.high)}`), h('span', null, `thấp nhất ${pct(o.low)}`)] : h('span', null, 'Đoạn mới nhất, chưa có nến sau đó'),
          h('button.quiet', { 'data-hit': k }, 'Mở trong kho nến')));
    }));
    this.eye.disconnect(); this.near.clear();
    for (const c of $('hits').querySelectorAll('canvas')) this.eye.observe(c);
  }
  paint(list = this.near) { panel('summary', () => { for (const c of list) if (c.clientWidth) drawHit(c, this.found.hits[c.dataset.at], this.found.sample); }); }
}

// "13 tăng, 7 giảm" đứng một mình thì trông như dự báo, nên luôn kèm mốc của việc chọn bừa.
function baseline(moved, up, ahead, rise) {
  if (!moved.length) return '';
  const { a, b, times } = chance(moved, ahead, rise);
  return `Để so: chọn bừa ${moved.length} đoạn cùng đồng, cùng khung thì hơn 9 trên 10 lần có ${a} đến ${b} đoạn tăng. `
    + (up >= a && up <= b ? `Ở đây có ${up}, nằm trong khoảng đó nên chưa nói lên điều gì.` : `Ở đây có ${up}, hiếm gặp khi chọn bừa.`)
    + (times < 0.75 * moved.length ? ` Các đoạn này chỉ rơi vào ${times} thời điểm khác nhau, vì các đồng hay chạy cùng lúc.` : '');
}

// Danh sách đoạn giống: mỗi đoạn một hình vẽ và diễn biến sau đó.
import { $, h, hide, put } from './dom.js';
import { FOOT, drawHit } from './draw.js';
import { TF_NAME, pct, pctClass, rangePct, score, signNames, signs, when } from './format.js';
import { steer } from './steer.js';
import { CLEAR, View } from './view.js';
import { fine } from '../core/score.js';
import { unlike } from '../core/shape.js';
import { aftermath } from '../service/search.js';

export class Results {
  #stop = null; #latest = null; #drawn = 0; #view = new View(); #span = ''; // lượt tải đang chạy; kết quả mới nhất, kể cả khi còn đang tải nến của nó; bề ngang danh sách lúc vẽ hình lần gần nhất; mọi hình chung một khung nhìn, nên vuốt một hình thì cả 20 đoạn cùng tới chỗ đó để so; khung nhìn đó thuộc về đoạn dài mấy nến
  found = null; // kết quả đang hiện: { hits, sample, n, realPrice, facts, around }, hai thứ cuối như của search(), ảnh thì không có
  // Chỉ bề ngang mới làm hình đổi. Danh sách vừa thay hay vừa hiện lại thì trình duyệt cũng báo đổi khổ, mà hình đã vẽ đúng khổ đó rồi.
  constructor() {
    new ResizeObserver(() => { if ($('hits').clientWidth !== this.#drawn) this.paint(); }).observe($('hits'));
    steer($('hits'), this.#view, { foot: FOOT, paint: moving => this.paint(moving) });
  }

  // Tải nến của các đoạn vừa tìm được rồi mới thay danh sách cũ. ahead: xem tiếp bao nhiêu nến, 0 là bằng mẫu.
  // -> false nếu giữa chừng có lượt khác thay thế hoặc signal báo dừng; khi đó danh sách cũ còn nguyên
  async show(found, ahead, signal) {
    this.#stop?.abort();
    const stop = this.#stop = new AbortController(), quit = () => stop.abort(signal.reason);
    if (signal?.aborted) quit(); else signal?.addEventListener('abort', quit, { once: true });
    this.#latest = found;
    try {
      const { hits, n, sample, realPrice } = found, rows = await aftermath(hits, n, ahead || n, stop.signal), each = n > 1 && fine(n) > 0; // từng cây có đáng kể không: một nến thì điểm số đã nói đủ, quá dài thì cả đoạn mới là hình cần so
      if (stop.signal.aborted) return false;
      this.found = { ...found, hits: rows.map(x => ({ ...x, realPrice, odd: each ? unlike(sample, x.px, n) : null })) }; // odd: những nến khác dáng hẳn với mẫu, xem core/shape.js
      this.#draw();
      return true;
    } catch (e) {
      if (stop.signal.aborted) return false;
      throw e;
    } finally {
      signal?.removeEventListener('abort', quit);
      if (this.#stop === stop) { this.#stop = null; this.#latest = this.found; } // không ai thay thế: cái đang hiện là cái mới nhất
    }
  }
  // Đổi số nến xem tiếp. Đang tải dở một kết quả mới thì tải lại chính nó, không quay về kết quả cũ.
  async again(ahead) { if (this.#latest) await this.show(this.#latest, ahead); }
  clear() {
    this.#stop?.abort(); this.#stop = this.#latest = this.found = null;
    $('hits').replaceChildren(); $('empty-hits').hidden = true; $('empty-hits').textContent = ''; hide($('signs'), true);
  }

  #draw() {
    const { hits, n } = this.found, span = `${n}+${hits[0]?.ahead}`;
    if (span !== this.#span) { this.#span = span; this.#view.reset(); } // tự tìm lại với cùng số nến thì giữ chỗ đang xem
    $('empty-hits').hidden = hits.length > 0;
    $('empty-hits').textContent = hits.length ? '' : 'Không có đoạn nào giống. Thử rút ngắn mẫu, thêm đồng hoặc thêm khung.';
    const known = this.#signs();
    $('hits').replaceChildren(...hits.map(x => row(x, n, known)));
    this.paint();
  }
  // Tín hiệu bối cảnh của mẫu, gập sẵn để không đẩy danh sách xuống. -> số tín hiệu đã đem so
  #signs() {
    const { hits, facts, around } = this.found, { store, tf, first, px } = around ?? {}, list = facts ? signs(facts, tf, store.timeOf(tf, first + px.length / 4)) : [];
    hide($('signs'), !list.length || !hits.length);
    put($('signs-name'), `${list.length} tín hiệu của mẫu${lost(facts, tf) ? '. Chưa lấy được nến 8 giờ nên không so hôm trước và phiên trước.' : ''}`);
    $('signs-list').replaceChildren(...list.map(([name, text]) => h('li', null, `${name} `, h('b', null, text))));
    return list.length;
  }
  // moving: đang vuốt dở, chỉ cần vẽ những hình trên màn và sát mép màn; dừng lại rồi mới vẽ nốt.
  paint(moving = false) {
    if (!this.found) return;
    const { hits, n, sample } = this.found, list = $('hits'), all = [...list.querySelectorAll('canvas')], near = c => { const { top, bottom, height } = c.getBoundingClientRect(); return bottom > -height && top < innerHeight + height; };
    this.#drawn = list.clientWidth;
    list.classList.toggle('long', all[0]?.clientWidth / (n + hits[0]?.ahead) < CLEAR);
    all.forEach((c, k) => { if (c.clientWidth && (!moving || near(c))) drawHit(c, hits[k], sample, this.#view); });
  }
}

// Khung dưới một ngày thì lúc nào cũng có hôm trước để so, trừ khi không lấy được nến 8 giờ.
const lost = (facts, tf) => facts?.day === null && !['1d', '3d', '1w', '1M'].includes(tf);

function row({ store, tf, i, score: s, px, then, odd, miss }, n, known) {
  const name = `${store.asset} ${TF_NAME[tf]}`, from = when(tf, store.timeOf(tf, i)), span = text => h('span', null, text), sum = px[1] + px[2];
  const more = n > 1 ? `đến ${when(tf, store.timeOf(tf, i + n - 1))}` : sum > 0 && `biên độ ${rangePct(200 * (px[1] - px[2]) / sum)}`; // một nến thì cao thấp mấy phần trăm có ích hơn giờ kết thúc
  const fit = odd && `khớp dáng ${n - odd.length}/${n}`, where = odd?.length ? `, khác dáng ở nến ${odd.slice(0, 10).map(k => k + 1).join(', ')}${odd.length > 10 ? ` và ${odd.length - 10} nến nữa` : ''}` : '';
  return h('li', null,
    h('div', null, h('div.score', null, score(s)), fit && h('span.fit', null, fit), known > 0 && h('span.fit', null, `tín hiệu ${known - miss.length}/${known}`), h('div.where', null, h('b', null, name), span(from), more && span(more))),
    h('canvas', { role: 'img', 'aria-label': `Đoạn giống ${score(s)}, ${name}, bắt đầu ${from}${fit ? `, ${fit} nến${where}` : ''}` }),
    h('div.then', null, then ? [h('b', { class: pctClass(then.change) || null }, pct(then.change)), span(`sau ${then.bars} nến`), span(`cao ${pct(then.high)}`), span(`thấp ${pct(then.low)}`)] : span('Đoạn mới nhất, chưa có nến sau đó')),
    known > 0 && miss.length > 0 && h('div.miss', null, `lệch: ${signNames(miss, tf)}`));
}

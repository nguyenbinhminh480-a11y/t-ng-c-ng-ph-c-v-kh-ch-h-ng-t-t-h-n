// Danh sách đoạn giống: hình vẽ, thông tin bối cảnh và diễn biến sau đó.
import { $, h, hide, put } from './dom.js';
import { FOOT, drawHit } from './draw.js';
import { TF_NAME, pct, pctClass, rangePct, score, signNames, signs, when } from './format.js';
import { steer } from './steer.js';
import { CLEAR, View } from './view.js';
import { OHLC } from '../core/candles.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { fine } from '../core/score.js';
import { unlike } from '../core/shape.js';
import { aftermath } from '../service/search.js';

const { HIGH, LOW, STRIDE } = OHLC;
const DAILY_TFS = new Set(['1d', '3d', '1w', '1M']);

export class Results {
  #scope = new Scope();
  #rowScope = new Scope();
  /** @type {AbortController | null} */ #stop = null;
  /** @type {FoundPayload | null} */ #latest = null;
  #drawnKey = '';
  #span = '';
  /** @type {HTMLCanvasElement[]} */ #canvases = [];
  /** @type {View[]} */ #views = [];
  /** @type {Set<HTMLCanvasElement>} */ #visible = new Set();
  /** @type {IntersectionObserver | null} */ #io = null;
  /** @type {DisplayedFound | null} */ found = null;

  constructor() {
    const list = $('hits');
    const sizeKey = () => `${list.clientWidth}x${list.clientHeight}@${globalThis.devicePixelRatio || 1}`;
    if (typeof ResizeObserver === 'function') {
      this.#scope.observe(new ResizeObserver(() => {
        if (sizeKey() !== this.#drawnKey) this.paint();
      })).observe(list);
    }
    if (typeof IntersectionObserver === 'function') {
      this.#io = this.#scope.observe(new IntersectionObserver(entries => {
        for (const entry of entries) {
          const el = /** @type {HTMLCanvasElement} */ (entry.target);
          if (entry.isIntersecting) this.#visible.add(el);
          else this.#visible.delete(el);
        }
      }, { rootMargin: '200px 0px' }));
    }
    this.#scope.add(() => this.#rowScope.destroy());
    this.#scope.add(() => { this.#stop?.abort(); this.#stop = null; });
  }

  destroy() {
    this.clear();
    this.#scope.destroy();
    this.#io = null;
  }

  [DISPOSE]() { this.destroy(); }

  /** @param {FoundPayload} found @param {number} ahead @param {AbortSignal} [signal] @returns {Promise<boolean>} */
  async show(found, ahead, signal) {
    this.#stop?.abort();
    const stop = this.#stop = new AbortController();
    const quit = () => stop.abort(signal?.reason);
    if (signal?.aborted) quit();
    else signal?.addEventListener('abort', quit, { once: true });
    this.#latest = found;
    try {
      const { hits, n, sample, realPrice } = found;
      const rows = await aftermath(hits, n, ahead || n, stop.signal);
      if (stop.signal.aborted) return false;
      const checkShape = n > 1 && fine(n) > 0;
      /** @type {DisplayHit[]} */
      const shown = [];
      for (const x of rows) shown.push({ ...x, realPrice, odd: checkShape ? unlike(sample, x.px, n) : null });
      this.found = { ...found, hits: shown };
      this.#draw();
      return true;
    } catch (e) {
      if (stop.signal.aborted) return false;
      throw e;
    } finally {
      signal?.removeEventListener('abort', quit);
      if (this.#stop === stop) {
        this.#stop = null;
        this.#latest = this.found;
      }
    }
  }

  /** @param {number} ahead */
  async again(ahead) {
    if (this.#latest) await this.show(this.#latest, ahead);
  }

  clear() {
    this.#stop?.abort();
    this.#stop = null;
    this.#latest = null;
    this.found = null;
    this.#resetRows();
    $('hits').replaceChildren();
    $('empty-hits').hidden = true;
    $('empty-hits').textContent = '';
    hide($('signs'), true);
  }

  #resetRows() {
    this.#rowScope.destroy();
    this.#rowScope = new Scope();
    for (const c of this.#canvases) this.#io?.unobserve(c);
    this.#visible.clear();
    this.#canvases = [];
    this.#views = [];
  }

  #draw() {
    if (!this.found) return;
    const { hits, n } = this.found;
    const span = `${n}+${hits[0]?.ahead}`;
    const keepViews = span === this.#span && this.#views.length === hits.length;
    const prevViews = keepViews ? this.#views : [];
    this.#span = span;
    this.#resetRows();

    $('empty-hits').hidden = hits.length > 0;
    $('empty-hits').textContent = hits.length ? '' : 'Không có đoạn nào giống. Thử rút ngắn mẫu, thêm đồng hoặc thêm khung.';
    const known = this.#drawSigns();
    const list = $('hits');
    list.replaceChildren(...hits.map(x => buildRow(x, n, known)));
    this.#canvases = [...list.querySelectorAll('canvas')];
    this.#views = this.#canvases.map((canvas, idx) => {
      const view = prevViews[idx] ?? new View();
      this.#io?.observe(canvas);
      steer(canvas, view, { foot: FOOT, paint: moving => this.#paintOne(idx, moving), signal: this.#rowScope.signal });
      return view;
    });
    this.paint();
  }

  #drawSigns() {
    if (!this.found) return 0;
    const { hits, facts, around } = this.found;
    const list = facts && around
      ? signs(facts, around.tf, around.store.timeOf(around.tf, around.first + around.px.length / STRIDE))
      : [];
    hide($('signs'), !list.length || !hits.length);
    const missingEight = around && facts?.day === null && !DAILY_TFS.has(around.tf);
    put($('signs-name'), `${list.length} tín hiệu của mẫu${missingEight ? '. Chưa lấy được nến 8 giờ nên không so hôm trước và phiên trước.' : ''}`);
    $('signs-list').replaceChildren(...list.map(([name, text]) => h('li', null, `${name} `, h('b', null, text))));
    return list.length;
  }

  /** @param {number} idx @param {boolean} [moving] */
  #paintOne(idx, moving = false) {
    if (!this.found) return;
    const canvas = this.#canvases[idx];
    const hit = this.found.hits[idx];
    const view = this.#views[idx];
    if (!canvas || !hit || !view || !canvas.clientWidth) return;
    if (moving && this.#io && this.#visible.size > 0 && !this.#visible.has(canvas)) return;
    drawHit(canvas, hit, this.found.sample, view);
  }

  /** moving: đang vuốt dở, chỉ vẽ những hình đang giao khung nhìn theo IntersectionObserver; dừng lại rồi vẽ nốt. @param {boolean} [moving] */
  paint(moving = false) {
    if (!this.found) return;
    const { hits, n, sample } = this.found;
    const list = $('hits');
    const all = this.#canvases;
    const firstW = all[0]?.clientWidth ?? Number.NaN;
    const useVisible = moving && this.#io !== null && this.#visible.size > 0;
    /** @type {Array<[HTMLCanvasElement, DisplayHit, View]>} */
    const todo = [];
    for (let idx = 0; idx < all.length; idx++) {
      const canvas = all[idx];
      const hit = hits[idx];
      const view = this.#views[idx];
      if (!canvas || !hit || !view || !canvas.clientWidth) continue;
      if (useVisible && !this.#visible.has(canvas)) continue;
      todo.push([canvas, hit, view]);
    }
    this.#drawnKey = `${list.clientWidth}x${list.clientHeight}@${globalThis.devicePixelRatio || 1}`;
    list.classList.toggle('long', firstW / (n + (hits[0]?.ahead ?? Number.NaN)) < CLEAR);
    for (const [canvas, hit, view] of todo) drawHit(canvas, hit, sample, view);
  }
}

/** @param {DisplayHit} hit @param {number} n @param {number} known */
function buildRow({ store, tf, i, score: s, px, then, odd, miss = [] }, n, known) {
  const name = `${store.asset} ${TF_NAME[tf] ?? tf}`;
  const from = when(tf, store.timeOf(tf, i));
  /** @param {string} text */
  const span = text => h('span', null, text);
  const hi = /** @type {number} */ (px[HIGH]);
  const lo = /** @type {number} */ (px[LOW]);
  const sum = hi + lo;
  const more = n > 1
    ? `đến ${when(tf, store.timeOf(tf, i + n - 1))}`
    : sum > 0 ? `biên độ ${rangePct(200 * (hi - lo) / sum)}` : false;
  const fit = odd && `khớp dáng ${n - odd.length}/${n}`;
  const where = odd?.length
    ? `, khác dáng ở nến ${odd.slice(0, 10).map(k => k + 1).join(', ')}${odd.length > 10 ? ` và ${odd.length - 10} nến nữa` : ''}`
    : '';
  return h('li', null,
    h('div', null,
      h('div.score', null, score(s)),
      fit && h('span.fit', null, fit),
      known > 0 && h('span.fit', null, `tín hiệu ${known - miss.length}/${known}`),
      h('div.where', null, h('b', null, name), span(from), more && span(more)),
    ),
    h('canvas', { tabindex: 0, role: 'img', 'aria-label': `Đoạn giống ${score(s)}, ${name}, bắt đầu ${from}${fit ? `, ${fit} nến${where}` : ''}` }),
    h('div.then', null, then
      ? [h('b', { class: pctClass(then.change) || null }, pct(then.change)), span(`sau ${then.bars} nến`), span(`cao ${pct(then.high)}`), span(`thấp ${pct(then.low)}`)]
      : span('Đoạn mới nhất, chưa có nến sau đó')),
    known > 0 && miss.length > 0 && h('div.miss', null, `lệch: ${signNames(miss, tf)}`),
  );
}

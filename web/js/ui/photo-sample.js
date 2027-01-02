// Nguồn mẫu từ ảnh: quản lý ảnh đọc được, ngăn chỉnh ảnh thu gọn (#photo-studio) và hội thoại AI, kể cả khi AI đang theo nến thật.
import { $, attr, chips, hide, onChip, put } from './dom.js';
import { summarizeSpan } from './format.js';
import { Photo } from './photo.js';
import { bindPopover } from './popover.js';
import { ScanChat } from './scan-chat.js';
import { ScanLive } from './scan-live.js';
import { summarizeFoundForScan } from '../core/scan-ai.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { CTX_LEN, MIN_LEN, contextMeta } from '../core/match-hits.js';

/** @param {readonly ReadChartCandle[]} list */
const pixels = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);

export class PhotoSample {
  #scope = new Scope();
  /** @type {string | null} */ #note = null; // câu ghi kèm ảnh sắp đọc
  #was = 0; // số nến ở lần đổi trước
  #openSeq = 0; // thế hệ open để cô lập ghi chú
  /** @type {ScanMatchSummary | null} */ #matches = null;
  /** @type {[number, number]} */ span = [0, -1]; // đoạn mẫu, tính cả hai đầu
  /** @type {unknown} */ err = null; // lỗi của lần đọc gần nhất

  /** @param {WorkerPoolLike} pool @param {PhotoSampleCallbacks} callbacks */
  constructor(pool, { onChange, onSpan, onWait, onFind, onStop, onViewHits, stores = () => null, asset = () => null, onFollow = () => {} }) {
    this.onChange = onChange; this.onSpan = onSpan;
    this.chat = new ScanChat({
      onPickImage: () => $('file').click(),
      onFind,
      onStop,
      onInspect: () => this.setStudio(true),
      onViewHits,
      onReset: () => { this.clear(); this.onChange(null, true); },
      onAsk: text => this.live.ask(text),
    });
    this.live = new ScanLive({ chat: this.chat, stores, asset, hasPhoto: () => this.filled, onFollow, onPhoto: () => this.#tell(this.err) });
    this.#scope.add(() => this.chat.destroy());
    this.#scope.add(() => this.live.destroy());
    this.photo = new Photo(
      pool,
      (err, fresh) => this.#took(err, fresh),
      onWait,
      mode => { $('tune-btn').dataset['active'] = String(mode === 'pick'); },
    );
    this.#scope.add(() => this.photo.destroy());
    const tunePop = bindPopover($('tune-btn'), $('tune-pop'), { align: 'end' });
    this.#scope.add(() => tunePop.destroy());

    const editBtn = $('photo-edit-btn');
    const closeBtn = $('photo-edit-close');
    this.#scope.on(editBtn, 'click', () => this.setStudio(Boolean($('photo-studio').hidden)));
    this.#scope.on(closeBtn, 'click', () => this.setStudio(false));

    const fromEl = /** @type {HTMLInputElement} */ ($('from'));
    const toEl = /** @type {HTMLInputElement} */ ($('to'));
    const unsureBtn = $('unsure');
    fromEl.oninput = () => {
      const a = Number(fromEl.value) - 1;
      this.#cut(a, Math.max(this.span[1], a + MIN_LEN - 1));
    };
    toEl.oninput = () => {
      const b = Number(toEl.value) - 1;
      this.#cut(Math.min(this.span[0], b - MIN_LEN + 1), b);
    };
    unsureBtn.onclick = () => this.#nextGuess();
    const lastsEl = $('lasts');
    onChip(lastsEl, 'last', k => this.#cut(this.count - Number(k), this.count - 1));
    this.#scope.add(() => {
      fromEl.oninput = null;
      toEl.oninput = null;
      unsureBtn.onclick = null;
      lastsEl.onclick = null;
    });
  }

  destroy() {
    this.clear();
    this.#scope.destroy();
  }

  [DISPOSE]() { this.destroy(); }
  get count() { return this.photo.candles.length; }
  get filled() { return this.count > 0; }
  get ready() { return this.filled && !this.photo.reading; }
  get blank() { return !this.photo.image && !this.photo.reading; }
  get summary() { return summarizeSpan(this.span[0], this.span[1], this.count); }
  /** Dãy nến thật AI đang theo, để trang hỏi sàn. */
  get feed() { return this.live.feed; }
  /** @param {boolean | null} ok */
  beat(ok) { return this.live.beat(ok); }
  tick() { this.live.tick(); }

  /** Mở hoặc thu gọn ngăn Chỉnh ảnh & nến (#photo-studio). @param {boolean} open */
  setStudio(open) {
    const canOpen = open && Boolean(this.photo.image);
    hide($('photo-studio'), !canOpen);
    attr($('photo-edit-btn'), 'aria-expanded', canOpen);
    if (canOpen) this.photo.draw();
    else { this.photo.quit(); this.photo.editor.select(-1); }
  }

  /** @param {Blob} blob @param {string | null} [note] */
  async open(blob, note = null) {
    const seq = ++this.#openSeq;
    this.#note = note;
    if (!this.filled) this.#matches = null;
    const fileName = 'name' in blob && typeof blob.name === 'string' && blob.name.trim() ? blob.name.trim() : '';
    const caption = note || (fileName ? `Ảnh biểu đồ: ${fileName}` : 'Ảnh biểu đồ');
    this.live.stop();
    this.chat.onImageSent(blob, caption);
    try {
      await this.photo.open(blob);
    } catch (err) { if (seq === this.#openSeq) this.#tell(this.filled ? this.err : err, !this.filled); throw err; } finally {
      if (seq === this.#openSeq) this.#note = null;
    }
  }

  show() { if (!$('photo-studio').hidden) this.photo.draw(); }

  quit() {
    if (this.photo.quit()) return true;
    if (!$('photo-studio').hidden) { this.setStudio(false); return true; }
    return false;
  }

  /** @param {DisplayedFound | null} found @param {number} [total] */
  setMatches(found, total = 0) {
    this.#matches = summarizeFoundForScan(found, total);
    if (this.#matches) this.live.stop();
    this.#tell(this.err, Boolean(this.#matches));
  }

  /** @param {boolean} busy @param {string} [label] @param {number} [ratio] */
  setSearchState(busy, label = '', ratio = 0) {
    this.chat.setSearchState(busy, label, ratio);
  }

  clear() {
    this.#openSeq++;
    this.#matches = null;
    this.setStudio(false);
    hide($('photo-edit-btn'), true);
    this.photo.clear();
    this.live.clear();
    this.chat.clear();
    this.span = [0, -1];
    this.err = null;
    this.#was = 0;
    this.#note = null;
    $('after-read').hidden = $('readout').hidden = $('unsure').hidden = $('whole').hidden = true;
    put($('read-count'), '');
    put($('read-note'), '');
    put($('span-text'), '');
    chips($('lasts'), 'last', [], () => false);
    for (const id of /** @type {const} */ (['from', 'to'])) {
      const input = /** @type {HTMLInputElement} */ ($(id));
      input.max = '1';
      input.value = '1';
    }
    for (const way of /** @type {const} */ (['up', 'down'])) {
      $(`sw-${way}`).style.background = $(`sw-${way}-pop`).style.background = '';
    }
  }

  /** @returns {SampleTaken | null} */
  take() {
    if (!this.filled) return null;
    const { candles } = this.photo;
    const [a, b] = this.span;
    const px = pixels(candles.slice(a, b + 1));
    return {
      px,
      meta: contextMeta(px, pixels(candles.slice(Math.max(0, a - CTX_LEN), a)), false),
      realPrice: false,
    };
  }

  /** @param {unknown} err @param {boolean} fresh */
  #took(err, fresh) {
    const { candles, colors, warnings = [] } = this.photo;
    const n = candles.length;
    const [a, b] = this.span;
    const note = this.#note;
    const guess = candles.filter(c => c.guess).length;
    this.err = err;
    hide($('photo-edit-btn'), !this.photo.image);
    $('after-read').hidden = $('readout').hidden = !n && !colors;
    put($('read-count'), n ? `${n} nến` : 'Chưa đọc được nến');
    const summaryNote = [note, ...!guess ? [] : warnings.length ? warnings : [`${guess} nến cam là đoán`]].filter(Boolean).join(' · ') || 'Chạm vào nến để sửa';
    put($('read-note'), !n ? '' : summaryNote);
    $('unsure').hidden = !guess || !!warnings.length;
    if (colors) {
      (/** @type {const} */ (['up', 'down'])).forEach((way, i) => {
        const c = colors[i];
        if (c) $(`sw-${way}`).style.background = $(`sw-${way}-pop`).style.background = `rgb(${c.map(Math.round).join(',')})`;
      });
    }
    if (fresh) this.#matches = null;
    if (n) this.#cut(fresh ? 0 : a, fresh || b >= n || b === this.#was - 1 ? n - 1 : b, false);
    else { this.span = [0, -1]; put($('span-text'), ''); chips($('lasts'), 'last', [], () => false); }
    this.#was = n;
    this.#tell(err, fresh || Boolean(err));
    this.#note = null;
    this.onChange(err, fresh);
  }

  /** Đưa tình trạng ảnh cho AI. Đang xem nến thật thì chỉ chen vào khi có câu trả lời mới về ảnh, rồi AI lại theo nến thật. @param {unknown} err @param {boolean} [autoReply] */
  #tell(err, autoReply = false) {
    if (this.live.on && !autoReply) return;
    this.chat.updateSnapshot(this.#snapshot(err), { autoReply });
    this.live.again();
  }

  /** @param {unknown} err @returns {ScanSnapshot} */
  #snapshot(err) {
    const error = err instanceof Error ? err.message : err ? String(err) : null;
    return {
      candles: this.photo.candles,
      span: this.span,
      warnings: this.photo.warnings,
      note: this.#note,
      error,
      matches: this.#matches,
    };
  }

  #nextGuess() {
    const { candles, editor } = this.photo;
    const n = candles.length;
    if (!n) return;
    for (let k = 1; k <= n; k++) {
      const i = (editor.sel + k) % n;
      if (candles[i]?.guess) {
        editor.select(i);
        break;
      }
    }
    $('editor').scrollIntoView({ block: 'nearest' });
  }

  /** @param {number} a @param {number} b @param {boolean} [notifyChat] */
  #cut(a, b, notifyChat = true) {
    const n = this.count;
    b = Math.min(n - 1, Math.max(b, MIN_LEN - 1));
    a = Math.max(0, Math.min(a, b - MIN_LEN + 1));
    if (!notifyChat || a !== this.span[0] || b !== this.span[1]) this.#matches = null; this.span = [a, b];
    for (const [id, v] of /** @type {const} */ ([['from', a], ['to', b]])) {
      const input = /** @type {HTMLInputElement} */ ($(id));
      input.max = String(n);
      input.value = String(v + 1);
    }
    put($('span-text'), a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`);
    /** @type {ChipItem[]} */
    const items = [[n, 'Cả ảnh'], ...[60, 40, 20, 10].filter(k => k < n).map(k => /** @type {ChipItem} */ ([k, `${k} cuối`]))];
    chips($('lasts'), 'last', items, k => b === n - 1 && b - a + 1 === Number(k));
    this.photo.setSpan(a, b);
    if (notifyChat) this.#tell(this.err);
    this.onSpan();
  }
}

// Nguồn mẫu từ ảnh: những nến đọc được trong ảnh, và đoạn nào trong đó được đem đi so.
import { $, chips, onChip, put } from './dom.js';
import { summarizeSpan } from './format.js';
import { Photo } from './photo.js';
import { bindPopover } from './popover.js';
import { ScanChat } from './scan-chat.js';
import { summarizeFoundForScan } from '../core/scan-ai.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { CTX_LEN, MIN_LEN, contextMeta } from '../core/score.js';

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

  /** onChange(lỗi hoặc null, vừa đọc lại ảnh hay chỉ sửa nến); onSpan(): đoạn mẫu vừa đổi; onWait(): vừa bắt đầu hoặc vừa xong việc đọc.
   * @param {WorkerPoolLike} pool @param {{ onChange: (err: unknown, fresh: boolean) => void, onSpan: () => void, onWait: () => void }} callbacks */
  constructor(pool, { onChange, onSpan, onWait }) {
    this.onChange = onChange; this.onSpan = onSpan;
    this.chat = new ScanChat({ onPickImage: () => $('file').click() });
    this.#scope.add(() => this.chat.destroy());
    this.photo = new Photo(
      pool,
      (err, fresh) => this.#took(err, fresh),
      onWait,
      mode => { $('tune-btn').dataset['active'] = String(mode === 'pick'); },
    );
    this.#scope.add(() => this.photo.destroy());
    const tunePop = bindPopover($('tune-btn'), $('tune-pop'), { align: 'end' });
    this.#scope.add(() => tunePop.destroy());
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
  get blank() { return !this.photo.image && !this.photo.reading; } // chưa có ảnh nào, cũng không có ảnh nào đang mở
  get summary() { return summarizeSpan(this.span[0], this.span[1], this.count); }

  /** note: câu ghi cạnh số nến, thay cho lời nhắc thường; cô lập theo thế hệ mở để không rò sang ảnh khác.
   * @param {Blob} blob @param {string | null} [note] */
  async open(blob, note = null) {
    const seq = ++this.#openSeq;
    this.#note = note;
    this.#matches = null;
    const fileName = 'name' in blob && typeof blob.name === 'string' && blob.name.trim() ? blob.name.trim() : '';
    const caption = note ? 'Ảnh mẫu biểu đồ' : fileName ? `Ảnh đã gửi: ${fileName}` : 'Ảnh biểu đồ vừa gửi';
    this.chat.onImageSent(blob, caption);
    try {
      await this.photo.open(blob);
    } finally {
      if (seq === this.#openSeq) this.#note = null;
    }
  }
  show() { this.photo.draw(); }
  quit() { return this.photo.quit(); }

  /** Nhận kết quả 20 đoạn giống mới tìm được để không gian AI tóm lược thống kê.
   * @param {DisplayedFound | null} found @param {number} [total] */
  setMatches(found, total = 0) {
    this.#matches = summarizeFoundForScan(found, total);
    this.chat.updateSnapshot(this.#snapshot(this.err), { autoReply: Boolean(this.#matches) });
  }

  clear() {
    this.#openSeq++;
    this.#matches = null;
    this.photo.clear();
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

  /** Mẫu đem đi so. Toạ độ trong ảnh không phải giá thật, nên không tính biên độ phần trăm.
   * @returns {SampleTaken | null} */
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

  /** Phần này luôn ghi lên trang, kể cả khi người dùng đã sang nến trực tiếp trong lúc ảnh đang đọc: lúc quay lại phải thấy đúng ảnh vừa đọc.
   * @param {unknown} err @param {boolean} fresh */
  #took(err, fresh) {
    const { candles, colors, warnings = [] } = this.photo;
    const n = candles.length;
    const [a, b] = this.span;
    const note = this.#note;
    const guess = candles.filter(c => c.guess).length;
    this.err = err;
    this.#note = null;
    $('after-read').hidden = $('readout').hidden = !n && !colors;
    put($('read-count'), n ? `${n} nến` : 'Chưa đọc được nến');
    const summaryNote = [note, ...!guess ? [] : warnings.length ? warnings : [`${guess} nến cam là đoán`]].filter(Boolean).join(' · ') || 'Chạm vào nến để sửa';
    put($('read-note'), !n ? '' : summaryNote);
    $('unsure').hidden = !guess || !!warnings.length; // cả ảnh là đoán thì khỏi đi tìm từng nến đoán
    if (colors) {
      (/** @type {const} */ (['up', 'down'])).forEach((way, i) => {
        const c = colors[i];
        if (c) $(`sw-${way}`).style.background = $(`sw-${way}-pop`).style.background = `rgb(${c.map(Math.round).join(',')})`;
      });
    }
    // Đoạn mẫu đang chạm nến cuối thì vẫn chạm nến cuối sau khi thêm hay xoá nến.
    if (fresh) this.#matches = null;
    if (n) this.#cut(fresh ? 0 : a, fresh || b >= n || b === this.#was - 1 ? n - 1 : b, false);
    this.#was = n;
    this.chat.updateSnapshot(this.#snapshot(err), { autoReply: fresh || Boolean(err) });
    this.onChange(err, fresh);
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

  // Sang nến đoán kế tiếp, hết thì quay lại từ đầu: viền cam nhỏ trên ảnh thì không phải ai cũng thấy.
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
    this.span = [a, b];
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
    if (notifyChat) this.chat.updateSnapshot(this.#snapshot(this.err), { autoReply: false });
    this.onSpan();
  }
}

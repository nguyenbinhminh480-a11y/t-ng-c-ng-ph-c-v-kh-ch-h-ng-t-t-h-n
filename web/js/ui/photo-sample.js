// Nguồn mẫu từ ảnh: những nến đọc được trong ảnh, và đoạn nào trong đó được đem đi so.
import { $, chips, onChip, put } from './dom.js';
import { summarizeSpan } from './format.js';
import { Photo } from './photo.js';
import { bindPopover } from './popover.js';
import { CTX_LEN, MIN_LEN, contextMeta } from '../core/score.js';

const pixels = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);

export class PhotoSample {
  #note = null; #was = 0; #openSeq = 0; // câu ghi kèm ảnh sắp đọc; số nến ở lần đổi trước; thế hệ open để cô lập ghi chú
  span = [0, -1]; err = null; // đoạn mẫu, tính cả hai đầu; lỗi của lần đọc gần nhất
  // onChange(lỗi hoặc null, vừa đọc lại ảnh hay chỉ sửa nến); onSpan(): đoạn mẫu vừa đổi; onWait(): vừa bắt đầu hoặc vừa xong việc đọc.
  constructor(pool, { onChange, onSpan, onWait }) {
    Object.assign(this, { onChange, onSpan });
    this.photo = new Photo(pool, (err, fresh) => this.#took(err, fresh), onWait, mode => { $('tune-btn').dataset.active = mode === 'pick'; });
    bindPopover($('tune-btn'), $('tune-pop'), { align: 'end' });
    $('from').oninput = () => { const a = $('from').value - 1; this.#cut(a, Math.max(this.span[1], a + MIN_LEN - 1)); };
    $('to').oninput = () => { const b = $('to').value - 1; this.#cut(Math.min(this.span[0], b - MIN_LEN + 1), b); };
    $('unsure').onclick = () => this.#nextGuess();
    onChip($('lasts'), 'last', k => this.#cut(this.count - k, this.count - 1));
  }
  get count() { return this.photo.candles.length; }
  get filled() { return this.count > 0; }
  get ready() { return this.filled && !this.photo.reading; }
  get blank() { return !this.photo.image && !this.photo.reading; } // chưa có ảnh nào, cũng không có ảnh nào đang mở
  get summary() { return summarizeSpan(...this.span, this.count); }

  // note: câu ghi cạnh số nến, thay cho lời nhắc thường; cô lập theo thế hệ mở để không rò sang ảnh khác.
  async open(blob, note = null) {
    const seq = ++this.#openSeq;
    this.#note = note;
    try { await this.photo.open(blob); } finally { if (seq === this.#openSeq) this.#note = null; }
  }
  show() { this.photo.draw(); }
  quit() { return this.photo.quit(); }

  // Mẫu đem đi so. Toạ độ trong ảnh không phải giá thật, nên không tính biên độ phần trăm.
  take() {
    if (!this.filled) return null;
    const { candles } = this.photo, [a, b] = this.span, px = pixels(candles.slice(a, b + 1));
    return { px, meta: contextMeta(px, pixels(candles.slice(Math.max(0, a - CTX_LEN), a)), false), realPrice: false };
  }

  // Phần này luôn ghi lên trang, kể cả khi người dùng đã sang nến trực tiếp trong lúc ảnh đang đọc: lúc quay lại phải thấy đúng ảnh vừa đọc.
  #took(err, fresh) {
    const { candles, colors } = this.photo, n = candles.length, [a, b] = this.span, note = this.#note, guess = candles.filter(c => c.guess).length;
    this.err = err; this.#note = null;
    $('after-read').hidden = $('readout').hidden = !n && !colors;
    put($('read-count'), n ? `${n} nến` : 'Chưa đọc được nến');
    put($('read-note'), !n ? '' : [note, guess && `${guess} nến cam là đoán`].filter(Boolean).join(' · ') || 'Chạm vào nến để sửa'); $('unsure').hidden = !guess;
    if (colors) ['up', 'down'].forEach((way, i) => { $(`sw-${way}`).style.background = $(`sw-${way}-pop`).style.background = `rgb(${colors[i].map(Math.round)})`; });
    // Đoạn mẫu đang chạm nến cuối thì vẫn chạm nến cuối sau khi thêm hay xoá nến.
    if (n) this.#cut(fresh ? 0 : a, fresh || b >= n || b === this.#was - 1 ? n - 1 : b);
    this.#was = n;
    this.onChange(err, fresh);
  }

  // Sang nến đoán kế tiếp, hết thì quay lại từ đầu: viền cam nhỏ trên ảnh thì không phải ai cũng thấy.
  #nextGuess() {
    const { candles, editor } = this.photo, n = candles.length;
    for (let k = 1; k <= n; k++) { const i = (editor.sel + k) % n; if (candles[i].guess) { editor.select(i); break; } }
    $('editor').scrollIntoView({ block: 'nearest' });
  }

  #cut(a, b) {
    const n = this.count;
    b = Math.min(n - 1, Math.max(b, MIN_LEN - 1)); a = Math.max(0, Math.min(a, b - MIN_LEN + 1));
    this.span = [a, b];
    for (const [id, v] of [['from', a], ['to', b]]) { $(id).max = n; $(id).value = v + 1; }
    put($('span-text'), a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`);
    chips($('lasts'), 'last', [[n, 'Cả ảnh'], ...[60, 40, 20, 10].filter(k => k < n).map(k => [k, `${k} cuối`])], k => b === n - 1 && b - a + 1 === +k);
    this.photo.setSpan(a, b);
    this.onSpan();
  }
}

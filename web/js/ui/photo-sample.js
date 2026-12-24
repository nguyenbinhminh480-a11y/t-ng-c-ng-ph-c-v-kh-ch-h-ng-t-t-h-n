// Nguồn mẫu thứ nhất: nến đọc từ ảnh chart, và đoạn nến người dùng chọn làm mẫu.
import { $, put, chips } from './dom.js';
import { MIN_LEN, MAX_LEN } from '../core/match.js';
import { clock, day } from './format.js';
import { Photo } from './photo.js';

export class PhotoSample {
  // onChange(mới, lỗi): nến đọc được đã đổi, mới = vừa đọc cả ảnh; onSpan(): chỉ đổi đoạn chọn; onWait(): bắt đầu hay xong việc đọc.
  constructor(pool, { onChange, onSpan, onWait }) {
    Object.assign(this, { onChange, onSpan, span: [0, 0], last: 0 });
    this.photo = new Photo(pool, (err, fresh) => this.#read(err, fresh), onWait);
    $('from').oninput = () => this.#cut(+$('from').value - 1, Math.max(this.span[1], +$('from').value + MIN_LEN - 2));
    $('to').oninput = () => { const b = +$('to').value - 1; this.#cut(Math.min(this.span[0], b - MIN_LEN + 1), b); };
    // Lần lượt qua từng nến máy nhìn chưa rõ: viền cam trên ảnh thì không phải ai cũng thấy.
    $('unsure').onclick = () => { const { candles, editor } = this.photo, n = candles.length, next = editor.sel + 1; editor.select((next + candles.findIndex((_, j) => candles[(next + j) % n].guess)) % n); $('editor').scrollIntoView({ block: 'nearest' }); };
    $('lasts').onclick = e => { const k = +e.target.dataset.last; if (k) this.#cut(this.count - k, this.count - 1); };
  }
  hint = 'Kiểm tra các nến đọc được rồi bấm “Tìm đoạn giống”.';
  get title() { const t = Date.now(); return `Ảnh chart lúc ${clock(t)} ${day(t)}`; }
  get open() { return this.count > 0; }
  get count() { return this.photo.candles.length; }
  get ready() { return !this.photo.reading && this.count > 0; }
  get blank() { return !this.photo.image; }
  sample() { return this.count ? { px: this.photo.sample(...this.span) } : null; }

  async show(blob, note) { await this.photo.open(blob); if (note) $('read-note').textContent = note; }
  draw() { this.photo.draw(); }

  #read(err, fresh) {
    const { photo, count: n, span, last } = this;
    $('after-read').hidden = !n && !photo.colors;
    put($('read-count'), n ? `Đọc được ${n} nến` : 'Chưa đọc được nến');
    const guess = photo.candles.filter(c => c.guess).length, small = photo.width < 4 ? 'Nến trong ảnh rất nhỏ nên râu và thân có thể lệch. ' : '';
    put($('read-note'), !n ? '' : small + (guess ? `${guess} nến viền cam nhìn chưa rõ, nên xem lại` : 'Chạm vào nến trên ảnh nếu cần sửa')); $('unsure').hidden = !guess;
    if (n) {
      ['sw-up', 'sw-down'].forEach((id, k) => { $(id).style.background = `rgb(${photo.colors[k].map(Math.round)})`; });
      const whole = fresh || span[0] === 0, stick = fresh || span[1] >= n || span[1] === last - 1; // đang chọn tới nến cuối thì thêm bớt nến vẫn chọn tới nến cuối
      this.#cut(...stick ? [whole ? Math.max(0, n - MAX_LEN) : span[0], n - 1] : span);
      this.last = n;
    }
    this.onChange(fresh, err);
  }

  #cut(a, b) {
    const n = this.count;
    b = Math.min(n - 1, Math.max(b, MIN_LEN - 1)); a = Math.max(0, Math.min(a, b - MIN_LEN + 1), b - MAX_LEN + 1);
    this.span = [a, b];
    for (const id of ['from', 'to']) $(id).max = n;
    $('from').value = a + 1; $('to').value = b + 1;
    $('span-text').textContent = a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`;
    chips($('lasts'), 'last', [[n, 'Cả ảnh'], ...[60, 40, 20, 10].filter(k => k < n).map(k => [k, `${k} nến cuối`])], k => b === n - 1 && b - a + 1 === Math.min(k, MAX_LEN));
    this.photo.setSpan(a, b);
    this.onSpan();
  }
}

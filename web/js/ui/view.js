// Khung nhìn trượt trên một dãy nến: mỗi cây rộng mấy điểm, đang xem từ ô nào. Chỉ tính số, không đụng tới trang.
// Dãy vừa khổ thì hiện trọn. Dãy dài mà vẫn hiện trọn thì nến bé tới mức không ra dáng gì, nên giữ mỗi cây rộng EASY điểm và cho vuốt đi xem, như TradingView.
export const CLEAR = 4, EASY = 6, WIDEST = 32; // bề ngang một cây kể cả khe hở: hẹp nhất còn nhìn ra dáng; lúc chỉ hiện một phần dãy; lúc phóng to hết cỡ
/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), NONE = 1e-6;

export class View {
  #step = 0; #show = 1; // người xem tự chỉnh bề ngang một cây, 0: chưa, để khung nhìn tự chọn; số ô muốn thấy lúc đầu
  /** ô ở mép trái mà người xem đã dời tới, null: chưa dời @type {number | null} */
  #left = null;
  from = 0; to = 1; width = 1; pin = 1; least = 1; most = 1; step = 1; left = 0; turn = 0; // chưa có dãy nào. turn: số lần bị đặt lại, để đà trôi có từ trước biết mà dừng

  /** Dãy nằm ở các ô [from, to), hình rộng width điểm. show: lúc đầu muốn thấy mấy ô; pin: ô cần thấy nhất, đứng giữa hình nếu được.
   * Gọi mỗi lần vẽ, vì dãy có thể vừa dài ra hay màn hình vừa xoay. Kết quả: step điểm một ô, từ ô left, thấy được vis ô.
   * @param {{ from?: number, to: number, width: number, show?: number, pin?: number }} opts */
  lay({ from = 0, to, width, show = to - from, pin = to }) {
    const safeFrom = Number.isFinite(from) ? from : 0;
    const safeTo = Number.isFinite(to) && to > safeFrom ? to : safeFrom + 1;
    const span = safeTo - safeFrom;
    const safeWidth = Number.isFinite(width) && width > 0 ? width : 1;
    const safePin = Number.isFinite(pin) ? pin : safeTo;
    this.#show = Number.isFinite(show) && show > 0 ? Math.min(show, span) : span;
    const least = safeWidth / span, fair = safeWidth / this.#show;
    Object.assign(this, { from: safeFrom, to: safeTo, width: safeWidth, pin: safePin, least, most: Math.max(WIDEST, least) });
    this.step = clamp(this.#step || (fair >= CLEAR ? fair : EASY), least, this.most);
    this.left = this.#within(this.#left ?? this.#own);
    return this;
  }
  get vis() { return this.width / this.step; }
  get part() { return this.vis / (this.to - this.from); } // đang thấy mấy phần của cả dãy
  get moved() { return this.#left !== null; }
  get #own() { return this.pin - this.vis / 2; } // chỗ khung nhìn tự chọn
  get #end() { return Math.max(this.from, this.to - this.vis); }
  /** @param {number} left */
  #within(left) { return clamp(left, this.from, this.#end); }
  /** Người xem dời mép trái tới ô left. Về tới cuối dãy, mà đó cũng là chỗ tự chọn, thì lại đi theo nến mới. -> có dời được không @param {number} left */
  #go(left) {
    const was = this.left;
    this.left = this.#within(left);
    this.#left = this.pin >= this.to && this.left >= this.#end - NONE ? null : this.left;
    return Math.abs(this.left - was) > NONE;
  }

  /** @param {number} px */
  pan(px) { return this.#go(this.left - px / this.step); }
  /** Phóng k lần. Nến ở hoành độ x đứng yên; không có x thì giữ chỗ khung nhìn tự chọn, đã vuốt đi rồi thì giữ giữa hình. @param {number} k @param {number} [x] */
  zoom(k, x) {
    if (this.least === this.most) return;
    const own = x === undefined && !this.moved, mid = x ?? this.width / 2, at = this.left + mid / this.step;
    this.#step = this.step = clamp(this.step * k, this.least, this.most);
    if (own) this.left = this.#within(this.#own); else this.#go(at - mid / this.step);
  }
  /** Đưa chỗ này của cả dãy vào giữa hình: 0 là đầu, 1 là cuối. @param {number} share */
  jump(share) { this.#go(this.from + share * (this.to - this.from) - this.vis / 2); }
  home() { this.turn++; this.#left = null; this.left = this.#within(this.#own); }
  reset() { this.turn++; this.#step = 0; this.#left = null; }
  /** Chạm hai lần ở hoành độ x: đang chỉnh thì về như ban đầu; đang như ban đầu mà mới thấy một phần thì xem trọn, đã thấy trọn thì phóng to. @param {number} x */
  toggle(x) {
    const { from, to, width, pin } = this, show = this.#show, touched = this.#step || this.moved;
    if (!touched && width / show >= CLEAR) { this.zoom(2, x); return; }
    this.reset(); if (!touched) this.#step = width / show;
    this.lay({ from, to, width, pin, show });
  }
}

// Khung sửa nến: chọn từng nến, dời bốn mức giá trong kính phóng to, đổi chiều, thêm, xoá, hoàn tác.
// Làm việc trên một tờ ảnh (Photo): đọc image, pitch, width và sửa thẳng vào candles của tờ đó.
import { $, put, track, WAY } from './dom.js';
import { fit, outline, FONT, MARKS } from './draw.js';

const MOST_UNDO = 50, LEAST = 5; // ít hơn 5 nến thì không cho xoá tiếp
const TAG = 20; // chiều cao nhãn của một vạch
/** Hai nhãn cùng một bên mà sát nhau (nến không thân, không râu) thì đẩy nhãn trên lên, nhãn dưới xuống cho khỏi đè; vạch vẫn nằm đúng mức giá.
 * @param {number} a @param {number} b @returns {[number, number]} */
const apart = (a, b) => { const d = Math.max(0, TAG + 2 - (b - a)) / 2; return [a - d, b + d]; };

/** @typedef {{ c: ReadChartCandle, k: number, ox: number, oy: number, w: number, h: number }} EditorLens */

export class Editor {
  /** @type {PhotoSheetLike} */ sheet;
  /** @type {() => void} */ redraw;
  /** @type {() => void} */ edited;
  /** @type {(opts?: FocusOptions) => void} */ leave;
  /** @type {HTMLCanvasElement} */ box;
  sel = -1;
  level = 0;
  /** @type {EditorLens | null} */ lens = null;
  /** @type {{ up: boolean } | null} */ nudge = null;
  /** @type {Array<{ candles: ReadChartCandle[], sel: number }>} */ undo = [];

  /** redraw(): vẽ lại ảnh; edited(): nến đã đổi; leave(cách trả): đưa tiêu điểm bàn phím về ảnh.
   * @param {PhotoSheetLike} sheet @param {{ redraw: () => void, edited: () => void, leave: (opts?: FocusOptions) => void }} callbacks */
  constructor(sheet, { redraw, edited, leave }) {
    this.sheet = sheet;
    this.redraw = redraw;
    this.edited = edited;
    this.leave = leave;
    this.box = /** @type {HTMLCanvasElement} */ ($('loupe'));
    this.reset();
    this.box.addEventListener('pointerdown', e => this.#grab(e));
    this.box.addEventListener('keydown', e => this.#tune(e));
    this.box.addEventListener('focus', () => redraw()); this.box.addEventListener('blur', () => { this.nudge = null; redraw(); });
    $('ed-prev').onclick = () => this.select(this.sel - 1);
    $('ed-next').onclick = () => this.select(this.sel + 1);
    $('ed-done').onclick = () => { this.select(-1); leave({ preventScroll: true }); };
    $('ed-flip').onclick = () => {
      const c = this.candle;
      if (!c) return;
      this.#save();
      [c.o, c.c] = [c.c, c.o]; c.guess = false; this.#changed();
    };
    $('ed-del').onclick = () => { if (sheet.candles.length <= LEAST || this.sel < 0) return; this.#save(); sheet.candles.splice(this.sel, 1); this.sel = Math.min(this.sel, sheet.candles.length - 1); this.#changed(); };
    $('ed-add').onclick = () => {
      const a = this.candle;
      if (!a) return;
      this.#save();
      const b = sheet.candles[this.sel + 1];
      sheet.candles.splice(++this.sel, 0, { x: b ? (a.x + b.x) / 2 : a.x + sheet.pitch, o: a.c, h: a.c + 2, l: a.c - 2, c: a.c, guess: true });
      this.#changed();
    };
    $('ed-undo').onclick = () => {
      const prev = this.undo.pop();
      if (prev) { sheet.candles = prev.candles; this.sel = prev.sel; this.#changed(); }
    };
  }
  // sel: nến đang chọn, -1 là không có; level: vạch đang chỉnh; lens: khung nhìn giữ yên trong lúc kéo; nudge: đang dời dở bằng phím.
  reset() { this.sel = -1; this.level = 0; this.lens = null; this.nudge = null; this.undo = []; }
  get candle() { return this.sheet.candles[this.sel]; }

  /** @param {number} i */
  select(i) {
    const { candles } = this.sheet;
    i = Math.max(-1, Math.min(candles.length - 1, i));
    if (i !== this.sel) this.nudge = null;
    this.sel = i;
    $('editor').hidden = i < 0;
    const c = i >= 0 ? candles[i] : undefined;
    if (c) {
      $('ed-name').textContent = `Nến ${i + 1}/${candles.length}${c.guess ? ' · đoán' : ''}`;
      /** @type {HTMLButtonElement} */ ($('ed-prev')).disabled = i === 0;
      /** @type {HTMLButtonElement} */ ($('ed-next')).disabled = i === candles.length - 1;
      /** @type {HTMLButtonElement} */ ($('ed-undo')).disabled = !this.undo.length;
      /** @type {HTMLButtonElement} */ ($('ed-del')).disabled = candles.length <= LEAST;
    }
    this.redraw();
  }

  #save() { this.nudge = null; this.undo.push({ candles: this.sheet.candles.map(c => ({ ...c })), sel: this.sel }); if (this.undo.length > MOST_UNDO) this.undo.shift(); }
  #changed() { this.edited(); this.select(this.sel); }

  /** Khung phóng to quanh nến đang chọn. @returns {EditorLens | null} */
  #lens() {
    const c = this.candle;
    if (!c) return null;
    const { pitch } = this.sheet, w = this.box.clientWidth, h = this.box.clientHeight;
    const tall = Math.max(c.h - c.l, pitch * 3) * 1.5, k = Math.min(h / tall, w / (pitch * 5));
    return Number.isFinite(k) && k > 0 ? { c, k, ox: c.x - w / 2 / k, oy: -(c.h + c.l) / 2 - h / 2 / k, w, h } : null;
  }
  /** Bốn vạch giá từ trên xuống: 0 cao, 1 và 2 hai đầu thân, 3 thấp.
   * @param {ReadChartCandle} c @returns {[[string, number], [string, number], [string, number], [string, number]]} */
  #levels(c) { const up = c.c >= c.o; return [['Cao', c.h], [up ? 'Đóng' : 'Mở', Math.max(c.o, c.c)], [up ? 'Mở' : 'Đóng', Math.min(c.o, c.c)], ['Thấp', c.l]]; }
  /** Dời vạch i của nến c tới v. up: chiều nến lúc bắt đầu dời, để ép thân về 0 rồi kéo ra lại không đổi chiều.
   * @param {ReadChartCandle} c @param {boolean} up @param {number} i @param {number} v */
  #put(c, up, i, v) {
    const [hi, lo] = /** @type {['c' | 'o', 'c' | 'o']} */ (up ? ['c', 'o'] : ['o', 'c']);
    if (i === 0) c.h = Math.max(v, c[hi]); else if (i === 1) c[hi] = Math.max(v, c[lo]); else if (i === 2) c[lo] = Math.min(v, c[hi]); else c.l = Math.min(v, c[lo]);
    c.h = Math.max(c.h, c[hi]); c.l = Math.min(c.l, c[lo]); c.guess = false;
  }

  draw() {
    if (this.sel < 0) return;
    const lens = this.lens || this.#lens(), { image, width } = this.sheet;
    if (!lens || !image) return;
    const { c, k, ox, oy, w, h } = lens, { g } = fit(this.box), keys = this.box.matches(':focus-visible'), levels = this.#levels(c);
    const ys = /** @type {[number, number, number, number]} */ (levels.map(([, v]) => (-v - oy) * k));
    const [high, low] = apart(ys[0], ys[3]), [top, bottom] = apart(ys[1], ys[2]), tags = [high, top, bottom, low];
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(image, -ox * k, -oy * k, image.width * k, image.height * k);
    outline(g, c, width, { k, ox, oy, line: 2 });
    g.font = `600 ${FONT}`; g.textBaseline = 'middle';
    levels.forEach(([t], i) => {
      const y = /** @type {number} */ (ys[i]), tag = /** @type {number} */ (tags[i]), left = i === 1 || i === 2, x = left ? 8 : w - 8, on = keys && i === this.level;
      g.strokeStyle = on ? MARKS.chosen : MARKS.read; g.lineWidth = on ? 2 : 1; g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(left ? 0 : w / 2, y); g.lineTo(left ? w / 2 : w, y); g.stroke(); g.setLineDash([]);
      const tw = g.measureText(t).width + 12;
      g.fillStyle = on ? MARKS.chosen : MARKS.read; g.fillRect(left ? x - 4 : x - tw + 4, tag - TAG / 2, tw, TAG);
      g.fillStyle = MARKS.text; g.textAlign = left ? 'left' : 'right'; g.fillText(t, left ? x + 2 : x - 2, tag);
    });
    const activeLevel = levels[this.level];
    if (activeLevel) put($('say'), `Đang chỉnh vạch ${activeLevel[0]}. Kéo vạch, hoặc dùng phím mũi tên: lên, xuống để dời, trái, phải để sang vạch khác. Enter để về ảnh, Esc để xong.`);
  }

  /** Kéo một vạch, hoặc chạm vào chỗ muốn đặt vạch gần nhất. @param {PointerEvent} e */
  #grab(e) {
    if (this.sel < 0 || !e.isPrimary || e.button) return;
    const lens = this.#lens();
    if (!lens) return;
    e.preventDefault(); this.box.setPointerCapture(e.pointerId);
    this.#save();
    const snap = this.undo.at(-1), { c, k, oy, w } = this.lens = lens, box = this.box.getBoundingClientRect(), up = c.c >= c.o, levels = this.#levels(c);
    const still = () => this.candle === c && this.lens === lens; // có thể đã bấm Esc, đổi nến hay đổi ảnh giữa chừng
    /** @param {PointerEvent} m */
    const price = m => -((m.clientY - box.top) / k + oy);
    const p0 = price(e);
    /** @param {0 | 1 | 2 | 3} idx */
    const far = idx => Math.abs(levels[idx][1] - p0);
    const [i, j] = /** @type {[0 | 1 | 2 | 3, 0 | 1 | 2 | 3]} */ (e.clientX - box.left > w / 2 ? [0, 3] : [1, 2]);
    const at = /** @type {0 | 1 | 2 | 3} */ (p0 >= levels[i][1] || (p0 > levels[j][1] && far(i) <= far(j)) ? i : j); // hai vạch trùng nhau thì chạm phía nào dời vạch phía đó
    this.level = at;
    track(this.box, e, m => { if (!still()) return; this.#put(c, up, at, levels[at][1] + price(m) - p0); this.redraw(); }, how => {
      if (!still()) { if (this.lens === lens) this.lens = null; return; }
      this.lens = null;
      if (how === 'cancel') { // trình duyệt cắt ngang: trả nến về như trước khi kéo
        if (this.undo.at(-1) === snap) this.undo.pop();
        const saved = snap?.candles[this.sel];
        if (saved) Object.assign(c, saved);
        this.redraw();
        return;
      }
      if (how === 'tap') this.#put(c, up, at, p0);
      this.#changed();
    });
  }
  /** @param {KeyboardEvent} e */
  #tune(e) {
    const way = WAY[e.key];
    if (this.sel < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' || e.key === 'Enter') { if (e.key === 'Escape') this.select(-1); this.leave(); }
    else if (way?.[0]) { this.level = Math.max(0, Math.min(3, this.level + way[0])); this.nudge = null; this.redraw(); }
    else if (way) {
      const lens = this.#lens();
      if (!lens) return;
      const { c, k } = lens;
      if (!this.nudge) { this.#save(); this.nudge = { up: c.c >= c.o }; } // bấm nhiều lần trên một vạch chỉ là một lần hoàn tác
      const { nudge } = this, lv = this.#levels(c)[this.level];
      if (!lv) return;
      this.#put(c, nudge.up, this.level, lv[1] - way[1] * (e.shiftKey ? 10 : 1) / k);
      this.#changed();
    } else return;
    e.preventDefault();
  }
}

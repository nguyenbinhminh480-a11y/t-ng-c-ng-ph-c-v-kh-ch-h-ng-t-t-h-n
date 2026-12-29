// Mô hình chỉnh sửa nến (CandleDocument) tách khỏi khung phóng to Canvas/DOM (Editor).
import { DISPOSE, Scope } from '../core/scope.js';
import { $, holdPointer, put, track, WAY } from './dom.js';
import { fit } from './draw.js';
import { FONT, MARKS, outline } from './photo-marks.js';

const MAX_UNDO = 50;
const MIN_CANDLES = 5;
const LABEL_HEIGHT = 20;

/** Đẩy hai nhãn sát nhau ra hai phía để không đè chữ; vạch giá giữ nguyên toạ độ.
 * @param {number} a @param {number} b @returns {[number, number]} */
const separateLabels = (a, b) => {
  const shift = Math.max(0, LABEL_HEIGHT + 2 - (b - a)) / 2;
  return [a - shift, b + shift];
};

/** @typedef {{ c: ReadChartCandle, k: number, ox: number, oy: number, w: number, h: number }} EditorLens */

/** Mô hình nghiệp vụ chỉnh sửa chuỗi nến đọc từ ảnh: giữ bất biến OHLC và lịch sử hoàn tác độc lập với DOM. */
export class CandleDocument {
  /** @type {PhotoSheetLike} */ #sheet;
  /** @type {CandleDocSnapshot[]} */ history = [];

  /** @param {PhotoSheetLike} sheet */
  constructor(sheet) {
    this.#sheet = sheet;
  }

  get candles() {
    return this.#sheet.candles;
  }

  get canDelete() {
    return this.#sheet.candles.length > MIN_CANDLES;
  }

  reset() {
    this.history = [];
  }

  /** Chụp bản sao sâu hiện tại vào ngăn xếp hoàn tác (giới hạn MAX_UNDO bước).
   * @param {number} sel @returns {CandleDocSnapshot} */
  save(sel) {
    const snap = { candles: this.#sheet.candles.map(c => ({ ...c })), sel };
    this.history.push(snap);
    if (this.history.length > MAX_UNDO) this.history.shift();
    return snap;
  }

  /** Hoàn tác một bước, trả về vị trí nến cần chọn lại hoặc null nếu hết lịch sử.
   * @returns {number | null} */
  popUndo() {
    const prev = this.history.pop();
    if (!prev) return null;
    this.#sheet.candles = prev.candles;
    return prev.sel;
  }

  /** Huỷ bản chụp vừa tạo và khôi phục một cây nến khi thao tác kéo bị trình duyệt cắt ngang.
   * @param {CandleDocSnapshot | undefined} snap @param {number} index @param {ReadChartCandle} target */
  cancelSnapshot(snap, index, target) {
    if (this.history.at(-1) === snap) this.history.pop();
    const saved = snap?.candles[index];
    if (saved) Object.assign(target, saved);
  }

  /** Bốn mức giá theo thứ tự từ trên xuống: 0 Cao, 1 Đỉnh thân, 2 Đáy thân, 3 Thấp.
   * @param {ReadChartCandle} c @returns {[[string, number], [string, number], [string, number], [string, number]]} */
  levelsOf(c) {
    const up = c.c >= c.o;
    return [
      ['Cao', c.h],
      [up ? 'Đóng' : 'Mở', Math.max(c.o, c.c)],
      [up ? 'Mở' : 'Đóng', Math.min(c.o, c.c)],
      ['Thấp', c.l],
    ];
  }

  /** Dịch một mức giá mà luôn bảo toàn bất biến h >= max(o, c) >= min(o, c) >= l và không đảo chiều khi ép thân về 0.
   * @param {ReadChartCandle} c @param {boolean} up @param {number} levelIdx @param {number} value */
  adjustLevel(c, up, levelIdx, value) {
    if (!Number.isFinite(value)) return;
    const hiKey = /** @type {'c' | 'o'} */ (up ? 'c' : 'o');
    const loKey = /** @type {'c' | 'o'} */ (up ? 'o' : 'c');
    if (levelIdx === 0) c.h = Math.max(value, c[hiKey]);
    else if (levelIdx === 1) c[hiKey] = Math.max(value, c[loKey]);
    else if (levelIdx === 2) c[loKey] = Math.min(value, c[hiKey]);
    else c.l = Math.min(value, c[loKey]);
    c.h = Math.max(c.h, c[hiKey]);
    c.l = Math.min(c.l, c[loKey]);
    c.guess = false;
  }

  /** Đảo chiều mở/đóng của nến tại vị trí index. @param {number} index @returns {boolean} */
  flip(index) {
    const c = this.#sheet.candles[index];
    if (!c) return false;
    this.save(index);
    const prevOpen = c.o;
    c.o = c.c;
    c.c = prevOpen;
    c.guess = false;
    return true;
  }

  /** Xoá nến tại vị trí index nếu còn nhiều hơn MIN_CANDLES. @param {number} index @returns {number | null} */
  removeAt(index) {
    if (!this.canDelete || index < 0 || index >= this.#sheet.candles.length) return null;
    this.save(index);
    this.#sheet.candles.splice(index, 1);
    return Math.min(index, this.#sheet.candles.length - 1);
  }

  /** Chèn một nến mới ngay sau vị trí index. @param {number} index @returns {number | null} */
  insertAfter(index) {
    const current = this.#sheet.candles[index];
    if (!current) return null;
    this.save(index);
    const next = this.#sheet.candles[index + 1];
    const nextIndex = index + 1;
    const inserted = {
      x: next ? (current.x + next.x) / 2 : current.x + this.#sheet.pitch,
      o: current.c,
      h: current.c + 2,
      l: current.c - 2,
      c: current.c,
      guess: true,
    };
    this.#sheet.candles.splice(nextIndex, 0, inserted);
    return nextIndex;
  }
}

export class Editor {
  #scope = new Scope();
  /** @type {PhotoSheetLike} */ sheet;
  /** @type {CandleDocument} */ doc;
  /** @type {() => void} */ redraw;
  /** @type {() => void} */ edited;
  /** @type {(opts?: FocusOptions) => void} */ leave;
  /** @type {HTMLCanvasElement} */ box;
  sel = -1;
  level = 0;
  /** @type {EditorLens | null} */ lens = null;
  /** @type {{ up: boolean } | null} */ nudge = null;

  /** @param {PhotoSheetLike} sheet @param {{ redraw: () => void, edited: () => void, leave: (opts?: FocusOptions) => void }} callbacks */
  constructor(sheet, { redraw, edited, leave }) {
    this.sheet = sheet;
    this.doc = new CandleDocument(sheet);
    this.redraw = redraw;
    this.edited = edited;
    this.leave = leave;
    this.box = /** @type {HTMLCanvasElement} */ ($('loupe'));
    this.reset();

    this.#scope.on(this.box, 'pointerdown', /** @param {PointerEvent} e */ e => this.#grab(e));
    this.#scope.on(this.box, 'keydown', /** @param {KeyboardEvent} e */ e => this.#tune(e));
    /** @param {Event} e */
    const stopPinch = e => { if (e.cancelable) e.preventDefault(); };
    for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) this.#scope.on(this.box, ev, stopPinch, { passive: false });
    this.#scope.on(this.box, 'touchmove', /** @param {TouchEvent} e */ e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
    this.#scope.on(this.box, 'focus', () => redraw());
    this.#scope.on(this.box, 'blur', () => {
      this.nudge = null;
      redraw();
    });

    const prevBtn = $('ed-prev'), nextBtn = $('ed-next'), doneBtn = $('ed-done');
    const flipBtn = $('ed-flip'), delBtn = $('ed-del'), addBtn = $('ed-add'), undoBtn = $('ed-undo');
    prevBtn.onclick = () => this.select(this.sel - 1);
    nextBtn.onclick = () => this.select(this.sel + 1);
    doneBtn.onclick = () => {
      this.select(-1);
      leave({ preventScroll: true });
    };
    flipBtn.onclick = () => {
      this.nudge = null;
      if (this.doc.flip(this.sel)) this.#changed();
    };
    delBtn.onclick = () => {
      this.nudge = null;
      const nextSel = this.doc.removeAt(this.sel);
      if (nextSel !== null) {
        this.sel = nextSel;
        this.#changed();
      }
    };
    addBtn.onclick = () => {
      this.nudge = null;
      const nextSel = this.doc.insertAfter(this.sel);
      if (nextSel !== null) {
        this.sel = nextSel;
        this.#changed();
      }
    };
    undoBtn.onclick = () => {
      this.nudge = null;
      const prevSel = this.doc.popUndo();
      if (prevSel !== null) {
        this.sel = prevSel;
        this.#changed();
      }
    };
    this.#scope.add(() => {
      prevBtn.onclick = nextBtn.onclick = doneBtn.onclick = flipBtn.onclick = delBtn.onclick = addBtn.onclick = undoBtn.onclick = null;
    });
  }

  destroy() {
    this.reset();
    this.#scope.destroy();
  }

  [DISPOSE]() { this.destroy(); }

  get undo() {
    return this.doc.history;
  }

  set undo(items) {
    this.doc.history = items;
  }

  reset() {
    this.sel = -1;
    this.level = 0;
    this.lens = null;
    this.nudge = null;
    this.doc.reset();
    $('editor').hidden = true;
    put($('ed-name'), '');
    put($('say'), '');
  }

  get candle() {
    return this.doc.candles[this.sel];
  }

  /** @param {number} index */
  select(index) {
    const { candles } = this.doc;
    const clamped = Math.max(-1, Math.min(candles.length - 1, index));
    if (clamped !== this.sel) this.nudge = null;
    this.sel = clamped;
    $('editor').hidden = clamped < 0;
    const current = clamped >= 0 ? candles[clamped] : undefined;
    if (current) {
      $('ed-name').textContent = `Nến ${clamped + 1}/${candles.length}${current.guess ? ' · đoán' : ''}`;
      /** @type {HTMLButtonElement} */ ($('ed-prev')).disabled = clamped === 0;
      /** @type {HTMLButtonElement} */ ($('ed-next')).disabled = clamped === candles.length - 1;
      /** @type {HTMLButtonElement} */ ($('ed-undo')).disabled = !this.doc.history.length;
      /** @type {HTMLButtonElement} */ ($('ed-del')).disabled = !this.doc.canDelete;
    }
    this.redraw();
  }

  #changed() {
    this.edited();
    this.select(this.sel);
  }

  /** Tính khung phóng to quanh nến đang chọn; trả null nếu khung 0x0 để tránh chia 0.
   * @returns {EditorLens | null} */
  #lens() {
    const c = this.candle;
    if (!c) return null;
    const { pitch } = this.sheet;
    const w = this.box.clientWidth;
    const h = this.box.clientHeight;
    const tall = Math.max(c.h - c.l, pitch * 3) * 1.5;
    const k = Math.min(h / tall, w / (pitch * 5));
    if (!Number.isFinite(k) || !(k > 0)) return null;
    return { c, k, ox: c.x - w / 2 / k, oy: -(c.h + c.l) / 2 - h / 2 / k, w, h };
  }

  draw() {
    if (this.sel < 0) return;
    const lens = this.lens || this.#lens();
    const { image, width } = this.sheet;
    if (!lens || !image) return;

    const { c, k, ox, oy, w, h } = lens;
    const { g } = fit(this.box);
    const showFocus = this.box.matches(':focus-visible');
    const levels = this.doc.levelsOf(c);
    const ys = /** @type {[number, number, number, number]} */ (levels.map(([, v]) => (-v - oy) * k));
    const [highTag, lowTag] = separateLabels(ys[0], ys[3]);
    const [topTag, botTag] = separateLabels(ys[1], ys[2]);
    const tagYs = [highTag, topTag, botTag, lowTag];

    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(image, -ox * k, -oy * k, image.width * k, image.height * k);
    outline(g, c, width, { k, ox, oy, line: 2 });
    g.font = `600 ${FONT}`;
    g.textBaseline = 'middle';

    levels.forEach(([label], idx) => {
      const y = /** @type {number} */ (ys[idx]);
      const tagY = /** @type {number} */ (tagYs[idx]);
      const isLeft = idx === 1 || idx === 2;
      const x = isLeft ? 8 : w - 8;
      const active = showFocus && idx === this.level;
      g.strokeStyle = active ? MARKS.chosen : MARKS.read;
      g.lineWidth = active ? 2 : 1;
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(isLeft ? 0 : w / 2, y);
      g.lineTo(isLeft ? w / 2 : w, y);
      g.stroke();
      g.setLineDash([]);
      const tw = g.measureText(label).width + 12;
      g.fillStyle = active ? MARKS.chosen : MARKS.read;
      g.fillRect(isLeft ? x - 4 : x - tw + 4, tagY - LABEL_HEIGHT / 2, tw, LABEL_HEIGHT);
      g.fillStyle = MARKS.text;
      g.textAlign = isLeft ? 'left' : 'right';
      g.fillText(label, isLeft ? x + 2 : x - 2, tagY);
    });

    const activeLevel = levels[this.level];
    if (activeLevel) {
      put($('say'), `Đang chỉnh vạch ${activeLevel[0]}. Kéo vạch, hoặc dùng phím mũi tên: lên, xuống để dời, trái, phải để sang vạch khác. Enter để về ảnh, Esc để xong.`);
    }
  }

  /** @param {PointerEvent} e */
  #grab(e) {
    if (this.sel < 0 || !e.isPrimary || e.button) return;
    const lens = this.#lens();
    if (!lens) return;
    e.preventDefault();
    holdPointer(this.box, e.pointerId);
    this.nudge = null;
    const snap = this.doc.save(this.sel);
    this.lens = lens;

    const { c, k, oy, w } = lens;
    const rect = this.box.getBoundingClientRect();
    const up = c.c >= c.o;
    const levels = this.doc.levelsOf(c);
    const stillActive = () => this.candle === c && this.lens === lens;
    /** @param {PointerEvent} ev */
    const priceAt = ev => -((ev.clientY - rect.top) / k + oy);
    const p0 = priceAt(e);
    /** @param {0 | 1 | 2 | 3} idx */
    const dist = idx => Math.abs(levels[idx][1] - p0);
    const [topIdx, botIdx] = /** @type {[0 | 1 | 2 | 3, 0 | 1 | 2 | 3]} */ (
      e.clientX - rect.left > w / 2 ? [0, 3] : [1, 2]
    );
    const picked = /** @type {0 | 1 | 2 | 3} */ (
      p0 >= levels[topIdx][1] || (p0 > levels[botIdx][1] && dist(topIdx) <= dist(botIdx)) ? topIdx : botIdx
    );
    this.level = picked;

    track(
      this.box,
      e,
      moveEv => {
        if (!stillActive()) return;
        this.doc.adjustLevel(c, up, picked, levels[picked][1] + priceAt(moveEv) - p0);
        this.redraw();
      },
      how => {
        if (!stillActive()) {
          if (this.lens === lens) this.lens = null;
          return;
        }
        this.lens = null;
        if (how === 'cancel') {
          this.doc.cancelSnapshot(snap, this.sel, c);
          this.redraw();
          return;
        }
        if (how === 'tap') this.doc.adjustLevel(c, up, picked, p0);
        this.#changed();
      },
    );
  }

  /** @param {KeyboardEvent} e */
  #tune(e) {
    const way = WAY[e.key];
    if (this.sel < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' || e.key === 'Enter') {
      this.nudge = null;
      if (e.key === 'Escape') this.select(-1);
      this.leave();
    } else if (way?.[0]) {
      this.level = Math.max(0, Math.min(3, this.level + way[0]));
      this.nudge = null;
      this.redraw();
    } else if (way) {
      const lens = this.#lens();
      if (!lens) return;
      const { c, k } = lens;
      if (!this.nudge) {
        this.doc.save(this.sel);
        this.nudge = { up: c.c >= c.o };
      }
      const lv = this.doc.levelsOf(c)[this.level];
      if (!lv) return;
      const step = (e.shiftKey ? 10 : 1) / k;
      this.doc.adjustLevel(c, this.nudge.up, this.level, lv[1] - way[1] * step);
      this.#changed();
    } else {
      return;
    }
    e.preventDefault();
  }
}

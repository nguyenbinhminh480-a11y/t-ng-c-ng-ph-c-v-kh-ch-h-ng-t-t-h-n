// Mô hình chỉnh sửa nến (CandleDocument) tách khỏi khung phóng to Canvas/DOM (Editor).
import { DISPOSE, Scope } from '../core/scope.js';
import { $, put } from './dom.js';
import { computeEditorLens, handleEditorKey, renderEditorLoupe, startEditorDrag } from './editor-gesture.js';

const MAX_UNDO = 50;
const MIN_CANDLES = 5;

/** @typedef {import('./editor-gesture.js').EditorLens} EditorLens */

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

    const gestureOps = {
      computeLens: () => computeEditorLens(this.candle, this.sheet.pitch, this.box),
      changed: () => this.#changed(),
    };
    this.#scope.on(this.box, 'pointerdown', /** @param {PointerEvent} e */ e => startEditorDrag(e, this, gestureOps));
    this.#scope.on(this.box, 'keydown', /** @param {KeyboardEvent} e */ e => handleEditorKey(e, this, gestureOps));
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

  draw() {
    if (this.sel < 0) return;
    const lens = this.lens || computeEditorLens(this.candle, this.sheet.pitch, this.box);
    if (!lens) return;
    renderEditorLoupe(this.box, lens, this.sheet, this.doc, this.level);
  }
}

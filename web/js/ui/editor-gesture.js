// Kính lúp phóng to Canvas 2D và bộ điều khiển kéo vạch / phím mũi tên cho Editor.
import { $, holdPointer, put, track, WAY } from './dom.js';
import { fit } from './draw.js';
import { FONT, MARKS, outline } from './photo-marks.js';

const LABEL_HEIGHT = 20;

/** @typedef {{ c: ReadChartCandle, k: number, ox: number, oy: number, w: number, h: number }} EditorLens */

/** Đẩy hai nhãn sát nhau ra hai phía để không đè chữ; vạch giá giữ nguyên toạ độ.
 * @param {number} a @param {number} b @returns {[number, number]} */
export const separateLabels = (a, b) => {
  const shift = Math.max(0, LABEL_HEIGHT + 2 - (b - a)) / 2;
  return [a - shift, b + shift];
};

/** Tính khung phóng to quanh nến đang chọn; trả null nếu khung 0x0 để tránh chia 0.
 * @param {ReadChartCandle | undefined} c @param {number} pitch @param {HTMLCanvasElement} box @returns {EditorLens | null} */
export function computeEditorLens(c, pitch, box) {
  if (!c) return null;
  const w = box.clientWidth;
  const h = box.clientHeight;
  const tall = Math.max(c.h - c.l, pitch * 3) * 1.5;
  const k = Math.min(h / tall, w / (pitch * 5));
  if (!Number.isFinite(k) || !(k > 0)) return null;
  return { c, k, ox: c.x - w / 2 / k, oy: -(c.h + c.l) / 2 - h / 2 / k, w, h };
}

/** @typedef {{
 *   levelsOf(c: ReadChartCandle): [[string, number], [string, number], [string, number], [string, number]],
 *   save(sel: number): CandleDocSnapshot,
 *   adjustLevel(c: ReadChartCandle, up: boolean, levelIdx: number, value: number): void,
 *   cancelSnapshot(snap: CandleDocSnapshot | undefined, index: number, target: ReadChartCandle): void,
 * }} CandleDocLike */

/** Kết xuất ảnh phóng to, khung nến và 4 vạch giá có nhãn không chồng lên kính lúp.
 * @param {HTMLCanvasElement} box @param {EditorLens} lens @param {PhotoSheetLike} sheet
 * @param {CandleDocLike} doc @param {number} activeIdx */
export function renderEditorLoupe(box, lens, sheet, doc, activeIdx) {
  const { image, width } = sheet;
  if (!image) return;

  const { c, k, ox, oy, w, h } = lens;
  const { g } = fit(box);
  const showFocus = box.matches(':focus-visible');
  const levels = doc.levelsOf(c);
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
    const active = showFocus && idx === activeIdx;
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

  const activeLevel = levels[activeIdx];
  if (activeLevel) {
    put($('say'), `Đang chỉnh vạch ${activeLevel[0]}. Kéo vạch, hoặc dùng phím mũi tên: lên, xuống để dời, trái, phải để sang vạch khác. Enter để về ảnh, Esc để xong.`);
  }
}

/** @typedef {{
 *   sel: number,
 *   level: number,
 *   lens: EditorLens | null,
 *   nudge: { up: boolean } | null,
 *   box: HTMLCanvasElement,
 *   doc: CandleDocLike,
 *   readonly candle: ReadChartCandle | undefined,
 *   redraw(): void,
 *   select(index: number): void,
 *   leave(opts?: FocusOptions): void,
 * }} EditorGestureHost */

/** @typedef {{ computeLens: () => EditorLens | null, changed: () => void }} EditorGestureOps */

/** Xử lý thao tác chạm/kéo một trong 4 vạch giá trên kính lúp.
 * @param {PointerEvent} e @param {EditorGestureHost} host @param {EditorGestureOps} ops */
export function startEditorDrag(e, host, ops) {
  if (host.sel < 0 || !e.isPrimary || e.button) return;
  const lens = ops.computeLens();
  if (!lens) return;
  e.preventDefault();
  holdPointer(host.box, e.pointerId);
  host.nudge = null;
  const snap = host.doc.save(host.sel);
  host.lens = lens;

  const { c, k, oy, w } = lens;
  const rect = host.box.getBoundingClientRect();
  const up = c.c >= c.o;
  const levels = host.doc.levelsOf(c);
  const stillActive = () => host.candle === c && host.lens === lens;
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
  host.level = picked;

  track(
    host.box,
    e,
    moveEv => {
      if (!stillActive()) return;
      host.doc.adjustLevel(c, up, picked, levels[picked][1] + priceAt(moveEv) - p0);
      host.redraw();
    },
    how => {
      if (!stillActive()) {
        if (host.lens === lens) host.lens = null;
        return;
      }
      host.lens = null;
      if (how === 'cancel') {
        host.doc.cancelSnapshot(snap, host.sel, c);
        host.redraw();
        return;
      }
      if (how === 'tap') host.doc.adjustLevel(c, up, picked, p0);
      ops.changed();
    },
  );
}

/** Xử lý phím mũi tên, Enter và Escape để tinh chỉnh vạch giá trên kính lúp.
 * @param {KeyboardEvent} e @param {EditorGestureHost} host @param {EditorGestureOps} ops */
export function handleEditorKey(e, host, ops) {
  const way = WAY[e.key];
  if (host.sel < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' || e.key === 'Enter') {
    host.nudge = null;
    if (e.key === 'Escape') host.select(-1);
    host.leave();
  } else if (way?.[0]) {
    host.level = Math.max(0, Math.min(3, host.level + way[0]));
    host.nudge = null;
    host.redraw();
  } else if (way) {
    const lens = ops.computeLens();
    if (!lens) return;
    const { c, k } = lens;
    if (!host.nudge) {
      host.doc.save(host.sel);
      host.nudge = { up: c.c >= c.o };
    }
    const lv = host.doc.levelsOf(c)[host.level];
    if (!lv) return;
    const step = (e.shiftKey ? 10 : 1) / k;
    host.doc.adjustLevel(c, host.nudge.up, host.level, lv[1] - way[1] * step);
    ops.changed();
  } else {
    return;
  }
  e.preventDefault();
}

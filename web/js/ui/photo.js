// Vùng làm việc với ảnh chart: hiện ảnh, khoanh vùng, chỉ màu nến, đọc nến, chọn một nến để sửa (editor.js).
// Việc gì cũng làm được bằng cả ba cách: kéo, chạm từng điểm, hoặc chỉ dùng bàn phím.
import { UserError } from '../core/candles.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { $, holdPointer, track, WAY } from './dom.js';
import { fit } from './draw.js';
import { Editor } from './editor.js';
import { MARKS, outline } from './photo-marks.js';
import { int } from './format.js';
import { closePopovers } from './popover.js';

/** @param {number} v @param {number} hi */
const clip = (v, hi) => Math.max(0, Math.min(hi, v));
const MAX_SIDE = 2400;
const PICK_RADIUS_PX = 4;
const MOST = 60e6; // MOST điểm ảnh: ảnh chụp 50 triệu điểm của điện thoại vẫn mở được
const MEM_ERR = 'Trình duyệt không đủ bộ nhớ để mở ảnh này.';
/** @type {Record<'null' | 'crop' | 'pick', readonly string[]>} */
const HINT = {
  null: [globalThis.matchMedia?.('(hover:hover)').matches ? 'Dán (Ctrl+V) hoặc thả ảnh · xử lý tại máy' : 'Ảnh được đọc ngay trên máy này'], // máy cảm ứng không có Ctrl, không thả ảnh vào được
  crop: ['Kéo trên ảnh hoặc chạm hai góc đối diện để khoanh vùng có nến.', 'Chạm vào góc đối diện.'],
  pick: ['Chạm vào thân nến TĂNG, rồi chạm vào thân nến GIẢM.', 'Đã nhận màu tăng · chạm vào thân nến GIẢM.'],
};
const KEYS = ' Phím mũi tên dời dấu cộng, giữ Shift đi nhanh, Enter chọn, Esc huỷ.';

/** Khổ ảnh, xem từ phần đầu tệp chứ chưa mở hẳn: một tệp 25 KB có thể mở ra 200 triệu điểm, tốn 800 MB và làm chết trang trên điện thoại.
 * @param {Blob} blob @returns {Promise<[number, number]>} */
async function extent(blob) {
  let url = '';
  try {
    const img = new Image();
    url = URL.createObjectURL(blob);
    await new Promise(ok => {
      img.onload = img.onerror = ok;
      img.src = url;
    });
    return [img.naturalWidth, img.naturalHeight];
  } catch {
    return [0, 0]; // không xem được thì để bước mở hẳn quyết định
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** @typedef {'crop' | 'pick' | null} PhotoMode */

export class Photo {
  #scope = new Scope();
  #inWorker = false;
  job = 0;
  /** @type {HTMLCanvasElement | null} */ image = null;
  /** @type {CropRect | null} */ crop = null;
  /** @type {ReadChartCandle[]} */ candles = [];
  /** @type {ColorPair | null} */ colors = null;
  fixed = false;
  /** @type {PhotoMode} */ mode = null;
  /** @type {{ from: [number, number], box?: CropRect } | null} */ draft = null;
  /** @type {RgbTuple[]} */ picks = [];
  /** @type {[number, number] | null} */ cursor = null;
  reading = false;
  pitch = 0;
  width = 0;
  /** @type {[number, number] | null} */ span = null;
  /** @type {string[] | undefined} */ warnings;

  /** onChange(lỗi hoặc null, vừa đọc lại ảnh hay chỉ sửa nến); onWait(): vừa bắt đầu hoặc vừa xong việc đọc; onMode(m): đang 'crop', 'pick' hay null.
   * @param {WorkerPoolLike} pool @param {(err: unknown, fresh: boolean) => void} onChange @param {() => void} onWait @param {(mode: PhotoMode) => void} [onMode] */
  constructor(pool, onChange, onWait, onMode) {
    this.pool = pool; this.onChange = onChange; this.onWait = onWait; this.onMode = onMode;
    this.canvas = /** @type {HTMLCanvasElement} */ ($('shot'));
    this.editor = new Editor(this, { redraw: () => this.draw(), edited: () => this.onChange(null, false), leave: how => this.canvas.focus(how) });
    this.#scope.add(() => this.editor.destroy());
    this.reset();
    this.#scope.on(this.canvas, 'pointerdown', /** @param {PointerEvent} e */ e => this.#down(e));
    this.#scope.on(this.canvas, 'keydown', /** @param {KeyboardEvent} e */ e => this.#keys(e));
    const parent = this.canvas.parentElement;
    if (parent && typeof ResizeObserver === 'function') this.#scope.observe(new ResizeObserver(() => this.draw())).observe(parent);
    // Bấm nút bằng bàn phím (detail = 0) thì hiện dấu cộng ở giữa ảnh để dời bằng phím mũi tên.
    for (const m of /** @type {const} */ (['crop', 'pick'])) {
      const btn = $(m);
      btn.onclick = e => { if (this.image && !this.reading) this.#mode(this.mode === m ? null : m, e.detail ? null : this.#middle()); };
      this.#scope.add(() => { btn.onclick = null; });
    }
    const wholeBtn = $('whole'), swapBtn = $('swap'), marksEl = $('show-marks');
    wholeBtn.onclick = () => { if (this.image && !this.reading) { this.crop = null; void this.read(); } };
    swapBtn.onclick = () => {
      closePopovers();
      if (this.image && !this.reading && this.colors) { this.colors = [this.colors[1], this.colors[0]]; this.fixed = true; void this.read(); }
    };
    marksEl.onchange = () => this.draw();
    this.#scope.add(() => { wholeBtn.onclick = swapBtn.onclick = marksEl.onchange = null; });
  }

  destroy() {
    this.clear();
    this.#scope.destroy();
  }

  [DISPOSE]() { this.destroy(); }

  reset() {
    if (this.image) this.image.width = this.image.height = 0; // giải phóng bộ đệm GPU của ảnh cũ ngay (nhất là trên iOS Safari)
    this.image = this.crop = this.colors = this.span = null;
    this.candles = []; this.fixed = false; this.pitch = this.width = 0; this.warnings = undefined;
    this.editor.reset();
    this.#mode(null);
    $('aim').hidden = true;
    this.canvas.style.height = '';
  }

  // Khoá phiên hay xoá dữ liệu máy: điểm ảnh cũng không được ở lại trên màn.
  clear() {
    this.#advance();
    this.reset();
    this.#wait(false);
    for (const c of [this.canvas, this.editor.box]) {
      if (c.width && c.height) c.getContext?.('2d')?.clearRect(0, 0, c.width, c.height);
    }
  }

  /** @returns {[number, number]} */
  #middle() {
    return this.image ? [Math.round(this.image.width / 2), Math.round(this.image.height / 2)] : [0, 0];
  }

  /** Trong lúc đọc: báo cho người dùng và khoá nút tìm, để không tìm nhầm bằng nến của ảnh cũ. @param {boolean} on */
  #wait(on) {
    this.reading = on;
    $('shot-wait').hidden = !on;
    this.onWait();
  }

  // Tăng thế hệ công việc chung cho cả open() lẫn read(); chỉ dừng worker khi thật sự đang chạy để giữ worker ấm.
  #advance() {
    const id = ++this.job;
    if (this.#inWorker) {
      this.#inWorker = false;
      this.pool.stop('read');
    }
    return id;
  }

  /** @param {Blob} blob */
  async open(blob) {
    const id = this.#advance();
    /** @type {ImageBitmap | null} */
    let bmp = null;
    /** @type {HTMLCanvasElement | null} */
    let c = null;
    this.#wait(true);
    try {
      const [w, h] = await extent(blob);
      const tooBig = w * h > MOST;
      if (!tooBig) {
        try { bmp = await createImageBitmap(blob); } catch { bmp = null; }
      }
      if (id !== this.job) return; // người dùng đã chọn ảnh khác
      if (tooBig) throw new UserError(`Ảnh này quá lớn, ${int(w)}×${int(h)} điểm. Hãy chụp màn hình phần chart rồi dùng ảnh đó.`);
      if (!bmp || !bmp.width || !bmp.height) throw new UserError('Không mở được tệp này. Hãy chọn ảnh PNG, JPEG hoặc WebP.');
      const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) throw new UserError(MEM_ERR);
      g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    } catch (e) {
      if (c) c.width = c.height = 0;
      if (id === this.job) this.#wait(false);
      throw e;
    } finally { bmp?.close?.(); }
    if (id !== this.job) {
      if (c) c.width = c.height = 0;
      return;
    }
    this.reset(); this.image = c;
    await this.read(id);
  }

  /** @param {number} [id] */
  async read(id = this.#advance()) {
    if (!this.image) {
      if (id === this.job && this.reading) this.#wait(false);
      return;
    }
    this.#wait(true);
    try {
      this.#mode(null); this.editor.select(-1); this.editor.undo = [];
      $('whole').hidden = !this.crop; this.draw();
      const { width, height } = this.image, ctx = this.image.getContext('2d');
      if (!ctx) throw new UserError(MEM_ERR);
      let first = ctx.getImageData(0, 0, width, height).data;
      this.#inWorker = true;
      const r = await /** @type {Promise<ReadChartResult>} */ (
        this.pool.run('read', () => [{ width, height, data: first.byteLength ? first : (first = ctx.getImageData(0, 0, width, height).data) }, this.crop, this.fixed ? this.colors : null])
      );
      if (id !== this.job) return;
      this.#inWorker = false; this.candles = r.candles; this.pitch = r.pitch; this.width = r.width;
      this.colors = [r.colors.up, r.colors.down]; this.warnings = r.warnings;
      this.onChange(null, true);
    } catch (e) {
      if (id !== this.job) return;
      this.#inWorker = false; this.candles = []; this.onChange(e, true);
    } finally {
      if (id === this.job) {
        this.#inWorker = false; this.#wait(false);
        try { this.draw(); } catch { /* lỗi ngữ cảnh khung vẽ đã được xử lý ở catch */ }
      }
    }
  }

  /** @param {number} a @param {number} b */
  setSpan(a, b) { this.span = [a, b]; this.draw(); }

  // Thôi khoanh hay thôi chỉ màu. -> false nếu đang không làm việc nào trong hai việc đó
  quit() { const { mode } = this; if (mode) this.#mode(null); return !!mode; }
  /** cursor: dấu cộng dời bằng bàn phím; null khi dùng chuột hay ngón tay.
   * @param {PhotoMode} m @param {[number, number] | null} [cursor] */
  #mode(m, cursor = null) {
    if (m) closePopovers();
    this.mode = m; this.cursor = cursor; this.draft = null; this.picks = [];
    for (const k of ['crop', 'pick']) $(k).setAttribute('aria-pressed', String(k === m));
    $('hint').classList.toggle('active', !!m);
    this.canvas.style.touchAction = m === 'crop' ? 'none' : 'manipulation';
    this.canvas.style.cursor = m ? 'crosshair' : 'pointer';
    this.#ask(0); this.onMode?.(m);
    if (m) { this.editor.select(-1); this.canvas.scrollIntoView({ block: 'nearest' }); } else this.draw();
    if (cursor) { this.canvas.focus({ preventScroll: true }); $('aim').scrollIntoView({ block: 'nearest' }); }
  }
  /** @param {number} step */
  #ask(step) { $('hint').textContent = (HINT[this.mode ?? 'null'][step] ?? '') + (this.cursor ? KEYS : ''); }

  /** @param {PointerEvent} e @returns {[number, number]} */
  #at(e) {
    const r = this.canvas.getBoundingClientRect();
    const k = (this.image?.width ?? 0) / (r.width || 1);
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  }

  /** @param {PointerEvent} e */
  #down(e) {
    if (!this.image || this.reading || !e.isPrimary || e.button) return;
    const p = this.#at(e);
    const { mode } = this;
    const still = () => this.mode === mode; // có thể đã bấm Esc hay đổi ảnh giữa chừng
    /** @type {{ from: [number, number], box?: CropRect } | undefined} */
    let own;
    if (mode === 'crop') {
      e.preventDefault();
      holdPointer(this.canvas, e.pointerId);
    }
    track(
      this.canvas,
      e,
      m => {
        if (mode === 'crop' && still()) {
          own ??= this.draft = { from: p };
          this.#frame(this.#at(m));
        }
      },
      how => {
        if (!still()) return;
        if (how === 'tap') this.#tap(p);
        else if (mode === 'crop') {
          if (how === 'drag') this.#cut();
          else this.#mode('crop');
        }
      },
    );
  }

  /** @param {KeyboardEvent} e */
  #keys(e) {
    const { editor } = this;
    const way = WAY[e.key];
    const enter = e.key === 'Enter' || e.key === ' ';
    const last = this.candles.length - 1;
    if (!this.image || this.reading || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && (this.mode || editor.sel >= 0)) {
      if (!this.quit()) editor.select(-1);
    } else if (this.mode && way) {
      const { width: W, height: H } = this.image;
      const step = Math.max(1, Math.round(W / 400)) * (e.shiftKey ? 10 : 1);
      const [x, y] = this.cursor ?? this.#middle();
      this.cursor = [clip(x + way[0] * step, W - 1), clip(y + way[1] * step, H - 1)];
      if (this.draft) this.#frame(this.cursor);
      else this.draw();
      $('aim').scrollIntoView({ block: 'nearest' });
    } else if (this.mode && enter) {
      if (this.cursor && !e.repeat) this.#tap(this.cursor);
    } else if (this.mode || last < 0) return;
    else if (way?.[0]) editor.select(editor.sel < 0 ? (way[0] > 0 ? 0 : last) : clip(editor.sel + way[0], last));
    else if (e.key === 'Home' || e.key === 'End') editor.select(e.key === 'Home' ? 0 : last);
    else if (enter && editor.sel >= 0) editor.box.focus();
    else return;
    e.preventDefault();
  }

  /** Một lần chạm, dù bằng chuột, ngón tay hay phím Enter. @param {[number, number]} pt */
  #tap([x, y]) {
    if (this.mode === 'pick') {
      this.#pick(x, y);
      return;
    }
    if (this.mode === 'crop') {
      if (this.draft) {
        this.#frame([x, y]);
        this.#cut();
      } else {
        this.draft = { from: [x, y] };
        this.#ask(1);
      }
      return;
    }
    if (!this.candles.length) return;
    let best = 0;
    this.candles.forEach((c, i) => {
      const bestC = this.candles[best];
      if (bestC && Math.abs(c.x - x) < Math.abs(bestC.x - x)) best = i;
    });
    const chosen = this.candles[best];
    if (chosen && Math.abs(chosen.x - x) < this.pitch * 2) {
      this.editor.select(best);
      $('editor').scrollIntoView({ block: 'nearest' });
    }
  }

  /** Vùng đang khoanh, từ góc đầu tới điểm này. Vùng cũ còn nguyên cho tới khi khoanh xong. @param {[number, number]} pt */
  #frame([x, y]) {
    if (!this.draft || !this.image) return;
    const { draft, image: { width: W, height: H } } = this;
    const [a, b] = draft.from;
    const l = clip(Math.min(x, a), W);
    const r = clip(Math.max(x, a), W);
    const t = clip(Math.min(y, b), H);
    const u = clip(Math.max(y, b), H);
    draft.box = { x: l, y: t, w: r - l, h: u - t };
    this.draw();
  }
  #cut() {
    const box = this.draft?.box;
    if (!box || box.w < 24 || box.h < 24) {
      this.#mode('crop', this.cursor); // quá nhỏ, chắc là lỡ tay
      return;
    }
    this.crop = box;
    void this.read();
  }

  /** @param {number} x @param {number} y */
  #pick(x, y) {
    if (!this.image) return;
    const ctx = this.image.getContext('2d');
    if (!ctx) return;
    // Màu hay gặp nhất quanh điểm chạm (cắt đúng trong biên ảnh, đo khoảng cách từ đúng pixel chạm).
    const { width: W, height: H } = this.image;
    const cx = Math.round(clip(x, W - 1));
    const cy = Math.round(clip(y, H - 1));
    const x0 = Math.max(0, cx - PICK_RADIUS_PX);
    const y0 = Math.max(0, cy - PICK_RADIUS_PX);
    const w = Math.min(W, cx + PICK_RADIUS_PX + 1) - x0;
    const h = Math.min(H, cy + PICK_RADIUS_PX + 1) - y0;
    const d = ctx.getImageData(x0, y0, w, h).data;
    /** @type {Map<number, { n: number, c: RgbTuple }>} */
    const seen = new Map();
    const tx = cx - x0;
    const ty = cy - y0;
    for (let py = 0, i = 0; py < h; py++) {
      for (let px = 0; px < w; px++, i += 4) {
        if (d[i + 3] === 0) continue;
        /** @type {RgbTuple} */
        const c = [/** @type {number} */ (d[i]), /** @type {number} */ (d[i + 1]), /** @type {number} */ (d[i + 2])];
        const key = (c[0] >> 4) << 8 | (c[1] >> 4) << 4 | (c[2] >> 4);
        const s = seen.get(key) || { n: 0, c };
        s.n += 1 / (1 + Math.hypot(px - tx, py - ty));
        seen.set(key, s);
      }
    }
    const top = [...seen.values()].sort((a, b) => b.n - a.n)[0];
    if (!top) return;
    this.picks.push(top.c);
    if (this.picks.length < 2) {
      this.#ask(1);
      return;
    }
    const p0 = this.picks[0];
    const p1 = this.picks[1];
    if (!p0 || !p1) return;
    this.colors = [p0, p1];
    this.fixed = true;
    void this.read();
  }

  draw() {
    if (!this.image) return;
    const { image, candles, cursor } = this;
    const cw = this.canvas.parentElement?.clientWidth ?? 0;
    if (!cw) return;
    const cssH = cw * image.height / image.width;
    this.canvas.style.height = `${cssH}px`;
    const { g, w } = fit(this.canvas, cssH);
    const k = w / image.width;
    const H = image.height * k;
    g.drawImage(image, 0, 0, w, H);
    const aim = $('aim');
    aim.hidden = !cursor;
    if (cursor) {
      aim.style.left = `${cursor[0] * k}px`;
      aim.style.top = `${cursor[1] * k}px`;
    }
    const box = this.draft?.box ?? this.crop;
    if (box) {
      const { x, y, w: a, h: b } = box;
      g.fillStyle = MARKS.dim;
      g.beginPath();
      g.rect(0, 0, w, H);
      g.rect(x * k, y * k, a * k, b * k);
      g.fill('evenodd');
      g.strokeStyle = MARKS.text;
      g.lineWidth = 1.5;
      g.strokeRect(x * k, y * k, a * k, b * k);
    }
    if (!candles.length) return;
    if (/** @type {HTMLInputElement} */ ($('show-marks')).checked) {
      candles.forEach((c, i) => outline(g, c, this.width, { k, line: i === this.editor.sel ? 2.5 : 1 }));
    }
    const last = candles.length - 1;
    const [a, b] = this.span ?? [0, last];
    const half = this.pitch / 2;
    g.fillStyle = MARKS.dim;
    const leftC = candles[Math.min(a, last)];
    const rightC = candles[b];
    if (a > 0 && leftC) g.fillRect(0, 0, (leftC.x - half) * k, H);
    if (b < last && rightC) g.fillRect((rightC.x + half) * k, 0, w, H);
    this.editor.draw();
  }
}

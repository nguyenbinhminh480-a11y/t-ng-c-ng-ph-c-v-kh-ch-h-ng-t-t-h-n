// Vùng làm việc với ảnh chart: hiện ảnh, khoanh vùng, chỉ màu nến, đọc nến, chọn một nến để sửa (editor.js).
// Việc gì cũng làm được bằng cả ba cách: kéo, chạm từng điểm, hoặc chỉ dùng bàn phím.
import { $, track, WAY } from './dom.js';
import { fit, outline, MARKS } from './draw.js';
import { Editor } from './editor.js';
import { int } from './format.js';
import { closePopovers } from './popover.js';

const clip = (v, hi) => Math.max(0, Math.min(hi, v)), MAX_SIDE = 2400, PICK_RADIUS_PX = 4, MOST = 60e6; // MOST điểm ảnh: ảnh chụp 50 triệu điểm của điện thoại vẫn mở được
const HINT = {
  null: ['Dán (Ctrl+V) hoặc thả ảnh · xử lý tại máy'],
  crop: ['Kéo trên ảnh hoặc chạm hai góc đối diện để khoanh vùng có nến.', 'Chạm vào góc đối diện.'],
  pick: ['Chạm vào thân nến TĂNG, rồi chạm vào thân nến GIẢM.', 'Đã nhận màu tăng · chạm vào thân nến GIẢM.'],
};
const KEYS = ' Phím mũi tên dời dấu cộng, giữ Shift đi nhanh, Enter chọn, Esc huỷ.';

// Khổ ảnh, xem từ phần đầu tệp chứ chưa mở hẳn: một tệp 25 KB có thể mở ra 200 triệu điểm, tốn 800 MB và làm chết trang trên điện thoại.
async function extent(blob) {
  try {
    const img = new Image(), url = URL.createObjectURL(blob);
    await new Promise(ok => { img.onload = img.onerror = ok; img.src = url; }); URL.revokeObjectURL(url);
    return [img.naturalWidth, img.naturalHeight];
  } catch { return [0, 0]; } // không xem được thì để bước mở hẳn quyết định
}

export class Photo {
  #inWorker = false;
  // onChange(lỗi hoặc null, vừa đọc lại ảnh hay chỉ sửa nến); onWait(): vừa bắt đầu hoặc vừa xong việc đọc; onMode(m): đang 'crop', 'pick' hay null.
  constructor(pool, onChange, onWait, onMode) {
    Object.assign(this, { pool, onChange, onWait, onMode, job: 0, canvas: $('shot') });
    this.editor = new Editor(this, { redraw: () => this.draw(), edited: () => this.onChange(null, false), leave: how => this.canvas.focus(how) });
    this.reset();
    this.canvas.addEventListener('pointerdown', e => this.#down(e));
    this.canvas.addEventListener('keydown', e => this.#keys(e));
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement);
    // Bấm nút bằng bàn phím (detail = 0) thì hiện dấu cộng ở giữa ảnh để dời bằng phím mũi tên.
    for (const m of ['crop', 'pick']) $(m).onclick = e => { if (this.image && !this.reading) this.#mode(this.mode === m ? null : m, e.detail ? null : this.#middle()); };
    $('whole').onclick = () => { if (this.image && !this.reading) { this.crop = null; this.read(); } };
    $('swap').onclick = () => { closePopovers(); if (this.image && !this.reading && this.colors) { this.colors = [this.colors[1], this.colors[0]]; this.fixed = true; this.read(); } };
    $('show-marks').onchange = () => this.draw();
  }

  reset() {
    if (this.image) this.image.width = this.image.height = 0; // giải phóng bộ đệm GPU của ảnh cũ ngay (nhất là trên iOS Safari)
    Object.assign(this, { image: null, crop: null, candles: [], colors: null, fixed: false, mode: null, draft: null, picks: [], cursor: null });
    this.editor.reset();
  }
  #middle() { return [this.image.width, this.image.height].map(v => Math.round(v / 2)); }

  // Trong lúc đọc: báo cho người dùng và khoá nút tìm, để không tìm nhầm bằng nến của ảnh cũ.
  #wait(on) { this.reading = on; $('shot-wait').hidden = !on; this.onWait(); }

  // Tăng thế hệ công việc chung cho cả open() lẫn read(); chỉ dừng worker khi thật sự đang chạy để giữ worker ấm.
  #advance() {
    const id = ++this.job;
    if (this.#inWorker) { this.#inWorker = false; this.pool.stop?.('read'); }
    return id;
  }

  async open(blob) {
    const id = this.#advance();
    let bmp = null, c = null;
    this.#wait(true);
    try {
      const [w, h] = await extent(blob), tooBig = w * h > MOST;
      if (!tooBig) try { bmp = await createImageBitmap(blob); } catch { bmp = null; }
      if (id !== this.job) return; // người dùng đã chọn ảnh khác
      if (tooBig) throw new Error(`Ảnh này quá lớn, ${int(w)}×${int(h)} điểm. Hãy chụp màn hình phần chart rồi dùng ảnh đó.`);
      if (!bmp || !bmp.width || !bmp.height) throw new Error('Không mở được tệp này. Hãy chọn ảnh PNG, JPEG hoặc WebP.');
      const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) throw new Error('Trình duyệt không đủ bộ nhớ để mở ảnh này.');
      g.imageSmoothingQuality = 'high';
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
    } catch (e) {
      if (c) c.width = c.height = 0;
      if (id === this.job) this.#wait(false);
      throw e;
    } finally {
      bmp?.close?.();
    }
    this.reset();
    this.image = c;
    await this.read(id);
  }

  async read(id = this.#advance()) {
    const { width, height } = this.image;
    this.#mode(null); this.editor.select(-1); this.editor.undo = [];
    this.#wait(true); $('whole').hidden = !this.crop;
    this.draw();
    try {
      const data = this.image.getContext('2d').getImageData(0, 0, width, height);
      this.#inWorker = true;
      const r = await this.pool.run('read', [{ width, height, data: data.data }, this.crop, this.fixed ? this.colors : null]);
      if (id !== this.job) return;
      this.#inWorker = false;
      Object.assign(this, { candles: r.candles, pitch: r.pitch, width: r.width, colors: [r.colors.up, r.colors.down], warnings: r.warnings });
      this.onChange(null, true);
    } catch (e) {
      if (id !== this.job) return;
      this.#inWorker = false;
      this.candles = [];
      this.onChange(e, true);
    } finally {
      if (id === this.job) { this.#inWorker = false; this.#wait(false); this.draw(); }
    }
  }

  setSpan(a, b) { this.span = [a, b]; this.draw(); }

  // Thôi khoanh hay thôi chỉ màu. -> false nếu đang không làm việc nào trong hai việc đó
  quit() { const { mode } = this; if (mode) this.#mode(null); return !!mode; }
  // cursor: dấu cộng dời bằng bàn phím; null khi dùng chuột hay ngón tay.
  #mode(m, cursor = null) {
    if (m) closePopovers();
    Object.assign(this, { mode: m, cursor, draft: null, picks: [] });
    for (const k of ['crop', 'pick']) $(k).setAttribute('aria-pressed', k === m);
    $('hint').classList.toggle('active', !!m);
    this.canvas.style.touchAction = m === 'crop' ? 'none' : 'manipulation';
    this.canvas.style.cursor = m ? 'crosshair' : 'pointer';
    this.#ask(0);
    this.onMode?.(m);
    if (m) this.editor.select(-1); else this.draw();
    if (m) this.canvas.scrollIntoView({ block: 'nearest' });
    if (cursor) { this.canvas.focus({ preventScroll: true }); $('aim').scrollIntoView({ block: 'nearest' }); }
  }
  #ask(step) { $('hint').textContent = HINT[this.mode][step] + (this.cursor ? KEYS : ''); }

  #at(e) { const r = this.canvas.getBoundingClientRect(), k = this.image.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }

  #down(e) {
    if (!this.image || this.reading || !e.isPrimary || e.button) return;
    const p = this.#at(e), { mode } = this, still = () => this.mode === mode; // có thể đã bấm Esc hay đổi ảnh giữa chừng
    let own;
    if (mode === 'crop') { e.preventDefault(); this.canvas.setPointerCapture(e.pointerId); }
    track(this.canvas, e, m => { if (mode === 'crop' && still()) { own ??= this.draft = { from: p }; this.#frame(this.#at(m)); } }, how => {
      if (!still()) return;
      if (how === 'tap') this.#tap(p); else if (mode === 'crop') how === 'drag' ? this.#cut() : this.#mode('crop');
    });
  }

  #keys(e) {
    const { editor } = this, way = WAY[e.key], enter = e.key === 'Enter' || e.key === ' ', last = this.candles.length - 1;
    if (!this.image || this.reading || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && (this.mode || editor.sel >= 0)) this.quit() || editor.select(-1);
    else if (this.mode && way) {
      const { width: W, height: H } = this.image, step = Math.max(1, Math.round(W / 400)) * (e.shiftKey ? 10 : 1), [x, y] = this.cursor ?? this.#middle();
      this.cursor = [clip(x + way[0] * step, W - 1), clip(y + way[1] * step, H - 1)];
      if (this.draft) this.#frame(this.cursor); else this.draw();
      $('aim').scrollIntoView({ block: 'nearest' });
    } else if (this.mode && enter) { if (this.cursor && !e.repeat) this.#tap(this.cursor); }
    else if (this.mode || last < 0) return;
    else if (way?.[0]) editor.select(editor.sel < 0 ? (way[0] > 0 ? 0 : last) : clip(editor.sel + way[0], last));
    else if (e.key === 'Home' || e.key === 'End') editor.select(e.key === 'Home' ? 0 : last);
    else if (enter && editor.sel >= 0) editor.box.focus();
    else return;
    e.preventDefault();
  }

  // Một lần chạm, dù bằng chuột, ngón tay hay phím Enter.
  #tap([x, y]) {
    if (this.mode === 'pick') return this.#pick(x, y);
    if (this.mode === 'crop') {
      if (this.draft) { this.#frame([x, y]); this.#cut(); } else { this.draft = { from: [x, y] }; this.#ask(1); }
      return;
    }
    if (!this.candles.length) return;
    let best = 0;
    this.candles.forEach((c, i) => { if (Math.abs(c.x - x) < Math.abs(this.candles[best].x - x)) best = i; });
    if (Math.abs(this.candles[best].x - x) < this.pitch * 2) { this.editor.select(best); $('editor').scrollIntoView({ block: 'nearest' }); }
  }

  // Vùng đang khoanh, từ góc đầu tới điểm này. Vùng cũ còn nguyên cho tới khi khoanh xong.
  #frame([x, y]) {
    const { draft, image: { width: W, height: H } } = this, [a, b] = draft.from, [l, r] = [clip(Math.min(x, a), W), clip(Math.max(x, a), W)], [t, u] = [clip(Math.min(y, b), H), clip(Math.max(y, b), H)];
    draft.box = { x: l, y: t, w: r - l, h: u - t };
    this.draw();
  }
  #cut() {
    const { box } = this.draft;
    if (box.w < 24 || box.h < 24) return this.#mode('crop', this.cursor); // quá nhỏ, chắc là lỡ tay
    this.crop = box;
    this.read();
  }

  #pick(x, y) {
    // Màu hay gặp nhất quanh điểm chạm (cắt đúng trong biên ảnh, đo khoảng cách từ đúng pixel chạm).
    const { width: W, height: H } = this.image;
    const cx = Math.round(clip(x, W - 1)), cy = Math.round(clip(y, H - 1));
    const x0 = Math.max(0, cx - PICK_RADIUS_PX), y0 = Math.max(0, cy - PICK_RADIUS_PX);
    const w = Math.min(W, cx + PICK_RADIUS_PX + 1) - x0, h = Math.min(H, cy + PICK_RADIUS_PX + 1) - y0;
    const d = this.image.getContext('2d').getImageData(x0, y0, w, h).data;
    const seen = new Map(), tx = cx - x0, ty = cy - y0;
    for (let py = 0, i = 0; py < h; py++) {
      for (let px = 0; px < w; px++, i += 4) {
        if (d[i + 3] === 0) continue;
        const c = [d[i], d[i + 1], d[i + 2]];
        const key = (c[0] >> 4) << 8 | (c[1] >> 4) << 4 | (c[2] >> 4);
        const s = seen.get(key) || { n: 0, c };
        s.n += 1 / (1 + Math.hypot(px - tx, py - ty));
        seen.set(key, s);
      }
    }
    if (!seen.size) return;
    this.picks.push([...seen.values()].sort((a, b) => b.n - a.n)[0].c);
    if (this.picks.length < 2) return this.#ask(1);
    this.colors = this.picks; this.fixed = true;
    this.read();
  }

  draw() {
    if (!this.image) return;
    const { image, candles, cursor } = this, cw = this.canvas.parentElement.clientWidth;
    if (!cw) return;
    this.canvas.style.height = `${cw * image.height / image.width}px`;
    const { g, w } = fit(this.canvas, cw * image.height / image.width), k = w / image.width, H = image.height * k;
    g.drawImage(image, 0, 0, w, H);
    $('aim').hidden = !cursor;
    if (cursor) { $('aim').style.left = `${cursor[0] * k}px`; $('aim').style.top = `${cursor[1] * k}px`; }
    const box = this.draft?.box ?? this.crop;
    if (box) {
      const { x, y, w: a, h: b } = box;
      g.fillStyle = MARKS.dim;
      g.beginPath(); g.rect(0, 0, w, H); g.rect(x * k, y * k, a * k, b * k); g.fill('evenodd');
      g.strokeStyle = MARKS.text; g.lineWidth = 1.5; g.strokeRect(x * k, y * k, a * k, b * k);
    }
    if (!candles.length) return;
    if ($('show-marks').checked) candles.forEach((c, i) => outline(g, c, this.width, { k, line: i === this.editor.sel ? 2.5 : 1 }));
    const last = candles.length - 1, [a, b] = this.span ?? [0, last], half = this.pitch / 2;
    g.fillStyle = MARKS.dim;
    if (a > 0) g.fillRect(0, 0, (candles[Math.min(a, last)].x - half) * k, H);
    if (b < last) g.fillRect((candles[b].x + half) * k, 0, w, H);
    this.editor.draw();
  }
}

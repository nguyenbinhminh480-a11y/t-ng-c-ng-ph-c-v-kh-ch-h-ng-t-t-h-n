// Tờ ảnh chart: mở ảnh, khoanh vùng, chỉ màu, đọc nến và vẽ nến đọc được đè lên ảnh.
// Việc gì cũng làm được bằng cả ba cách: kéo, chạm từng điểm, hoặc chỉ dùng bàn phím.
import { fit } from './draw.js';
import { $, track, WAY } from './dom.js';
import { int } from './format.js';
import { panel } from './notice.js';
import { Editor } from './editor.js';
import { stopwatch } from '../service/journal.js';
import { looks } from '../core/shape.js';

const clip = (v, hi) => Math.max(0, Math.min(hi, v)), MAX_SIDE = 2400, MOST = 60e6; // điểm ảnh: ảnh chụp 50 triệu điểm của điện thoại vẫn mở được

// Khổ ảnh, xem từ phần đầu tệp chứ chưa mở hẳn: một tệp 24 KB có thể mở ra 200 triệu điểm, tốn 800 MB và làm chết trang trên điện thoại.
async function extent(blob) {
  const img = new Image(), url = URL.createObjectURL(blob);
  await new Promise(ok => { img.onload = img.onerror = ok; img.src = url; }); URL.revokeObjectURL(url);
  return [img.naturalWidth, img.naturalHeight]; // không xem được thì là 0, để bước mở hẳn quyết định
}
const HINT = {
  null: ['Có thể dán (Ctrl+V) hoặc kéo thả ảnh vào đây. Ảnh được xử lý ngay trên máy bạn, không gửi đi đâu.'],
  crop: ['Kéo trên ảnh, hoặc chạm hai góc đối diện, để khoanh sát phần có nến, bỏ khối lượng và chỉ báo bên dưới.', 'Giờ chạm vào góc đối diện.'],
  pick: ['Chạm vào thân một nến TĂNG, rồi chạm vào thân một nến GIẢM.', 'Đã nhận màu tăng. Giờ chạm vào thân một nến GIẢM.'],
};
const KEYS = ' Phím mũi tên dời dấu cộng, giữ Shift để đi nhanh, Enter để chạm, Esc để thôi.';

export class Photo {
  // onChange(lỗi, mới): nến đã đổi, mới = vừa đọc cả ảnh. onWait(): bắt đầu hay xong việc đọc.
  constructor(pool, onChange, onWait) {
    Object.assign(this, { pool, onChange, onWait, job: 0, canvas: $('shot') });
    this.editor = new Editor(this, { redraw: () => this.draw(), edited: () => onChange(null, false), leave: () => this.canvas.focus({ preventScroll: true }) });
    this.reset();
    this.canvas.addEventListener('pointerdown', e => this.#down(e));
    this.canvas.addEventListener('keydown', e => this.#keys(e));
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement);
    // Bấm nút bằng bàn phím (detail = 0) thì hiện dấu cộng ở giữa ảnh để dời bằng phím mũi tên.
    for (const m of ['crop', 'pick']) $(m).onclick = e => { if (this.image) this.#mode(this.mode === m ? null : m, e.detail ? null : this.#middle()); };
    $('whole').onclick = () => { this.crop = null; this.read(); };
    $('swap').onclick = () => { this.colors = [this.colors[1], this.colors[0]]; this.fixed = true; this.read(); };
    $('show-marks').onchange = () => this.draw();
  }

  reset() { Object.assign(this, { image: null, crop: null, candles: [], colors: null, fixed: false, mode: null, draft: null, picks: [], cursor: null }); this.editor.reset(); }
  #middle() { return [this.image.width, this.image.height].map(v => Math.round(v / 2)); }

  // Trong lúc đọc: báo cho người dùng và khoá nút tìm, để không tìm nhầm bằng nến của ảnh cũ.
  #wait(on) { this.reading = on; $('shot-wait').hidden = !on; this.onWait(); }

  async open(blob) {
    const turn = this.turn = {};
    let bmp;
    this.#wait(true);
    const [w, h] = await extent(blob);
    if (turn === this.turn && w * h > MOST) { this.#wait(false); throw new Error(`Ảnh này quá lớn, ${int(w)}×${int(h)} điểm. Hãy chụp màn hình phần chart rồi dùng ảnh đó.`); }
    try { bmp = await createImageBitmap(blob); } catch { bmp = null; }
    if (turn !== this.turn) return; // người dùng đã chọn ảnh khác
    if (!bmp) { this.#wait(false); throw new Error('Không mở được tệp này. Hãy chọn ảnh PNG, JPEG hoặc WebP.'); }
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    this.reset();
    this.image = c;
    this.#mode(null);
    await this.read();
  }

  async read() {
    const id = ++this.job, { width, height } = this.image, watch = stopwatch('Đọc ảnh');
    this.#mode(null); this.editor.select(-1); this.editor.undo = [];
    this.#wait(true); $('whole').hidden = !this.crop;
    this.draw();
    const data = this.image.getContext('2d').getImageData(0, 0, width, height);
    try {
      const r = await this.pool.run('read', [{ width, height, data: data.data }, this.crop, this.fixed ? this.colors : null]);
      if (id !== this.job) return;
      watch.lap('đọc'); watch.done(`Đọc ${r.candles.length} nến từ ảnh ${width}×${height}`);
      Object.assign(this, { candles: r.candles, pitch: r.pitch, width: r.width, colors: [r.colors.up, r.colors.down] });
      this.onChange(null, true);
    } catch (e) {
      if (id !== this.job) return;
      this.candles = [];
      this.onChange(e, true);
    } finally {
      if (id === this.job) { this.#wait(false); this.draw(); }
    }
  }

  setSpan(a, b) { this.span = [a, b]; this.draw(); }

  // cursor: dấu cộng dời bằng bàn phím; null khi dùng chuột hay ngón tay.
  #mode(m, cursor = null) {
    Object.assign(this, { mode: m, cursor, draft: null, picks: [] });
    for (const k of ['crop', 'pick']) $(k).setAttribute('aria-pressed', k === m);
    this.canvas.style.touchAction = m === 'crop' ? 'none' : 'manipulation';
    this.canvas.style.cursor = m ? 'crosshair' : 'pointer';
    this.#ask(0);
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
    const way = WAY[e.key], enter = e.key === 'Enter' || e.key === ' ', last = this.candles.length - 1, { editor } = this;
    if (!this.image || this.reading || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && (this.mode || editor.sel >= 0)) this.mode ? this.#mode(null) : editor.select(-1);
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
    // Màu hay gặp nhất quanh điểm chạm, bỏ qua nền.
    const g = this.image.getContext('2d'), R = 4, d = g.getImageData(Math.max(0, x - R), Math.max(0, y - R), 2 * R + 1, 2 * R + 1).data, seen = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const c = [d[i], d[i + 1], d[i + 2]], key = c.map(v => v >> 4).join(), s = seen.get(key) || { n: 0, c };
      const i0 = i / 4, off = Math.hypot(i0 % (2 * R + 1) - R, Math.floor(i0 / (2 * R + 1)) - R);
      s.n += 1 / (1 + off); seen.set(key, s);
    }
    this.picks.push([...seen.values()].sort((a, b) => b.n - a.n)[0].c);
    if (this.picks.length < 2) return this.#ask(1);
    this.colors = this.picks; this.fixed = true;
    this.read();
  }

  draw() { panel('by-photo', () => this.#draw()); }
  #draw() {
    if (!this.image) return;
    const { image, candles, editor } = this, cw = this.canvas.parentElement.clientWidth;
    if (!cw) return;
    this.canvas.style.height = `${cw * image.height / image.width}px`;
    const { g, w } = fit(this.canvas, cw * image.height / image.width), k = w / image.width;
    g.drawImage(image, 0, 0, image.width * k, image.height * k);
    $('aim').hidden = !this.cursor;
    if (this.cursor) { $('aim').style.left = `${this.cursor[0] * k}px`; $('aim').style.top = `${this.cursor[1] * k}px`; }
    const box = this.draft?.box ?? this.crop;
    if (box) {
      const { x, y, w: a, h: b } = box;
      g.fillStyle = 'rgba(16,18,20,.55)';
      g.beginPath(); g.rect(0, 0, image.width * k, image.height * k); g.rect(x * k, y * k, a * k, b * k); g.fill('evenodd');
      g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(x * k, y * k, a * k, b * k);
    }
    if (!candles.length) return;
    if ($('show-marks').checked) candles.forEach((c, i) => editor.mark(g, c, k, 0, 0, i === editor.sel ? 2.5 : 1));
    const [a, b] = this.span || [0, candles.length - 1], half = this.pitch / 2;
    g.fillStyle = 'rgba(16,18,20,.5)';
    const L = candles[Math.min(a, candles.length - 1)], R = candles[Math.min(b, candles.length - 1)];
    if (a > 0) g.fillRect(0, 0, (L.x - half) * k, image.height * k);
    if (b < candles.length - 1) g.fillRect((R.x + half) * k, 0, image.width * k, image.height * k);
    editor.draw();
  }

  // Mẫu [o,h,l,c,...] của các nến từ a đến b (tính cả b).
  sample(a, b) { return this.candles.slice(a, b + 1).flatMap(c => [c.o, c.h, c.l, c.c]); }
  // Dáng của nến i, đo như lúc đem so: bằng thước của phần chọn làm mẫu. Nến nằm ngoài phần đó thì so với cả ảnh.
  shape(i) { const [a, b] = this.span, [from, to] = i >= a && i <= b ? this.span : [0, this.candles.length - 1]; return looks(this.sample(from, to), 0, to - from + 1)[i - from]; }
}

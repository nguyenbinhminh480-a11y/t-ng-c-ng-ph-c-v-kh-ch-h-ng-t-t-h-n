// Vùng làm việc với ảnh: hiện ảnh, khoanh vùng, đọc nến, chọn và sửa từng nến.
import { fit } from './draw.js';

const $ = id => document.getElementById(id);
const MARK = '#d400d4', GUESS = '#ff8a00', MAX_SIDE = 2400;

export class Photo {
  constructor(pool, onChange) {
    this.pool = pool; this.onChange = onChange;
    this.job = 0; this.canvas = $('shot'); this.loupe = $('loupe');
    this.reset();
    this.canvas.addEventListener('pointerdown', e => this.#down(e));
    this.loupe.addEventListener('pointerdown', e => this.#grab(e));
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement);
    $('crop').onclick = () => this.#mode(this.mode === 'crop' ? null : 'crop');
    $('pick').onclick = () => this.#mode(this.mode === 'pick' ? null : 'pick');
    $('whole').onclick = () => { this.crop = null; this.read(); };
    $('swap').onclick = () => { this.colors = [this.colors[1], this.colors[0]]; this.fixed = true; this.read(); };
    $('show-marks').onchange = () => this.draw();
    $('ed-prev').onclick = () => this.select(this.sel - 1);
    $('ed-next').onclick = () => this.select(this.sel + 1);
    $('ed-done').onclick = () => this.select(-1);
    $('ed-flip').onclick = () => this.#edit(c => { [c.o, c.c] = [c.c, c.o]; });
    $('ed-del').onclick = () => { this.#save(); this.candles.splice(this.sel, 1); this.sel = Math.min(this.sel, this.candles.length - 1); this.#changed(); };
    $('ed-add').onclick = () => {
      this.#save();
      const a = this.candles[this.sel], b = this.candles[this.sel + 1];
      this.candles.splice(++this.sel, 0, { x: b ? (a.x + b.x) / 2 : a.x + this.pitch, o: a.c, h: a.c + 2, l: a.c - 2, c: a.c, guess: true });
      this.#changed();
    };
    $('ed-undo').onclick = () => { if (this.undo.length) { ({ candles: this.candles, sel: this.sel } = this.undo.pop()); this.#changed(); } };
  }

  reset() { Object.assign(this, { image: null, crop: null, candles: [], sel: -1, undo: [], colors: null, fixed: false, mode: null, picks: [] }); }

  // Trong lúc đọc: báo cho người dùng và khoá nút tìm, để không tìm nhầm bằng nến của ảnh cũ.
  #wait(on) { this.reading = on; $('shot-wait').hidden = !on; $('find').disabled = on || !this.candles.length; }

  async open(blob) {
    const turn = this.turn = {};
    let bmp;
    this.#wait(true);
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
    this.reset();
    this.image = c;
    this.#mode(null);
    await this.read();
  }

  async read() {
    const id = ++this.job, { width, height } = this.image;
    this.#mode(null); this.sel = -1; this.undo = [];
    this.#wait(true); $('whole').hidden = !this.crop;
    this.draw();
    const data = this.image.getContext('2d').getImageData(0, 0, width, height);
    try {
      const r = await this.pool.run('read', [{ width, height, data: data.data }, this.crop, this.fixed ? this.colors : null]);
      if (id !== this.job) return;
      Object.assign(this, { candles: r.candles, pitch: r.pitch, width: r.width, colors: [r.colors.up, r.colors.down], warnings: r.warnings });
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

  #mode(m) {
    this.mode = m; this.picks = [];
    $('crop').setAttribute('aria-pressed', m === 'crop'); $('pick').setAttribute('aria-pressed', m === 'pick');
    this.canvas.style.touchAction = m === 'crop' ? 'none' : 'pan-y';
    this.canvas.style.cursor = m ? 'crosshair' : 'pointer';
    $('hint').textContent = m === 'crop' ? 'Kéo trên ảnh để khoanh sát phần có nến, bỏ khối lượng và chỉ báo bên dưới.'
      : m === 'pick' ? 'Chạm vào thân một nến TĂNG, rồi chạm vào thân một nến GIẢM.'
      : 'Có thể dán (Ctrl+V) hoặc kéo thả ảnh vào đây. Ảnh được xử lý ngay trên máy bạn, không gửi đi đâu.';
    if (m && this.sel >= 0) this.select(-1);
    if (m) this.canvas.scrollIntoView({ block: 'nearest' });
  }

  #save() { this.undo.push({ candles: this.candles.map(c => ({ ...c })), sel: this.sel }); if (this.undo.length > 50) this.undo.shift(); }
  #edit(f) { this.#save(); const c = this.candles[this.sel]; f(c); c.guess = false; this.#changed(); }
  #changed() { this.onChange(null, false); this.select(this.sel); }

  select(i) {
    this.sel = this.candles.length ? Math.max(-1, Math.min(this.candles.length - 1, i)) : -1;
    $('editor').hidden = this.sel < 0;
    if (this.sel >= 0) {
      $('ed-name').textContent = `Nến ${this.sel + 1}/${this.candles.length}`;
      $('ed-prev').disabled = this.sel === 0; $('ed-next').disabled = this.sel === this.candles.length - 1;
      $('ed-undo').disabled = !this.undo.length; $('ed-del').disabled = this.candles.length <= 5;
    }
    this.draw();
  }

  #at(e) { const r = this.canvas.getBoundingClientRect(), k = this.image.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }

  #down(e) {
    if (!this.image) return;
    const [x, y] = this.#at(e);
    if (this.mode === 'pick') return this.#pick(x, y);
    if (this.mode === 'crop') return this.#drag(e, x, y);
    if (!this.candles.length) return;
    const start = [e.clientX, e.clientY];
    this.canvas.addEventListener('pointerup', u => { // chạm chứ không phải cuộn trang
      if (Math.hypot(u.clientX - start[0], u.clientY - start[1]) > 8) return;
      let best = 0;
      this.candles.forEach((c, i) => { if (Math.abs(c.x - x) < Math.abs(this.candles[best].x - x)) best = i; });
      if (Math.abs(this.candles[best].x - x) < this.pitch * 2) { this.select(best); $('editor').scrollIntoView({ block: 'nearest' }); }
    }, { once: true });
  }

  #drag(e, x0, y0) {
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    const old = this.crop;
    const move = m => {
      const [x, y] = this.#at(m), W = this.image.width, H = this.image.height, clip = (v, hi) => Math.max(0, Math.min(hi, v));
      const [a, b] = [clip(Math.min(x, x0), W), clip(Math.max(x, x0), W)], [c, d] = [clip(Math.min(y, y0), H), clip(Math.max(y, y0), H)];
      this.crop = { x: a, y: c, w: b - a, h: d - c };
      this.draw();
    };
    const end = () => {
      this.canvas.removeEventListener('pointermove', move);
      if (!this.crop || this.crop.w < 24 || this.crop.h < 24) { this.crop = old; this.draw(); return; }
      this.read();
    };
    this.canvas.addEventListener('pointermove', move);
    this.canvas.addEventListener('pointerup', end, { once: true });
    this.canvas.addEventListener('pointercancel', () => { this.canvas.removeEventListener('pointermove', move); this.crop = old; this.draw(); }, { once: true });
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
    if (this.picks.length < 2) { $('hint').textContent = 'Đã nhận màu tăng. Giờ chạm vào thân một nến GIẢM.'; return; }
    this.colors = this.picks; this.fixed = true;
    this.read();
  }

  draw() {
    if (!this.image) return;
    const { image } = this, cw = this.canvas.parentElement.clientWidth;
    if (!cw) return;
    this.canvas.style.height = `${cw * image.height / image.width}px`;
    const { g, w } = fit(this.canvas, cw * image.height / image.width), k = w / image.width;
    g.drawImage(image, 0, 0, image.width * k, image.height * k);
    if (this.crop) {
      const { x, y, w: a, h: b } = this.crop;
      g.fillStyle = 'rgba(16,18,20,.55)';
      g.beginPath(); g.rect(0, 0, image.width * k, image.height * k); g.rect(x * k, y * k, a * k, b * k); g.fill('evenodd');
      g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(x * k, y * k, a * k, b * k);
    }
    if (!this.candles.length) return;
    if ($('show-marks').checked) this.candles.forEach((c, i) => this.#mark(g, c, k, 0, 0, i === this.sel ? 2.5 : 1));
    const [a, b] = this.span || [0, this.candles.length - 1], half = this.pitch / 2;
    g.fillStyle = 'rgba(16,18,20,.5)';
    const L = this.candles[Math.min(a, this.candles.length - 1)], R = this.candles[Math.min(b, this.candles.length - 1)];
    if (a > 0) g.fillRect(0, 0, (L.x - half) * k, image.height * k);
    if (b < this.candles.length - 1) g.fillRect((R.x + half) * k, 0, image.width * k, image.height * k);
    if (this.sel >= 0) this.#drawLoupe();
  }

  #mark(g, c, k, ox, oy, lw) {
    const x = (c.x - ox) * k, y = v => (-v - oy) * k, bw = Math.max(2, this.width * k), top = Math.max(c.o, c.c), bot = Math.min(c.o, c.c);
    g.strokeStyle = c.guess ? GUESS : MARK; g.lineWidth = lw;
    g.beginPath(); g.moveTo(x, y(c.h)); g.lineTo(x, y(top)); g.moveTo(x, y(bot)); g.lineTo(x, y(c.l)); g.stroke();
    g.strokeRect(x - bw / 2, y(top), bw, Math.max(1, y(bot) - y(top)));
  }

  // Khung phóng to quanh nến đang chọn.
  #lens() {
    const c = this.candles[this.sel], w = this.loupe.clientWidth, h = this.loupe.clientHeight;
    const tall = Math.max(c.h - c.l, this.pitch * 3) * 1.5, k = Math.min(h / tall, w / (this.pitch * 5));
    return { c, k, ox: c.x - w / 2 / k, oy: -(c.h + c.l) / 2 - h / 2 / k, w, h };
  }
  #drawLoupe() {
    const { c, k, ox, oy, w, h } = this.lens || this.#lens(), { g } = fit(this.loupe);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(this.image, -ox * k, -oy * k, this.image.width * k, this.image.height * k);
    this.#mark(g, c, k, ox, oy, 2);
    const tags = [['Cao', c.h], ['Thấp', c.l], [c.c >= c.o ? 'Đóng' : 'Mở', Math.max(c.o, c.c)], [c.c >= c.o ? 'Mở' : 'Đóng', Math.min(c.o, c.c)]];
    g.font = '600 13px Inter, sans-serif'; g.textBaseline = 'middle';
    tags.forEach(([t, v], i) => {
      const y = (-v - oy) * k, left = i > 1, x = left ? 8 : w - 8;
      g.strokeStyle = MARK; g.lineWidth = 1; g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(left ? 0 : w / 2, y); g.lineTo(left ? w / 2 : w, y); g.stroke(); g.setLineDash([]);
      const tw = g.measureText(t).width + 12;
      g.fillStyle = MARK; g.fillRect(left ? x - 4 : x - tw + 4, y - 10, tw, 20);
      g.fillStyle = '#fff'; g.textAlign = left ? 'left' : 'right'; g.fillText(t, left ? x + 2 : x - 2, y);
    });
  }
  #grab(e) {
    if (this.sel < 0) return;
    e.preventDefault();
    this.#save();
    this.lens = this.#lens();
    const { c, k, oy, w } = this.lens, box = this.loupe.getBoundingClientRect(), up = c.c >= c.o;
    const levels = e.clientX - box.left > w / 2 ? ['h', 'l'] : up ? ['c', 'o'] : ['o', 'c'];
    const price = m => -((m.clientY - box.top) / k + oy), p0 = price(e);
    const key = Math.abs(c[levels[0]] - p0) <= Math.abs(c[levels[1]] - p0) ? levels[0] : levels[1], from = c[key];
    this.loupe.setPointerCapture(e.pointerId);
    const move = m => {
      let v = from + price(m) - p0;
      const top = Math.max(c.o, c.c), bot = Math.min(c.o, c.c);
      if (key === 'h') v = Math.max(v, top); else if (key === 'l') v = Math.min(v, bot);
      else { const other = key === 'o' ? c.c : c.o; v = from > other || (from === other && key === levels[0]) ? Math.max(v, other) : Math.min(v, other); }
      c[key] = v; c.h = Math.max(c.h, c.o, c.c); c.l = Math.min(c.l, c.o, c.c); c.guess = false;
      this.draw();
    };
    const end = () => { this.loupe.removeEventListener('pointermove', move); this.lens = null; this.#changed(); };
    this.loupe.addEventListener('pointermove', move);
    this.loupe.addEventListener('pointerup', end, { once: true });
    this.loupe.addEventListener('pointercancel', end, { once: true });
  }

  // Mẫu [o,h,l,c,...] của các nến từ a đến b (tính cả b).
  sample(a, b) { return this.candles.slice(a, b + 1).flatMap(c => [c.o, c.h, c.l, c.c]); }
}

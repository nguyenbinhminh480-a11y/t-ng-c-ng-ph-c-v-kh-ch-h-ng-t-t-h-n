// Vùng làm việc với ảnh: hiện ảnh, khoanh vùng, đọc nến, chọn và sửa từng nến.
// Việc gì cũng làm được bằng cả ba cách: kéo, chạm từng điểm, hoặc chỉ dùng bàn phím.
import { fit } from './draw.js';
import { put } from './format.js';
import { CTX_LEN, contextMeta } from '../core/score.js';
import { closePopovers } from './popover.js';

const $ = id => document.getElementById(id), clip = (v, hi) => Math.max(0, Math.min(hi, v));
const MARK = '#d400d4', GUESS = '#ff8a00', CHOSEN = '#101214', MAX_SIDE = 2400, PICK_RADIUS_PX = 4;
const WAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const HINT = {
  null: ['Dán (Ctrl+V) hoặc thả ảnh · xử lý tại máy'],
  crop: ['Kéo trên ảnh hoặc chạm hai góc đối diện để khoanh vùng có nến.', 'Chạm vào góc đối diện.'],
  pick: ['Chạm vào thân nến TĂNG, rồi chạm vào thân nến GIẢM.', 'Đã nhận màu tăng · chạm vào thân nến GIẢM.'],
};
const KEYS = ' Phím mũi tên dời dấu cộng, giữ Shift đi nhanh, Enter chọn, Esc huỷ.';

// Theo một con trỏ từ lúc chạm đến lúc nhấc. done(cách): 'tap' chạm tại chỗ, 'drag' đã kéo đi, 'cancel' trình duyệt cắt ngang để cuộn trang.
function track(el, { pointerId, pointerType, clientX, clientY }, move, done) {
  const off = new AbortController(), on = (type, f) => el.addEventListener(type, e => { if (e.pointerId === pointerId) f(e); }, { signal: off.signal });
  let far = false;
  on('pointermove', e => { far ||= Math.hypot(e.clientX - clientX, e.clientY - clientY) > (pointerType === 'mouse' ? 2 : 8); if (far) move(e); });
  on('pointerup', () => { off.abort(); done(far ? 'drag' : 'tap'); });
  on('pointercancel', () => { off.abort(); done('cancel'); });
}

export class Photo {
  constructor(pool, onChange, onWait, onMode) {
    this.pool = pool; this.onChange = onChange; this.onWait = onWait; this.onMode = onMode;
    this.job = 0; this.canvas = $('shot'); this.loupe = $('loupe');
    this.reset();
    this.canvas.addEventListener('pointerdown', e => this.#down(e));
    this.canvas.addEventListener('keydown', e => this.#keys(e));
    this.loupe.addEventListener('pointerdown', e => this.#grab(e));
    this.loupe.addEventListener('keydown', e => this.#tune(e));
    this.loupe.addEventListener('focus', () => this.draw()); this.loupe.addEventListener('blur', () => { this.nudge = null; this.draw(); });
    new ResizeObserver(() => this.draw()).observe(this.canvas.parentElement);
    // Bấm nút bằng bàn phím (detail = 0) thì hiện dấu cộng ở giữa ảnh để dời bằng phím mũi tên.
    for (const m of ['crop', 'pick']) $(m).onclick = e => { if (this.image) this.#mode(this.mode === m ? null : m, e.detail ? null : this.#middle()); };
    $('whole').onclick = () => { this.crop = null; this.read(); };
    $('swap').onclick = () => { closePopovers(); this.colors = [this.colors[1], this.colors[0]]; this.fixed = true; this.read(); };
    $('show-marks').onchange = () => this.draw();
    $('ed-prev').onclick = () => this.select(this.sel - 1);
    $('ed-next').onclick = () => this.select(this.sel + 1);
    $('ed-done').onclick = () => { this.select(-1); this.canvas.focus({ preventScroll: true }); };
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

  reset() {
    if (this.image) this.image.width = this.image.height = 0; // giải phóng bộ đệm GPU của ảnh cũ ngay (nhất là trên iOS Safari)
    Object.assign(this, { image: null, crop: null, candles: [], sel: -1, level: 0, lens: null, nudge: null, undo: [], colors: null, fixed: false, mode: null, draft: null, picks: [], cursor: null });
  }
  #middle() { return [this.image.width, this.image.height].map(v => Math.round(v / 2)); }

  // Trong lúc đọc: báo cho người dùng và khoá nút tìm, để không tìm nhầm bằng nến của ảnh cũ.
  #wait(on) { this.reading = on; $('shot-wait').hidden = !on; this.onWait(); }

  async open(blob) {
    const turn = this.turn = {};
    let bmp = null, c = null;
    this.#wait(true);
    try {
      try { bmp = await createImageBitmap(blob); } catch { bmp = null; }
      if (turn !== this.turn) return; // người dùng đã chọn ảnh khác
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
      if (turn === this.turn) this.#wait(false);
      throw e;
    } finally {
      bmp?.close?.();
    }
    this.reset();
    this.image = c;
    this.#mode(null);
    await this.read();
  }

  async read() {
    const id = ++this.job, { width, height } = this.image;
    this.#mode(null); this.select(-1); this.undo = [];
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
    if (m) this.select(-1); else this.draw();
    if (m) this.canvas.scrollIntoView({ block: 'nearest' });
    if (cursor) { this.canvas.focus({ preventScroll: true }); $('aim').scrollIntoView({ block: 'nearest' }); }
  }
  #ask(step) { $('hint').textContent = HINT[this.mode][step] + (this.cursor ? KEYS : ''); }

  #save() { this.nudge = null; this.undo.push({ candles: this.candles.map(c => ({ ...c })), sel: this.sel }); if (this.undo.length > 50) this.undo.shift(); }
  #edit(f) { this.#save(); const c = this.candles[this.sel]; f(c); c.guess = false; this.#changed(); }
  #changed() { this.onChange(null, false); this.select(this.sel); }

  select(i) {
    i = Math.max(-1, Math.min(this.candles.length - 1, i));
    if (i !== this.sel) this.nudge = null;
    this.sel = i;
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
    const way = WAY[e.key], enter = e.key === 'Enter' || e.key === ' ', last = this.candles.length - 1;
    if (!this.image || this.reading || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && (this.mode || this.sel >= 0)) this.mode ? this.#mode(null) : this.select(-1);
    else if (this.mode && way) {
      const { width: W, height: H } = this.image, step = Math.max(1, Math.round(W / 400)) * (e.shiftKey ? 10 : 1), [x, y] = this.cursor ?? this.#middle();
      this.cursor = [clip(x + way[0] * step, W - 1), clip(y + way[1] * step, H - 1)];
      if (this.draft) this.#frame(this.cursor); else this.draw();
      $('aim').scrollIntoView({ block: 'nearest' });
    } else if (this.mode && enter) { if (this.cursor && !e.repeat) this.#tap(this.cursor); }
    else if (this.mode || last < 0) return;
    else if (way?.[0]) this.select(this.sel < 0 ? (way[0] > 0 ? 0 : last) : clip(this.sel + way[0], last));
    else if (e.key === 'Home' || e.key === 'End') this.select(e.key === 'Home' ? 0 : last);
    else if (enter && this.sel >= 0) this.loupe.focus();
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
    if (Math.abs(this.candles[best].x - x) < this.pitch * 2) { this.select(best); $('editor').scrollIntoView({ block: 'nearest' }); }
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
    const { image } = this, cw = this.canvas.parentElement.clientWidth;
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
  // Bốn vạch giá từ trên xuống: 0 cao, 1 và 2 hai đầu thân, 3 thấp.
  #levels(c) { const up = c.c >= c.o; return [['Cao', c.h], [up ? 'Đóng' : 'Mở', Math.max(c.o, c.c)], [up ? 'Mở' : 'Đóng', Math.min(c.o, c.c)], ['Thấp', c.l]]; }
  // Dời vạch i của nến c tới v. up: chiều nến lúc bắt đầu dời, để ép thân về 0 rồi kéo ra lại không đổi chiều.
  #put(c, up, i, v) {
    const [hi, lo] = up ? ['c', 'o'] : ['o', 'c'];
    if (i === 0) c.h = Math.max(v, c[hi]); else if (i === 1) c[hi] = Math.max(v, c[lo]); else if (i === 2) c[lo] = Math.min(v, c[hi]); else c.l = Math.min(v, c[lo]);
    c.h = Math.max(c.h, c[hi]); c.l = Math.min(c.l, c[lo]); c.guess = false;
  }

  #drawLoupe() {
    const { c, k, ox, oy, w, h } = this.lens || this.#lens(), { g } = fit(this.loupe), keys = this.loupe.matches(':focus-visible'), levels = this.#levels(c);
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, w, h);
    g.drawImage(this.image, -ox * k, -oy * k, this.image.width * k, this.image.height * k);
    this.#mark(g, c, k, ox, oy, 2);
    g.font = '600 13px Inter, sans-serif'; g.textBaseline = 'middle';
    levels.forEach(([t, v], i) => {
      const y = (-v - oy) * k, left = i === 1 || i === 2, x = left ? 8 : w - 8, on = keys && i === this.level;
      g.strokeStyle = on ? CHOSEN : MARK; g.lineWidth = on ? 2 : 1; g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(left ? 0 : w / 2, y); g.lineTo(left ? w / 2 : w, y); g.stroke(); g.setLineDash([]);
      const tw = g.measureText(t).width + 12;
      g.fillStyle = on ? CHOSEN : MARK; g.fillRect(left ? x - 4 : x - tw + 4, y - 10, tw, 20);
      g.fillStyle = '#fff'; g.textAlign = left ? 'left' : 'right'; g.fillText(t, left ? x + 2 : x - 2, y);
    });
    put($('say'), `Đang chỉnh vạch ${levels[this.level][0]}. Kéo vạch, hoặc dùng phím mũi tên: lên, xuống để dời, trái, phải để sang vạch khác. Enter để về ảnh, Esc để xong.`);
  }

  // Kéo một vạch, hoặc chạm vào chỗ muốn đặt vạch gần nhất.
  #grab(e) {
    if (this.sel < 0 || !e.isPrimary || e.button) return;
    const lens = this.#lens();
    if (!(lens.k > 0)) return;
    e.preventDefault(); this.loupe.setPointerCapture(e.pointerId);
    this.#save();
    const snap = this.undo.at(-1), { c, k, oy, w } = this.lens = lens, box = this.loupe.getBoundingClientRect(), up = c.c >= c.o, levels = this.#levels(c);
    const still = () => this.candles[this.sel] === c && this.lens === lens;
    const price = m => -((m.clientY - box.top) / k + oy), p0 = price(e), far = i => Math.abs(levels[i][1] - p0), [i, j] = e.clientX - box.left > w / 2 ? [0, 3] : [1, 2], at = this.level = far(i) <= far(j) ? i : j;
    track(this.loupe, e, m => { if (!still()) return; this.#put(c, up, at, levels[at][1] + price(m) - p0); this.draw(); }, how => {
      if (!still()) { if (this.lens === lens) this.lens = null; return; }
      this.lens = null;
      if (how === 'cancel') {
        if (this.undo.at(-1) === snap) this.undo.pop();
        Object.assign(c, snap.candles[this.sel]);
        this.draw();
        return;
      }
      if (how === 'tap') this.#put(c, up, at, p0);
      this.#changed();
    });
  }
  #tune(e) {
    const way = WAY[e.key];
    if (this.sel < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' || e.key === 'Enter') { if (e.key === 'Escape') this.select(-1); this.canvas.focus(); }
    else if (way?.[0]) { this.level = clip(this.level + way[0], 3); this.nudge = null; this.draw(); }
    else if (way) {
      const { c, k } = this.#lens();
      if (!this.nudge) { this.#save(); this.nudge = { up: c.c >= c.o }; } // bấm nhiều lần trên một vạch chỉ là một lần hoàn tác
      this.#put(c, this.nudge.up, this.level, this.#levels(c)[this.level][1] - way[1] * (e.shiftKey ? 10 : 1) / k);
      this.#changed();
    } else return;
    e.preventDefault();
  }

  // Mẫu [o,h,l,c,...] của các nến từ a đến b (tính cả b).
  sample(a, b) { return this.candles.slice(a, b + 1).flatMap(c => [c.o, c.h, c.l, c.c]); }
  // Siêu dữ liệu tỷ lệ kích thước so với các nến liền trước trong ảnh (tọa độ pixel nên không tính biên độ % giá).
  meta(a, b) {
    const before = this.candles.slice(Math.max(0, a - CTX_LEN), a).flatMap(c => [c.o, c.h, c.l, c.c]);
    return contextMeta(this.sample(a, b), before, false);
  }
}

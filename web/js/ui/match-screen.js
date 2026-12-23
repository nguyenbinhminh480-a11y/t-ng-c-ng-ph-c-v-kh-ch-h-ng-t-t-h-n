// Màn Đối chiếu: ghép nguồn mẫu (ảnh hoặc nến trực tiếp), phạm vi tìm, lượt tìm, kết quả và bảng "ngay lúc này".
// Các mảng không biết nhau; mọi việc liên quan từ hai mảng trở lên nằm ở đây.
import { $ } from './dom.js';
import { fail, clear } from './notice.js';
import { PhotoSample } from './photo-sample.js';
import { LiveSample } from './live-sample.js';
import { Scope } from './scope.js';
import { Finder } from './finder.js';
import { Results } from './results.js';
import { Radar } from './radar.js';

const NONE = [], IMAGE = f => f.type.startsWith('image/');

export class MatchScreen {
  // pool, reader: hai nhóm worker. onFollow(): những dãy nến cần hỏi sàn đã đổi. onOpen(đồng, khung, lúc, số nến): xem trong kho nến.
  constructor({ pool, reader, prefs, onFollow, onOpen }) {
    Object.assign(this, { prefs, onFollow, onOpen, mode: 'photo', live: null, radar: null, ok: null, calm: 0 });
    this.photo = new PhotoSample(reader, { onChange: (fresh, err) => this.#read(fresh, err), onSpan: () => this.#compare(), onWait: () => this.#gate() });
    this.scope = new Scope(prefs);
    this.finder = new Finder({ pool, scope: this.scope, results: new Results(onOpen), sample: () => this.sample });
    $('src-photo').onclick = () => this.use('photo');
    $('src-live').onclick = () => this.use('live');
    $('lv-auto').checked = prefs.get('auto', v => typeof v === 'boolean', true);
    $('lv-auto').onchange = () => { prefs.set('auto', $('lv-auto').checked); this.#auto(); };
    setInterval(() => { if (this.mode === 'live' && !document.hidden) this.live?.tick(); }, 1000);
    this.#receive();
  }

  // Kho nến đã mở: từ đây mới có nến trực tiếp, bảng "ngay lúc này" và phạm vi tìm.
  open(stores, feedOf) {
    this.live = new LiveSample(stores, feedOf, this.prefs.get('live', v => v && typeof v === 'object', {}), (pick, moved) => {
      this.prefs.set('live', pick);
      this.#fresh();
      if (moved) this.#turn(); else this.#compare();
      clearTimeout(this.calm); this.calm = setTimeout(() => this.#auto(), 600); // chờ người dùng thôi kéo thanh trượt
    });
    this.radar = new Radar(Object.keys(stores), feedOf, (f, t, n) => this.onOpen(f.store.asset, f.tf, t, n));
    this.scope.open(stores);
    this.#gate();
    if (this.prefs.get('mode', v => v === 'live', 'photo') === 'live' && this.photo.blank) this.use('live');
  }
  // Lần đầu mở trang: đọc sẵn ảnh mẫu rồi tìm, để thấy ngay trang làm được gì.
  async demo(load) {
    const idle = () => this.photo.blank && this.mode === 'photo';
    if (!idle()) return;
    const image = await load();
    if (!image || !idle()) return;
    await this.show(image, 'Đây là ảnh mẫu, hãy thay bằng ảnh của bạn');
    if (!this.finder.results.found && !this.finder.running && this.mode === 'photo') await this.finder.find(this.scope.light);
  }

  get sample() { return this.mode === 'live' ? this.live?.sample() ?? null : this.photo.sample(); }
  // Những dãy nến màn này cần hỏi sàn: một dãy hỏi mỗi nhịp, các dãy còn lại hỏi xoay vòng.
  get focus() { return this.mode === 'live' ? this.live.feed : null; }
  get ring() { return this.mode === 'live' || this.photo.count ? this.radar.feeds : NONE; }

  use(mode) {
    if (mode === this.mode) return;
    this.mode = mode; this.prefs.set('mode', mode);
    $('src-photo').setAttribute('aria-pressed', mode === 'photo'); $('src-live').setAttribute('aria-pressed', mode === 'live');
    $('by-photo').hidden = mode !== 'photo'; $('by-live').hidden = mode !== 'live';
    this.#fresh();
    this.photo.draw(); this.live?.show();
    this.#turn();
  }
  async show(blob, note) {
    if ($('view-match').hidden) location.hash = '#doi-chieu'; // dán ảnh khi đang xem kho nến
    this.use('photo'); clear();
    try { await this.photo.open(blob, note); } catch (e) { fail(e); }
  }
  shown() { this.photo.draw(); this.live.show(); this.finder.results.paint(); this.#compare(); }
  paint() { this.photo.draw(); this.live?.paint(); this.finder.results.paint(); }

  // Mỗi nhịp hỏi sàn. ok, why: như Live trong service/live.js.
  async beat(ok, why) {
    this.ok = ok;
    if (this.mode === 'live') {
      if (!ok) await this.live.feed.stored();
      this.live.paint(); this.live.state(ok, why); this.#gate();
      this.#auto();
    }
    this.#compare();
  }

  #read(fresh, err) {
    if (this.mode !== 'photo') return;
    clear();
    if (fresh) this.#fresh(); else this.#gate();
    if (err) fail(err);
    this.#turn();
  }
  #turn() { this.onFollow(); this.#compare(); }
  // Mẫu vừa đổi: kết quả, lỗi và nút Tìm phải theo mẫu mới.
  #fresh() {
    clear();
    this.finder.forget(this.mode === 'live' ? 'Chọn đồng, khung và số nến rồi bấm “Tìm đoạn giống”.' : 'Kiểm tra các nến đọc được rồi bấm “Tìm đoạn giống”.');
    this.#gate();
  }
  #gate() {
    const live = this.mode === 'live';
    $('scope').hidden = $('go').hidden = !live && !this.photo.count;
    $('find').disabled = !this.radar || (live ? !this.live.key : !this.photo.ready); // chưa mở được kho nến thì chưa tìm được
  }
  #auto() { if (this.mode === 'live' && $('lv-auto').checked && !$('view-match').hidden) this.finder.auto(); }
  #compare() { if (this.radar && !$('view-match').hidden) this.radar.update(this.sample?.px, this.focus, this.ok); }

  // Ảnh vào trang bằng ba cách: chọn tệp, dán, kéo thả.
  #receive() {
    const area = $('view-match'), mark = on => $('drop').classList.toggle('over', on);
    $('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) this.show(f); };
    addEventListener('paste', e => { const f = [...e.clipboardData?.files ?? []].find(IMAGE); if (f) { e.preventDefault(); this.show(f); } });
    area.ondragover = e => { e.preventDefault(); mark(true); };
    area.ondragleave = e => { if (!area.contains(e.relatedTarget)) mark(false); };
    area.ondrop = e => {
      e.preventDefault(); mark(false);
      const f = [...e.dataTransfer.files].find(IMAGE);
      if (f) this.show(f); else fail(new Error('Hãy thả một tệp ảnh vào đây.'));
    };
  }
}

// Màn Đối chiếu: ghép nguồn mẫu (ảnh, nến trực tiếp, mẫu đã lưu), phạm vi tìm, lượt tìm, kết quả và bảng "ngay lúc này".
// Các mảng không biết nhau; mọi việc liên quan từ hai mảng trở lên nằm ở đây.
// Nguồn mẫu nào cũng có: sample() mẫu hiện tại hoặc null, open đã có gì để tìm chưa, ready tìm được ngay chưa, hint lời nhắc khi chưa có kết quả,
// title tên gợi ý khi lưu, draw() vẽ lại. Riêng nến trực tiếp có thêm feed: dãy nến phải hỏi sàn mỗi nhịp.
import { $, h } from './dom.js';
import { fail, clear } from './notice.js';
import { PhotoSample } from './photo-sample.js';
import { LiveSample } from './live-sample.js';
import { SavedSample } from './saved-sample.js';
import { Scope } from './scope.js';
import { Finder } from './finder.js';
import { Results } from './results.js';
import { Radar } from './radar.js';

const SOURCES = ['photo', 'live', 'saved'], NONE = [], IMAGE = f => f.type.startsWith('image/');

export class MatchScreen {
  // pool, reader: hai nhóm worker. demo(): lấy ảnh mẫu. eager: có được tự tải nến để tìm thử với ảnh mẫu không. onFollow(): những dãy nến cần hỏi sàn đã đổi. onOpen(đồng, khung, lúc, số nến): xem trong kho nến.
  constructor({ pool, reader, prefs, library, demo, eager, onFollow, onOpen }) {
    Object.assign(this, { prefs, library, demo, eager, onFollow, onOpen, mode: 'photo', live: null, radar: null, ok: null, calm: 0 });
    this.photo = new PhotoSample(reader, { onChange: (fresh, err) => this.#read(fresh, err), onSpan: () => this.#compare(), onWait: () => this.#gate() });
    this.saved = new SavedSample(library, prefs, () => { if (this.mode === 'saved') { this.#fresh(); this.#turn(); } });
    this.scope = new Scope(prefs);
    this.finder = new Finder({ pool, scope: this.scope, results: new Results(onOpen), sample: () => this.sample });
    for (const s of SOURCES) $(`src-${s}`).onclick = () => this.use(s);
    $('save').onclick = () => this.#keep().catch(fail);
    $('lv-auto').checked = prefs.get('auto', v => typeof v === 'boolean', true);
    $('lv-auto').onchange = () => { prefs.set('auto', $('lv-auto').checked); this.#auto(); };
    setInterval(() => { if (this.mode === 'live' && !document.hidden) this.live?.tick(); }, 1000);
    new ResizeObserver(([e]) => document.documentElement.style.setProperty('--act', `${e.target.offsetHeight}px`)).observe(document.querySelector('.act'));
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
    if (this.photo.blank) this.use(this.prefs.get('mode', v => SOURCES.includes(v), 'photo'));
  }
  // Lần đầu thấy màn này: đọc sẵn ảnh mẫu rồi tìm, để thấy ngay trang làm được gì.
  async #greet() {
    const load = this.demo, idle = () => this.photo.blank && this.mode === 'photo';
    this.demo = null;
    if (this.mode === 'saved' && !(await this.saved.load()).length) this.use('photo'); // mẫu cuối cùng đã bị xoá
    if (!idle()) return;
    const image = await load();
    if (!image || !idle()) return;
    await this.show(image, 'Đây là ảnh mẫu, hãy thay bằng ảnh của bạn');
    if (this.eager && !this.finder.results.found && !this.finder.running && this.mode === 'photo') await this.finder.find(this.scope.light);
  }

  get from() { return this[this.mode]; } // nguồn đang chọn; nến trực tiếp là null khi kho nến chưa mở
  get sample() { return this.from?.sample() ?? null; }
  // Những dãy nến màn này cần hỏi sàn: một dãy hỏi mỗi nhịp, các dãy còn lại hỏi xoay vòng.
  get focus() { return this.from?.feed ?? null; }
  get ring() { return this.from?.open ? this.radar.feeds : NONE; }

  use(mode) {
    if (mode === this.mode) return;
    this.mode = mode; this.prefs.set('mode', mode);
    for (const s of SOURCES) { $(`src-${s}`).setAttribute('aria-pressed', s === mode); $(`by-${s}`).hidden = s !== mode; }
    this.#fresh(); this.from?.draw(); this.#turn();
  }
  async show(blob, note) {
    if ($('view-match').hidden) location.hash = '#doi-chieu'; // dán ảnh khi đang xem kho nến
    this.use('photo'); clear();
    try { await this.photo.show(blob, note); } catch (e) { fail(e); }
  }
  shown() { this.paint(); this.#compare(); if (this.demo) this.#greet().catch(fail); }
  paint() { this.from?.draw(); this.finder.results.paint(); }

  // Mỗi nhịp hỏi sàn. ok, why: như Live trong service/live.js.
  async beat(ok, why) {
    this.ok = ok;
    if (this.mode === 'live') {
      if (!ok) await this.live.feed.stored();
      this.live.state(ok, why); this.live.paint();
      this.#gate(); this.#auto();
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
    $('saved').hidden = true;
    this.finder.forget(this.from?.hint ?? '');
    this.#gate();
  }
  #gate() {
    const { from } = this;
    $('scope').hidden = $('go').hidden = !from?.open;
    $('find').disabled = !this.radar || !from?.ready; // chưa mở được kho nến thì chưa tìm được
    $('save').disabled = !from?.ready; $('save').hidden = this.mode === 'saved';
  }
  // Lưu mẫu đang hiện. Đặt sẵn tên để khỏi phải hỏi, muốn đổi thì sang mục Đã lưu.
  async #keep() {
    const { x, had } = await this.library.add(this.from.title, this.sample.px), open = h('button.quiet', { onclick: () => this.use('saved') }, 'Mở mục Đã lưu');
    this.saved.pick(x.id);
    $('saved').replaceChildren(had ? `Mẫu này đã lưu từ trước, tên là “${x.name}”. ` : `Đã lưu “${x.name}”. `, open);
    $('saved').hidden = false;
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

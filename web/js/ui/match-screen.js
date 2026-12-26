// Màn hình của trang: lấy mẫu (nến trực tiếp hoặc ảnh), chọn phạm vi, tìm, xem kết quả. Tệp này nối các phần đó lại;
// từng phần tự lo việc của mình và không biết tới nhau.
import { $, attr, h, hide, numberBox, put } from './dom.js';
import { Finder } from './finder.js';
import { findLabel, summarizeConfig } from './format.js';
import { intake } from './intake.js';
import { LiveSample } from './live-sample.js';
import { clear, fail } from './notice.js';
import { bindPopover, closePopovers } from './popover.js';
import { Results } from './results.js';
import { Scope } from './scope.js';

const FEED = 'nến trực tiếp', PHOTO = 'đọc ảnh', SETTLE = 600; // tên việc, để lời báo lỗi tự gỡ khi chính việc đó chạy lại được; chờ người dùng thôi đổi mẫu rồi mới tự tìm
const UNOPENED = { blank: true, filled: false, ready: false, err: null, summary: '', show() {}, quit: () => false }; // nguồn mẫu ảnh lúc chưa mở màn ảnh lần nào, xem #lens

export class MatchScreen {
  #prefs; #ahead; #calm = 0; #coming = null; #beatSeq = 0; // phần ảnh đang tải hay đã tải; nhịp hỏi sàn mới nhất
  mode = 'live'; // hoặc 'photo'
  photo = UNOPENED;
  live = null; // có sau khi mở được kho nến
  // pool, reader: nhóm worker để tìm và để đọc ảnh; demo(): ảnh mẫu, hoặc null; free(): số byte được tự tải khi tự tìm lại; onFollow(): dãy nến cần theo dõi (focus) vừa đổi.
  constructor({ pool, reader, prefs, demo, free, onFollow }) {
    Object.assign(this, { reader, demo, onFollow, ahead: prefs.get('ahead', v => Number.isSafeInteger(v) && v >= 0, 0) }); // ahead: xem tiếp bao nhiêu nến, 0 là bằng mẫu
    this.#prefs = prefs;
    this.results = new Results();
    this.scope = new Scope(prefs, () => this.draw(), () => this.mode === 'live' ? this.live?.asset ?? null : null);
    this.finder = new Finder({ pool, prefs, scope: this.scope, results: this.results, source: () => this.source, ahead: () => this.ahead, free, onIdle: () => this.draw() });
    this.#ahead = numberBox($('ahead'), { min: 0, none: 0, now: () => this.ahead, set: v => { this.ahead = v; prefs.set('ahead', v); this.draw(); this.results.again(v).catch(fail); } });
    bindPopover($('scope-btn'), $('scope-pop'));
    $('src-photo').onclick = () => { this.use('photo'); this.#greet(); };
    $('src-live').onclick = () => this.use('live');
    intake($('view-match'), { onImage: f => this.show(f), onWrong: () => fail(new Error('Hãy thả một tệp ảnh vào đây.'), PHOTO) });
    // Esc thì thôi khoanh hay thôi chỉ màu, dù đang đứng ở nút nào: bấm nút bằng chuột thì tiêu điểm nằm ở nút chứ không ở ảnh.
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && this.photo.quit()) e.preventDefault(); });
    setInterval(() => { if (this.mode === 'live' && !document.hidden) this.live?.tick(); }, 1000);
    this.draw();
  }
  get source() { return this.mode === 'live' ? this.live : this.photo; }
  get focus() { return this.mode === 'live' ? this.live?.feed ?? null : null; } // dãy nến cần hỏi sàn liên tục

  // Kho nến đã mở. feedOf(đồng, khung): dãy nến trực tiếp; ask: khi nào được hỏi sàn thêm (xem LiveSample).
  open(stores, feedOf, ask) {
    this.scope.open(stores);
    this.live = new LiveSample(stores, feedOf, this.#prefs.get('live', v => v && typeof v === 'object', {}), (pick, moved) => {
      this.#prefs.set('live', pick);
      clear(); this.finder.forget(); this.draw();
      if (moved) this.onFollow();
      clearTimeout(this.#calm); this.#calm = setTimeout(() => this.source && this.finder.auto(), SETTLE);
    }, ask);
    this.draw(); this.paint(); this.onFollow();
  }
  // Mở lại màn của lần trước.
  async start() {
    if (this.#prefs.get('mode', v => v === 'photo' || v === 'live', 'live') === 'photo') this.use('photo');
    await this.#greet();
  }

  use(mode) {
    if (mode === this.mode) return;
    ++this.#beatSeq;
    closePopovers();
    this.mode = mode; this.#prefs.set('mode', mode);
    clear(); this.finder.forget(); this.draw(); this.paint(); this.onFollow();
    if (mode === 'photo' && this.photo.err) fail(this.photo.err, PHOTO); // ảnh hỏng từ trước, hoặc vừa hỏng trong lúc đang xem nến trực tiếp
  }
  // Phần khoanh vùng, đọc và sửa nến chỉ tải khi mở màn ảnh: đa số lần mở trang chỉ xem nến trực tiếp. Mạng chậm thì phải đợi, nên báo ngay là đang đọc.
  #lens() { return this.#coming ??= this.#load(); }
  #load() {
    hide($('shot-wait'), false);
    return import('./photo-sample.js').then(({ PhotoSample }) => {
      this.photo = new PhotoSample(this.reader, { onChange: (err, fresh) => this.#photoTook(err, fresh), onSpan: () => this.draw(), onWait: () => this.#gate() });
    }, cause => { throw new Error('Chưa tải được phần đọc ảnh, có thể do mạng yếu. Hãy tải lại trang.', { cause }); }) // trình duyệt nhớ luôn lần hỏng, nên xin lại trong cùng một lần mở trang cũng vô ích
      .finally(() => hide($('shot-wait'), true));
  }
  // Đưa một ảnh vào làm mẫu. note: câu ghi cạnh số nến.
  async show(blob, note) {
    this.use('photo'); closePopovers(); clear();
    try { await this.#lens(); await this.photo.open(blob, note); } catch (e) { if (this.mode === 'photo') fail(e, PHOTO); }
  }
  // Vào màn ảnh mà chưa có ảnh nào thì đọc ảnh mẫu, để thấy ngay trang làm được gì.
  async #greet() {
    const wants = () => this.mode === 'photo' && this.photo.blank;
    if (!wants()) return;
    try {
      const [blob] = await Promise.all([this.demo(), this.#lens()]);
      if (blob && wants()) await this.show(blob, 'Ảnh mẫu · thay bằng ảnh của bạn');
    } catch (e) { if (this.mode === 'photo') fail(e, PHOTO); }
  }
  #photoTook(err, fresh) {
    if (this.mode !== 'photo') return; // đã sang nến trực tiếp trong lúc chờ: phần ảnh tự giữ, use() sẽ hiện lại
    clear();
    if (fresh) this.finder.forget();
    if (err) fail(err, PHOTO);
    this.draw();
  }

  // Một nhịp hỏi sàn vừa xong. ok: có số mới không.
  async beat(ok) {
    const { live } = this, { feed } = live, turn = ++this.#beatSeq;
    if (this.mode !== 'live') return;
    let err = null;
    if (!ok || feed.stale) try { await feed.stored(); } catch (e) { err = e; }
    if (turn !== this.#beatSeq || this.mode !== 'live' || live.feed !== feed) return;
    if (err && live.empty) fail(err, FEED); else clear(FEED);
    live.paint(); live.state(ok); this.draw();
    this.finder.armed ||= this.scope.list.length > 0 && !this.scope.bytes;
    this.finder.auto();
  }

  // Ghi lại mọi chữ và nút theo trạng thái hiện tại. Gọi bao nhiêu lần cũng được: chỉ chỗ nào đổi mới ghi.
  draw() {
    const { mode, scope, photo, source, ahead } = this, still = mode === 'live', none = !still && !photo.filled;
    for (const [ids, off] of [[['by-live', 'cfg-live', 'cfg-auto'], !still], [['by-photo'], still], [['cfg-photo'], still || none], [['scope', 'go'], none], [['lv-auto-badge'], !still || !this.finder?.eager]]) for (const id of ids) hide($(id), off);
    this.#gate(); this.#ahead?.();
    if (!scope.stores) return;
    scope.draw();
    put($('scope-summary'), summarizeConfig(source.summary, scope.summary, ahead));
    const [text, size, name] = findLabel(scope.bytes), find = $('find');
    if (find.getAttribute('aria-label') !== name) { attr(find, 'aria-label', name); find.replaceChildren(text, ...size ? [' ', h('small', null, size)] : []); }
  }
  // Chưa có mẫu, đang đọc ảnh, hay chưa mở được kho thì chưa tìm được.
  #gate() { const off = !this.scope?.stores || !this.source.ready; if ($('find').disabled !== off) $('find').disabled = off; }
  // Vẽ lại mọi hình, khi vừa đổi giao diện sáng tối.
  paint() { this.photo.show(); this.live?.show(); this.results.paint(); }
}

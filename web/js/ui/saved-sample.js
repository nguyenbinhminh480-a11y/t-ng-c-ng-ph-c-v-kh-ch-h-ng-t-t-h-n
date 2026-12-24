// Nguồn mẫu thứ ba: những mẫu người dùng đã lưu trên máy này.
import { $, h } from './dom.js';
import { fail } from './notice.js';
import { picture } from './draw.js';
import { day } from './format.js';

const NONE = 'Chưa có mẫu nào. Đọc một ảnh chart hoặc mở nến trực tiếp, rồi bấm “Lưu mẫu”.';

export class SavedSample {
  // onPick(): mẫu đang chọn đã đổi.
  constructor(library, prefs, onPick) {
    Object.assign(this, { library, prefs, onPick, list: null, at: prefs.get('saved', v => typeof v === 'string', null), naming: null });
    library.watch(() => this.list && this.load());
  }
  get x() { return this.list?.find(x => x.id === this.at) ?? this.list?.[0]; }
  get open() { return !!this.x; }
  get ready() { return this.open; }
  hint = 'Chọn một mẫu đã lưu rồi bấm “Tìm đoạn giống”.';
  sample() { const { x } = this; return x ? { px: x.px, key: x.id, text: `Mẫu đã lưu: ${x.name}.` } : null; }

  async load() {
    const was = this.x?.id;
    let none = NONE;
    try { this.list = await this.library.list(); } catch (e) { this.list = []; none = e.message; }
    $('sv-none').textContent = none;
    this.draw();
    if (this.x?.id !== was) this.onPick();
    return this.list;
  }
  pick(id) {
    if (id === this.x?.id) return;
    this.at = id; this.prefs.set('saved', id);
    if (!this.list) return;
    this.draw(); this.onPick();
  }

  // Dựng lại cả danh sách, nhưng người dùng bàn phím vẫn đứng ở đúng nút đang đứng.
  draw() {
    const { list } = this, box = $('sv-list'), here = document.activeElement?.closest('#sv-list [data-key]')?.dataset.key;
    if (!list) { this.load().catch(fail); return; }
    $('sv-none').hidden = list.length > 0;
    box.replaceChildren(...list.map(x => this.#row(x)));
    if (here) this.#stand(here);
  }
  #stand(key) { $('sv-list').querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true }); }

  #row(x) {
    const { id, name } = x, act = (key, text, f) => h('button.quiet', { 'data-key': `${key}/${id}`, 'aria-label': `${text} “${name}”`, onclick: () => Promise.resolve(f()).catch(fail) }, text);
    const done = async to => { this.naming = null; await this.library.rename(id, to); this.draw(); this.#stand(`pick/${id}`); };
    return h('li', null, this.naming === id
      ? h('form', { onsubmit: e => { e.preventDefault(); done(e.target.elements[0].value).catch(fail); }, onkeydown: e => { if (e.key === 'Escape') done('').catch(fail); } },
        h('input', { value: name, maxlength: 80, 'aria-label': 'Tên mẫu', autocomplete: 'off' }), h('button', null, 'Xong'))
      : h('button.pick', { 'data-key': `pick/${id}`, 'aria-pressed': id === this.x.id, onclick: () => this.pick(id) }, picture(x.px), h('span', null, h('b', null, name), `${x.px.length / 4} nến, lưu ngày ${day(x.at)}`)),
    h('div.row.small', null, act('name', 'Đổi tên', () => { this.naming = id; this.draw(); const box = $('sv-list').querySelector('input'); box.focus(); box.select(); }), act('drop', 'Xoá', () => this.#drop(id, name))));
  }
  async #drop(id, name) {
    const gone = await this.library.remove(id), undo = h('button.quiet', { onclick: () => this.library.restore(gone).then(() => { $('sv-note').replaceChildren(); this.#stand(`pick/${id}`); }).catch(fail) }, 'Hoàn tác');
    $('sv-note').replaceChildren(`Đã xoá “${name}”. `, undo);
    undo.focus();
  }
}

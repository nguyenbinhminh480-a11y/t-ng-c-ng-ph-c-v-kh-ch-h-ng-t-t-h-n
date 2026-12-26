// Phạm vi tìm: những đồng và khung thời gian được chọn, còn phải tải bao nhiêu.
import { $, attr, chips, groupedChips, onChip, put } from './dom.js';
import { TF_CHIPS, TFS, int, mb, summarizeScope } from './format.js';

const SETS = [['Từ 1 giờ', TFS.slice(5), '≥1h'], ['Từ 15 phút', TFS.slice(3), '≥15m'], ['Từ 5 phút', TFS.slice(2), '≥5m'], ['Cả 15 khung', TFS, '15 khung']]; // [chữ trên nút, các khung, tên ngắn]
const flip = (all, now, x) => all.filter(y => (y === x) !== now.includes(y)); // bật hay tắt x, giữ thứ tự của all

export class Scope {
  stores = null; assets = []; // chưa mở được kho thì chưa có gì để tìm
  // onChange(): vừa đổi lựa chọn, hoặc phần đã có trên máy vừa đổi. own(): đồng của mẫu trực tiếp đang dùng, null khi mẫu là ảnh.
  constructor(prefs, onChange, own) {
    const tfs = prefs.get('tfs', Array.isArray, []).filter(t => TFS.includes(t));
    Object.assign(this, { prefs, own, tfs: tfs.length ? tfs : SETS[2][1] });
    const pick = (k, list) => { this[k] = list; prefs.set(k, list); onChange(); };
    onChip($('as-chips'), 'asset', a => pick('assets', flip(this.names, this.assets, a)));
    onChip($('tf-sets'), 'set', i => pick('tfs', SETS[i][1]));
    onChip($('tf-chips'), 'tf', t => pick('tfs', flip(TFS, this.tfs, t)));
    this.onChange = onChange;
  }
  open(stores) {
    const last = this.prefs.get('assets', Array.isArray, []);
    this.stores = stores;
    this.assets = this.names.filter(a => last.includes(a));
    if (!this.assets.length) this.assets = this.names; // chưa chọn bao giờ, hoặc bản lưu hỏng
    this.shelf.onChange = this.onChange;
  }
  get names() { return Object.keys(this.stores ?? {}); }
  get shelf() { return Object.values(this.stores)[0].shelf; } // mọi đồng chung một kệ
  get list() { return TFS.filter(t => this.tfs.includes(t)).flatMap(tf => this.assets.map(a => ({ store: this.stores[a], tf }))); }
  // Còn phải tải bao nhiêu. Mẫu trực tiếp thì so cả đỉnh đáy phiên trước, nên cần thêm nến 8 giờ của các đồng đang tìm và của chính đồng làm mẫu.
  get bytes() {
    const own = this.own(), all = this.list.length ? this.names.filter(a => a === own || this.assets.includes(a)) : [];
    return all.reduce((s, a) => s + this.stores[a].left(this.assets.includes(a) ? this.tfs : [], own !== null), 0);
  }
  get summary() { return summarizeScope(this.assets, this.names, this.tfs, SETS); }

  draw() {
    const { list, bytes, names, tfs } = this, n = list.reduce((s, x) => s + x.store.count(x.tf), 0);
    chips($('as-chips'), 'asset', names.map(a => [a, a]), a => this.assets.includes(a));
    chips($('tf-sets'), 'set', SETS.map(([name], i) => [i, name]), i => SETS[i][1].length === tfs.length && SETS[i][1].every(t => tfs.includes(t)));
    groupedChips($('tf-chips'), 'tf', TF_CHIPS, t => tfs.includes(t));
    put($('tf-text'), !n ? 'chưa chọn đủ đồng và khung' : `${int(n)} nến · ${!bytes ? 'có sẵn' : `tải ${mb(bytes)}${this.shelf.full ? ' mỗi lần vì máy hết chỗ' : ''}`}`);
    attr($('scope-btn'), 'data-active', !n);
  }
}

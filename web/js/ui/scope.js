// Phạm vi tìm: những đồng và khung người dùng chọn, và phải tải thêm bao nhiêu.
import { $, h, chips } from './dom.js';
import { TFS, TF_CHIPS, int, mb } from './format.js';

const SETS = [['Từ 1 giờ', TFS.slice(5)], ['Từ 15 phút', TFS.slice(3)], ['Từ 5 phút', TFS.slice(2)], ['Cả 15 khung', TFS]];
const flip = (all, now, x) => now.includes(x) ? now.filter(y => y !== x) : all.filter(y => y === x || now.includes(y));

export class Scope {
  constructor(prefs) {
    Object.assign(this, { prefs, stores: {}, tfs: prefs.get('tfs', Array.isArray, SETS[2][1]).filter(t => TFS.includes(t)), assets: prefs.get('assets', Array.isArray, null) });
    $('as-chips').onclick = e => { const a = e.target.dataset.asset; if (a) { this.assets = flip(Object.keys(this.stores), this.assets, a); this.draw(); } };
    $('tf-sets').onclick = e => { const s = SETS[e.target.dataset.set]; if (s) { this.tfs = [...s[1]]; this.draw(); } };
    $('tf-chips').onclick = e => { const t = e.target.dataset.tf; if (t) { this.tfs = flip(TFS, this.tfs, t); this.draw(); } };
  }
  open(stores) {
    this.stores = stores;
    this.assets = Object.keys(stores).filter(a => this.assets?.includes(a) ?? true);
    this.shelf.onChange = () => this.draw(); // tab khác vừa tải thêm hay xoá bớt
    this.draw();
  }
  get shelf() { return Object.values(this.stores)[0].shelf; }
  get list() { return TFS.filter(t => this.tfs.includes(t)).flatMap(tf => this.assets.map(a => ({ store: this.stores[a], tf }))); }
  get light() { return SETS[0][1].map(tf => ({ store: Object.values(this.stores)[0], tf })); } // cho lần tìm đầu tiên với ảnh mẫu: nhẹ và nhanh
  get bytes() { return this.assets.reduce((s, a) => s + this.stores[a].left(this.tfs), 0); }

  draw() {
    const { tfs, assets, list, prefs } = this, same = a => a.length === tfs.length && a.every(x => tfs.includes(x));
    const n = list.reduce((s, x) => s + x.store.count(x.tf), 0), left = this.bytes;
    chips($('as-chips'), 'asset', Object.keys(this.stores).map(a => [a, a]), a => assets.includes(a));
    chips($('tf-sets'), 'set', SETS.map(([t], i) => [i, t]), i => same(SETS[i][1]));
    chips($('tf-chips'), 'tf', TF_CHIPS, t => tfs.includes(t));
    $('tf-text').textContent = !n ? 'chưa chọn đủ đồng và khung' : `${int(n)} nến, ${!left ? 'đã có sẵn trên máy' : this.shelf.full ? `phải tải ${mb(left)} mỗi lần tìm vì máy hết chỗ giữ` : `cần tải ${mb(left)}`}`;
    $('find').replaceChildren('Tìm đoạn giống', ...left ? [' ', h('small', null, `tải ${mb(left)}`)] : []);
    prefs.set('tfs', tfs); prefs.set('assets', assets);
  }
}

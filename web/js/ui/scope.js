// Phạm vi tìm: những đồng và khung thời gian được chọn, còn phải tải bao nhiêu.
import { $, attr, chips, groupedChips, onChip, put } from './dom.js';
import { TF_CHIPS, TFS, int, mb, summarizeScope } from './format.js';

/** [chữ trên nút, các khung, tên ngắn] @type {readonly ScopeSet[]} */
const SETS = [['Từ 1 giờ', TFS.slice(5), '≥1h'], ['Từ 15 phút', TFS.slice(3), '≥15m'], ['Từ 5 phút', TFS.slice(2), '≥5m'], ['Cả 15 khung', TFS, '15 khung']];
/** bật hay tắt x, giữ thứ tự của all @param {readonly string[]} all @param {readonly string[]} now @param {string} x */
const flip = (all, now, x) => all.filter(y => (y === x) !== now.includes(y));

export class Scope {
  /** @type {Record<string, StoreLike> | null} */ stores = null; // chưa mở được kho thì chưa có gì để tìm
  /** @type {string[]} */ assets = [];
  /** @type {PrefsLike} */ prefs;
  /** @type {() => string | null} */ own;
  /** @type {string[]} */ tfs;
  /** @type {() => void} */ onChange;

  /** onChange(): vừa đổi lựa chọn, hoặc phần đã có trên máy vừa đổi. own(): đồng của mẫu trực tiếp đang dùng, null khi mẫu là ảnh.
   * @param {PrefsLike} prefs @param {() => void} onChange @param {() => string | null} own */
  constructor(prefs, onChange, own) {
    const saved = prefs.get('tfs', Array.isArray, /** @type {unknown[]} */ ([])).filter((t) => typeof t === 'string' && TFS.includes(t));
    const fallback = SETS[2] ? [...SETS[2][1]] : [...TFS];
    this.prefs = prefs;
    this.own = own;
    this.tfs = saved.length ? /** @type {string[]} */ (saved) : fallback;
    this.onChange = onChange;
    /** @param {'assets' | 'tfs'} k @param {string[]} list */
    const pick = (k, list) => { if (k === 'assets') this.assets = list; else this.tfs = list; prefs.set(k, list); onChange(); };
    onChip($('as-chips'), 'asset', a => pick('assets', flip(this.names, this.assets, a)));
    onChip($('tf-sets'), 'set', i => { const set = SETS[Number(i)]; if (set) pick('tfs', [...set[1]]); });
    onChip($('tf-chips'), 'tf', t => pick('tfs', flip(TFS, this.tfs, t)));
  }
  /** @param {Record<string, StoreLike>} stores */
  open(stores) {
    const last = this.prefs.get('assets', Array.isArray, /** @type {unknown[]} */ ([]));
    this.stores = stores;
    this.assets = this.names.filter(a => last.includes(a));
    if (!this.assets.length) this.assets = this.names; // chưa chọn bao giờ, hoặc bản lưu hỏng
    if (this.shelf) this.shelf.onChange = this.onChange;
  }
  get names() { return Object.keys(this.stores ?? {}); }
  get shelf() { return Object.values(this.stores ?? {})[0]?.shelf; } // mọi đồng chung một kệ
  /** @returns {Array<{ store: StoreLike, tf: string }>} */
  get list() {
    const stores = this.stores;
    if (!stores) return [];
    return TFS.filter(t => this.tfs.includes(t)).flatMap(tf => this.assets.flatMap(a => { const store = stores[a]; return store ? [{ store, tf }] : []; }));
  }
  // Còn phải tải bao nhiêu. Mẫu trực tiếp thì so cả đỉnh đáy phiên trước, nên cần thêm nến 8 giờ của các đồng đang tìm và của chính đồng làm mẫu.
  get bytes() {
    const stores = this.stores;
    if (!stores) return 0;
    const own = this.own(), all = this.list.length ? this.names.filter(a => a === own || this.assets.includes(a)) : [];
    return all.reduce((s, a) => s + (stores[a]?.left(this.assets.includes(a) ? this.tfs : [], own !== null) ?? 0), 0);
  }
  get summary() { return summarizeScope(this.assets, this.names, this.tfs, SETS); }

  draw() {
    const { list, bytes, names, tfs } = this, n = list.reduce((s, x) => s + x.store.count(x.tf), 0);
    chips($('as-chips'), 'asset', names.map(a => /** @type {ChipItem} */ ([a, a])), a => this.assets.includes(a));
    chips($('tf-sets'), 'set', SETS.map(([name], i) => /** @type {ChipItem} */ ([i, name])), i => { const s = SETS[Number(i)]; return !!s && s[1].length === tfs.length && s[1].every(t => tfs.includes(t)); });
    groupedChips($('tf-chips'), 'tf', TF_CHIPS, t => tfs.includes(t));
    put($('tf-text'), !n ? 'chưa chọn đủ đồng và khung' : `${int(n)} nến · ${!bytes ? 'có sẵn' : `tải ${mb(bytes)}${this.shelf?.full ? ' mỗi lần vì máy hết chỗ' : ''}`}`);
    attr($('scope-btn'), 'data-active', !n);
  }
}

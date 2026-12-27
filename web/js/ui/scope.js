// Phạm vi tìm: đồng, khung thời gian được chọn và ước lượng dung lượng cần tải thêm.
import { $, attr, chips, groupedChips, onChip, put } from './dom.js';
import { TF_CHIPS, TFS, int, mb, summarizeScope } from './format.js';

/** @type {readonly ScopeSet[]} */
const SETS = [
  ['Từ 1 giờ', TFS.slice(5), '≥1h'],
  ['Từ 15 phút', TFS.slice(3), '≥15m'],
  ['Từ 5 phút', TFS.slice(2), '≥5m'],
  ['Cả 15 khung', TFS, '15 khung'],
];

/** @param {readonly string[]} all @param {readonly string[]} now @param {string} x */
const flip = (all, now, x) => all.filter(y => (y === x) !== now.includes(y));

export class Scope {
  /** @type {Record<string, StoreLike> | null} */ stores = null;
  /** @type {string[]} */ assets = [];

  /** @param {PrefsLike} prefs @param {() => void} onChange @param {() => string | null} own */
  constructor(prefs, onChange, own) {
    this.prefs = prefs; this.own = own; this.tfs = this.#readTfs(); this.onChange = onChange;

    /** @param {'assets' | 'tfs'} key @param {string[]} list */
    const pick = (key, list) => {
      if (!this.stores) return;
      if (key === 'assets') this.assets = list;
      else this.tfs = list;
      prefs.set(key, list);
      onChange();
    };
    onChip($('as-chips'), 'asset', a => pick('assets', flip(this.names, this.assets, a)));
    onChip($('tf-sets'), 'set', i => {
      const set = SETS[Number(i)];
      if (set) pick('tfs', [...set[1]]);
    });
    onChip($('tf-chips'), 'tf', t => pick('tfs', flip(TFS, this.tfs, t)));
  }

  #readTfs() {
    const saved = this.prefs.get('tfs', Array.isArray, /** @type {unknown[]} */ ([]))
      .filter(t => typeof t === 'string' && TFS.includes(t));
    return saved.length ? /** @type {string[]} */ (saved) : (SETS[2] ? [...SETS[2][1]] : [...TFS]);
  }

  /** @param {Record<string, StoreLike>} stores */
  open(stores) {
    const prevShelf = this.shelf;
    const last = this.prefs.get('assets', Array.isArray, /** @type {unknown[]} */ ([]));
    this.stores = stores;
    this.tfs = this.#readTfs();
    this.assets = this.names.filter(a => last.includes(a));
    if (!this.assets.length) this.assets = this.names;
    if (prevShelf && prevShelf !== this.shelf && prevShelf.onChange === this.onChange) prevShelf.onChange = () => {};
    if (this.shelf) this.shelf.onChange = this.onChange;
  }

  close() {
    const prevShelf = this.shelf;
    if (prevShelf && prevShelf.onChange === this.onChange) prevShelf.onChange = () => {};
    this.stores = null;
    this.assets = [];
  }

  get names() { return Object.keys(this.stores ?? {}); }
  get shelf() { return Object.values(this.stores ?? {})[0]?.shelf; }

  /** @returns {SearchTarget[]} */
  get list() {
    const { stores } = this;
    if (!stores) return [];
    return TFS.filter(t => this.tfs.includes(t)).flatMap(tf => (
      this.assets.flatMap(a => (stores[a] ? [{ store: stores[a], tf }] : []))
    ));
  }

  get bytes() {
    const { stores } = this;
    if (!stores) return 0;
    const own = this.own();
    const all = this.list.length ? this.names.filter(a => a === own || this.assets.includes(a)) : [];
    return all.reduce((s, a) => s + (stores[a]?.left(this.assets.includes(a) ? this.tfs : [], own !== null) ?? 0), 0);
  }

  get summary() { return summarizeScope(this.assets, this.names, this.tfs, SETS); }

  draw() {
    const { list, bytes, names, tfs } = this;
    const n = list.reduce((s, x) => s + x.store.count(x.tf), 0);
    chips($('as-chips'), 'asset', names.map(a => /** @type {ChipItem} */ ([a, a])), a => this.assets.includes(a));
    chips(
      $('tf-sets'),
      'set',
      SETS.map(([name], i) => /** @type {ChipItem} */ ([i, name])),
      i => {
        const s = SETS[Number(i)];
        return !!s && s[1].length === tfs.length && s[1].every(t => tfs.includes(t));
      },
    );
    groupedChips($('tf-chips'), 'tf', TF_CHIPS, t => tfs.includes(t));
    const statusText = !n
      ? 'chưa chọn đủ đồng và khung'
      : `${int(n)} nến · ${!bytes ? 'có sẵn' : `tải ${mb(bytes)}${this.shelf?.full ? ' mỗi lần vì máy hết chỗ' : ''}`}`;
    put($('tf-text'), statusText);
    attr($('scope-btn'), 'data-active', !n);
  }
}

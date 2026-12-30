// Kệ lưu khối nến trên máy: theo dõi phần có sẵn và dọn khối ngoài lượt tìm theo tần suất/gần nhất, ưu tiên giữ khung nền nhỏ (1h, 5m).
import { drop, prune } from '../io/blocks.js';
import { persist, room } from '../io/space.js';
import { hear, say } from '../io/tabs.js';

/** Mức ưu tiên giữ lại theo tầng khung nền: 1h (vĩ mô + 8h phiên) > 5m (nóng mặc định) > 1m/khác.
 * @param {string} url @returns {number} */
function tierOf(url) {
  if (/\/1h-\d+\.bin\?/.test(url)) return 3;
  if (/\/5m-\d+\.bin\?/.test(url)) return 2;
  return 1;
}

export class Shelf {
  /** @type {Set<string> | null} */ #have = null;
  /** @type {Set<string>} */ #got = new Set();
  /** @type {Map<string, number>} */ #sizes = new Map();
  /** @type {Map<string, { hits: number, at: number }>} */ #used = new Map();
  #tick = 0;
  /** @type {string} */ #base;
  /** @type {() => void} */ #off;
  #dead = false;
  #asked = false;
  #news = false;
  full = false;
  onChange = () => {};

  /** @param {string | URL} base */
  constructor(base) {
    this.#base = String(base);
    this.#off = hear('shelf', async () => {
      if (this.#dead) return;
      await this.look();
      if (!this.#dead) this.onChange();
    });
  }

  destroy() {
    if (this.#dead) return;
    this.#dead = true;
    this.#off();
    this.onChange = () => {};
    this.#have = null;
    this.#got.clear();
    this.#sizes.clear();
    this.#used.clear();
    this.#news = false;
  }

  /** @param {string} url */
  #touch(url) {
    const prev = this.#used.get(url);
    this.#used.set(url, { hits: (prev?.hits ?? 0) + 1, at: ++this.#tick });
  }

  /** @param {Map<string, number>} [sizes] */
  async look(sizes = this.#sizes) {
    if (this.#dead) return;
    this.#sizes = sizes;
    const have = await prune(sizes.keys(), this.#base).catch(() => null);
    if (!this.#dead) {
      this.#have = have;
      for (const u of this.#used.keys()) if (!sizes.has(u)) this.#used.delete(u);
    }
  }

  /** @param {string} url */
  has(url) { return !!this.#have?.has(url); }
  /** @param {string} url */
  near(url) { return this.#have ? this.#have.has(url) : this.#got.has(url); }
  get used() { return [...this.#have ?? []].reduce((s, u) => s + (this.#sizes.get(u) ?? 0), 0); }
  get able() { return !!this.#have; }

  /** @param {string[]} urls */
  async ready(urls) {
    for (const u of urls) this.#touch(u);
    const need = this.#missing(urls);
    const space = need ? await room() : null;
    this.full = false;
    if (space && space.room < need) await this.#spare(urls, need - space.room);
  }

  /** @param {string} url @param {boolean | 'full' | undefined} kept @param {string[]} [urls] */
  async note(url, kept, urls = []) {
    this.#got.add(url);
    this.#touch(url);
    if (this.#have && (kept === true) !== this.has(url)) {
      this.#have[kept === true ? 'add' : 'delete'](url);
      this.#news = true;
    }
    if (kept !== 'full' || this.full) return;
    this.full = true;
    await this.#spare(urls, this.#missing(urls));
  }

  /** @param {string[]} urls */
  #missing(urls) {
    if (!this.#have) return 0;
    return urls.reduce((s, u) => s + (this.has(u) ? 0 : (this.#sizes.get(u) ?? 0)), 0);
  }

  /** @param {string[]} urls @param {number} bytes */
  async #spare(urls, bytes) {
    if (!this.#have) return;
    const busy = new Set(urls);
    /** @type {string[]} */
    const gone = [];
    const victims = [...this.#have]
      .filter(x => !busy.has(x))
      .sort((a, b) => {
        const tierDiff = tierOf(a) - tierOf(b);
        if (tierDiff !== 0) return tierDiff;
        const ua = this.#used.get(a);
        const ub = this.#used.get(b);
        const hitDiff = (ua?.hits ?? 0) - (ub?.hits ?? 0);
        if (hitDiff !== 0) return hitDiff;
        const atDiff = (ua?.at ?? 0) - (ub?.at ?? 0);
        if (atDiff !== 0) return atDiff;
        return (this.#sizes.get(b) ?? 0) - (this.#sizes.get(a) ?? 0);
      });
    for (const u of victims) {
      if (bytes <= 0) break;
      bytes -= this.#sizes.get(u) ?? 0;
      this.#have.delete(u);
      this.#used.delete(u);
      gone.push(u);
    }
    await drop(gone).catch(() => {});
  }

  async hold() {
    if (this.#asked || !this.#have) return;
    this.#asked = true;
    await persist();
  }

  async clear() {
    await drop(this.#have ?? []);
    this.#have &&= new Set();
    this.#used.clear();
    this.full = false;
    this.#news = true;
    this.tell();
    this.onChange();
  }

  tell() {
    if (this.#news) say('shelf');
    this.#news = false;
  }
}

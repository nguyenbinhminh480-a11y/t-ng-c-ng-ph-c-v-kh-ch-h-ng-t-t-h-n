// Kệ lưu khối nến trên máy: theo dõi phần có sẵn và dọn khối ngoài lượt tìm khi thiếu chỗ.
import { drop, prune } from '../io/blocks.js';
import { persist, room } from '../io/space.js';
import { hear, say } from '../io/tabs.js';

export class Shelf {
  /** @type {Set<string> | null} */ #have = null;
  /** @type {Set<string>} */ #got = new Set();
  /** @type {Map<string, number>} */ #sizes = new Map();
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
    this.#news = false;
  }

  /** @param {Map<string, number>} [sizes] */
  async look(sizes = this.#sizes) {
    if (this.#dead) return;
    this.#sizes = sizes;
    const have = await prune(sizes.keys(), this.#base).catch(() => null);
    if (!this.#dead) this.#have = have;
  }

  /** @param {string} url */
  has(url) { return !!this.#have?.has(url); }
  /** @param {string} url */
  near(url) { return this.has(url) || this.#got.has(url); }
  get used() { return [...this.#have ?? []].reduce((s, u) => s + (this.#sizes.get(u) ?? 0), 0); }
  get able() { return !!this.#have; }

  /** @param {string[]} urls */
  async ready(urls) {
    const need = this.#missing(urls);
    const space = need ? await room() : null;
    this.full = false;
    if (space && space.room < need) await this.#spare(urls, need - space.room);
  }

  /** @param {string} url @param {boolean | 'full' | undefined} kept @param {string[]} [urls] */
  async note(url, kept, urls = []) {
    this.#got.add(url);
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
      .sort((a, b) => (this.#sizes.get(b) ?? 0) - (this.#sizes.get(a) ?? 0));
    for (const u of victims) {
      if (bytes <= 0) break;
      bytes -= this.#sizes.get(u) ?? 0;
      this.#have.delete(u);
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

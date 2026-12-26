// Kệ nến trên máy: đang giữ những khối nào, còn chỗ không, và khi thiếu chỗ thì bỏ khối nào.
// Không bỏ theo kiểu "lâu chưa dùng nhất": một lượt tìm đi qua các khối theo thứ tự, nên khi kho lớn hơn chỗ chứa thì cách đó
// luôn vứt đúng khối sắp cần ở lượt sau. Ở đây chỉ bỏ những khối không thuộc lượt tìm đang chạy.
import { prune, drop } from '../io/blocks.js';
import { room, persist } from '../io/space.js';
import { say, hear } from '../io/tabs.js';

export class Shelf {
  /** @type {Set<string> | null} */ #have = null;
  /** @type {Set<string>} */ #got = new Set(); // got: đã tải từ lúc mở trang, kể cả khi trình duyệt không cho lưu
  /** @type {Map<string, number>} */ #sizes = new Map();
  /** @type {string} */ #base;
  #asked = false;
  #news = false;
  full = false; // máy hết chỗ, lượt tìm vừa rồi có khối không giữ lại được
  onChange = () => {}; // những gì đang giữ vừa đổi, ngoài phần do chính lượt tìm đang chạy tải thêm

  /** @param {string | URL} base */
  constructor(base) {
    this.#base = String(base);
    hear('shelf', async () => { await this.look(); this.onChange(); });
  }
  /** sizes: địa chỉ -> số byte của mọi khối trong danh mục hiện tại. @param {Map<string, number>} [sizes] */
  async look(sizes = this.#sizes) { this.#sizes = sizes; this.#have = await prune(sizes.keys(), this.#base).catch(() => null); }

  /** @param {string} url */
  has(url) { return !!this.#have?.has(url); }
  /** @param {string} url */
  near(url) { return this.has(url) || this.#got.has(url); } // mở lại được ngay, không phải tải thêm bao nhiêu
  get used() { return [...this.#have ?? []].reduce((s, u) => s + (this.#sizes.get(u) ?? 0), 0); }
  get able() { return !!this.#have; } // trình duyệt có cho lưu không

  /** Sắp dùng những khối urls. Liệu trước mà thấy thiếu chỗ thì dọn trước. @param {string[]} urls */
  async ready(urls) {
    const need = this.#missing(urls), space = need ? await room() : null;
    this.full = false;
    if (space && space.room < need) await this.#spare(urls, need - space.room);
  }
  /** Một khối vừa dùng xong, kept như io/blocks.js trả về.
   * @param {string} url @param {boolean | 'full' | undefined} kept @param {string[]} [urls] */
  async note(url, kept, urls = []) {
    this.#got.add(url);
    if (this.#have && (kept === true) !== this.has(url)) { this.#have[kept === true ? 'add' : 'delete'](url); this.#news = true; } // bản lưu hỏng bị xoá mà không ghi lại được thì cũng không còn giữ nữa
    if (kept !== 'full' || this.full) return;
    this.full = true;
    await this.#spare(urls, this.#missing(urls));
  }
  /** @param {string[]} urls */
  #missing(urls) { return this.#have ? urls.reduce((s, u) => s + (this.has(u) ? 0 : (this.#sizes.get(u) ?? 0)), 0) : 0; }
  /** @param {string[]} urls @param {number} bytes */
  async #spare(urls, bytes) {
    if (!this.#have) return;
    const busy = new Set(urls);
    /** @type {string[]} */
    const gone = [];
    for (const u of [...this.#have].filter(x => !busy.has(x)).sort((a, b) => (this.#sizes.get(b) ?? 0) - (this.#sizes.get(a) ?? 0))) { // bỏ khối to trước thì phải bỏ ít khối hơn
      if (bytes <= 0) break;
      bytes -= this.#sizes.get(u) ?? 0; this.#have.delete(u); gone.push(u);
    }
    await drop(gone).catch(() => {});
  }

  // Người dùng vừa bấm tìm và sắp tải nến về: lúc xin giữ bền là hợp lý nhất. Safari xoá dữ liệu của trang 7 ngày không mở.
  async hold() { if (this.#asked || !this.#have) return; this.#asked = true; await persist(); }
  async clear() { await drop(this.#have ?? []); this.#have &&= new Set(); this.full = false; this.#news = true; this.tell(); this.onChange(); }
  tell() { if (this.#news) say('shelf'); this.#news = false; } // để tab khác biết mà ghi lại "cần tải bao nhiêu"
}

// Mẫu người dùng đã lưu, giữ trong IndexedDB, chung cho mọi tab. Đây là thứ duy nhất trên máy mà mất thì không lấy lại được,
// nên chỉ báo "đã lưu" khi đã ghi xong, và có đường sao lưu ra tệp.
import * as db from '../io/db.js';
import { hear, say } from '../io/tabs.js';
import { pack, sound, title, unpack } from '../core/backup.js';

const BOX = 'sample', same = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]);
const why = e => new Error(e?.name === 'QuotaExceededError' ? 'Máy đã hết chỗ nên chưa lưu được mẫu. Hãy xoá bớt nến đã tải ở màn Trên máy.' : 'Trình duyệt không cho trang này lưu gì trên máy, có thể vì đang ở chế độ riêng tư.', { cause: e });

export class Library {
  #list = null; #ears = [];
  constructor() { hear(BOX, () => { this.#list = null; return this.#tell(); }); }
  watch(f) { this.#ears.push(f); } // f(): danh sách vừa đổi, ở tab này hay tab khác
  async #tell() { await Promise.all(this.#ears.map(f => f())); }

  // Mới lưu đứng đầu. Mẫu hỏng thì bỏ qua đúng mẫu đó.
  list() { return this.#list ??= db.all(BOX).then(all => all.filter(sound).sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)), e => { this.#list = null; throw why(e); }); }
  async #write(work) {
    try { await work(); } catch (e) { throw why(e); } finally { this.#list = null; }
    say(BOX);
    await this.#tell(); // xong nghĩa là chỗ nào đang hiện danh sách cũng đã vẽ lại
  }

  // -> { x: mẫu đã lưu, had: đã có đúng mẫu này từ trước }
  async add(name, px) {
    const list = await this.list(), old = list.find(x => same(x.px, px));
    if (old) return { x: old, had: true };
    const x = { id: Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''), name: title(name), at: Math.max(Date.now(), (list[0]?.at ?? 0) + 1), px: Float64Array.from(px) }; // lưu sau thì luôn đứng trên, kể cả khi giờ máy vừa lùi
    if (!sound(x)) throw new Error('Mẫu này không lưu được: cần từ 5 đến 300 nến và giá phải có lên xuống.');
    await this.#write(() => db.put(BOX, x));
    return { x, had: false };
  }
  async rename(id, name) {
    const x = (await this.list()).find(y => y.id === id), to = title(name);
    if (x && to && to !== x.name) await this.#write(() => db.put(BOX, { ...x, name: to }));
  }
  // -> mẫu vừa xoá, để restore() trả lại khi người dùng đổi ý
  async remove(id) {
    const x = (await this.list()).find(y => y.id === id);
    await this.#write(() => db.del(BOX, id));
    return x;
  }
  restore(x) { return this.#write(() => db.put(BOX, x)); }

  async save() { return pack(await this.list(), Date.now()); }
  // Nhận mẫu từ tệp sao lưu: hoặc nhận hết, hoặc không nhận gì. -> { added, had: số mẫu đã có sẵn }
  async load(text) {
    const list = await this.list(), all = unpack(text), fresh = all.filter((x, k) => !list.some(y => same(x.px, y.px)) && all.findIndex(y => same(x.px, y.px)) === k);
    const taken = new Set(list.map(x => x.id));
    if (fresh.length) await this.#write(() => db.puts(BOX, fresh.map(x => taken.has(x.id) ? { ...x, id: `${x.id.slice(0, 50)}-${x.at.toString(36)}` } : x)));
    return { added: fresh.length, had: all.length - fresh.length };
  }
}

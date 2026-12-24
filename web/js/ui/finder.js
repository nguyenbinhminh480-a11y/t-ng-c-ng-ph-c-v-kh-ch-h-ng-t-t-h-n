// Một lượt tìm trên trang: nút Tìm, nút Dừng, thanh tiến độ, và luật "kết quả luôn là của đúng mẫu đang hiện".
import { $ } from './dom.js';
import { fail, clear } from './notice.js';
import { int } from './format.js';
import { search } from '../service/search.js';
import { stopwatch } from '../service/journal.js';

const AHEADS = [...$('ahead').options].map(o => +o.value).filter(Boolean); // 0: bằng số nến của mẫu

export class Finder {
  // sample(): mẫu hiện tại { px, key, before, text } hoặc null. key, before, text chỉ có ở mẫu lấy từ nến trực tiếp.
  constructor({ pool, scope, results, sample }) {
    Object.assign(this, { pool, scope, results, sample, running: false, stopper: null, round: 0, armed: false, tried: null });
    $('find').onclick = () => { this.armed = true; this.find(scope.list, true); };
    $('stop').onclick = () => { this.armed = false; this.stopper?.abort(); }; // dừng được cả khi đang chờ sàn lẫn khi đang quét
  }

  // asked: người dùng vừa bấm nút, chứ không phải trang tự tìm.
  async find(list = this.scope.list, asked = false) {
    clear();
    if (this.running) return;
    if (!list.length) return fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'));
    const sample = this.sample(), { round } = this;
    if (!sample) return;
    this.tried = sample.key;
    if (asked && this.scope.bytes) this.scope.shelf.hold();
    const n = sample.px.length / 4, stopper = this.stopper = new AbortController(), t0 = performance.now(), watch = stopwatch('Tìm');
    this.#busy(true);
    try {
      const found = await search(list, this.pool, sample.px, (done, all) => { $('bar').value = done / all; $('bar-text').textContent = `Đã so ${int(done)}/${int(all)} nến`; },
        stopper.signal, { before: sample.before, aheads: [...new Set([n, ...AHEADS])], watch });
      if (round !== this.round || !await this.results.show({ ...found, sample: sample.px, n, text: sample.text, secs: (performance.now() - t0) / 1000 }, watch)) return;
      watch.done(`Tìm ${n} nến trong ${int(found.total)} nến`, `mọi luồng cộng lại: ${Object.entries(found.spent).map(([k, v]) => `${k} ${int(v)}`).join(', ')}; ${found.fast ? 'WebAssembly' : 'JavaScript'}`);
      if (asked && matchMedia('(max-width:860px)').matches) $('summary').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    } catch (e) { fail(e); } finally { this.stopper = null; this.#busy(false); this.scope.draw(); }
  }

  // Đang dùng bàn phím thì đi theo từ nút Tìm sang nút Dừng rồi quay lại.
  #busy(on) {
    const [from, to] = on ? ['find', 'stop'] : ['stop', 'find'], keys = $(from).matches(':focus-visible');
    this.running = on; $('find').hidden = on; $('progress').hidden = !on; this.results.wait(on);
    if (keys) $(to).focus();
    if (on) { $('bar').value = 0; $('bar-text').textContent = 'Đang lấy nến mới nhất…'; }
  }

  // Mẫu đã đổi: bỏ kết quả của mẫu cũ và dừng lượt tìm đang chạy.
  forget(hint) { this.stopper?.abort(); this.round++; this.results.clear(hint); }

  // Tự tìm cho mẫu trực tiếp mới. Mỗi mẫu một lần, và chỉ sau khi người dùng đã bấm tìm hoặc khi dữ liệu đã có sẵn trên máy.
  auto() {
    this.armed ||= this.scope.list.length > 0 && !this.scope.bytes;
    const key = this.sample()?.key;
    if (this.armed && !this.running && key && key !== this.tried) this.find();
  }
}

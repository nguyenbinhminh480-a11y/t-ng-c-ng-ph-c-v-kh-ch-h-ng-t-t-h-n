// Một lượt tìm trên màn hình: nút Tìm, nút Dừng, thanh tiến độ, và tự tìm lại khi có nến mới.
import { $, put } from './dom.js';
import { int } from './format.js';
import { clear, fail } from './notice.js';
import { closePopovers } from './popover.js';
import { stopwatch } from '../service/journal.js';
import { search } from '../service/search.js';

const TASK = 'tìm đoạn giống';

export class Finder {
  #stop = null; #round = 0; #tried = null; #tight = false; // số lượt, tăng mỗi khi mẫu đổi, để bỏ kết quả của mẫu cũ; mẫu đã đem tìm gần nhất, để mỗi mẫu chỉ tự tìm một lần; chỗ ghi tiến độ có hẹp không
  running = false;
  armed = false; // chỉ tự tìm sau khi người dùng đã bấm Tìm một lần, hoặc khi mọi nến cần dùng đã có trên máy
  // source(): nguồn mẫu đang dùng (LiveSample hoặc PhotoSample); ahead(): số nến xem tiếp; free(): được tự tải thêm bao nhiêu byte khi tự tìm lại;
  // onIdle(): vừa tìm xong, hoặc vừa bật tắt việc tự tìm.
  constructor({ pool, scope, results, prefs, source, ahead, free, onIdle }) {
    Object.assign(this, { pool, scope, results, source, ahead, free, onIdle });
    $('find').onclick = () => { closePopovers(); this.armed = true; this.find(true); };
    $('stop').onclick = () => { this.armed = false; this.#stop?.abort(); }; // dừng được cả khi đang chờ sàn lẫn khi đang quét
    $('lv-auto').checked = prefs.get('auto', v => typeof v === 'boolean', true);
    $('lv-auto').onchange = () => { prefs.set('auto', $('lv-auto').checked); onIdle(); this.auto(); };
  }
  // Có mẫu mới thì có tự tìm không. Nút còn ghi phải tải mấy chục MB thì đợi người dùng bấm, đừng tự tải bằng tiền mạng của họ.
  get eager() { return $('lv-auto').checked && this.scope.bytes <= this.free(); }
  // Tự tìm nếu mẫu vừa đổi. Chỉ nguồn nào có key mới tự tìm được: ảnh thì đợi người dùng bấm.
  auto() {
    const { key } = this.source();
    if (key && key !== this.#tried && this.armed && this.eager && !this.running) this.find();
  }

  // asked: chính người dùng bấm, chứ không phải tự tìm lại.
  async find(asked = false) {
    clear();
    if (this.running) return;
    const { scope } = this, from = this.source(), { list } = scope;
    if (!list.length) return fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'), TASK);
    try { if (await from.load?.() === false) return; } catch (e) { return fail(e, TASK); }
    const sample = this.running || this.source() !== from ? null : from.take(), round = this.#round;
    if (!sample) return;
    this.#tried = sample.key ?? null;
    if (asked && scope.bytes) scope.shelf.hold(); // người dùng vừa muốn tải nến về: lúc xin trình duyệt giữ lâu là hợp lý nhất
    const stop = this.#stop = new AbortController(), watch = stopwatch('Tìm'), n = sample.px.length / 4;
    this.#busy(true);
    try {
      const { hits, facts, total, spent, fast, stale } = await search(list, this.pool, sample.px, (done, all) => {
        $('bar').value = done / all; put($('bar-text'), this.#tight ? `Đã so ${Math.floor(100 * done / all)}%` : `Đã so ${int(done)}/${int(all)} nến`);
      }, stop.signal, { before: sample.before, meta: sample.meta, around: sample.around, ahead: this.ahead() || n, watch });
      if (round !== this.#round || !await this.results.show({ hits, facts, sample: sample.px, n, realPrice: sample.realPrice, around: sample.around }, this.ahead(), stop.signal)) return;
      watch.lap('vẽ');
      watch.done(`Tìm ${n} nến trong ${int(total)} nến`, { spent, fast, stale });
      if (asked && matchMedia('(max-width:960px)').matches) $('hits').parentElement.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    } catch (e) { fail(e, TASK); } finally { this.#busy(false); this.onIdle(); }
  }
  // Mẫu đã đổi: bỏ kết quả của mẫu cũ và dừng lượt tìm đang chạy.
  forget() { this.#stop?.abort(); this.#round++; this.results.clear(); }

  #busy(on) {
    const keys = $(on ? 'find' : 'stop').matches(':focus-visible'); // đang dùng bàn phím: đi theo từ nút Tìm sang nút Dừng rồi quay lại
    this.running = on;
    $('find').hidden = on; $('progress').hidden = !on;
    if (keys) $(on ? 'stop' : 'find').focus();
    // Tiến độ phải nằm gọn trong một hàng: thêm hàng thì mỗi lần tự tìm lại, danh sách bên dưới bị đẩy xuống rồi giật lên ngay lúc đang đọc.
    if (on) { $('bar').value = 0; put($('bar-text'), 'Đang lấy nến mới nhất…'); this.#tight = $('progress').clientWidth < 240; }
  }
}

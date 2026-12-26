// Một lượt tìm trên màn hình: nút Tìm, nút Dừng, thanh tiến độ, và tự tìm lại khi có nến mới.
import { $, put } from './dom.js';
import { int } from './format.js';
import { clear, fail } from './notice.js';
import { closePopovers } from './popover.js';
import { stopwatch } from '../service/journal.js';
import { search } from '../service/search.js';

const TASK = 'tìm đoạn giống';

export class Finder {
  /** @type {AbortController | null} */ #stop = null;
  #round = 0; // số lượt, tăng mỗi khi mẫu đổi, để bỏ kết quả của mẫu cũ
  /** @type {string | null} */ #tried = null; // mẫu đã đem tìm gần nhất, để mỗi mẫu chỉ tự tìm một lần
  /** @type {string | null} */ #shown = null; // mẫu đang có kết quả trên màn hình
  #autoRun = false; // lượt tìm đang chạy có phải do tự tìm kích hoạt không
  #stopped = false; // người dùng vừa bấm Dừng: không tự bật lại armed trên nhịp hỏi sàn kế tiếp
  #tight = false; // chỗ ghi tiến độ có hẹp không
  running = false;
  armed = false; // chỉ tự tìm sau khi người dùng đã bấm Tìm một lần, bật Tự tìm trong ngưỡng cho phép, hoặc khi mọi nến cần dùng đã có trên máy
  /** @type {WorkerPoolLike} */ pool;
  /** @type {{ list: Array<{ store: StoreLike, tf: string }>, bytes: number, shelf: ShelfLike | undefined }} */ scope;
  /** @type {{ show(found: FoundPayload, ahead: number, signal?: AbortSignal): Promise<boolean>, clear(): void }} */ results;
  /** @type {() => SampleSourceLike | null} */ source;
  /** @type {() => number} */ ahead;
  /** @type {() => number} */ free;
  /** @type {() => void} */ onIdle;

  /** source(): nguồn mẫu đang dùng (LiveSample hoặc PhotoSample); ahead(): số nến xem tiếp; free(): được tự tải thêm bao nhiêu byte khi tự tìm lại;
   * onIdle(): vừa tìm xong, hoặc vừa bật tắt việc tự tìm.
   * @param {{ pool: WorkerPoolLike, scope: { list: Array<{ store: StoreLike, tf: string }>, bytes: number, shelf: ShelfLike | undefined }, results: { show(found: FoundPayload, ahead: number, signal?: AbortSignal): Promise<boolean>, clear(): void }, prefs: PrefsLike, source: () => SampleSourceLike | null, ahead: () => number, free: () => number, onIdle: () => void }} opts */
  constructor({ pool, scope, results, prefs, source, ahead, free, onIdle }) {
    this.pool = pool;
    this.scope = scope;
    this.results = results;
    this.source = source;
    this.ahead = ahead;
    this.free = free;
    this.onIdle = onIdle;
    $('find').onclick = () => { closePopovers(); this.#stopped = false; this.armed = true; void this.find(true); };
    $('stop').onclick = () => { this.#stopped = true; this.armed = false; this.#stop?.abort(); }; // dừng được cả khi đang chờ sàn lẫn khi đang quét
    const auto = /** @type {HTMLInputElement} */ ($('lv-auto'));
    auto.checked = prefs.get('auto', v => typeof v === 'boolean', true);
    auto.onchange = () => {
      prefs.set('auto', auto.checked);
      if (auto.checked) {
        this.#stopped = false;
        if (this.eager) this.armed = true;
        this.#tried = this.#shown;
      } else if (this.#autoRun) {
        this.#stop?.abort();
      }
      onIdle();
      this.auto();
    };
  }
  get wanted() { return /** @type {HTMLInputElement} */ ($('lv-auto')).checked; }
  // Có mẫu mới thì có được phép tự tìm không. Nút còn ghi phải tải mấy chục MB thì đợi người dùng bấm, đừng tự tải bằng tiền mạng của họ.
  get eager() { return this.wanted && this.scope.list.length > 0 && this.scope.bytes <= this.free(); }
  // Tự tìm có đang thật sự hoạt động không (đã sẵn sàng và không vượt ngưỡng tự tải).
  get active() { return this.armed && this.eager; }
  // Ghi chú ngắn cạnh ô bật/tắt khi người dùng bật tự tìm nhưng hiện chưa thể tự chạy.
  get note() {
    if (!this.wanted || this.active || !this.scope.list.length) return '';
    if (this.scope.bytes > this.free()) return !this.free() ? '· tạm dừng (tiết kiệm dữ liệu)' : '· bấm Tìm để tải trước';
    return '· bấm Tìm để bắt đầu';
  }
  // Cho phép tự tìm khi mọi nến cần dùng đã có sẵn trên máy, trừ khi người dùng vừa bấm Dừng.
  arm() { if (!this.#stopped && this.scope.list.length > 0 && !this.scope.bytes) this.armed = true; }
  // Tự tìm nếu mẫu vừa đổi. Chỉ nguồn nào có key mới tự tìm được: ảnh thì đợi người dùng bấm.
  auto() {
    const key = this.source()?.key;
    if (key && key !== this.#tried && this.active && !this.running) void this.find();
  }

  /** asked: chính người dùng bấm, chứ không phải tự tìm lại. @param {boolean} [asked] */
  async find(asked = false) {
    clear();
    if (this.running) return;
    const { scope } = this, from = this.source(), { list } = scope;
    if (!from) return;
    if (!list.length) { fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'), TASK); return; }
    try { if (await from.load?.() === false) return; } catch (e) { fail(e, TASK); return; }
    const sample = this.running || this.source() !== from ? null : from.take(), round = this.#round;
    if (!sample) return;
    this.#tried = sample.key ?? null;
    if (asked && scope.bytes) void scope.shelf?.hold(); // người dùng vừa muốn tải nến về: lúc xin trình duyệt giữ lâu là hợp lý nhất
    const stop = this.#stop = new AbortController(), watch = stopwatch('Tìm'), n = sample.px.length / 4;
    this.#autoRun = !asked;
    this.#busy(true);
    try {
      const bar = /** @type {HTMLProgressElement} */ ($('bar'));
      const { hits, facts, total, spent, fast, stale } = await search(list, this.pool, sample.px, (done, all) => {
        bar.value = all > 0 ? done / all : 0; put($('bar-text'), this.#tight ? `Đã so ${all > 0 ? Math.floor(100 * done / all) : 0}%` : `Đã so ${int(done)}/${int(all)} nến`);
      }, stop.signal, { before: sample.before, meta: sample.meta, around: sample.around, ahead: this.ahead() || n, watch });
      if (round !== this.#round || !await this.results.show({ hits, facts, sample: sample.px, n, realPrice: sample.realPrice, around: sample.around }, this.ahead(), stop.signal)) return;
      this.#shown = sample.key ?? null;
      watch.lap('vẽ');
      watch.done(`Tìm ${n} nến trong ${int(total)} nến`, { spent, fast, stale });
      if (asked && matchMedia('(max-width:960px)').matches) $('hits').parentElement?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    } catch (e) { fail(e, TASK); } finally {
      if (stop.signal.aborted && this.#stop === stop) this.#tried = this.#shown;
      this.#autoRun = false;
      this.#busy(false);
      this.onIdle();
    }
  }
  // Mẫu đã đổi: bỏ kết quả của mẫu cũ và dừng lượt tìm đang chạy.
  forget() { this.#stop?.abort(); this.#round++; this.#tried = null; this.#shown = null; this.results.clear(); }

  /** @param {boolean} on */
  #busy(on) {
    const keys = $(on ? 'find' : 'stop').matches(':focus-visible'); // đang dùng bàn phím: đi theo từ nút Tìm sang nút Dừng rồi quay lại
    this.running = on;
    $('find').hidden = on; $('progress').hidden = !on;
    if (keys) $(on ? 'stop' : 'find').focus();
    // Tiến độ phải nằm gọn trong một hàng: thêm hàng thì mỗi lần tự tìm lại, danh sách bên dưới bị đẩy xuống rồi giật lên ngay lúc đang đọc.
    if (on) { /** @type {HTMLProgressElement} */ ($('bar')).value = 0; put($('bar-text'), 'Đang lấy nến mới nhất…'); this.#tight = $('progress').clientWidth < 240; }
  }
}

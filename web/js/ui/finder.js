// Điều phối một lượt tìm trên màn hình: nút Tìm/Dừng, thanh tiến độ và máy trạng thái tự tìm lại.
import { $, put } from './dom.js';
import { int } from './format.js';
import { clear, fail } from './notice.js';
import { closePopovers } from './popover.js';
import { OHLC } from '../core/candles.js';
import { stopwatch } from '../service/journal.js';
import { search } from '../service/search.js';

const TASK_NAME = 'tìm đoạn giống';

export class Finder {
  /** @type {AbortController | null} */ #stop = null;
  #round = 0;
  /** @type {string | null} */ #tried = null;
  /** @type {string | null} */ #shown = null;
  #autoRun = false;
  #stopped = false;
  #tight = false;
  /** @type {HTMLInputElement} */ #autoBox;
  running = false;
  armed = false;
  /** @type {WorkerPoolLike} */ pool;
  /** @type {FinderScopeLike} */ scope;
  /** @type {FinderResultsLike} */ results;
  /** @type {() => SampleSourceLike | null} */ source;
  /** @type {() => number} */ ahead;
  /** @type {() => number} */ free;
  /** @type {() => void} */ onIdle;

  /** @param {FinderOpts} opts */
  constructor({ pool, scope, results, prefs, source, ahead, free, onIdle }) {
    this.pool = pool;
    this.scope = scope;
    this.results = results;
    this.source = source;
    this.ahead = ahead;
    this.free = free;
    this.onIdle = onIdle;

    $('find').onclick = () => {
      closePopovers();
      this.#stopped = false;
      this.armed = true;
      void this.find(true);
    };
    $('stop').onclick = () => {
      this.#stopped = true;
      this.armed = false;
      this.#stop?.abort();
    };

    const autoBox = /** @type {HTMLInputElement} */ ($('lv-auto'));
    this.#autoBox = autoBox;
    autoBox.checked = prefs.get('auto', v => typeof v === 'boolean', true);
    autoBox.onchange = () => {
      prefs.set('auto', autoBox.checked);
      this.#onAutoToggle(autoBox.checked);
    };
  }

  /** @param {boolean} enabled */
  #onAutoToggle(enabled) {
    if (enabled) {
      this.#stopped = false;
      if (this.eager) this.armed = true;
      this.#tried = this.#shown;
    } else if (this.#autoRun) {
      this.#stop?.abort();
    }
    this.onIdle();
    this.auto();
  }

  get wanted() {
    return this.#autoBox.checked;
  }

  get eager() {
    return this.wanted && this.scope.list.length > 0 && this.scope.bytes <= this.free();
  }

  get active() {
    return this.armed && this.eager;
  }

  get note() {
    if (!this.wanted || this.active || !this.scope.list.length) return '';
    if (this.scope.bytes > this.free()) {
      return !this.free() ? '· tạm dừng (tiết kiệm dữ liệu)' : '· bấm Tìm để tải trước';
    }
    return '· bấm Tìm để bắt đầu';
  }

  arm() {
    if (!this.#stopped && this.scope.list.length > 0 && !this.scope.bytes) {
      this.armed = true;
    }
  }

  auto() {
    const key = this.source()?.key;
    if (key && key !== this.#tried && this.active && !this.running) {
      void this.find(false);
    }
  }

  /** @param {boolean} [asked] */
  async find(asked = false) {
    clear();
    if (this.running) return;
    const { scope } = this;
    const from = this.source();
    const { list } = scope;
    if (!from) return;
    if (!list.length) {
      fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'), TASK_NAME);
      return;
    }
    try {
      if (await from.load?.() === false) return;
    } catch (err) {
      fail(err, TASK_NAME);
      return;
    }
    const sample = this.running || this.source() !== from ? null : from.take();
    const round = this.#round;
    if (!sample) return;

    this.#tried = sample.key ?? null;
    if (asked && scope.bytes) void scope.shelf?.hold();

    const stop = this.#stop = new AbortController();
    const watch = stopwatch('Tìm');
    const n = sample.px.length / OHLC.STRIDE;
    this.#autoRun = !asked;
    this.#setBusy(true);

    try {
      const bar = /** @type {HTMLProgressElement} */ ($('bar'));
      const onProgress = (/** @type {number} */ done, /** @type {number} */ all) => {
        bar.value = all > 0 ? done / all : 0;
        const label = this.#tight
          ? `Đã so ${all > 0 ? Math.floor(100 * done / all) : 0}%`
          : `Đã so ${int(done)}/${int(all)} nến`;
        put($('bar-text'), label);
      };
      const result = await search(list, this.pool, sample.px, onProgress, stop.signal, {
        before: sample.before,
        meta: sample.meta,
        around: sample.around,
        ahead: this.ahead() || n,
        watch,
      });
      const shown = round === this.#round && await this.results.show(
        { hits: result.hits, facts: result.facts, sample: sample.px, n, realPrice: sample.realPrice, around: sample.around },
        this.ahead(),
        stop.signal,
      );
      if (!shown) return;
      this.#shown = sample.key ?? null;
      watch.lap('vẽ');
      watch.done(`Tìm ${n} nến trong ${int(result.total)} nến`, {
        spent: result.spent,
        fast: result.fast,
        stale: result.stale,
      });
      if (asked && matchMedia('(max-width:960px)').matches) {
        const behavior = matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth';
        $('hits').parentElement?.scrollIntoView({ behavior });
      }
    } catch (err) {
      fail(err, TASK_NAME);
    } finally {
      if (stop.signal.aborted && this.#stop === stop) this.#tried = this.#shown;
      this.#autoRun = false;
      this.#setBusy(false);
      this.onIdle();
    }
  }

  forget() {
    this.#stop?.abort();
    this.#round++;
    this.#tried = null;
    this.#shown = null;
    this.results.clear();
  }

  /** @param {boolean} on */
  #setBusy(on) {
    const keepFocus = $(on ? 'find' : 'stop').matches(':focus-visible');
    this.running = on;
    $('find').hidden = on;
    $('progress').hidden = !on;
    if (keepFocus) $(on ? 'stop' : 'find').focus();
    if (on) {
      /** @type {HTMLProgressElement} */ ($('bar')).value = 0;
      put($('bar-text'), 'Đang lấy nến mới nhất…');
      this.#tight = $('progress').clientWidth < 240;
    }
  }
}

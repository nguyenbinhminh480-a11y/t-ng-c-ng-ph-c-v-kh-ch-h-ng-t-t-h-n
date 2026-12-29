// Điều phối một lượt tìm trên màn hình: nút Tìm/Dừng, thanh tiến độ và máy trạng thái tự tìm lại.
import { $, put } from './dom.js';
import { int } from './format.js';
import { clear, fail } from './notice.js';
import { closePopovers } from './popover.js';
import { OHLC, UserError } from '../core/candles.js';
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
  /** @type {PrefsLike} */ #prefs;
  running = false;
  armed = false;

  /** @param {FinderOpts} opts */
  constructor({ pool, scope, results, prefs, source, ahead, free, onIdle, onFound, onProgress }) {
    this.#prefs = prefs; this.pool = pool; this.scope = scope; this.results = results;
    this.source = source; this.ahead = ahead; this.free = free; this.onIdle = onIdle; this.onFound = onFound; this.onProgress = onProgress;
    $('find').onclick = () => { void this.start(); };
    $('stop').onclick = () => this.stop();
    const autoBox = /** @type {HTMLInputElement} */ ($('lv-auto'));
    this.#autoBox = autoBox;
    this.reload();
    autoBox.onchange = () => { prefs.set('auto', autoBox.checked); this.#onAutoToggle(autoBox.checked); };
  }

  start() { closePopovers(); this.#stopped = false; this.armed = true; return this.find(true); }
  stop() { this.#stopped = true; this.armed = false; this.#round++; this.#stop?.abort(); }

  reload() { this.#autoBox.checked = this.#prefs.get('auto', v => typeof v === 'boolean', true); }

  /** @param {boolean} enabled */
  #onAutoToggle(enabled) {
    if (enabled) { this.#stopped = false; if (this.eager) this.armed = true; this.#tried = this.#shown; }
    else if (this.#autoRun) this.#stop?.abort();
    this.onIdle(); this.auto();
  }

  get wanted() { return this.#autoBox.checked; }
  get eager() { return this.wanted && this.scope.list.length > 0 && this.scope.bytes <= this.free(); }
  get active() { return this.armed && this.eager; }

  get note() {
    if (!this.wanted || this.active || !this.scope.list.length) return '';
    if (this.scope.bytes > this.free()) return !this.free() ? '· tạm dừng (tiết kiệm dữ liệu)' : '· bấm Tìm để tải trước';
    return '· bấm Tìm để bắt đầu';
  }

  arm() { if (!this.#stopped && this.scope.list.length > 0 && !this.scope.bytes) this.armed = true; }

  auto() {
    const key = this.source()?.key;
    if (key && key !== this.#tried && this.active && !this.running) void this.find(false);
  }

  /** @param {boolean} [asked] */
  async find(asked = false) {
    if (this.running) return;
    const { scope } = this;
    const from = this.source();
    const { list } = scope;
    if (!from) return;
    clear();
    if (!list.length) {
      fail(new UserError('Hãy chọn ít nhất một đồng và một khung thời gian.'), TASK_NAME);
      return;
    }
    const round = this.#round;
    const loadAlive = () => round === this.#round && !this.running && this.source() === from;
    try {
      if (await from.load?.() === false) return;
    } catch (err) {
      if (loadAlive()) fail(err, TASK_NAME);
      return;
    }
    const sample = loadAlive() ? from.take() : null;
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
        if (round !== this.#round || stop.signal.aborted) return;
        const ratio = all > 0 ? done / all : 0;
        bar.value = ratio;
        const label = this.#tight
          ? `Đã so ${all > 0 ? Math.floor(100 * done / all) : 0}%`
          : `Đã so ${int(done)}/${int(all)} nến`;
        put($('bar-text'), label);
        this.onProgress?.(true, label, ratio);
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
      if (!shown || round !== this.#round) return;
      this.#shown = sample.key ?? null;
      this.onFound?.(result.total);
      watch.lap('vẽ');
      watch.done(`Tìm ${n} nến trong ${int(result.total)} nến`, {
        spent: result.spent,
        fast: result.fast,
        stale: result.stale,
        spared: result.spared,
      });
      if (asked && matchMedia('(max-width:960px)').matches) {
        const behavior = matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth';
        $('hits').parentElement?.scrollIntoView({ behavior });
      }
    } catch (err) {
      if (round === this.#round) fail(err, TASK_NAME);
    } finally {
      if (this.#stop === stop) {
        if (stop.signal.aborted) this.#tried = this.#shown;
        this.#autoRun = false;
        this.#setBusy(false);
        this.onIdle();
      }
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
      const initLabel = 'Đang lấy nến mới nhất…';
      put($('bar-text'), initLabel);
      const progW = $('progress').clientWidth || document.getElementById('scan-ai-prog')?.clientWidth || 0;
      this.#tight = progW > 0 && progW < 240;
      this.onProgress?.(true, initLabel, 0);
    } else {
      this.onProgress?.(false, '', 0);
    }
  }
}

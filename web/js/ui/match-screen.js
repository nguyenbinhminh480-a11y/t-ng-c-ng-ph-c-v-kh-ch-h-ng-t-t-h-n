// Màn hình của trang: lấy mẫu (nến trực tiếp hoặc ảnh), chọn phạm vi, tìm, xem kết quả.
import { $, attr, h, hide, numberBox, put } from './dom.js';
import { Finder } from './finder.js';
import { findLabel, summarizeConfig } from './format.js';
import { intake } from './intake.js';
import { LiveSample } from './live-sample.js';
import { clear, fail } from './notice.js';
import { bindPopover, closePopovers } from './popover.js';
import { Results } from './results.js';
import { Scope } from './scope.js';

const FEED = 'nến trực tiếp', PHOTO = 'đọc ảnh', SETTLE = 600;
const PHOTO_CHUNK_RE = /^\.\/(?:photo-sample|chunks\/photo-sample-[\w-]+)\.js$/;
/** Nạp phần đọc ảnh; khi thử lại sau lỗi mạng, gắn ?r=N để vượt mục null vĩnh viễn trong module map của trình duyệt.
 * @param {number} attempt @returns {Promise<{ PhotoSample: PhotoSampleCtor }>} */
const loadPhotoModule = attempt => {
  if (!attempt) return import('./photo-sample.js');
  const raw = document.querySelector?.('script[data-photo]')?.getAttribute('data-photo') ?? '';
  const url = new URL(PHOTO_CHUNK_RE.test(raw) ? raw : './photo-sample.js', import.meta.url);
  url.searchParams.set('r', String(attempt));
  return /** @type {Promise<{ PhotoSample: PhotoSampleCtor }>} */ (import(url.href));
};
/** @type {PhotoSourceLike} */
const UNOPENED = { blank: true, filled: false, ready: false, err: null, summary: '', show() {}, quit: () => false, take: () => null };

export class MatchScreen {
  /** @type {PrefsLike} */ #prefs;
  /** @type {() => void} */ #ahead;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ #calm;
  /** @type {Promise<void> | null} */ #coming = null;
  /** @type {NonNullable<MatchScreenOpts['loadPhoto']>} */ #loadPhoto;
  #loadTry = 0;
  #beatSeq = 0;
  /** @type {'live' | 'photo'} */ mode = 'live';
  /** @type {PhotoSourceLike} */ photo = UNOPENED;
  /** @type {LiveSample | null} */ live = null;

  /** @param {MatchScreenOpts} opts */
  constructor({ pool, reader, prefs, demo, free, onFollow, loadPhoto = loadPhotoModule }) {
    this.reader = reader; this.demo = demo; this.onFollow = onFollow; this.#loadPhoto = loadPhoto;
    this.ahead = prefs.get('ahead', v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0, 0);
    this.#prefs = prefs;
    this.results = new Results();
    this.scope = new Scope(prefs, () => this.draw(), () => this.mode === 'live' ? this.live?.asset ?? null : null);
    this.finder = new Finder({ pool, prefs, scope: this.scope, results: this.results, source: () => this.source, ahead: () => this.ahead, free, onIdle: () => this.draw() });
    this.#ahead = numberBox(/** @type {HTMLInputElement} */ ($('ahead')), { min: 0, none: 0, now: () => this.ahead, set: v => { if (!Number.isSafeInteger(v) || v < 0) return; this.ahead = v; prefs.set('ahead', v); this.draw(); this.results.again(v).catch(fail); } });
    bindPopover($('scope-btn'), $('scope-pop'));
    $('src-photo').onclick = () => { this.use('photo'); void this.#greet(); };
    $('src-live').onclick = () => this.use('live');
    intake($('view-match'), { onImage: f => void this.show(f), onWrong: () => fail(new Error('Hãy thả một tệp ảnh vào đây.'), PHOTO) });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && this.photo.quit()) e.preventDefault(); });
    setInterval(() => { if (this.mode === 'live' && !document.hidden) this.live?.tick(); }, 1000);
    this.draw();
  }
  /** @returns {SampleSourceLike | null} */
  get source() { return this.mode === 'live' ? this.live : this.photo; }
  get focus() { return this.mode === 'live' ? this.live?.feed ?? null : null; }

  /** @param {Record<string, StoreLike>} stores @param {(asset: string, tf: string) => LiveFeedLike} feedOf @param {{ canRefresh?: () => boolean, onRateLimit?: () => void }} ask */
  open(stores, feedOf, ask) {
    this.scope.open(stores);
    const saved = this.#prefs.get('live', v => v !== null && typeof v === 'object', /** @type {{ asset?: unknown, tf?: unknown, len?: unknown }} */ ({}));
    this.live = new LiveSample(stores, feedOf, saved, (pick, moved) => {
      this.#prefs.set('live', pick);
      clear(); this.finder.forget(); this.draw();
      if (moved) this.onFollow();
      clearTimeout(this.#calm); this.#calm = setTimeout(() => { this.#calm = undefined; if (this.source) this.finder.auto(); }, SETTLE);
    }, ask);
    this.draw(); this.paint(); this.onFollow();
  }
  async start() {
    if (this.#prefs.get('mode', v => v === 'photo' || v === 'live', /** @type {'live' | 'photo'} */ ('live')) === 'photo') this.use('photo');
    await this.#greet();
  }
  /** @param {'live' | 'photo'} mode */
  use(mode) {
    if (mode === this.mode) return;
    ++this.#beatSeq; clearTimeout(this.#calm); this.#calm = undefined; closePopovers();
    this.mode = mode; this.#prefs.set('mode', mode);
    clear(); this.finder.forget(); this.draw(); this.paint(); this.onFollow();
    if (mode === 'photo' && this.photo.err) fail(this.photo.err, PHOTO);
  }
  #lens() {
    return this.#coming ??= this.#load().catch(e => {
      this.#coming = null;
      throw e;
    });
  }
  #load() {
    hide($('shot-wait'), false);
    return this.#loadPhoto(this.#loadTry++).then(({ PhotoSample }) => {
      this.photo = new PhotoSample(this.reader, { onChange: (err, fresh) => this.#photoTook(err, fresh), onSpan: () => this.draw(), onWait: () => this.#gate() });
    }, cause => { throw new Error('Chưa tải được phần đọc ảnh, có thể do mạng yếu. Hãy tải lại trang.', { cause }); })
      .finally(() => hide($('shot-wait'), true));
  }
  /** @param {Blob} blob @param {string | null} [note] */
  async show(blob, note = null) {
    this.use('photo'); closePopovers(); clear();
    try { await this.#lens(); await this.photo.open?.(blob, note); } catch (e) { if (this.mode === 'photo') fail(e, PHOTO); }
  }
  async #greet() {
    const wants = () => this.mode === 'photo' && this.photo.blank;
    if (!wants()) return;
    clear(PHOTO);
    try {
      const [blob] = await Promise.all([this.demo().catch(() => null), this.#lens()]);
      if (blob && wants()) await this.show(blob, 'Ảnh mẫu · thay bằng ảnh của bạn');
    } catch (e) { if (this.mode === 'photo') fail(e, PHOTO); }
  }
  /** @param {unknown} err @param {boolean} fresh */
  #photoTook(err, fresh) {
    if (this.mode !== 'photo') return;
    clear();
    if (fresh) this.finder.forget();
    if (err) fail(err, PHOTO);
    this.draw();
  }
  /** @param {boolean | null} ok */
  async beat(ok) {
    const { live } = this, turn = ++this.#beatSeq;
    if (!live || this.mode !== 'live') return;
    const { feed } = live;
    /** @type {unknown} */
    let err = null;
    if (!ok || feed.stale) try { await feed.stored(); } catch (e) { err = e; }
    if (turn !== this.#beatSeq || this.mode !== 'live' || live.feed !== feed) return;
    if (err && live.empty) fail(err, FEED); else clear(FEED);
    live.paint(); live.state(ok);
    this.finder.arm();
    this.draw();
    if (!this.#calm) this.finder.auto();
  }
  draw() {
    const { mode, scope, photo, source, ahead } = this, still = mode === 'live', none = !still && !photo.filled;
    const note = still ? (this.finder?.note ?? '') : '';
    /** @type {Array<[string[], boolean]>} */
    const toggles = [[['by-live', 'cfg-live', 'cfg-auto'], !still], [['by-photo'], still], [['cfg-photo'], still || none], [['scope', 'go'], none], [['lv-auto-badge'], !still || !this.finder?.active], [['lv-auto-note'], !note]];
    for (const [ids, off] of toggles) for (const id of ids) hide($(id), off);
    put($('lv-auto-note'), note);
    this.#gate(); this.#ahead?.();
    if (!scope.stores) return;
    scope.draw();
    put($('scope-summary'), summarizeConfig(source?.summary ?? '', scope.summary, ahead));
    const [text, size, name] = findLabel(scope.bytes), find = $('find');
    if (find.getAttribute('aria-label') !== name) { attr(find, 'aria-label', name); find.replaceChildren(text, ...size ? [' ', h('small', null, size)] : []); }
  }
  #gate() { const off = !this.scope?.stores || !this.source?.ready; const find = /** @type {HTMLButtonElement} */ ($('find')); if (find.disabled !== off) find.disabled = off; }
  paint() { this.photo.show(); this.live?.show(); this.results.paint(); }
}

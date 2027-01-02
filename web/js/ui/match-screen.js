// Màn hình chính: ghép nguồn mẫu (trực tiếp hoặc ảnh), phạm vi tìm, bộ điều phối lượt tìm và danh sách kết quả.
import { UserError } from '../core/candles.js';
import { clearRegisteredScratchCaches } from '../core/match-hits.js';
import { DISPOSE, Scope as LifeScope } from '../core/scope.js';
import { Feeds, Live } from '../service/live.js';
import { Store } from '../service/store.js';
import { $, h, hide, numberBox, put } from './dom.js';
import { resetInk } from './draw.js';
import { Finder } from './finder.js';
import { TFS, summarizeStores } from './format.js';
import { intake } from './intake.js';
import { LiveSample } from './live-sample.js';
import {
  UNOPENED_PHOTO,
  createPools,
  loadPhotoModule,
  releaseStoreBundle,
  renderMatchView,
  resetClosedMatchView,
  updateFindGate,
} from './match-view.js';
import { clear, fail } from './notice.js';
import { bindPopover, closePopovers } from './popover.js';
import { Results } from './results.js';
import { Scope } from './scope.js';

export { prewarmMatchData } from './match-view.js';

const FEED_LABEL = 'nến trực tiếp', PHOTO_LABEL = 'đọc ảnh', SETTLE_MS = 600;
/** @param {unknown} v */
const okAhead = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export class MatchScreen {
  #life = new LifeScope();
  /** @type {PrefsLike} */ #prefs;
  /** @type {() => void} */ #aheadBox;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ #calmTimer;
  /** @type {Promise<void> | null} */ #loadingPhoto = null;
  /** @type {NonNullable<MatchScreenOpts['loadPhoto']>} */ #loadPhoto;
  #loadAttempt = 0;
  #photoLoadSeq = 0;
  #beatSeq = 0;
  /** @type {'live' | 'photo'} */ mode = 'live';
  /** @type {PhotoSourceLike} */ photo = UNOPENED_PHOTO;
  /** @type {LiveSample | null} */ live = null;
  locked = false;

  /** @param {MatchScreenOpts} opts */
  constructor({ pool, reader, prefs, demo, free, onFollow, loadPhoto = loadPhotoModule }) {
    this.reader = reader; this.demo = demo; this.onFollow = onFollow; this.#loadPhoto = loadPhoto; this.#prefs = prefs;
    this.ahead = prefs.get('ahead', okAhead, 0);
    this.results = new Results();
    this.#life.add(() => this.results.destroy());
    this.scope = new Scope(prefs, () => this.draw(), () => (this.mode === 'live' ? this.live?.asset ?? null : null));
    this.finder = new Finder({
      pool, prefs, scope: this.scope, results: this.results,
      source: () => this.source, ahead: () => this.ahead, free, onIdle: () => this.draw(),
      onFound: total => { if (this.mode === 'photo') this.photo.setMatches?.(this.results.found, total); },
      onProgress: (busy, label, ratio) => { if (!busy || this.mode === 'photo') this.photo.setSearchState?.(busy, label, ratio); },
    });
    this.#aheadBox = numberBox(/** @type {HTMLInputElement} */ ($('ahead')), {
      min: 0, none: 0, now: () => this.ahead,
      set: v => {
        if (!Number.isSafeInteger(v) || v < 0) return;
        this.ahead = v; prefs.set('ahead', v); this.draw(); this.results.again(v).catch(fail);
      },
    });
    const scopePop = bindPopover($('scope-btn'), $('scope-pop'));
    const aiScopePop = bindPopover($('ai-scope-btn'), $('scope-pop'), { align: 'end' });
    this.#life.add(() => { scopePop.destroy(); aiScopePop.destroy(); });
    const srcPhoto = $('src-photo'), srcLive = $('src-live');
    srcPhoto.onclick = () => { this.use('photo'); void this.#greetPhoto(); };
    srcLive.onclick = () => this.use('live');
    this.#life.add(() => { srcPhoto.onclick = null; srcLive.onclick = null; });
    this.#life.add(intake($('view-match'), {
      onImage: file => void this.show(file),
      onWrong: () => fail(new UserError('Hãy thả một tệp ảnh vào đây.'), PHOTO_LABEL),
    }, this.#life.signal));
    this.#life.on(document, 'keydown', /** @param {KeyboardEvent} e */ e => {
      if (!this.locked && e.key === 'Escape' && !e.defaultPrevented && this.photo.quit()) e.preventDefault();
    });
    const tickId = setInterval(() => { if (!this.locked && !document.hidden) (this.mode === 'live' ? this.live : this.photo)?.tick?.(); }, 1000);
    this.#life.add(() => clearInterval(tickId));
    this.#life.add(() => { clearTimeout(this.#calmTimer); this.#calmTimer = undefined; });
    this.draw();
  }

  destroy() {
    this.pause();
    this.live?.destroy?.(); this.live = null;
    this.photo.destroy?.(); this.photo = UNOPENED_PHOTO;
    this.scope.close();
    this.#life.destroy();
  }

  [DISPOSE]() { this.destroy(); }

  pause() {
    this.locked = true; ++this.#beatSeq; ++this.#photoLoadSeq; if (this.photo === UNOPENED_PHOTO) this.#loadingPhoto = null;
    clearTimeout(this.#calmTimer); this.#calmTimer = undefined;
    closePopovers(); clear(); this.finder.forget(); this.photo.clear?.(); clearRegisteredScratchCaches();
  }

  resume() {
    this.locked = false;
    this.ahead = this.#prefs.get('ahead', okAhead, 0);
    this.finder.reload(); this.draw(); this.paint(); this.onFollow(); void this.#greetPhoto();
  }

  // Tháo dỡ đồng bộ LiveSample/Scope cũ và xoá giao diện tồn dư ngay khi kho bị huỷ sau wipe.
  close() {
    ++this.#beatSeq;
    clearTimeout(this.#calmTimer); this.#calmTimer = undefined;
    closePopovers();
    this.finder.forget();
    this.live?.destroy?.(); this.live = null;
    this.scope.close();
    resetClosedMatchView();
    this.onFollow();
    this.draw();
  }

  /** @returns {SampleSourceLike | null} */
  get source() { return this.mode === 'live' ? this.live : this.photo; }
  /** Dãy nến cần hỏi sàn: của biểu đồ trực tiếp, hoặc của AI khi người dùng hỏi về nến thật. */
  get focus() { return (this.mode === 'live' ? this.live : this.photo)?.feed ?? null; }

  /** @param {Record<string, StoreLike>} stores @param {(asset: string, tf: string) => LiveFeedLike} feedOf
   * @param {{ canRefresh?: () => boolean, onRateLimit?: () => void }} ask */
  open(stores, feedOf, ask) {
    this.live?.destroy?.();
    this.scope.open(stores); this.finder.reload();
    const saved = this.#prefs.get('live', v => v !== null && typeof v === 'object', /** @type {{ asset?: unknown, tf?: unknown, len?: unknown }} */ ({}));
    const live = new LiveSample(stores, feedOf, saved, (pick, moved) => {
      if (this.locked || this.live !== live) return;
      this.#prefs.set('live', pick); if (this.mode !== 'live') return; clear(); this.finder.forget(); this.draw();
      if (moved) this.onFollow();
      clearTimeout(this.#calmTimer);
      this.#calmTimer = setTimeout(() => { this.#calmTimer = undefined; if (!this.locked && this.source) this.finder.auto(); }, SETTLE_MS);
    }, ask);
    this.live = live; this.draw();
    if (!this.locked) this.paint();
    this.onFollow();
  }

  async start() {
    if (this.locked) return;
    const savedMode = this.#prefs.get('mode', v => v === 'photo' || v === 'live', /** @type {'live' | 'photo'} */ ('live'));
    if (savedMode !== this.mode) this.use(savedMode);
    await this.#greetPhoto();
  }

  /** Chuyển nguồn mẫu (giữ nguyên trạng thái ảnh & hội thoại AI theo mô hình Activity khi chưa khoá phiên).
   * @param {'live' | 'photo'} mode */
  use(mode) {
    if (this.locked || mode === this.mode) return;
    ++this.#beatSeq; clearTimeout(this.#calmTimer); this.#calmTimer = undefined;
    closePopovers(); this.mode = mode; this.#prefs.set('mode', mode);
    clear(); this.finder.forget(); if (this.photo.ready) this.photo.setMatches?.(null); this.draw(); this.paint(); this.onFollow();
    if (mode === 'photo' && this.photo.err) fail(this.photo.err, PHOTO_LABEL);
  }

  #ensurePhotoLoaded() { const seq = this.#photoLoadSeq + 1; return this.#loadingPhoto ??= this.#loadPhotoComponent().catch(err => { if (seq === this.#photoLoadSeq) this.#loadingPhoto = null; throw err; }); }

  async #loadPhotoComponent() {
    const seq = ++this.#photoLoadSeq;
    hide($('shot-wait'), false);
    try {
      const { PhotoSample } = await this.#loadPhoto(this.#loadAttempt++);
      if (this.locked || this.#life.disposed || seq !== this.#photoLoadSeq) {
        if (seq === this.#photoLoadSeq) this.#loadingPhoto = null;
        return;
      }
      const inst = new PhotoSample(this.reader, {
        onChange: (err, fresh) => this.#onPhotoRead(err, fresh),
        onSpan: () => { if (!this.locked && this.mode === 'photo') { this.finder.forget(); this.photo.setMatches?.(null); } this.draw(); },
        onWait: () => updateFindGate(Boolean(this.scope?.stores), Boolean(this.source?.ready)),
        onFind: () => { if (!this.locked && this.mode === 'photo' && this.scope.stores && this.photo.ready) void this.finder.start(); },
        onStop: () => this.finder.stop(),
        onViewHits: () => {
          const behavior = globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth';
          $('hits').parentElement?.scrollIntoView?.({ behavior });
        },
        stores: () => this.scope.stores,
        asset: () => this.live?.asset ?? null,
        onFollow: () => { if (!this.locked) this.onFollow(); },
      });
      if (this.locked || this.#life.disposed || seq !== this.#photoLoadSeq) {
        inst.destroy?.();
        inst.clear?.();
        this.#loadingPhoto = null;
        return;
      }
      this.photo = inst;
    } catch (cause) {
      throw seq === this.#photoLoadSeq && !this.locked && !this.#life.disposed ? new UserError('Chưa tải được phần đọc ảnh, có thể do mạng yếu. Hãy tải lại trang.', { cause }) : new DOMException('Đã huỷ', 'AbortError');
    } finally { if (seq === this.#photoLoadSeq || this.locked || !this.#loadingPhoto) hide($('shot-wait'), true); }
  }

  /** @param {Blob} blob @param {string | null} [note] */
  async show(blob, note = null) {
    if (this.locked) return;
    this.use('photo'); closePopovers(); clear();
    try {
      const load = this.#ensurePhotoLoaded(), seq = this.#photoLoadSeq; await load; if (seq !== this.#photoLoadSeq || this.locked) return;
      await this.photo.open?.(blob, note);
    } catch (err) { if (!this.locked && this.mode === 'photo') fail(err, PHOTO_LABEL); }
  }

  async #greetPhoto() {
    if (this.locked || this.mode !== 'photo' || !this.photo.blank) return;
    clear(PHOTO_LABEL);
    try {
      await this.#ensurePhotoLoaded();
    } catch (err) { if (!this.locked && this.mode === 'photo') fail(err, PHOTO_LABEL); }
  }

  /** @param {unknown} err @param {boolean} fresh */
  #onPhotoRead(err, fresh) {
    if (this.locked || this.mode !== 'photo') return;
    clear(); if (fresh) this.finder.forget(); if (err) fail(err, PHOTO_LABEL);
    this.draw();
  }

  /** @param {boolean | null} ok */
  async beat(ok) {
    const { live } = this, turn = ++this.#beatSeq;
    if (this.locked) return;
    if (this.mode === 'photo') { await this.photo.beat?.(ok); return; }
    if (!live) return;
    const { feed } = live;
    /** @type {unknown} */ let err = null;
    if (!ok || feed.stale) { try { await feed.stored(); } catch (e) { err = e; } }
    if (this.locked || turn !== this.#beatSeq || this.mode !== 'live' || live.feed !== feed) return;
    if (err && live.empty) fail(err, FEED_LABEL); else clear(FEED_LABEL);
    live.paint(); live.state(ok); this.finder.arm(); this.draw();
    if (!this.#calmTimer) this.finder.auto();
  }

  draw() {
    renderMatchView({
      mode: this.mode,
      photoFilled: this.photo.filled,
      finderNote: this.finder?.note ?? '',
      finderActive: Boolean(this.finder?.active),
      hasStores: Boolean(this.scope?.stores),
      sourceReady: Boolean(this.source?.ready),
      sourceSummary: this.source?.summary ?? '',
      scopeSummary: this.scope?.summary ?? '',
      scopeBytes: this.scope?.bytes ?? 0,
      ahead: this.ahead,
      onAheadBox: this.#aheadBox,
      onScopeDraw: () => this.scope.draw(),
    });
  }

  paint() {
    this.photo.show();
    this.live?.show();
    this.results.paint();
  }
}

/** @param {{ prefs: MatchScreenOpts['prefs'], demo: () => Promise<Blob | null>, free: () => number, worker: PoolOpts, dataUrl: URL, rescue: () => Promise<boolean>, isSignedIn: () => boolean, prewarmed?: Promise<PrewarmedMatchData> | null, onOnline?: (cb: () => void) => (() => void) | void, onReady?: (rt: { stop: () => void, resume: (reopen: boolean) => void, destroy: () => void, [DISPOSE]: () => void }) => void }} cfg */
export async function bootMatchScreen({ prefs, demo, free, worker, dataUrl, rescue, isSignedIn, prewarmed = null, onOnline, onReady }) {
  const life = new LifeScope();
  /** @type {PrewarmedMatchData | null} */ let pendingWarm = prewarmed ? await prewarmed.catch(() => null) : null;
  const { pool, reader, openBlock } = pendingWarm ?? createPools(worker);
  /** @type {Live | null} */ let live = null;
  /** @type {Record<string, StoreLike> | null} */ let activeStores = null;
  /** @type {PrewarmedMatchData['feeds'] | null} */ let activeFeeds = null;
  let opened = false, started = false, openGen = 0, openingFresh = false;
  /** @type {Promise<void> | null} */ let opening = null;
  const match = new MatchScreen({ pool, reader, prefs, demo, free, onFollow: () => live?.set(match.locked ? null : match.focus) });
  const renderStatus = () => {
    if (activeStores) put($('status'), summarizeStores(Object.values(activeStores), live?.ok ?? null, match.live?.feed.stale ?? false));
  };

  if (typeof MutationObserver === 'function') {
    life.observe(new MutationObserver(() => { resetInk(); if (!match.locked) match.paint(); }))
      .observe(document.documentElement, { attributeFilter: ['data-theme'] });
  }

  /** @param {boolean} [fresh] */
  function openStores(fresh = false) {
    if (opening && (!fresh || openingFresh)) return opening;
    const gen = ++openGen;
    const stale = () => gen !== openGen || match.locked || life.disposed || !isSignedIn();
    const initial = fresh ? null : pendingWarm;
    if (fresh && pendingWarm) releaseStoreBundle(pendingWarm.stores, pendingWarm.feeds);
    pendingWarm = null;
    openingFresh = fresh;
    opening = (async () => {
      try {
        const stores = initial?.stores ?? await Store.open(dataUrl, TFS, openBlock);
        if (stale()) { releaseStoreBundle(stores, initial?.feeds); return; }
        const feeds = initial?.feeds ?? new Feeds(stores);
        releaseStoreBundle(activeStores !== stores ? activeStores : null, activeFeeds !== feeds ? activeFeeds : null);
        activeStores = stores; activeFeeds = feeds;
        match.open(stores, (asset, tf) => feeds.of(asset, tf), {
          canRefresh: () => live?.ok === true && !live.cooling,
          onRateLimit: () => live?.pauseForRateLimit(),
        });
        opened = true; clear('mở kho nến');
        if (!live) live = new Live(() => { renderStatus(); return !match.locked ? match.beat(live?.ok ?? null) : undefined; });
        else if (fresh) { live.ok = null; live.fails = 0; live.why = null; }
        if (match.focus?.live) { live.ok = true; match.live?.state(true); }
        renderStatus(); live.set(match.locked ? null : match.focus);
        if (!stale()) { await match.start(); if (!stale()) started = true; }
      } catch (e) {
        if (stale()) return;
        if (!await rescue() && !stale()) {
          put($('status'), 'Không mở được dữ liệu nến'); fail(e, 'mở kho nến');
          $('error').append(' ', h('button', { type: 'button', onclick: () => { if (!match.locked && isSignedIn()) void openStores(true); } }, 'Thử lại'));
        }
      } finally {
        if (gen === openGen) { opening = null; openingFresh = false; }
      }
    })();
    return opening;
  }

  const offOnline = onOnline?.(() => { if (!opened && !match.locked && !life.disposed && isSignedIn()) void openStores(true); });
  if (typeof offOnline === 'function') life.add(offOnline);
  const stop = () => { ++openGen; opening = null; openingFresh = false; live?.set(null); pool.stop(); reader.stop(); match.pause(); };
  /** @param {boolean} reopen */
  const resume = reopen => {
    if (life.disposed || !isSignedIn()) return;
    if (reopen) {
      ++openGen; opening = null; openingFresh = false; opened = false; started = false;
      if (pendingWarm) { releaseStoreBundle(pendingWarm.stores, pendingWarm.feeds); pendingWarm = null; }
      releaseStoreBundle(activeStores, activeFeeds); activeFeeds = null; activeStores = null;
      match.close();
      put($('status'), 'Đang mở dữ liệu nến…');
    }
    match.resume();
    if (reopen || !opened) void openStores(reopen);
    else if (!started) {
      const gen = openGen;
      void (async () => { await match.start(); if (gen === openGen && !match.locked && !life.disposed && isSignedIn()) started = true; })();
    }
  };
  const destroy = () => {
    stop();
    live?.destroy(); live = null;
    if (pendingWarm) { releaseStoreBundle(pendingWarm.stores, pendingWarm.feeds); pendingWarm = null; }
    releaseStoreBundle(activeStores, activeFeeds); activeFeeds = null; activeStores = null;
    match.destroy();
    life.destroy();
  };

  const rt = { stop, resume, destroy, [DISPOSE]() { destroy(); } };
  onReady?.(rt);
  if (!isSignedIn()) stop();
  else {
    await openStores(false);
    if (!isSignedIn() && !match.locked) stop();
  }
  return rt;
}

// Tiện ích kết xuất DOM màn hình chính, nạp lười phần đọc ảnh và làm ấm Worker/Store cho MatchScreen.
import { Feeds } from '../service/live.js';
import { Pool } from '../service/pool.js';
import { Store } from '../service/store.js';
import { $, attr, h, hide, put } from './dom.js';
import { TFS, findLabel, summarizeConfig } from './format.js';

const PHOTO_CHUNK_RE = /^\.\/(?:photo-sample|chunks\/photo-sample-[\w-]+)\.js$/;
const PREWARM_ASSET = 'BTC';
const PREWARM_TF = '5m';

/** @type {PhotoSourceLike} */
export const UNOPENED_PHOTO = {
  blank: true,
  filled: false,
  ready: false,
  err: null,
  summary: '',
  show() {},
  quit: () => false,
  take: () => null,
};

/** @param {number} attempt @returns {Promise<{ PhotoSample: PhotoSampleCtor }>} */
export function loadPhotoModule(attempt) {
  if (!attempt) return import('./photo-sample.js');
  const el = document.querySelector?.('script[data-photo]');
  const raw = el?.getAttribute('data-photo') ?? '';
  const url = PHOTO_CHUNK_RE.test(raw) && !/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(el?.getAttribute('src') ?? '')
    ? new URL(raw, new URL(el?.getAttribute('src') || 'js/', document.baseURI))
    : new URL('./photo-sample.js', import.meta.url);
  url.searchParams.set('r', String(attempt));
  return /** @type {Promise<{ PhotoSample: PhotoSampleCtor }>} */ (import(url.href));
}

/** Xoá sạch toàn bộ chỉ báo trực tiếp và khung vẽ tồn dư khi kho bị huỷ sau wipe/đóng phiên. */
export function resetClosedMatchView() {
  put($('scope-summary'), '');
  put($('lv-num'), '');
  put($('lv-unit'), '');
  put($('lv-move'), '');
  put($('lv-left'), '');
  hide($('lv-now'), true);
  const dot = $('lv-state');
  attr(dot, 'data-state', 'init');
  attr(dot, 'title', 'Đang kết nối…');
  if (dot.firstElementChild) put(dot.firstElementChild, 'Đang kết nối…');
  const canvas = /** @type {HTMLCanvasElement} */ ($('lv-chart'));
  canvas.getContext?.('2d')?.clearRect(0, 0, canvas.width, canvas.height);
}

/** Đồng bộ trạng thái bật/tắt nút Tìm theo kho và nguồn mẫu hiện tại.
 * @param {boolean} hasStores @param {boolean} sourceReady */
export function updateFindGate(hasStores, sourceReady) {
  const disabled = !hasStores || !sourceReady;
  const findBtn = /** @type {HTMLButtonElement} */ ($('find'));
  if (findBtn.disabled !== disabled) findBtn.disabled = disabled;
}

/** Cập nhật chế độ hiển thị, nhãn phạm vi và nút Tìm của màn hình chính.
 * @param {{ mode: 'live' | 'photo', photoFilled: boolean, finderNote: string, finderActive: boolean, hasStores: boolean, sourceReady: boolean, sourceSummary: string, scopeSummary: string, scopeBytes: number, ahead: number, onAheadBox: (() => void) | undefined, onScopeDraw: () => void }} state */
export function renderMatchView(state) {
  const isLive = state.mode === 'live';
  const noSample = !isLive && !state.photoFilled;
  const note = isLive ? state.finderNote : '';
  attr($('view-match'), 'data-mode', state.mode);
  /** @type {Array<[string[], boolean]>} */
  const visibility = [
    [['by-live', 'cfg-live', 'cfg-auto'], !isLive],
    [['by-photo'], isLive],
    [['cfg-photo'], isLive || noSample],
    [['scope', 'go'], noSample],
    [['lv-auto-badge'], !isLive || !state.finderActive],
    [['lv-auto-note'], !note],
  ];
  for (const [ids, off] of visibility) {
    for (const id of ids) hide($(id), off);
  }
  put($('lv-auto-note'), note);
  updateFindGate(state.hasStores, state.sourceReady);
  state.onAheadBox?.();
  if (!state.hasStores) return;

  state.onScopeDraw();
  put($('scope-summary'), summarizeConfig(state.sourceSummary, state.scopeSummary, state.ahead));
  const [text, size, ariaLabel] = findLabel(state.scopeBytes);
  const findBtn = $('find');
  if (findBtn.getAttribute('aria-label') !== ariaLabel) {
    attr(findBtn, 'aria-label', ariaLabel);
    findBtn.replaceChildren(text, ...(size ? [' ', h('small', null, size)] : []));
  }
}

/** @param {PoolOpts} worker */
export function createPools(worker) {
  const cores = navigator.hardwareConcurrency || 2;
  const pool = new Pool(Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1), { ...worker, rescue: true });
  const reader = new Pool(1, worker);
  const openBlock = (/** @type {BlockPart} */ part, /** @type {BlockCutSpan[]} */ spans) => (
    /** @type {Promise<BlockCutResult>} */ (pool.run('cut', [part, spans], true))
  );
  return { pool, reader, openBlock };
}

/** @param {{ worker: PoolOpts, dataUrl: URL, prefetchLive?: boolean }} cfg @returns {Promise<PrewarmedMatchData>} */
export async function prewarmMatchData({ worker, dataUrl, prefetchLive = false }) {
  const { pool, reader, openBlock } = createPools(worker);
  const stores = await Store.open(dataUrl, TFS, openBlock);
  const feeds = new Feeds(stores);
  if (prefetchLive && stores[PREWARM_ASSET]) void feeds.of(PREWARM_ASSET, PREWARM_TF).poll().catch(() => undefined);
  return { pool, reader, openBlock, stores, feeds };
}

/** Giải phóng toàn bộ Feeds và Shelf của một cụm Store cũ.
 * @param {Record<string, StoreLike> | null | undefined} stores @param {PrewarmedMatchData['feeds'] | null | undefined} feeds */
export function releaseStoreBundle(stores, feeds) {
  feeds?.destroy?.();
  const shelves = new Set(Object.values(stores ?? {}).map(s => s.shelf).filter(Boolean));
  for (const shelf of shelves) shelf?.destroy?.();
}

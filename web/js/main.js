// Điểm vào của trang: dựng từng phần rồi nối chúng với nhau.
import * as edition from './io/edition.js';
import { thrifty } from './io/page.js';
import * as prefs from './io/prefs.js';
import { script } from './io/trust.js';
import { oops } from './service/journal.js';
import { Feeds, Live } from './service/live.js';
import { Pool } from './service/pool.js';
import { Store } from './service/store.js';
import { $, put } from './ui/dom.js';
import { TFS, summarizeStores } from './ui/format.js';
import { offer } from './ui/fresh.js';
import { MatchScreen } from './ui/match-screen.js';
import { fail } from './ui/notice.js';

const cores = navigator.hardwareConcurrency || 2, worker = { url: script('js/worker.js'), here: async () => (await import('./service/jobs.js')).run };
const pool = new Pool(Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1), { ...worker, rescue: true });
const reader = new Pool(1, worker); // không cho trang làm thay: một ảnh lạ có thể làm phép tính chạy mãi, trang ôm vào thì đứng hình
const demo = async () => { try { const res = await fetch(new URL('../sample.webp', import.meta.url)); return res.ok ? await res.blob() : null; } catch { return null; } };
const free = () => thrifty() ? 0 : 5e6; // bản nến mới của cả năm đồng mỗi ngày khoảng 2 MB: chừng đó thì tự tải, hơn nữa thì đợi người dùng bấm
/** @type {Live | null} */
let live = null;

// Lỗi không ai bắt thì ghi vào sổ của trang. Đăng ký trước mọi việc khác để không sót lỗi nào lúc khởi động.
addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));

const match = new MatchScreen({ pool, reader, prefs, demo, free, onFollow: () => live?.set(match.focus) });
new MutationObserver(() => match.paint()).observe(document.documentElement, { attributeFilter: ['data-theme'] });

window.started?.(); // mã chính đã chạy được: guard.js thôi canh
await edition.settle();
try {
  const stores = await Store.open(new URL('../data/', import.meta.url), TFS, (part, spans) => /** @type {Promise<BlockCutResult>} */ (pool.run('cut', [part, spans], true)));
  const feeds = new Feeds(stores);
  const status = () => put($('status'), summarizeStores(Object.values(stores), live?.ok ?? null, match.live?.feed.stale ?? false));
  match.open(stores, (asset, tf) => feeds.of(asset, tf), { canRefresh: () => live?.ok === true && !live.cooling, onRateLimit: () => live?.pauseForRateLimit() });
  live = new Live(() => { status(); return match.beat(live?.ok ?? null); });
  status(); live.set(match.focus);
  await match.start();
} catch (e) { if (!await edition.rescue()) { put($('status'), 'Không mở được dữ liệu nến'); fail(e, 'mở kho nến'); } }
edition.keep(() => offer(edition.swap)).catch(() => {}); // không giữ được bản nào trên máy thì trang vẫn chạy như thường, chỉ là không mở được khi mất mạng

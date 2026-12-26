// Điểm vào của trang: dựng từng phần rồi nối chúng với nhau.
import * as prefs from './io/prefs.js';
import { oops } from './service/journal.js';
import { Feeds, Live } from './service/live.js';
import { Pool } from './service/pool.js';
import { Store } from './service/store.js';
import { $, put } from './ui/dom.js';
import { TFS, summarizeStores } from './ui/format.js';
import { MatchScreen } from './ui/match-screen.js';
import { fail } from './ui/notice.js';

const cores = navigator.hardwareConcurrency || 2, worker = { url: new URL('./worker.js', import.meta.url), here: async () => (await import('./service/jobs.js')).run };
const pool = new Pool(Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1), { ...worker, rescue: true });
const reader = new Pool(1, worker); // không cho trang làm thay: một ảnh lạ có thể làm phép tính chạy mãi, trang ôm vào thì đứng hình
const demo = async () => { const res = await fetch(new URL('../sample.png', import.meta.url)); return res.ok ? res.blob() : null; };
let live = null;

// Lỗi không ai bắt thì ghi vào sổ của trang. Đăng ký trước mọi việc khác để không sót lỗi nào lúc khởi động.
addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));

const match = new MatchScreen({ pool, reader, prefs, demo, onFollow: () => live?.set(match.focus) });
new MutationObserver(() => match.paint()).observe(document.documentElement, { attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => match.paint());

window.started(); // mã chính đã chạy được: guard.js thôi canh
try {
  const stores = await Store.open(new URL('../data/', import.meta.url), TFS), feeds = new Feeds(stores);
  const status = () => put($('status'), summarizeStores(Object.values(stores), live.ok, match.live.feed.stale));
  match.open(stores, (asset, tf) => feeds.of(asset, tf), { canRefresh: () => live?.ok === true && !live.cooling, onRateLimit: () => live?.pauseForRateLimit() });
  live = new Live(() => { status(); return match.beat(live.ok); });
  status(); live.set(match.focus);
  await match.start();
} catch (e) { put($('status'), 'Không mở được dữ liệu nến'); fail(e, 'mở kho nến'); }

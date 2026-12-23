// Điểm vào của trang: mở kho nến, dựng các màn, nối chúng với nhịp hỏi sàn và thanh địa chỉ.
import * as prefs from './io/prefs.js';
import { Store } from './service/store.js';
import { Pool } from './service/pool.js';
import { Feed, Live } from './service/live.js';
import { MatchScreen } from './ui/match-screen.js';
import { $, put } from './ui/dom.js';
import { fail, clear } from './ui/notice.js';
import { TFS, int, day, clock } from './ui/format.js';

const worker = { url: new URL('./worker.js', import.meta.url), here: async () => (await import('./service/jobs.js')).run };
const cores = navigator.hardwareConcurrency || 2, threads = Math.max(1, Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1));
const NONE = [];
let stores = null, live = null, archive = null, jump = null;
const match = new MatchScreen({ pool: new Pool(threads, worker), reader: new Pool(1, worker), prefs, onFollow: follow, onOpen: (asset, tf, ms, n) => { jump = { asset, tf, ms, n }; location.hash = '#kho-nen'; } });

// Chọn những dãy nến cần hỏi sàn liên tục cho màn đang mở.
function follow() {
  if (!live) return;
  if ($('view-archive').hidden) live.set(match.focus, match.ring); else live.set(archive, NONE);
}

async function route() {
  const ar = location.hash === '#kho-nen';
  $('view-archive').hidden = !ar; $('view-match').hidden = ar;
  $('tab-archive').setAttribute('aria-current', ar && 'page'); $('tab-match').setAttribute('aria-current', !ar && 'page');
  if (!stores) return;
  if (!ar) { match.shown(); follow(); return; }
  scrollTo(0, 0);
  if (!archive) {
    const { Archive } = await import('./ui/archive.js').catch(() => { throw new Error('Chưa tải được màn Kho nến. Hãy tải lại trang.'); });
    archive ??= new Archive(stores, fail, clear);
    jump ??= { asset: match.live.asset, tf: '1d' };
  }
  const to = jump, going = to && archive.go(to);
  jump = null;
  follow();
  await going;
}

function status() {
  const all = Object.values(stores), ends = all.flatMap(s => TFS.slice(0, 6).map(t => s.timeOf(t, s.count(t)))), last = Math.max(...ends);
  const total = all.reduce((s, x) => s + TFS.reduce((n, t) => n + x.count(t), 0), 0), first = Math.min(...all.map(s => s.timeOf('1m', 0)));
  put($('status'), `${int(total)} nến của ${all.length} đồng, từ ${day(first)} đến ${live?.ok ? 'nay' : `${day(last)} ${clock(last)}${live?.ok === false ? ' (chưa lấy được nến mới hơn)' : ''}`}`);
}

addEventListener('hashchange', () => route().catch(fail));
const retheme = () => { match.paint(); archive?.theme(); };
new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', retheme);

window.started();
try {
  stores = await Store.open(new URL('../data/', import.meta.url));
  const feeds = new Map(), feedOf = (a, tf) => { const k = `${a}/${tf}`; if (!feeds.has(k)) feeds.set(k, new Feed(stores[a], tf)); return feeds.get(k); };
  match.open(stores, feedOf);
  live = new Live(async () => { status(); if ($('view-archive').hidden) await match.beat(live.ok); });
  status();
  await route();
  await match.demo(async () => { const res = await fetch(new URL('../sample.png', import.meta.url)); return res.ok && res.blob(); });
} catch (e) { $('status').textContent = 'Không mở được kho nến'; fail(e); }

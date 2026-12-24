// Điểm vào của trang: mở kho nến, dựng các màn, nối chúng với nhịp hỏi sàn và thanh địa chỉ.
import * as edition from './io/edition.js';
import * as install from './io/install.js';
import { thrifty } from './io/page.js';
import * as prefs from './io/prefs.js';
import { script } from './io/trust.js';
import { oops, stopwatch } from './service/journal.js';
import { Library } from './service/library.js';
import { Store } from './service/store.js';
import { Pool } from './service/pool.js';
import { Feeds, Live } from './service/live.js';
import { MatchScreen } from './ui/match-screen.js';
import { $, h, put } from './ui/dom.js';
import { newInk } from './ui/draw.js';
import { fail, clear } from './ui/notice.js';
import { TFS, int, day, clock } from './ui/format.js';

const worker = { url: script('js/worker.js'), here: async () => (await import('./service/jobs.js')).run };
const cores = navigator.hardwareConcurrency || 2, threads = Math.max(1, Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1));
const VIEWS = { __proto__: null, 'doi-chieu': 'match', 'kho-nen': 'archive', 'tren-may': 'device' }, NONE = [], library = new Library(), watch = stopwatch('Mở trang');
// Nến dễ phân biệt: theo ý người dùng ở màn Trên máy; chưa chọn gì thì máy đang để tương phản cao là bật.
const sharp = ['(prefers-contrast:more)', '(forced-colors:active)'].map(q => matchMedia(q));
const easy = { get on() { return prefs.get('easy', v => typeof v === 'boolean', sharp.some(q => q.matches)); }, set on(v) { prefs.set('easy', v); dress(); } };
const dress = () => document.documentElement.toggleAttribute('data-easy', easy.on);
dress();
let stores = null, feeds = null, live = null, archive = null, device = null, jump = null, fresh = false, view = 'match';
const match = new MatchScreen({ pool: new Pool(threads, worker), reader: new Pool(1, worker), prefs, library, eager: !thrifty(), onFollow: follow,
  demo: async () => { const res = await fetch(new URL('../sample.webp', import.meta.url)); return res.ok && res.blob(); },
  onOpen: (asset, tf, ms, n) => { jump = { asset, tf, ms, n }; location.hash = '#kho-nen'; } });

// Chọn những dãy nến cần hỏi sàn liên tục cho màn đang mở.
function follow() { live?.set(...{ match: [match.focus, match.ring], archive: [archive, NONE], device: [null, NONE] }[view]); }

// Hai màn sau chỉ tải mã khi mở tới.
const late = (name, job) => job.catch(() => { throw new Error(`Chưa tải được màn ${name}. Hãy tải lại trang.`); });
async function route() {
  view = VIEWS[location.hash.slice(1)] ?? 'match';
  for (const v of Object.values(VIEWS)) { $(`view-${v}`).hidden = v !== view; $(`tab-${v}`).setAttribute('aria-current', v === view && 'page'); }
  if (view !== 'match') scrollTo(0, 0);
  if (view === 'device') { // mở được cả khi kho nến hỏng, vì đó là lúc cần xem tình trạng nhất
    const { Device } = await late('Trên máy', import('./ui/device.js'));
    device ??= new Device({ now: () => ({ stores, live }), library, install, easy, threads });
    follow();
    return device.show();
  }
  if (!stores) return;
  if (view === 'match') { match.shown(); follow(); return; }
  if (!archive) {
    const { Archive } = await late('Kho nến', import('./ui/archive.js'));
    archive ??= new Archive(stores, fail, clear);
    jump ??= { asset: match.live.asset, tf: '1d' };
  }
  const to = jump, going = to && archive.go(to);
  jump = null;
  follow();
  await going;
}

function status() {
  if (fresh) return;
  const all = Object.values(stores), at = t => `${day(t)} ${clock(t)}`, last = Math.max(...all.flatMap(s => TFS.slice(0, 6).map(t => s.timeOf(t, s.count(t)))));
  const total = all.reduce((s, x) => s + TFS.reduce((n, t) => n + x.count(t), 0), 0), first = Math.min(...all.map(s => s.timeOf('1m', 0)));
  put($('status'), `${int(total)} nến của ${all.length} đồng, từ ${day(first)} đến ${live?.ok ? feeds.silent ? `${at(feeds.silent)} (sàn đang ngừng ra nến)` : 'nay' : `${at(last)}${live?.ok === false ? ' (chưa lấy được nến mới hơn)' : ''}`}`);
}

addEventListener('hashchange', () => route().catch(fail));
const retheme = () => { newInk(); match.paint(); archive?.theme(); };
new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-easy'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', retheme);
for (const q of sharp) q.addEventListener('change', () => { dress(); retheme(); });
addEventListener('storage', dress); // vừa đổi ở một tab khác

window.started();
addEventListener('error', e => oops(e.error ?? e.message, 'trang'));
addEventListener('unhandledrejection', e => oops(e.reason, 'trang'));
await edition.settle();
try {
  stores = await Store.open(new URL('../data/', import.meta.url), TFS);
  watch.lap('danh mục');
  feeds = new Feeds(stores);
  match.open(stores, (asset, tf) => feeds.of(asset, tf));
  live = new Live(async () => { status(); if (view === 'match') await match.beat(live.ok, live.why); });
  status();
  await route();
  watch.lap('dựng màn'); watch.done('Mở trang');
} catch (e) { if (!await edition.rescue()) { $('status').textContent = 'Không mở được kho nến'; fail(e); } }
edition.keep(() => { fresh = true; $('status').replaceChildren(h('button.quiet', { onclick: () => { $('status').textContent = 'Đang đổi sang bản mới…'; edition.swap(); } }, 'Có bản mới, bấm để dùng')); }).catch(() => {}); // không giữ được thì trang vẫn chạy như thường, chỉ là không mở được khi mất mạng

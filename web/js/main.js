// Điểm vào của trang.
import * as prefs from './io/prefs.js';
import { Store } from './service/store.js';
import { Pool } from './service/pool.js';
import { Feeds, Live } from './service/live.js';
import { search } from './service/search.js';
import { outcome } from './core/match.js';
import { MIN_LEN } from './core/score.js';
import { Photo } from './ui/photo.js';
import { LiveSample } from './ui/live-sample.js';
import { drawHit } from './ui/draw.js';
import { TF_NAME, TF_GROUPS, when, int, pct, pctClass, rangePct, score, mb, clock, day, put, chips, groupedChips, liveStatus, findLabel, parseIntRange } from './ui/format.js';
import { bindPopover, closePopovers, summarizeScope, summarizeSpan, summarizeConfig } from './ui/popover.js';

const $ = id => document.getElementById(id), TFS = Object.keys(TF_NAME);
const TF_GROUP_CHIPS = TF_GROUPS.map(([label, keys]) => [label, keys.map(k => [k, k, TF_NAME[k]])]);
const { get: pref, set: keepPref } = prefs;
const SETS = [['Từ 1 giờ', TFS.slice(5), '≥1h'], ['Từ 15 phút', TFS.slice(3), '≥15m'], ['Từ 5 phút', TFS.slice(2), '≥5m'], ['Cả 15 khung', TFS, '15 khung']];

let stores, sampler, live;
let mode = 'live'; // mặc định mở thẳng nến trực tiếp; bấm biểu tượng quét ảnh hoặc dán ảnh chuyển sang 'photo'
let result = null, span = [0, 0], running = false, stopper = null;
let round = 0; // tăng mỗi khi mẫu đổi, để bỏ kết quả của mẫu cũ
let tfs = pref('tfs', Array.isArray, []).filter(t => TFS.includes(t)), assets = pref('assets', Array.isArray, []);
if (!tfs.length) tfs = [...SETS[2][1]];
let aheadPick = pref('ahead', v => Number.isSafeInteger(v) && v >= 0, 0);
const cores = navigator.hardwareConcurrency || 2;
const worker = { url: new URL('./worker.js', import.meta.url), here: async () => (await import('./service/jobs.js')).run };
const pool = new Pool(Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1), { ...worker, rescue: true });
const reader = new Pool(1, worker); // không cho trang làm thay: một ảnh lạ có thể làm phép tính chạy mãi, trang ôm vào thì đứng hình

bindPopover($('tune-btn'), $('tune-pop'), { align: 'end' });
bindPopover($('scope-btn'), $('scope-pop'), { align: 'start' });

let beatErrText = null;
const fail = e => { // lỗi lập trình thì câu chữ của trình duyệt không giúp gì cho người dùng
  if (e?.name === 'AbortError') return null;
  const box = $('error'), prog = e instanceof TypeError || e instanceof ReferenceError;
  if (prog) console.error(e);
  const msg = prog ? 'Trang gặp lỗi ngoài dự kiến. Hãy tải lại trang.' : e.message || String(e);
  if (box.hidden || box.textContent !== msg) { box.textContent = msg; box.hidden = false; }
  return msg;
};
const clear = () => { $('error').hidden = true; beatErrText = null; };

const syncTuneState = () => { $('tune-btn').dataset.active = photo.mode === 'pick' ? 'true' : 'false'; };

/* ---------- mẫu từ ảnh (quét chart) ---------- */
const photo = new Photo(reader, (err, fresh) => {
  if (mode !== 'photo') return;
  clear();
  if (fresh) forget();
  const n = photo.candles.length, hasInfo = n > 0 || !!photo.colors;
  $('after-read').hidden = $('readout').hidden = !hasInfo;
  $('scope').hidden = $('go').hidden = !n;
  if (err) fail(err);
  put($('read-count'), n ? `${n} nến` : 'Chưa đọc được nến');
  if (photo.colors) {
    const up = `rgb(${photo.colors[0].map(Math.round)})`, dn = `rgb(${photo.colors[1].map(Math.round)})`;
    $('sw-up').style.background = $('sw-up-pop').style.background = up;
    $('sw-down').style.background = $('sw-down-pop').style.background = dn;
  }
  if (!n) {
    $('read-note').textContent = '';
    syncTuneState();
    drawScope();
    follow();
    return;
  }
  const guess = photo.candles.filter(c => c.guess).length;
  put($('read-note'), guess ? `${guess} nến cam là đoán · chạm để sửa` : 'Chạm vào nến để sửa');
  if (fresh || span[1] >= n || span[1] === lastN - 1) setSpan(fresh || span[0] === 0 ? 0 : span[0], n - 1); else setSpan(...span);
  lastN = n;
  follow();
}, () => gate(), () => syncTuneState());
let lastN = 0;
// Esc thì thôi khoanh hay thôi chỉ màu, dù đang đứng ở nút nào: bấm nút bằng chuột thì tiêu điểm nằm ở nút chứ không ở ảnh.
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && photo.quit()) e.preventDefault(); });

function setSpan(a, b) {
  const n = photo.candles.length;
  b = Math.min(n - 1, Math.max(b, MIN_LEN - 1)); a = Math.max(0, Math.min(a, b - MIN_LEN + 1));
  span = [a, b];
  for (const id of ['from', 'to']) $(id).max = n;
  $('from').value = a + 1; $('to').value = b + 1;
  $('span-text').textContent = a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`;
  chips($('lasts'), 'last', [[n, 'Cả ảnh'], ...[60, 40, 20, 10].filter(k => k < n).map(k => [k, `${k} cuối`])], k => b === n - 1 && b - a + 1 === k);
  drawScope();
  photo.setSpan(a, b);
}
$('from').oninput = () => setSpan(+$('from').value - 1, Math.max(span[1], +$('from').value + MIN_LEN - 2));
$('to').oninput = () => { const b = +$('to').value - 1; setSpan(Math.min(span[0], b - MIN_LEN + 1), b); };
$('lasts').onclick = e => { const b = e.target.closest('[data-last]'); if (b) setSpan(photo.candles.length - +b.dataset.last, photo.candles.length - 1); };

const openImage = async (blob, name) => {
  closePopovers();
  setMode('photo'); clear();
  try { await photo.open(blob); if (name && mode === 'photo') $('read-note').textContent = name; } catch (e) { if (mode === 'photo') fail(e); }
};
const loadSample = async () => {
  const res = await fetch(new URL('../sample.png', import.meta.url));
  if (!res.ok) return;
  const blob = await res.blob();
  if (!photo.image && mode === 'photo') await openImage(blob, 'Ảnh mẫu · thay bằng ảnh của bạn');
};
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openImage(f); };
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); openImage(f); } });
const drop = $('view-match');
drop.ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
drop.ondragleave = e => { if (!drop.contains(e.relatedTarget)) $('drop').classList.remove('over'); };
drop.ondrop = e => {
  e.preventDefault(); $('drop').classList.remove('over');
  const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (f) openImage(f); else fail(new Error('Hãy thả một tệp ảnh vào đây.'));
};

/* ---------- mẫu từ nến trực tiếp ---------- */
let armed = false; // chỉ tự tìm sau khi người dùng đã bấm tìm một lần, hoặc khi dữ liệu đã có sẵn trên máy
let tried = null; // mẫu đã đem tìm gần nhất, để một mẫu chỉ tự tìm một lần
const auto = () => { if (mode === 'live' && armed && $('lv-auto').checked && !running && sampler.key && sampler.key !== tried) find(); };
let calm = 0;
const settle = () => { clearTimeout(calm); calm = setTimeout(auto, 600); }; // chờ người dùng thôi kéo thanh trượt
const syncAutoBadge = () => { $('lv-auto-badge').hidden = mode !== 'live' || !$('lv-auto').checked; };
$('lv-auto').checked = pref('auto', v => typeof v === 'boolean', true);
$('lv-auto').onchange = () => { keepPref('auto', $('lv-auto').checked); syncAutoBadge(); auto(); };
setInterval(() => { if (mode === 'live' && sampler && !document.hidden) sampler.tick(); }, 1000);

function setMode(m) {
  if (m === mode) return;
  closePopovers();
  mode = m; keepPref('mode', m);
  $('by-photo').hidden = m !== 'photo'; $('by-live').hidden = m !== 'live';
  $('scope').hidden = $('go').hidden = m === 'photo' && !photo.candles.length;
  clear(); forget(); gate(); drawScope();
  photo.draw(); sampler?.show();
  follow();
}
$('src-photo').onclick = () => { setMode('photo'); if (!photo.image) loadSample().catch(fail); };
$('src-live').onclick = () => setMode('live');

const sample = () => mode === 'live' ? (sampler?.key ? sampler.sample() : null) : photo.candles.length ? photo.sample(...span) : null;
// Chưa có nến nào vì không gọi được cả sàn lẫn kho thì nút Tìm vẫn bấm được, để người dùng tự thử lại.
const gate = () => { const off = mode === 'live' ? !sampler?.key && live?.ok !== false : photo.reading || !photo.candles.length; if ($('find').disabled !== off) $('find').disabled = off; };

// Chọn dãy nến cần hỏi sàn liên tục.
function follow() {
  if (!live) return;
  live.set(mode === 'live' ? sampler.feed : null);
}

let lastBeatKey = '';
async function beat() {
  drawStatus();
  if (mode !== 'live') return;
  const feed = sampler.feed;
  let err = null;
  if (!live.ok || feed.stale) {
    try { await feed.stored(); } catch (e) { err = e; }
  }
  if (mode !== 'live' || sampler.feed !== feed) return;
  const noData = !feed.rows.length && !feed.form;
  if (err && noData) beatErrText = fail(err);
  else if (beatErrText) {
    if ($('error').textContent === beatErrText) clear();
    else beatErrText = null;
  }
  sampler.paint(); gate();
  const beatKey = `${sampler.summary}|${scopeBytes()}`;
  if (beatKey !== lastBeatKey) { lastBeatKey = beatKey; drawScope(); }
  const [st, msg] = liveStatus(live.ok, feed.live, feed.stale, noData && !!feed.storedErr), dot = $('lv-state');
  if (dot.dataset.state !== st) dot.dataset.state = st;
  if (dot.title !== msg) dot.title = msg;
  put(dot.firstElementChild, msg);
  armed ||= scope().length > 0 && !scopeBytes();
  auto();
}

/* ---------- cấu hình mẫu + phạm vi tìm gộp ---------- */
const scope = () => TFS.filter(t => tfs.includes(t)).flatMap(tf => assets.map(a => ({ store: stores[a], tf })));
const scopeBytes = () => assets.reduce((s, a) => s + stores[a].left(tfs), 0);
function drawScope() {
  if (!stores) return;
  const allAssets = Object.keys(stores);
  const same = a => a.length === tfs.length && a.every(x => tfs.includes(x)), n = scope().reduce((s, x) => s + x.store.count(x.tf), 0), left = scopeBytes();
  $('cfg-live').hidden = $('cfg-auto').hidden = mode !== 'live';
  $('cfg-photo').hidden = mode !== 'photo' || !photo.candles.length;
  if (document.activeElement !== $('ahead')) $('ahead').value = aheadPick ? String(aheadPick) : '';
  chips($('as-chips'), 'asset', allAssets.map(a => [a, a]), a => assets.includes(a));
  chips($('tf-sets'), 'set', SETS.map(([t], i) => [i, t]), i => same(SETS[i][1]));
  groupedChips($('tf-chips'), 'tf', TF_GROUP_CHIPS, t => tfs.includes(t));
  put($('tf-text'), !n ? 'chưa chọn đủ đồng và khung' : `${int(n)} nến · ${left ? `tải ${mb(left)}` : 'có sẵn'}`);
  const samplePart = mode === 'live' ? sampler?.summary ?? '' : summarizeSpan(span[0], span[1], photo.candles.length);
  put($('scope-summary'), summarizeConfig(samplePart, summarizeScope(assets, allAssets, tfs, SETS), aheadPick));
  syncAutoBadge();
  const act = !n ? 'true' : 'false';
  if ($('scope-btn').dataset.active !== act) $('scope-btn').dataset.active = act;
  const [fText, fSub, fAria] = findLabel(left), findHtml = fSub ? `${fText} <small>${fSub}</small>` : fText;
  if ($('find').drawn !== findHtml) { $('find').innerHTML = $('find').drawn = findHtml; $('find').setAttribute('aria-label', fAria); }
  keepPref('tfs', tfs); keepPref('assets', assets);
}
const flip = (all, now, x) => now.includes(x) ? now.filter(y => y !== x) : all.filter(y => y === x || now.includes(y));
$('as-chips').onclick = e => { const b = e.target.closest('[data-asset]'); if (b) { assets = flip(Object.keys(stores), assets, b.dataset.asset); drawScope(); } };
const setAhead = v => {
  if (v === aheadPick) return;
  aheadPick = v; keepPref('ahead', aheadPick); drawScope();
  if (result) loadHits(result).then(ok => ok && drawHits()).catch(fail);
};
$('ahead').oninput = () => {
  const s = $('ahead').value.trim();
  if (!s) { setAhead(0); return; }
  if (!/^\d+$/.test(s)) return;
  const v = Number(s);
  if (Number.isSafeInteger(v) && v >= 0) setAhead(v);
};
$('ahead').onchange = $('ahead').onblur = () => {
  const s = $('ahead').value.trim();
  const v = !s ? 0 : (parseIntRange(s, 0) ?? aheadPick);
  $('ahead').value = v ? String(v) : '';
  setAhead(v);
};
$('ahead').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('ahead').blur(); } };
$('tf-sets').onclick = e => { const b = e.target.closest('[data-set]'), s = b && SETS[b.dataset.set]; if (s) { tfs = [...s[1]]; drawScope(); } };
$('tf-chips').onclick = e => { const b = e.target.closest('[data-tf]'); if (b) { tfs = flip(TFS, tfs, b.dataset.tf); drawScope(); } };

/* ---------- tìm ---------- */
$('find').onclick = () => { closePopovers(); armed = true; find(scope(), true); };
$('stop').onclick = () => { armed = false; stopper?.abort(); }; // dừng được cả khi đang chờ Binance lẫn khi đang quét
async function find(list = scope(), scroll = false) {
  clear();
  if (running) return;
  if (!list.length) return fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'));
  if (mode === 'live' && !sampler.key) {
    const feed = sampler.feed;
    try { await feed.stored(); } catch (e) { return fail(e); }
    if (mode !== 'live' || sampler.feed !== feed || running) return;
    sampler.paint(true); gate();
  }
  const s = sample(), turn = round;
  if (!s?.length) return;
  const realPrice = mode === 'live', before = realPrice ? sampler.feed.rows.at(-sampler.n)?.t : undefined;
  const meta = realPrice ? sampler.meta() : photo.meta(...span);
  tried = realPrice ? sampler.key : null;
  const keys = $('find').matches(':focus-visible'); // đang dùng bàn phím: đi theo từ nút Tìm sang nút Dừng rồi quay lại
  running = true; stopper = new AbortController(); $('find').hidden = true; $('progress').hidden = false;
  if (keys) $('stop').focus();
  $('bar').value = 0; $('bar-text').textContent = 'Đang lấy nến mới nhất…';
  try {
    // Mẫu trực tiếp chỉ so với quá khứ: bỏ những đoạn trùng thời gian với chính mẫu.
    const found = await search(list, pool, s, (done, all) => { $('bar').value = done / all; $('bar-text').textContent = `Đã so ${int(done)}/${int(all)} nến`; }, stopper.signal, { before, aheads: [], meta });
    const next = { ...found, sample: s, n: s.length / 4, realPrice };
    if (turn !== round || !await loadHits(next, stopper.signal)) return;
    result = next;
    drawHits();
    if (scroll && matchMedia('(max-width:960px)').matches) $(next.hits.length ? 'hits' : 'empty-hits').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  } catch (e) { fail(e); } finally {
    const back = $('stop').matches(':focus-visible');
    running = false; stopper = null; $('find').hidden = false; $('progress').hidden = true;
    if (back) $('find').focus();
    drawScope();
  }
}

// Mẫu đã đổi: bỏ kết quả của mẫu cũ và dừng lượt tìm đang chạy.
function forget() {
  stopper?.abort();
  hitsStop?.abort();
  round++; result = null; loading = {};
  $('hits').innerHTML = '';
  $('empty-hits').hidden = true;
  $('empty-hits').textContent = '';
}

let loading = null, hitsStop = null;
async function loadHits(res, parentSignal) {
  hitsStop?.abort();
  const stop = hitsStop = new AbortController(), mine = loading = {}, { hits, n } = res, ahead = aheadPick || n;
  const onParent = () => stop.abort(parentSignal.reason);
  if (parentSignal) {
    if (parentSignal.aborted) stop.abort(parentSignal.reason);
    else parentSignal.addEventListener('abort', onParent, { once: true });
  }
  try {
    const spans = hits.map(h => Math.max(0, Math.min(ahead, h.store.count(h.tf) - h.i - n))); // không tải vượt quá nến lịch sử đã đóng
    const parts = await Promise.all(hits.map((h, k) => h.store.range(h.tf, h.i, n + spans[k], stop.signal)));
    if (mine !== loading || stop.signal.aborted) return false; // mẫu đã đổi, hoặc vừa đổi số nến xem tiếp
    hits.forEach((h, k) => {
      const past = Math.max(0, Math.min(spans[k], parts[k].n - n));
      Object.assign(h, { n, ahead, realPrice: res.realPrice, px: parts[k].px.slice(0, 4 * n), after: parts[k].px.slice(4 * n, 4 * (n + past)) });
      h.then = outcome(h.px[4 * n - 1], h.after);
      h.full = h.after.length / 4 === ahead;
    });
    return true;
  } finally {
    parentSignal?.removeEventListener('abort', onParent);
    if (hitsStop === stop) hitsStop = null;
  }
}

function drawHits() {
  const { hits, n } = result;
  $('empty-hits').hidden = hits.length > 0;
  if (!hits.length) { $('empty-hits').textContent = 'Không có đoạn nào giống. Thử rút ngắn mẫu, thêm đồng hoặc thêm khung.'; $('hits').innerHTML = ''; return; }
  const at = h => `${h.store.asset} ${TF_NAME[h.tf]}`;
  $('hits').innerHTML = hits.map(h => {
    const t0 = h.store.timeOf(h.tf, h.i), t1 = h.store.timeOf(h.tf, h.i + n - 1), o = h.then;
    const mid = n === 1 ? (h.px[1] + h.px[2]) / 2 : 0;
    const sub = n === 1 ? (mid > 0 ? `biên độ ${rangePct((h.px[1] - h.px[2]) / mid * 100)}` : '') : `đến ${when(h.tf, t1)}`;
    return `<li><div><div class="score">${score(h.score)}</div><div class="where"><b>${at(h)}</b><span>${when(h.tf, t0)}</span>${sub ? `<span>${sub}</span>` : ''}</div></div>
      <canvas role="img" aria-label="Đoạn giống ${score(h.score)}, ${at(h)}, bắt đầu ${when(h.tf, t0)}"></canvas>
      <div class="then">${o ? `<b class="${pctClass(o.change)}">${pct(o.change)}</b><span>sau ${o.bars} nến</span><span>cao ${pct(o.high)}</span><span>thấp ${pct(o.low)}</span>` : '<span>Đoạn mới nhất, chưa có nến sau đó</span>'}</div></li>`;
  }).join('');
  paint();
}
function paint() { if (result?.hits.length) document.querySelectorAll('#hits canvas').forEach((c, k) => { if (c.clientWidth) drawHit(c, result.hits[k], result.sample); }); }
new ResizeObserver(paint).observe($('hits'));

const retheme = () => { photo.draw(); sampler?.paint(true); paint(); };
new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', retheme);

function drawStatus() {
  const all = Object.values(stores), ends = all.flatMap(s => TFS.slice(0, 6).map(t => s.timeOf(t, s.count(t)))), last = Math.max(...ends);
  const total = all.reduce((s, x) => s + TFS.reduce((n, t) => n + x.count(t), 0), 0), first = Math.min(...all.map(s => s.timeOf('1m', 0)));
  const freshLive = live?.ok && !sampler?.feed.stale;
  const tail = live?.ok === false ? ' (chưa lấy được nến mới hơn)' : sampler?.feed.stale ? ' (sàn tạm ngừng cập nhật)' : '';
  put($('status'), `${int(total)} nến · ${all.length} đồng · ${day(first)}–${freshLive ? 'nay' : `${day(last)} ${clock(last)}${tail}`}`);
}

/* ---------- khởi động ---------- */
window.started();
try {
  stores = await Store.open(new URL('../data/', import.meta.url), TFS);
  assets = Object.keys(stores).filter(a => assets?.includes(a));
  if (!assets.length) assets = Object.keys(stores); // chưa chọn bao giờ, hoặc bản lưu hỏng
  const feeds = new Feeds(stores);
  sampler = new LiveSample(stores, (a, tf) => feeds.of(a, tf), pref('live', v => v && typeof v === 'object', {}), (pick, moved) => { keepPref('live', pick); clear(); forget(); gate(); drawScope(); if (moved) follow(); settle(); }, {
    canRefresh: () => live?.ok === true && !live.cooling,
    onRateLimit: () => live?.pauseForRateLimit(),
  });
  live = new Live(beat);
  drawStatus(); drawScope(); gate();
  if (pref('mode', v => v === 'photo' || v === 'live', 'live') === 'photo') setMode('photo');
  photo.draw(); sampler.show(); follow();
  if (mode === 'photo' && !photo.image) await loadSample();
} catch (e) { $('status').textContent = 'Không mở được dữ liệu nến'; fail(e); }

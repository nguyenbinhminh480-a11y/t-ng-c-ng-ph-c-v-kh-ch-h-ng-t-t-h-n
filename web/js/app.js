import { Store } from './store.js';
import { Pool } from './pool.js';
import { Photo } from './photo.js';
import { LiveSample } from './live-sample.js';
import { Live, Feed, quick } from './live.js';
import { Radar, hot } from './radar.js';
import { search } from './search.js';
import { groups, byChance } from './stats.js';
import { outcome, MIN_LEN, MAX_LEN } from './match.js';
import { drawHit } from './draw.js';
import { TF_NAME, TF_CHIPS, when, int, pct, score, whole, mb, clock, day, dec, put, chips } from './format.js';

const $ = id => document.getElementById(id), TFS = Object.keys(TF_NAME), NONE = [];
const keepPref = (k, v) => { try { localStorage.setItem(`nen.${k}`, JSON.stringify(v)); } catch { /* chế độ riêng tư */ } };
// ok: kiểm giá trị đọc được, vì bản lưu có thể hỏng hoặc do một bản cũ của trang ghi.
const pref = (k, ok, d) => { try { const v = JSON.parse(localStorage.getItem(`nen.${k}`)); return ok(v) ? v : d; } catch { return d; } };
const SETS = [['Từ 1 giờ', TFS.slice(5)], ['Từ 15 phút', TFS.slice(3)], ['Từ 5 phút', TFS.slice(2)], ['Cả 15 khung', TFS]];

let stores, sampler, radar, archive, live;
let mode = 'photo'; // mẫu lấy từ 'photo' (ảnh chart) hay 'live' (nến trực tiếp)
let result = null, span = [0, 0], running = false, stopper = null;
let round = 0; // tăng mỗi khi mẫu đổi, để bỏ kết quả của mẫu cũ
let tfs = pref('tfs', Array.isArray, SETS[2][1]).filter(t => TFS.includes(t)), assets = pref('assets', Array.isArray, null);
const cores = navigator.hardwareConcurrency || 2;
const pool = new Pool(Math.max(1, Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1)));
const reader = new Pool(1);

const fail = e => { // báo ở màn đang xem; lỗi lập trình thì câu chữ của trình duyệt không giúp gì cho người dùng
  if (e?.name === 'AbortError') return;
  const box = $($('view-archive').hidden ? 'error' : 'ar-error');
  if (e instanceof TypeError || e instanceof ReferenceError) console.error(e);
  box.textContent = e instanceof TypeError || e instanceof ReferenceError ? 'Trang gặp lỗi ngoài dự kiến. Hãy tải lại trang.' : e.message || String(e);
  box.hidden = false;
};
const clear = () => { $('error').hidden = $('ar-error').hidden = true; };

/* ---------- mẫu từ ảnh ---------- */
const photo = new Photo(reader, (err, fresh) => {
  if (mode !== 'photo') return;
  clear();
  if (fresh) forget();
  const n = photo.candles.length;
  $('after-read').hidden = !n && !photo.colors;
  $('scope').hidden = $('go').hidden = !n;
  if (err) fail(err);
  put($('read-count'), n ? `Đọc được ${n} nến` : 'Chưa đọc được nến');
  if (!n) { $('read-note').textContent = ''; follow(); return; }
  const guess = photo.candles.filter(c => c.guess).length;
  put($('read-note'), guess ? `${guess} nến viền cam là đoán, chạm vào để sửa` : 'Chạm vào nến trên ảnh nếu cần sửa');
  $('sw-up').style.background = `rgb(${photo.colors[0].map(Math.round)})`; $('sw-down').style.background = `rgb(${photo.colors[1].map(Math.round)})`;
  if (fresh || span[1] >= n || span[1] === lastN - 1) setSpan(fresh || span[0] === 0 ? Math.max(0, n - MAX_LEN) : span[0], n - 1); else setSpan(...span);
  lastN = n;
  follow();
}, () => gate());
let lastN = 0;

function setSpan(a, b) {
  const n = photo.candles.length;
  b = Math.min(n - 1, Math.max(b, MIN_LEN - 1)); a = Math.max(0, Math.min(a, b - MIN_LEN + 1), b - MAX_LEN + 1);
  span = [a, b];
  for (const id of ['from', 'to']) $(id).max = n;
  $('from').value = a + 1; $('to').value = b + 1;
  $('span-text').textContent = a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`;
  chips($('lasts'), 'last', [[n, 'Cả ảnh'], ...[60, 40, 20, 10].filter(k => k < n).map(k => [k, `${k} nến cuối`])], k => b === n - 1 && b - a + 1 === Math.min(k, MAX_LEN));
  photo.setSpan(a, b);
  drawRadar();
}
$('from').oninput = () => setSpan(+$('from').value - 1, Math.max(span[1], +$('from').value + MIN_LEN - 2));
$('to').oninput = () => { const b = +$('to').value - 1; setSpan(Math.min(span[0], b - MIN_LEN + 1), b); };
$('lasts').onclick = e => { const k = +e.target.dataset.last; if (k) setSpan(photo.candles.length - k, photo.candles.length - 1); };

const openImage = async (blob, name) => {
  setMode('photo'); clear();
  try { await photo.open(blob); if (name) $('read-note').textContent = name; } catch (e) { fail(e); }
};
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openImage(f); };
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); location.hash = '#doi-chieu'; openImage(f); } });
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
const auto = () => { if (mode === 'live' && armed && $('lv-auto').checked && !running && !$('view-match').hidden && sampler.key && sampler.key !== tried) find(); };
let calm = 0;
const settle = () => { clearTimeout(calm); calm = setTimeout(auto, 600); }; // chờ người dùng thôi kéo thanh trượt
$('lv-auto').checked = pref('auto', v => typeof v === 'boolean', true);
$('lv-auto').onchange = () => { keepPref('auto', $('lv-auto').checked); auto(); };
setInterval(() => { if (mode === 'live' && sampler && !document.hidden) sampler.tick(); }, 1000);

function setMode(m) {
  if (m === mode) return;
  mode = m; keepPref('mode', m);
  $('src-photo').setAttribute('aria-pressed', m === 'photo'); $('src-live').setAttribute('aria-pressed', m === 'live');
  $('by-photo').hidden = m !== 'photo'; $('by-live').hidden = m !== 'live';
  $('scope').hidden = $('go').hidden = m === 'photo' && !photo.candles.length;
  clear(); forget(); gate();
  photo.draw(); sampler?.show();
  follow();
}
$('src-photo').onclick = () => setMode('photo');
$('src-live').onclick = () => setMode('live');

const sample = () => mode === 'live' ? (sampler?.key ? sampler.sample() : null) : photo.candles.length ? photo.sample(...span) : null;
const gate = () => { $('find').disabled = mode === 'live' ? !sampler?.key : photo.reading || !photo.candles.length; };

// Chọn những dãy nến cần hỏi sàn liên tục cho màn đang mở.
function follow() {
  if (!live) return;
  if (!$('view-archive').hidden) return live.set(archive ?? null, NONE);
  live.set(mode === 'live' ? sampler.feed : null, mode === 'live' || photo.candles.length ? radar.feeds : NONE);
  drawRadar();
}

async function beat() {
  drawStatus();
  if (!$('view-archive').hidden) return;
  if (mode === 'live') {
    if (!live.ok) await sampler.feed.stored();
    sampler.paint(); gate();
    put($('lv-state'), live.ok ? 'Trực tiếp' : sampler.feed.live ? 'Mất kết nối, đang thử lại' : 'Không gọi được Binance, đang dùng nến mới nhất trong kho');
    $('lv-state').className = live.ok ? 'on' : '';
    armed ||= scope().length > 0 && !scopeBytes();
    auto();
  }
  drawRadar();
}

function drawRadar() {
  const s = radar && sample();
  $('radar').hidden = !s;
  if (!s) return;
  const own = mode === 'live' ? sampler.feed : null, best = radar.paint(quick(s), own), off = live.ok === false && !radar.feeds.some(f => f.live);
  $('radar-grid').hidden = off;
  put($('radar-note'), off ? 'Trang này không gọi được Binance nên chưa so được mẫu với nến đang chạy.'
    : !best ? 'Đang lấy nến từ Binance…'
    : `${best.score >= hot(best.n) ? `${best.feed.store.asset} ${TF_NAME[best.feed.tf]} đang giống mẫu nhất, ${whole(best.score)}.` : 'Chưa có đồng nào giống mẫu rõ rệt.'} Ô đậm (từ ${Math.ceil(hot(best.n) * 100)}%) là mức hiếm khi trùng hợp. Chạm vào ô để xem.`);
}

/* ---------- phạm vi tìm ---------- */
const scope = () => TFS.filter(t => tfs.includes(t)).flatMap(tf => assets.map(a => ({ store: stores[a], tf })));
const scopeBytes = () => assets.reduce((s, a) => s + stores[a].left(tfs), 0);
function drawScope() {
  const same = a => a.length === tfs.length && a.every(x => tfs.includes(x)), n = scope().reduce((s, x) => s + x.store.count(x.tf), 0), left = scopeBytes();
  chips($('as-chips'), 'asset', Object.keys(stores).map(a => [a, a]), a => assets.includes(a));
  chips($('tf-sets'), 'set', SETS.map(([t], i) => [i, t]), i => same(SETS[i][1]));
  chips($('tf-chips'), 'tf', TF_CHIPS, t => tfs.includes(t));
  $('tf-text').textContent = !n ? 'chưa chọn đủ đồng và khung' : `${int(n)} nến, ${left ? `cần tải ${mb(left)}` : 'đã có sẵn trên máy'}`;
  $('find').innerHTML = `Tìm đoạn giống${left ? ` <small>tải ${mb(left)}</small>` : ''}`;
  keepPref('tfs', tfs); keepPref('assets', assets);
}
const flip = (all, now, x) => now.includes(x) ? now.filter(y => y !== x) : all.filter(y => y === x || now.includes(y));
$('as-chips').onclick = e => { const a = e.target.dataset.asset; if (a) { assets = flip(Object.keys(stores), assets, a); drawScope(); } };
$('tf-sets').onclick = e => { const s = SETS[e.target.dataset.set]; if (s) { tfs = [...s[1]]; drawScope(); } };
$('tf-chips').onclick = e => { const t = e.target.dataset.tf; if (t) { tfs = flip(TFS, tfs, t); drawScope(); } };

/* ---------- tìm ---------- */
const AHEADS = [...$('ahead').options].map(o => +o.value).filter(Boolean); // 0: bằng số nến của mẫu
$('find').onclick = () => { armed = true; find(scope(), true); };
$('stop').onclick = () => { armed = false; stopper?.abort(); }; // dừng được cả khi đang chờ Binance lẫn khi đang quét
async function find(list = scope(), scroll = false) {
  clear();
  if (running) return;
  if (!list.length) return fail(new Error('Hãy chọn ít nhất một đồng và một khung thời gian.'));
  const s = sample(), turn = round, own = mode === 'live' ? { text: `Mẫu: ${sampler.n} nến ${sampler.name}, đến nến ${when(sampler.tf, sampler.last.t)}.`, from: sampler.feed.rows.at(-sampler.n).t } : null;
  if (!s) return;
  tried = mode === 'live' ? sampler.key : null;
  const keys = $('find').matches(':focus-visible'); // đang dùng bàn phím: đi theo từ nút Tìm sang nút Dừng rồi quay lại
  running = true; stopper = new AbortController(); $('find').hidden = true; $('progress').hidden = false;
  if (keys) $('stop').focus();
  $('bar').value = 0; $('bar-text').textContent = 'Đang lấy nến mới nhất…';
  try {
    const t0 = performance.now();
    // Mẫu trực tiếp chỉ so với quá khứ: bỏ những đoạn trùng thời gian với chính mẫu.
    const found = await search(list, pool, s, (done, all) => { $('bar').value = done / all; $('bar-text').textContent = `Đã so ${int(done)}/${int(all)} nến`; }, stopper.signal, { before: own?.from, aheads: [...new Set([s.length / 4, ...AHEADS])] });
    const next = { ...found, sample: s, n: s.length / 4, own, secs: (performance.now() - t0) / 1000 };
    if (turn !== round || !await loadHits(next)) return;
    result = next;
    drawHits();
    if (scroll && matchMedia('(max-width:860px)').matches) $('summary').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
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
  round++; result = null; loading = {};
  $('hits').innerHTML = '';
  $('caveat').hidden = $('ahead-row').hidden = $('sum-bar').hidden = $('sum-from').hidden = true;
  $('sum-title').textContent = 'Chưa có kết quả';
  $('sum-text').textContent = mode === 'live' ? 'Chọn đồng, khung và số nến rồi bấm “Tìm đoạn giống”.' : 'Kiểm tra các nến đọc được rồi bấm “Tìm đoạn giống”.';
}

let loading = null;
async function loadHits(res) {
  const mine = loading = {}, { hits, n } = res, ahead = +$('ahead').value || n;
  const parts = await Promise.all(hits.map(h => h.store.range(h.tf, h.i, n + ahead)));
  if (mine !== loading) return false; // mẫu đã đổi, hoặc vừa đổi số nến xem tiếp
  hits.forEach((h, k) => {
    const past = Math.min(ahead, h.store.count(h.tf) - h.i - n); // nến đang chạy chưa tính là diễn biến sau
    Object.assign(h, { n, ahead, px: parts[k].px.slice(0, 4 * n), after: parts[k].px.slice(4 * n, 4 * (n + Math.max(0, past))) });
    h.then = outcome(h.px[4 * n - 1], h.after);
    h.full = h.after.length / 4 === ahead;
  });
  return true;
}
$('ahead').onchange = () => { if (result) loadHits(result).then(ok => ok && drawHits()).catch(fail); };

function drawHits() {
  const { hits, n, total, secs, own } = result, ahead = hits[0]?.ahead ?? n;
  const full = hits.filter(h => h.full), up = full.filter(h => h.then.change > 0), down = full.filter(h => h.then.change < 0), rest = hits.length - up.length - down.length;
  $('caveat').hidden = $('ahead-row').hidden = $('sum-bar').hidden = !hits.length;
  $('sum-from').hidden = !own; $('sum-from').textContent = own?.text ?? '';
  if (!hits.length) { $('sum-title').textContent = 'Không có đoạn nào giống'; $('sum-text').textContent = 'Thử rút ngắn mẫu, thêm đồng hoặc thêm khung thời gian.'; $('hits').innerHTML = ''; return; }
  $('sum-base').textContent = baseline([...up, ...down], up.length, ahead);
  const top = hits[0], at = h => `${h.store.asset} ${TF_NAME[h.tf]}`;
  $('sum-title').textContent = top.score > 0.97 ? `Khớp gần như hoàn toàn: ${top.store.asset} ${when(top.tf, top.store.timeOf(top.tf, top.i))}` : `Giống nhất ${score(top.score)}: ${at(top)}`;
  const mid = [...full].sort((a, b) => a.then.change - b.then.change)[full.length >> 1];
  $('sum-text').textContent = `${hits.length} đoạn giống nhất trong ${int(total)} nến (${dec(secs)} giây). ${ahead} nến sau đó`
    + (mid ? `, mức thay đổi ở giữa là ${pct(mid.then.change)}:` : ' thì chưa có đủ dữ liệu.');
  $('sum-bar').replaceChildren(...[['u', up.length, 'tăng'], ['d', down.length, 'giảm'], ['n', rest, 'chưa đủ nến']].filter(x => x[1])
    .map(([className, k, t]) => Object.assign(document.createElement('span'), { className, textContent: `${k} ${t}`, style: `flex:${k}` })));
  $('hits').innerHTML = hits.map((h, k) => {
    const t0 = h.store.timeOf(h.tf, h.i), t1 = h.store.timeOf(h.tf, h.i + n - 1), o = h.then;
    return `<li><div><div class="score">${score(h.score)}</div><div class="where"><b>${at(h)}</b><span>${when(h.tf, t0)}</span><span>đến ${when(h.tf, t1)}</span></div></div>
      <canvas role="img" aria-label="Đoạn giống ${score(h.score)}, ${at(h)}, bắt đầu ${when(h.tf, t0)}"></canvas>
      <div class="then">${o ? `<b class="${o.change > 0 ? 'up' : o.change < 0 ? 'down' : ''}">${pct(o.change)}</b><span>sau ${o.bars} nến</span><span>cao nhất ${pct(o.high)}</span><span>thấp nhất ${pct(o.low)}</span>` : '<span>Đoạn mới nhất, chưa có nến sau đó</span>'}<button class="quiet" data-hit="${k}">Mở trong kho nến</button></div></li>`;
  }).join('');
  paint();
}
// Mốc để so: chọn bừa các đoạn cùng đồng, cùng khung thì thường có bao nhiêu đoạn tăng.
function baseline(moved, up, ahead) {
  if (!moved.length) return '';
  const odds = moved.map(h => { const [u, d] = result.rise(h.store, h.tf, ahead); return u + d ? u / (u + d) : 0.5; });
  const same = groups(moved.map(h => [0, ahead].map(k => h.store.timeOf(h.tf, h.i + h.n + k)))), times = new Set(same).size, [a, b] = byChance(odds, same);
  return `Để so: chọn bừa ${moved.length} đoạn cùng đồng, cùng khung thì hơn 9 trên 10 lần có ${a} đến ${b} đoạn tăng. `
    + (up >= a && up <= b ? `Ở đây có ${up}, nằm trong khoảng đó nên chưa nói lên điều gì.` : `Ở đây có ${up}, hiếm gặp khi chọn bừa.`)
    + (times < 0.75 * moved.length ? ` Các đoạn này chỉ rơi vào ${times} thời điểm khác nhau, vì các đồng hay chạy cùng lúc.` : '');
}
function paint() { if (result?.hits.length) document.querySelectorAll('#hits canvas').forEach((c, k) => { if (c.clientWidth) drawHit(c, result.hits[k], result.sample); }); }
new ResizeObserver(paint).observe($('hits'));
$('hits').onclick = e => { const h = result?.hits[e.target.dataset.hit]; if (h) show(h.store.asset, h.tf, h.store.timeOf(h.tf, h.i), h.n); };

/* ---------- chuyển màn ---------- */
let jump = null;
const show = (asset, tf, ms, n) => { jump = { asset, tf, ms, n }; location.hash = '#kho-nen'; };
async function route() {
  const ar = location.hash === '#kho-nen';
  $('view-archive').hidden = !ar; $('view-match').hidden = ar;
  $('tab-archive').setAttribute('aria-current', ar && 'page'); $('tab-match').setAttribute('aria-current', !ar && 'page');
  if (!stores) return;
  if (!ar) { photo.draw(); sampler.show(); paint(); follow(); return; }
  scrollTo(0, 0);
  if (!archive) { const { Archive } = await import('./archive.js').catch(() => { throw new Error('Chưa tải được màn Kho nến. Hãy tải lại trang.'); }); archive ??= new Archive(stores, fail, clear); jump ??= { asset: sampler.asset, tf: '1d' }; }
  const to = jump, going = to && archive.go(to);
  jump = null;
  follow();
  await going;
}
addEventListener('hashchange', () => route().catch(fail));
const retheme = () => { photo.draw(); sampler?.paint(); paint(); archive?.theme(); };
new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', retheme);

function drawStatus() {
  const all = Object.values(stores), ends = all.flatMap(s => TFS.slice(0, 6).map(t => s.timeOf(t, s.count(t)))), last = Math.max(...ends);
  const total = all.reduce((s, x) => s + TFS.reduce((n, t) => n + x.count(t), 0), 0), first = Math.min(...all.map(s => s.timeOf('1m', 0)));
  put($('status'), `${int(total)} nến của ${all.length} đồng, từ ${day(first)} đến ${live?.ok ? 'nay' : `${day(last)} ${clock(last)}${live?.ok === false ? ' (chưa lấy được nến mới hơn)' : ''}`}`);
}

/* ---------- khởi động ---------- */
window.started();
try {
  stores = await Store.open(new URL('../data/', import.meta.url));
  assets = Object.keys(stores).filter(a => assets?.includes(a) ?? true);
  const feeds = new Map(), feedOf = (a, tf) => { const k = `${a}/${tf}`; if (!feeds.has(k)) feeds.set(k, new Feed(stores[a], tf)); return feeds.get(k); };
  sampler = new LiveSample(stores, feedOf, pref('live', v => v && typeof v === 'object', {}), (pick, moved) => { keepPref('live', pick); clear(); forget(); gate(); if (moved) follow(); else drawRadar(); settle(); });
  radar = new Radar($('radar-grid'), Object.keys(stores), feedOf, (f, t) => show(f.store.asset, f.tf, t, sample().length / 4));
  live = new Live(beat);
  drawStatus(); drawScope();
  if (pref('mode', v => v === 'live', 'photo') === 'live' && !photo.image) setMode('live');
  await route();
  if (!photo.image && mode === 'photo') {
    const res = await fetch(new URL('../sample.png', import.meta.url));
    if (res.ok && !photo.image && mode === 'photo') {
      await openImage(await res.blob(), 'Đây là ảnh mẫu, hãy thay bằng ảnh của bạn');
      if (!result && !running && mode === 'photo') await find(SETS[0][1].map(tf => ({ store: stores.BTC, tf })));
    }
  }
} catch (e) { $('status').textContent = 'Không mở được kho nến'; fail(e); }

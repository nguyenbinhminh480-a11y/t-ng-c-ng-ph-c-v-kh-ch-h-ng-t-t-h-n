import { Store } from './store.js';
import { Pool } from './pool.js';
import { Photo } from './photo.js';
import { search } from './search.js';
import { outcome, MIN_LEN, MAX_LEN } from './match.js';
import { drawHit } from './draw.js';
import { TF_NAME, when, int, pct, score, mb, clock, day, dec } from './format.js';

const $ = id => document.getElementById(id), TFS = Object.keys(TF_NAME);
const keepPref = (k, v) => { try { localStorage.setItem(`btc.${k}`, JSON.stringify(v)); } catch { /* chế độ riêng tư */ } };
const pref = (k, d) => { try { return JSON.parse(localStorage.getItem(`btc.${k}`)) ?? d; } catch { return d; } };
const SETS = [['Từ 1 giờ', TFS.slice(5)], ['Từ 5 phút', TFS.slice(2)], ['Tất cả 15 khung', TFS]];

let store, archive, result = null, span = [0, 0], running = false;
let tfs = pref('tfs', SETS[1][1]).filter(t => TFS.includes(t));
const cores = navigator.hardwareConcurrency || 2;
const pool = new Pool(Math.max(1, Math.min(4, (navigator.deviceMemory ?? 8) <= 2 ? 1 : cores - 1)));
const reader = new Pool(1);

const fail = e => { if (e?.name === 'AbortError') return; $('error').textContent = e.message || String(e); $('error').hidden = false; };
const clear = () => { $('error').hidden = true; };

/* ---------- ảnh ---------- */
const photo = new Photo(reader, (err, fresh) => {
  clear();
  if (fresh) forget();
  const n = photo.candles.length;
  $('after-read').hidden = !n && !photo.colors;
  if (err) fail(err);
  $('read-count').textContent = n ? `Đọc được ${n} nến` : 'Chưa đọc được nến';
  if (!n) { $('read-note').textContent = ''; return; }
  const guess = photo.candles.filter(c => c.guess).length;
  $('read-note').textContent = guess ? `${guess} nến viền cam là đoán, chạm vào để sửa` : 'Chạm vào nến trên ảnh nếu cần sửa';
  $('sw-up').style.background = `rgb(${photo.colors[0].map(Math.round)})`; $('sw-down').style.background = `rgb(${photo.colors[1].map(Math.round)})`;
  if (fresh || span[1] >= n || span[1] === lastN - 1) setSpan(fresh || span[0] === 0 ? Math.max(0, n - MAX_LEN) : span[0], n - 1); else setSpan(...span);
  lastN = n;
});
let lastN = 0;

function setSpan(a, b) {
  const n = photo.candles.length;
  b = Math.min(n - 1, Math.max(b, MIN_LEN - 1)); a = Math.max(0, Math.min(a, b - MIN_LEN + 1), b - MAX_LEN + 1);
  span = [a, b];
  for (const id of ['from', 'to']) $(id).max = n;
  $('from').value = a + 1; $('to').value = b + 1;
  $('span-text').textContent = a === 0 && b === n - 1 ? `cả ${n} nến` : `${b - a + 1} nến, từ nến ${a + 1} đến ${b + 1}`;
  $('lasts').innerHTML = [['Cả ảnh', n], ...[60, 40, 20, 10].filter(k => k < n).map(k => [`${k} nến cuối`, k])]
    .map(([t, k]) => `<button data-last="${k}" aria-pressed="${b === n - 1 && b - a + 1 === Math.min(k, MAX_LEN)}">${t}</button>`).join('');
  photo.setSpan(a, b);
}
$('from').oninput = () => setSpan(+$('from').value - 1, Math.max(span[1], +$('from').value + MIN_LEN - 2));
$('to').oninput = () => { const b = +$('to').value - 1; setSpan(Math.min(span[0], b - MIN_LEN + 1), b); };
$('lasts').onclick = e => { const k = +e.target.dataset.last; if (k) setSpan(photo.candles.length - k, photo.candles.length - 1); };

const openImage = async (blob, name) => { clear(); try { await photo.open(blob); if (name) $('read-note').textContent = name; } catch (e) { fail(e); } };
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

/* ---------- chọn khung ---------- */
function drawTfs() {
  const same = (a, b) => a.length === b.length && a.every(x => b.includes(x)), bytes = a => a.reduce((s, t) => s + store.bytes(t), 0);
  $('tf-sets').innerHTML = SETS.map(([t, set], i) => `<button data-set="${i}" aria-pressed="${same(set, tfs)}">${t}</button>`).join('');
  $('tf-chips').innerHTML = TFS.map(t => `<button data-tf="${t}" aria-pressed="${tfs.includes(t)}" aria-label="${TF_NAME[t]}">${t}</button>`).join('');
  $('tf-text').textContent = tfs.length ? `${int(tfs.reduce((s, t) => s + store.count(t), 0))} nến, tải ${mb(bytes(tfs))}` : 'chưa chọn khung nào';
  keepPref('tfs', tfs);
}
$('tf-sets').onclick = e => { const s = SETS[e.target.dataset.set]; if (s) { tfs = [...s[1]]; drawTfs(); } };
$('tf-chips').onclick = e => { const t = e.target.dataset.tf; if (t) { tfs = tfs.includes(t) ? tfs.filter(x => x !== t) : TFS.filter(x => x === t || tfs.includes(x)); drawTfs(); } };

/* ---------- tìm ---------- */
$('find').onclick = () => find(tfs, true);
let stopper = null; // dừng được cả khi đang chờ Binance lẫn khi đang quét
$('stop').onclick = () => stopper?.abort();
async function find(list, scroll = false) {
  clear();
  if (running) return;
  if (!list.length) return fail(new Error('Hãy chọn ít nhất một khung thời gian.'));
  running = true; stopper = new AbortController(); $('find').hidden = true; $('progress').hidden = false;
  $('bar').value = 0; $('bar-text').textContent = 'Đang lấy nến mới nhất…';
  const sample = photo.sample(...span), n = sample.length / 4, shot = photo.job;
  try {
    const t0 = performance.now();
    const { hits, stale, total } = await search(store, pool, list, sample, (done, all) => { $('bar').value = done / all; $('bar-text').textContent = `Đã so ${int(done)}/${int(all)} nến`; }, stopper.signal);
    if (shot !== photo.job) return;
    result = { sample, n, hits, stale, total, secs: (performance.now() - t0) / 1000 };
    await loadHits();
    if (shot !== photo.job) return;
    drawStatus(stale.length > 0);
    if (scroll && matchMedia('(max-width:860px)').matches) $('summary').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  } catch (e) { fail(e); } finally { running = false; stopper = null; $('find').hidden = false; $('progress').hidden = true; }
}

// Ảnh đã đổi: bỏ kết quả của ảnh cũ và dừng lượt tìm đang chạy.
function forget() {
  stopper?.abort();
  result = null; loading = {};
  $('hits').innerHTML = '';
  $('caveat').hidden = $('ahead-row').hidden = $('sum-bar').hidden = true;
  $('sum-title').textContent = 'Chưa có kết quả';
  $('sum-text').textContent = 'Kiểm tra các nến đọc được rồi bấm “Tìm đoạn giống”.';
}

let loading = null;
async function loadHits() {
  const mine = loading = {}, { hits, n } = result, ahead = +$('ahead').value || n;
  const parts = await Promise.all(hits.map(h => store.range(h.tf, h.i, n + ahead)));
  if (mine !== loading) return; // đã đổi ảnh hoặc đổi số nến xem tiếp
  for (const [k, h] of hits.entries()) {
    const r = parts[k];
    Object.assign(h, { n, ahead, px: r.px.slice(0, 4 * n), after: r.px.slice(4 * n) });
    h.then = outcome(h.px[4 * n - 1], h.after);
    h.full = h.after.length / 4 === ahead;
  }
  drawHits();
}
$('ahead').onchange = () => { if (result) loadHits().catch(fail); };

function drawHits() {
  const { hits, sample, n, total, secs } = result, ahead = hits[0]?.ahead ?? n;
  const full = hits.filter(h => h.full), up = full.filter(h => h.then.change > 0), down = full.filter(h => h.then.change < 0), rest = hits.length - up.length - down.length;
  $('caveat').hidden = $('ahead-row').hidden = $('sum-bar').hidden = !hits.length;
  if (!hits.length) { $('sum-title').textContent = 'Không có đoạn nào giống'; $('sum-text').textContent = 'Thử rút ngắn mẫu hoặc thêm khung thời gian.'; $('hits').innerHTML = ''; return; }
  $('sum-title').textContent = hits[0].score > 0.97 ? `Khớp gần như hoàn toàn: ${when(hits[0].tf, store.timeOf(hits[0].tf, hits[0].i))}` : `Giống nhất ${score(hits[0].score)}, khung ${TF_NAME[hits[0].tf]}`;
  const mid = [...full].sort((a, b) => a.then.change - b.then.change)[full.length >> 1];
  $('sum-text').textContent = `${hits.length} đoạn giống nhất trong ${int(total)} nến (${dec(secs)} giây). ${ahead} nến sau đó`
    + (mid ? `, mức thay đổi ở giữa là ${pct(mid.then.change)}:` : ' thì chưa có đủ dữ liệu.');
  $('sum-bar').innerHTML = [['u', up.length, 'tăng'], ['d', down.length, 'giảm'], ['n', rest, 'chưa đủ nến']].filter(x => x[1]).map(([c, k, t]) => `<span class="${c}" style="flex:${k}">${k} ${t}</span>`).join('');
  $('hits').innerHTML = hits.map((h, k) => {
    const t0 = store.timeOf(h.tf, h.i), t1 = store.timeOf(h.tf, h.i + n - 1), o = h.then;
    return `<li><div><div class="score">${score(h.score)}</div><div class="where"><b>${TF_NAME[h.tf]}</b><span>${when(h.tf, t0)}</span><span>đến ${when(h.tf, t1)}</span></div></div>
      <canvas role="img" aria-label="Đoạn giống ${score(h.score)}, khung ${TF_NAME[h.tf]}, bắt đầu ${when(h.tf, t0)}"></canvas>
      <div class="then">${o ? `<b class="${o.change > 0 ? 'up' : o.change < 0 ? 'down' : ''}">${pct(o.change)}</b><span>sau ${o.bars} nến</span><span>cao nhất ${pct(o.high)}</span><span>thấp nhất ${pct(o.low)}</span>` : '<span>Đoạn mới nhất, chưa có nến sau đó</span>'}<button class="quiet" data-hit="${k}">Mở trong kho nến</button></div></li>`;
  }).join('');
  paint();
}
function paint() { if (result?.hits.length) document.querySelectorAll('#hits canvas').forEach((c, k) => { if (c.clientWidth) drawHit(c, result.hits[k], result.sample); }); }
new ResizeObserver(paint).observe($('hits'));
$('hits').onclick = e => {
  const h = result?.hits[e.target.dataset.hit]; if (!h) return;
  jump = () => archive.go(h.tf, store.timeOf(h.tf, h.i), 'middle', [h.i, h.n]);
  location.hash = '#kho-nen';
};

/* ---------- chuyển màn ---------- */
let jump = null;
async function route() {
  const ar = location.hash === '#kho-nen';
  $('view-archive').hidden = !ar; $('view-match').hidden = ar;
  $('tab-archive').toggleAttribute('aria-current', ar); $('tab-match').toggleAttribute('aria-current', !ar);
  if (!ar || !store) { photo.draw(); paint(); return; }
  scrollTo(0, 0);
  if (!archive) { const { Archive } = await import('./archive.js'); archive ??= new Archive(store, fail); jump ??= () => archive.go('1d', Infinity); }
  const go = jump; jump = null; await go?.();
}
addEventListener('hashchange', () => route().catch(fail));
const retheme = () => { photo.draw(); paint(); archive?.theme(); };
new MutationObserver(retheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', retheme);

function drawStatus(offline) {
  const total = TFS.reduce((s, t) => s + store.count(t), 0), end = store.timeOf('1m', store.count('1m')), last = Math.max(...TFS.slice(0, 6).map(t => store.timeOf(t, store.count(t))), end);
  $('status').textContent = `${int(total)} nến, 18/08/2011 đến ${day(last)} ${clock(last)}${offline ? ' (chưa lấy được nến mới hơn)' : ''}`;
}

/* ---------- khởi động ---------- */
try {
  store = await Store.open(new URL('../data/', import.meta.url));
  drawStatus(false); drawTfs();
  await route();
  if (!photo.image) {
    const res = await fetch(new URL('../sample.png', import.meta.url));
    if (res.ok && !photo.image) { await openImage(await res.blob(), 'Đây là ảnh mẫu, hãy thay bằng ảnh của bạn'); if (!result && !running) await find(SETS[0][1]); }
  }
} catch (e) { $('status').textContent = 'Không mở được kho nến'; fail(e); }

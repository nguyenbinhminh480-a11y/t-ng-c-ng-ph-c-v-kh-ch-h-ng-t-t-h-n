// Đo độ chính xác của bộ đọc ảnh trên chart vẽ bằng Lightweight Charts (TradingView) và KLineChart (kiểu Binance).
//   node tests/bench/run.mjs moc [2-56]                           240 ảnh đã cất trong tests/bench/anh so với tests/moc.json: kém mốc là hỏng (hoặc xem kỹ một ảnh)
//   SO=HEAD node tests/bench/run.mjs moc                          cũng những ảnh đó, mã đang sửa so với bản đã commit: ảnh nào tốt lên, ảnh nào kém đi
//   SO=HEAD SEED=16,17,18 node tests/bench/run.mjs 80             mã đang sửa so với bản đã commit, trên cùng những ảnh, từng ảnh một
//   SEED=2 node tests/bench/run.mjs 80                            bộ 2, in từng ảnh chưa đúng
//   SEED=2 node tests/bench/run.mjs 1 48                          chỉ ảnh 48 của bộ 2: in chi tiết, lưu ảnh vào test-results/ để xem tận mắt
//   node tests/bench/run.mjs fixtures [5-37]                      vẽ lại ảnh mẫu trong tests/fixtures (hoặc chỉ một ảnh)
//   SEED=1,2,3 node tests/bench/run.mjs cat                       vẽ lại và cất cả bộ ảnh mốc. Chỉ khi cố ý đổi đề bài: mỗi bản trình duyệt vẽ ra một đề khác
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)('playwright');
const S = import.meta.dirname, ROOT = path.resolve(S, '../..'), WEB = path.join(ROOT, 'web');
const { decode } = await import(`${WEB}/js/core/codec.js`), { scan } = await import(`${WEB}/js/core/match.js`), { prepare } = await import(`${WEB}/js/core/score.js`);

const [mode, arg] = process.argv.slice(2), { SO, SEED = '1' } = process.env, FIX = mode === 'fixtures', MOC = mode === 'moc', CAT = mode === 'cat', ONE = !FIX && arg != null;
const seeds = SEED.split(',').map(Number), count = ONE ? 1 : +mode || 80, KHO = `${S}/anh`;
const FIXTURES = ['1-1', '1-13', '1-24', '1-31', '1-44', '1-53', '1-59', '1-77', '5-37'].filter(k => !arg || k === arg || k === `1-${arg}`);
const jobs = MOC ? JSON.parse(await readFile(`${KHO}/de.json`, 'utf8')).filter(d => !arg || d.key === arg) : FIX ? FIXTURES.map(k => k.split('-').map(Number)) : seeds.flatMap(s => ONE ? [[s, +arg]] : [...Array(count).keys()].map(id => [s, id]));

const OLD = SO && `/goc/js/${execFileSync('git', ['ls-tree', '--name-only', SO, 'web/js/core/reader.js'], { cwd: ROOT }).length ? 'core/' : ''}reader.js`; // bản cũ hơn để bộ đọc ngay trong web/js
const shots = new Map(), mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const file = u => u.startsWith('/shot/') ? shots.get(u) : u.startsWith('/goc/') ? execFileSync('git', ['show', `${SO}:web${u.slice(4)}`], { cwd: ROOT })
  : readFile(u.startsWith('/web/') ? WEB + u.slice(4) : u.startsWith('/npm/') ? `${ROOT}/node_modules${u.slice(4)}` : S + u);
const srv = http.createServer(async (q, r) => {
  const u = q.url.split('?')[0];
  try { const b = await file(u); r.setHeader('content-type', mime[path.extname(u)] || 'application/octet-stream'); r.end(b); } catch { r.statusCode = 404; r.end(); }
}).listen(0);
await new Promise(r => srv.on('listening', r));

const blocks = {}, UNTIL = { '1h-00': 134000, '4h-00': 33000, '1d-00': 5600 }; // khối cuối dài ra theo thời gian: chốt lại để các lần đo dùng cùng bộ ảnh
for (const f of ['1h-00', '4h-00', '1d-00', '15m-01']) blocks[f] = decode(await readFile(`${WEB}/data/btc/${f}.bin`));
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pick = (r, a) => a[Math.floor(r() * a.length)];
// Một ảnh đo: đoạn nến, sàn, màu, khung, độ nét, mức nén đều do cặp số (bộ, ảnh) quyết định. Đổi thứ tự các lần gọi r() là đổi mọi ảnh.
function make([seed, id]) {
  const r = rng(id * 7919 + seed * 104729), f = pick(r, Object.keys(blocks)), B = blocks[f], phone = r() < .4;
  const w = phone ? 390 : pick(r, [700, 1000, 1280, 1600]), h = phone ? pick(r, [420, 560]) : pick(r, [420, 600, 800]);
  const lib = r() < .65 ? 'lwc' : 'kl', n = Math.min(Math.floor((w - 90) / pick(r, [6, 8, 10, 14, 20])), 220), from = f === '1d-00' ? 900 : f === '4h-00' ? 6000 : 30000;
  const i = from + Math.floor(r() * ((UNTIL[f] ?? B.n) - from - n)), v = rng(id);
  const bars = [...Array(n)].map((_, k) => { const j = 4 * (i + k), p = B.px; return { time: 1.6e9 + k * 3600, open: p[j] / 100, high: p[j + 1] / 100, low: p[j + 2] / 100, close: p[j + 3] / 100, volume: (p[j + 1] - p[j + 2]) * (0.5 + v()) }; });
  const theme = pick(r, lib === 'lwc' ? ['tvLight', 'tvDark', 'bnDark', 'bnLight', 'blueRed', 'whiteBlue'] : ['bnDark', 'bnLight', 'tvLight', 'tvDark']);
  const dpr = phone ? pick(r, [2, 3]) : pick(r, [1, 1, 1.5, 2]), deg = r();
  const c = { id, seed, f, i, n, w, h, lib, theme, dpr, bars, ma: r() < .5, vol: r() < .6, line: r() < .7, hollow: lib === 'lwc' && r() < .12, scale: deg < .2 && dpr >= 2 ? .6 : 1, q: deg < .45 ? pick(r, [.6, .75, .85]) : 0 };
  const tag = `${lib} ${theme} ${w}x${h}@${dpr}${c.scale < 1 ? '×' + c.scale : ''}${c.q ? ' jpg' + c.q : ''}${['ma', 'vol', 'line', 'hollow'].filter(k => c[k]).map(k => ' ' + k).join('')} n=${n}`;
  return { ...c, tag, key: `${seed}-${id}` };
}

// Đưa ảnh lên máy chủ thử, kèm toạ độ thật của từng nến trên ảnh cuối cùng. Ảnh đã cất thì có sẵn, ảnh mới thì vẽ.
async function sheet(p, c) {
  if (MOC) return { url: `/anh/${c.file}`, K: c.K, T: c.truth.map(([x, o, h, l, c]) => ({ x, o, h, l, c })) };
  await p.evaluate(c => window.draw(c), c);
  const truth = await p.evaluate('truth'), K = c.dpr * c.scale, url = `/shot/${c.key}.png`;
  shots.set(url, await p.screenshot({ clip: { x: 0, y: 0, width: c.w, height: c.h } }));
  return { url, K, T: truth.map(t => ({ x: t.x * K, o: t.o * K, h: t.h * K, l: t.l * K, c: t.c * K })) };
}

// Chấm một lần đọc: bao nhiêu nến đúng cả bốn giá trong khoảng 2 pixel, và nến đọc được có tìm lại đúng đoạn gốc không.
function grade(c, T, K, o) {
  const out = { key: c.key, tag: c.tag, ms: o.ms, err: o.error, hit: 0, rank: -1 };
  if (!o.candles) return out;
  const near = x => o.candles.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a), P = ['o', 'h', 'l', 'c'], bad = [];
  const off = T.flatMap(t => [near(t.x).h - t.h, near(t.x).l - t.l]).sort((a, b) => a - b), shift = off[off.length >> 1]; // cả ảnh lệch đều vài pixel thì không tính là sai
  if (Math.abs(shift) < 4 * K) for (const g of o.candles) for (const k of P) g[k] -= shift;
  let hit = 0, sum = 0, seen = 0;
  T.forEach((t, j) => {
    const g = near(t.x);
    if (Math.abs(g.x - t.x) > o.pitch * .45) return void bad.push(`${j}:mất`);
    const d = Math.max(...P.map(k => Math.abs(g[k] - t[k])));
    if (d <= 2.2 * Math.max(1, K)) hit++; else bad.push(`${j}:${d.toFixed(1)}`);
    sum += d; seen++;
  });
  Object.assign(out, { got: o.candles.length, extra: o.candles.length - T.length, hit: hit / T.length, px: sum / seen, bad: bad.slice(0, 6) });
  try { const hits = scan(prepare(o.candles.flatMap(c => P.map(k => c[k]))), blocks[c.f], blocks[c.f].n, 5); out.rank = hits.findIndex(x => Math.abs(x.i - c.i) <= 2); out.score = hits[0]?.score; } catch { /* quá ít nến để tìm */ }
  return out;
}

const br = await chromium.launch(), chrome = br.version(), res = [], old = [], de = [], t0 = Date.now();
let at = 0;
async function worker() {
  const pages = {};
  while (at < jobs.length) {
    const c = MOC ? jobs[at++] : make(jobs[at++]), dpr = c.dpr ?? 1;
    if (!pages[dpr]) {
      const p = pages[dpr] = await (await br.newContext({ deviceScaleFactor: dpr, viewport: { width: 1700, height: 900 } })).newPage();
      p.on('pageerror', e => console.log('lỗi trong trang:', e.message));
      await p.goto(`http://127.0.0.1:${srv.address().port}/page.html`); await p.waitForFunction('window.ready');
    }
    const p = pages[dpr], { url, K, T } = await sheet(p, c);
    const [o, was] = await p.evaluate(a => window.read(...a), [url, c.scale ?? 1, c.q ?? 0, CAT ? 'tệp' : FIX || ONE, ['/web/js/core/reader.js', ...SO ? [OLD] : []]]), g = grade(c, T, K, o);
    res.push(g);
    if (SO) old.push(grade(c, T, K, was));
    shots.delete(url);
    const pic = () => Buffer.from(o.url.split(',')[1], 'base64'), truth = T.map(t => [t.x, t.o, t.h, t.l, t.c].map(v => +v.toFixed(1)));
    if (ONE) { const f = `${ROOT}/test-results/anh-${g.key}.png`; await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, pic()); console.log(g, f); }
    if (FIX) {
      const f = `${ROOT}/tests/fixtures/${c.seed === 1 ? c.id : g.key}`;
      await writeFile(`${f}.png`, pic());
      await writeFile(`${f}.json`, JSON.stringify({ tag: c.tag, block: c.f, index: c.i, truth }));
    }
    if (CAT) { const file = `${c.key}.${c.q ? 'jpg' : 'webp'}`; await writeFile(`${KHO}/${file}`, pic()); de.push({ key: c.key, file, tag: c.tag, f: c.f, i: c.i, K, truth }); }
  }
}
await Promise.all([1, 2, 3, 4].map(worker)); await br.close(); srv.close();

const good = r => r.hit >= .95 && Math.abs(r.extra) <= 1, found = r => r.rank === 0;
const tally = a => ({ 'số ảnh': a.length, 'tìm lại đúng ở hạng 1': a.filter(found).length, 'đọc đúng từ 95% số nến': a.filter(good).length }), got = tally(res);
const place = r => r.err ? 'không đọc được' : `${Math.round(r.hit * 100)}% nến đúng, hạng ${r.rank < 0 ? 'ngoài 5' : r.rank + 1}`;
const byKey = (a, b) => a.key.localeCompare(b.key, 'vi', { numeric: true });
if (CAT) await writeFile(`${KHO}/de.json`, `[\n${de.sort(byKey).map(d => JSON.stringify(d)).join(',\n')}\n]\n`);
if (SO) {
  const was = tally(old), prev = new Map(old.map(r => [r.key, r])), rows = { 'TÌM SAI ĐI': [], 'đọc kém đi': [], 'tìm được thêm': [], 'đọc tốt lên': [] };
  for (const r of res.sort(byKey)) {
    const o = prev.get(r.key), d = r.hit - o.hit;
    const row = found(o) && !found(r) ? 'TÌM SAI ĐI' : found(r) && !found(o) ? 'tìm được thêm' : d < 0 ? 'đọc kém đi' : d > 0 ? 'đọc tốt lên' : null;
    if (row) rows[row].push(`  ${r.key}: ${place(o)} -> ${place(r)}  (${r.tag})`);
  }
  console.log(`${res.length} ảnh, ${MOC ? 'bộ đã cất' : `bộ ${seeds}`}: bản ${SO} -> mã đang sửa`);
  for (const k of Object.keys(got).slice(1)) console.log(`${k}: ${was[k]} -> ${got[k]}`);
  const ms = a => Math.round(a.reduce((s, r) => s + r.ms, 0) / a.length); console.log(`thời gian đọc một ảnh: ${ms(old)} -> ${ms(res)} ms`);
  for (const [k, a] of Object.entries(rows)) console.log(`${k}: ${a.length}${a.length ? '\n' : ''}${a.join('\n')}`);
} else if (MOC && !ONE) {
  const { 'đọc ảnh': base } = JSON.parse(await readFile(`${ROOT}/tests/moc.json`, 'utf8')), keys = Object.keys(got), worse = keys.filter(k => !(got[k] >= base[k])), better = keys.filter(k => got[k] > base[k]);
  for (const k of keys) console.log(`${k}: ${got[k]} (mốc ${base[k]})`);
  if (better.length) console.log(`TỐT HƠN MỐC. Hãy ghi số mới vào tests/moc.json và README để lần sau không ai làm kém đi: ${better.join(', ')}`);
  if (worse.length) { console.log(`KÉM HƠN MỐC: ${worse.join(', ')}. Ảnh nào kém đi: SO=HEAD node tests/bench/run.mjs moc`); process.exitCode = 1; }
  console.log(`Chromium ${chrome}, ${((Date.now() - t0) / 1000).toFixed(0)} giây. Không tìm ra: ${res.sort(byKey).filter(r => !found(r)).map(r => r.key).join(' ')}. Đọc chưa đủ 95%: ${res.filter(r => !good(r)).map(r => r.key).join(' ')}`);
} else if (!ONE && !FIX) {
  console.log(`${Object.entries(got).map(e => e.join(': ')).join(', ')}; ${((Date.now() - t0) / 1000).toFixed(0)} giây. Những ảnh chưa đúng:`);
  for (const r of res.sort(byKey)) if (!good(r) || !found(r)) console.log(`  ${r.key}: ${place(r)}  (${r.tag})${r.err ? '' : ` đọc ${r.got} nến, lệch ${r.px.toFixed(1)} px, sai: ${r.bad.join(' ')}`}`);
}

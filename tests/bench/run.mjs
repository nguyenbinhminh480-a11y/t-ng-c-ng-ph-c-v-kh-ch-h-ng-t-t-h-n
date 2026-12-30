// Đo độ chính xác của bộ đọc ảnh trên chart vẽ bằng Lightweight Charts (TradingView) và KLineChart (kiểu Binance). Mỗi ảnh vẽ gì: recipe.mjs.
//   node tests/bench/run.mjs moc [2-56]                           những ảnh đã cất trong tests/bench/anh so với tests/moc.json: kém mốc là hỏng (hoặc xem kỹ một ảnh)
//                                                                 mỗi ảnh còn được khoanh hai vùng, xem parts(); tests/bench/khac là ảnh không phải chart nến, phải bị từ chối
//   SO=HEAD node tests/bench/run.mjs moc                          cũng những ảnh đó, mã đang sửa so với bản đã commit: ảnh nào tốt lên, ảnh nào kém đi
//   SO=HEAD SEED=16,17,18 node tests/bench/run.mjs 80             mã đang sửa so với bản đã commit, trên cùng những ảnh, từng ảnh một
//   SEED=2 node tests/bench/run.mjs 80                            bộ 2, in từng ảnh chưa đúng
//   SEED=2 node tests/bench/run.mjs 1 48                          chỉ ảnh 48 của bộ 2: in chi tiết, lưu ảnh vào test-results/ để xem tận mắt
//   LA=1 SEED=5 node tests/bench/run.mjs 96                       thêm LA=1 vào lệnh nào ở trên hay ở dưới thì vẽ kiểu lạ: đen trắng, MT4, viền khác màu, cả màn hình điện thoại... IT=1: chỉ 5 đến 15 nến. VE=1: có vạch, vùng, Fibonacci, nhãn, mây... kẻ đè lên nến
//   node tests/bench/run.mjs fixtures [5-37]                      vẽ lại ảnh mẫu trong tests/fixtures (hoặc chỉ một ảnh)
//   SEED=1,2,3 node tests/bench/run.mjs cat                       vẽ lại và cất bộ ảnh mốc thường gặp; LA=1 SEED=1 thì bộ kiểu lạ, IT=1 SEED=1 thì bộ ít nến, VE=1 SEED=1 thì bộ có hình kẻ. Chỉ khi cố ý đổi đề bài: mỗi bản trình duyệt vẽ ra một đề khác.
//                                                                 WebP không mất nét của Chrome to gần gấp ba: nén lại bằng Pillow (lossless=True, quality=100, method=6) rồi hãy commit
import http from 'node:http';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dice } from '../draw-chart.js';
const S = import.meta.dirname, ROOT = path.resolve(S, '../..'), WEB = path.join(ROOT, 'web');

const rawArgs = process.argv.slice(2);
const shardArg = rawArgs.find(a => a.startsWith('--shard='))?.slice(8) ?? '';
const outJsonArg = rawArgs.find(a => a.startsWith('--out-json='))?.slice(11) ?? '';
const posArgs = rawArgs.filter(a => !a.startsWith('--'));
const [mode, arg] = posArgs;
const MERGE = mode === 'merge';

const kind = ({ key }) => key.startsWith('la') ? 'đọc ảnh kiểu lạ' : key.startsWith('it') ? 'đọc ảnh ít nến' : key.startsWith('ve') ? 'đọc ảnh có hình kẻ' : 'đọc ảnh';
const good = r => r.hit >= .95 && Math.abs(r.extra) <= 1, found = r => r.rank === 0;
const tally = a => ({ 'số ảnh': a.length, 'tìm lại đúng ở hạng 1': a.filter(found).length, 'đọc đúng từ 95% số nến': a.filter(good).length });
const byKey = (a, b) => a.key.localeCompare(b.key, 'vi', { numeric: true });

async function reportMoc(res, more, chrome, elapsedMs) {
  const marks = JSON.parse(await readFile(`${ROOT}/tests/moc.json`, 'utf8')), better = [], worse = [];
  console.log(`tìm lại đúng đoạn gốc: ${res.filter(found).length}/${res.length} ảnh`);
  const all = [...[...Map.groupBy(res.sort(byKey), kind)].map(([name, a]) => [name, tally(a)]), ...[...Map.groupBy(more, r => r.kind)].map(([name, a]) => [name, { 'đo bao nhiêu': a.length, 'đạt': a.filter(r => r.ok).length }])];
  for (const [name, marked] of all) for (const [k, v] of Object.entries(marked)) {
    const base = marks[name]?.[k]; console.log(`${name}, ${k}: ${v} (mốc ${base})`);
    if (v > base) better.push(`${name}, ${k}`); else if (!(v >= base)) worse.push(`${name}, ${k}`);
  }
  if (better.length) console.log(`TỐT HƠN MỐC. Hãy ghi số mới vào tests/moc.json và README để lần sau không ai làm kém đi: ${better.join('; ')}`);
  if (worse.length) { console.log(`KÉM HƠN MỐC: ${worse.join('; ')}. Ảnh nào kém đi: SO=HEAD node tests/bench/run.mjs moc`); process.exitCode = 1; }
  for (const [name, a] of Map.groupBy(more.filter(r => !r.ok).sort(byKey), r => r.kind)) console.log(`${name}, chưa đạt: ${a.map(r => r.key).join('  ')}`);
  console.log(`Chromium ${chrome}, ${(elapsedMs / 1000).toFixed(0)} giây. Không tìm ra: ${res.sort(byKey).filter(r => !found(r)).map(r => r.key).join(' ')}. Đọc chưa đủ 95%: ${res.filter(r => !good(r)).map(r => r.key).join(' ')}`);
}

if (MERGE) {
  const files = posArgs.slice(1);
  if (!files.length) throw new Error('Thiếu tệp kết quả lát sau "merge"');
  const seen = new Set(), mergedRes = [], mergedMore = [];
  let expectedTotal = 0, chromeVer = '', maxMs = 0;
  for (const file of files) {
    const data = JSON.parse(await readFile(file, 'utf8'));
    const m = /^(\d+)\/(\d+)$/.exec(String(data.shard ?? ''));
    if (!m) throw new Error(`Tệp lát thiếu thông tin shard hợp lệ: ${file}`);
    const idx = Number(m[1]), total = Number(m[2]);
    if (idx < 1 || idx > total) throw new Error(`Chỉ số lát ngoài biên (${data.shard}) trong ${file}`);
    if (!expectedTotal) expectedTotal = total;
    else if (expectedTotal !== total) throw new Error(`Lệch tổng số lát (${total} != ${expectedTotal}) trong ${file}`);
    if (seen.has(idx)) throw new Error(`Trùng lát ${idx}/${total} trong ${file}`);
    seen.add(idx);
    chromeVer ||= String(data.chrome ?? '');
    maxMs = Math.max(maxMs, Number(data.ms ?? 0));
    mergedRes.push(...(data.res ?? []));
    mergedMore.push(...(data.more ?? []));
  }
  if (seen.size !== expectedTotal) throw new Error(`Thiếu lát: mới có ${seen.size}/${expectedTotal} lát`);
  await reportMoc(mergedRes, mergedMore, chromeVer, maxMs);
  process.exit(process.exitCode ?? 0);
}

const parseShard = raw => {
  if (!raw) return null;
  const m = /^(\d+)\/(\d+)$/.exec(raw.trim());
  if (!m) throw new RangeError(`Tham số --shard không hợp lệ: ${raw}`);
  const index = Number(m[1]), total = Number(m[2]);
  if (total < 1 || index < 1 || index > total) throw new RangeError(`Tham số --shard ngoài biên: ${raw}`);
  return { index, total };
};
const shard = parseShard(shardArg);
const { chromium } = createRequire(import.meta.url)('playwright');
const { BLOCKS, common, drawn, few, odd } = await import(`${S}/recipe.mjs`), { readBlock } = await import(`${S}/kho.mjs`), { scan } = await import(`${WEB}/js/core/match.js`), { prepare } = await import(`${WEB}/js/core/score.js`);

const { SO, SEED = '1', LA, IT, VE } = process.env, FIX = mode === 'fixtures', MOC = mode === 'moc', CAT = mode === 'cat', ONE = !FIX && arg !== undefined;
const seeds = SEED.split(',').map(Number), count = ONE ? 1 : +mode || (VE ? 104 : LA || IT ? 96 : 80), KHO = `${S}/anh`, KHAC = `${S}/khac`;
const FIXTURES = ['1-1', '1-13', '1-24', '1-31', '1-44', '1-53', '1-59', '1-77', '5-37'].filter(k => !arg || k === arg || k === `1-${arg}`);
const others = MOC ? (await readdir(KHAC)).sort().map(f => ({ key: f.replace('.webp', ''), file: f, other: true })) : [];
const allJobs = MOC ? [...JSON.parse(await readFile(`${KHO}/de.json`, 'utf8')), ...others].filter(d => !arg || d.key === arg) : FIX ? FIXTURES.map(k => k.split('-').map(Number)) : seeds.flatMap(s => ONE ? [[s, +arg]] : [...Array(count).keys()].map(id => [s, id]));
const jobs = shard ? allJobs.filter((_, idx) => idx % shard.total === shard.index - 1) : allJobs;

const OLD = SO && `/goc/js/${execFileSync('git', ['ls-tree', '--name-only', SO, 'web/js/core/reader.js'], { cwd: ROOT }).length ? 'core/' : ''}reader.js`; // bản cũ hơn để bộ đọc ngay trong web/js
const shots = new Map(), mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const file = u => u.startsWith('/shot/') ? shots.get(u) : u.startsWith('/goc/') ? execFileSync('git', ['show', `${SO}:web${u.slice(4)}`], { cwd: ROOT })
  : readFile(u.startsWith('/web/') ? WEB + u.slice(4) : u.startsWith('/npm/') ? `${ROOT}/node_modules${u.slice(4)}` : S + u);
const srv = http.createServer(async (q, r) => {
  const u = q.url.split('?')[0];
  try { const b = await file(u); r.setHeader('content-type', mime[path.extname(u)] || 'application/octet-stream'); r.end(b); } catch { r.statusCode = 404; r.end(); }
}).listen(0);
await new Promise(r => srv.on('listening', r));

const blocks = {}, P = ['o', 'h', 'l', 'c'];
for (const f of BLOCKS) blocks[f] = await readBlock(f, 'BTC');

// Trên mỗi ảnh đã cất, hai vùng khoanh luôn ở một chỗ: một vùng ôm sát vài nến nguyên vẹn, mép vùng hay cắt ngang nến bên cạnh như khi khoanh bằng ngón tay; một vùng không có nến nào, là trục giá hoặc dải chữ phía trên nến.
function parts({ key, tag }, T, K) {
  const [W, H] = tag.match(/(\d+)x(\d+)@/).slice(1).map(v => Math.round(v * K)), rnd = dice([...key].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 1e9, 7)); for (let i = 0; i < 5; i++) rnd();
  const p = (T.at(-1).x - T[0].x) / (T.length - 1), sizes = [3, 4, 5, 6, 8, 12, 20, 40].filter(k => k <= T.length), k = sizes[Math.floor(rnd() * sizes.length)], from = Math.floor(rnd() * (T.length - k + 1)), some = T.slice(from, from + k);
  const box = (x0, y0, x1, y1) => { const x = Math.max(0, Math.round(x0)), y = Math.max(0, Math.round(y0)); return { x, y, w: Math.min(W, Math.round(x1)) - x, h: Math.min(H, Math.round(y1)) - y }; }, away = () => (5 + 35 * rnd()) * K;
  const left = some[0].x - p * (0.5 + 0.95 * rnd()), right = some.at(-1).x + p * (0.5 + 0.95 * rnd()), tight = rnd() < 0.6, high = Math.max(...some.map(t => t.h)), low = Math.min(...some.map(t => t.l));
  const axis = box(T.at(-1).x + p + 6 * K, 0, W, H), above = box(0, 0, W, -Math.max(...T.map(t => t.h)) - 6 * K), bare = (rnd() < 0.5 ? [axis, above] : [above, axis]).find(b => b.w >= 40 && b.h >= 24);
  return [{ T: some, box: tight ? box(left, -high - away(), right, -low + away()) : box(left, 0, right, H) }, ...bare ? [{ T: [], box: bare }] : []];
}

// Đưa ảnh lên máy chủ thử, kèm toạ độ thật của từng nến trên ảnh cuối cùng. Ảnh đã cất thì có sẵn, ảnh mới thì vẽ.
async function sheet(p, c) {
  if (MOC) return { url: `/anh/${c.file}`, K: c.K, T: c.truth.map(([x, o, h, l, c]) => ({ x, o, h, l, c })) };
  await p.evaluate(c => window.draw(c), c);
  const truth = await p.evaluate('truth'), K = c.dpr * c.scale, url = `/shot/${c.key}.png`;
  shots.set(url, await p.screenshot({ clip: { x: 0, y: 0, width: c.w, height: c.h } }));
  return { url, K, T: truth.map(t => ({ x: t.x * K, o: t.o * K, h: t.h * K, l: t.l * K, c: t.c * K })) };
}

// Dãy nến này có tìm lại đúng đoạn gốc không, và đứng hạng mấy. Đọc sót hay thừa nến ở đầu thì đoạn đúng cũng bắt đầu lệch đi chừng ấy nến.
function rank(c, T, cs) {
  const step = (T.at(-1).x - T[0].x) / (T.length - 1), from = c.i + Math.round((cs[0].x - T[0].x) / step);
  try { return scan(prepare(cs.flatMap(q => P.map(k => q[k]))), blocks[c.f], blocks[c.f].n, 5).findIndex(x => Math.abs(x.i - from) <= 1); } catch { return -1; /* quá ít nến để tìm */ }
}

// Chấm một lần đọc: bao nhiêu nến đúng cả bốn giá trong khoảng 2 pixel, và nến đọc được có tìm lại đúng đoạn gốc không.
function grade(c, T, K, o, search = true) {
  const out = { key: c.key, tag: c.tag, ms: o.ms, err: o.error, hit: 0, rank: -1 };
  if (!o.candles) return out;
  const near = x => o.candles.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a), bad = [];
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
  if (search) out.rank = rank(c, T, o.candles); return out;
}

// Chấm một vùng khoanh. Không có nến thì phải báo lỗi. Có nến thì mọi nến nguyên vẹn trong vùng phải đúng cả bốn giá, và không có cây nào đứng ở chỗ vốn trống; nến bên cạnh bị mép vùng cắt ngang thì đọc ra hay không cũng được.
function whole(c, T, some, K, o) {
  if (!some.length || !o.candles) return !some.length && !!o.error;
  const own = o.candles.filter(g => !T.some(t => !some.includes(t) && Math.abs(t.x - g.x) <= o.pitch * .45)), g = grade(c, some, K, { ...o, candles: own }, false); return own.length > 0 && g.hit === 1 && !g.extra;
}

const res = [], old = [], de = [], lost = [], more = [], t0 = Date.now(); let chrome = ''; // more: vùng khoanh và ảnh không phải chart, mỗi thứ chỉ có đạt hay không
async function one(p, c) {
  const readers = ['/web/js/core/reader.js', ...SO ? [OLD] : []];
  if (c.other) { const [o, was = o] = await p.evaluate(a => window.read(...a), [`/khac/${c.file}`, 1, 0, false, readers]); more.push({ kind: 'ảnh không phải chart nến', key: c.key, ok: !!o.error, was: !!was.error }); return; }
  const { url, K, T } = await sheet(p, c), cuts = MOC ? parts(c, T, K) : [];
  const [o, was = o] = await p.evaluate(a => window.read(...a), [url, c.scale ?? 1, c.q ?? 0, CAT ? 'tệp' : FIX || ONE, readers, cuts.map(x => x.box)]);
  cuts.forEach(({ T: some, box }, i) => {
    const now = whole(c, T, some, K, o.parts[i]);
    more.push({ kind: some.length ? 'khoanh sát vài nến' : 'vùng không có nến', key: `${c.key} @${Object.values(box)}`, ok: now, was: was === o ? now : whole(c, T, some, K, was.parts[i]) });
  });
  const g = grade(c, T, K, o), before = SO ? grade(c, T, K, was) : g;
  shots.delete(url);
  if (!MOC && !FIX && !(found(g) && found(before)) && rank(c, T, T)) { lost.push(c.key); return; } // chính những nến thật cũng không tìm lại được đoạn này, như lúc sàn bảo trì giá nằm yên: đề không có lời giải
  res.push(g); old.push(before);
  const pic = () => Buffer.from(o.url.split(',')[1], 'base64'), truth = T.map(t => [t.x, t.o, t.h, t.l, t.c].map(v => +v.toFixed(1)));
  if (ONE) { const f = `${ROOT}/test-results/anh-${g.key}.png`; await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, pic()); console.log(g, f); }
  if (FIX) {
    const f = `${ROOT}/tests/fixtures/${c.seed === 1 ? c.id : g.key}`;
    await writeFile(`${f}.png`, pic());
    await writeFile(`${f}.json`, JSON.stringify({ tag: c.tag, block: c.f, index: c.i, truth }));
  }
  if (CAT) { const file = `${c.key}.${c.q ? 'jpg' : 'webp'}`; await writeFile(`${KHO}/${file}`, pic()); de.push({ key: c.key, file, tag: c.tag, f: c.f, i: c.i, K, truth }); }
}
const tabs = Math.min(6, Math.max(4, availableParallelism()));
// Vẽ ở độ nét nào thì mở hẳn một trình duyệt ở độ nét ấy. Chỉ đặt deviceScaleFactor cho trang thì thư viện chart vẫn tưởng màn hình có độ nét 1, vẽ xong bị phóng to: ảnh nhoè, không giống ảnh chụp màn hình thật.
for (const [dpr, list] of Map.groupBy(MOC ? jobs : jobs.map(j => (LA ? odd : IT ? few : VE ? drawn : common)(blocks, ...j)), c => c.dpr ?? 1)) {
  const br = await chromium.launch({ args: [`--force-device-scale-factor=${dpr}`] }); chrome = br.version(); let at = 0;
  await Promise.all(Array.from({ length: Math.min(tabs, list.length) }, async () => {
    const p = await (await br.newContext({ deviceScaleFactor: dpr, viewport: { width: 1700, height: 900 } })).newPage(); p.on('pageerror', e => console.log('lỗi trong trang:', e.message));
    await p.goto(`http://127.0.0.1:${srv.address().port}/page.html`); await p.waitForFunction('window.ready');
    await p.mouse.move(1699, 899); // chuột ảo vốn đứng ở góc trên bên trái, nên ảnh nào của Lightweight Charts cũng có đường ngắm nằm trên nến đầu
    while (at < list.length) await one(p, list[at++]);
  }));
  await br.close();
}
srv.close(); if (lost.length) console.log(`bỏ ${lost.length} ảnh vì đề không có lời giải: ${lost.join(' ')}`);

const got = tally(res);
const place = r => r.err ? 'không đọc được' : `${Math.round(r.hit * 100)}% nến đúng, hạng ${r.rank < 0 ? 'ngoài 5' : r.rank + 1}`;
if (CAT) { const kept = JSON.parse(await readFile(`${KHO}/de.json`, 'utf8')).filter(d => !de.some(q => kind(q) === kind(d))); await writeFile(`${KHO}/de.json`, `[\n${[...kept, ...de].sort(byKey).map(d => JSON.stringify(d)).join(',\n')}\n]\n`); }
if (shard && MOC && !ONE) {
  const payload = { shard: `${shard.index}/${shard.total}`, chrome, ms: Date.now() - t0, res, more };
  if (outJsonArg) {
    await mkdir(path.dirname(path.resolve(outJsonArg)), { recursive: true });
    await writeFile(outJsonArg, JSON.stringify(payload));
  }
  console.log(`lát ${shard.index}/${shard.total} đạt: ${res.length} ảnh, ${more.length} vùng (${((Date.now() - t0) / 1000).toFixed(0)} giây)`);
} else if (SO) {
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
  for (const [name, a] of Map.groupBy(more, r => r.kind)) { const list = f => a.filter(f).map(r => r.key).sort().join('  ') || '—'; console.log(`${name}: đạt ${a.filter(r => r.was).length} -> ${a.filter(r => r.ok).length} trong ${a.length}. Hỏng đi: ${list(r => r.was && !r.ok)}. Đạt thêm: ${list(r => !r.was && r.ok)}`); }
} else if (MOC && !ONE) {
  await reportMoc(res, more, chrome, Date.now() - t0);
} else if (!ONE && !FIX) {
  console.log(`${Object.entries(got).map(e => e.join(': ')).join(', ')}; ${((Date.now() - t0) / 1000).toFixed(0)} giây. Những ảnh chưa đúng:`);
  for (const r of res.sort(byKey)) if (!good(r) || !found(r)) console.log(`  ${r.key}: ${place(r)}  (${r.tag})${r.err ? '' : ` đọc ${r.got} nến, lệch ${r.px.toFixed(1)} px, sai: ${r.bad.join(' ')}`}`);
}

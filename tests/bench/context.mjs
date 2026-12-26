// Trong 20 đoạn "giống nhất" của một mẫu trực tiếp, bao nhiêu tín hiệu bối cảnh khớp với mẫu, và hình xấu đi bao nhiêu so với khi chỉ so hình?
//     node tests/bench/context.mjs [số mẫu mỗi cỡ] [các cỡ]      mặc định 60 mẫu, cỡ 1,5,20,60, 20 giây
//     MUC=0.3 node tests/bench/context.mjs                       thử mức trừ khác khi lệch hết mọi tín hiệu
//     CA=1 KHUNG=5m node tests/bench/context.mjs 24 1,5          tìm cả trong khung 1 phút và 3 phút, đủ 42 triệu nến: con số trong README
//     KHUNG=5m node tests/bench/context.mjs                      mẫu chỉ lấy ở khung này, mặc định 5m,15m,1h
// Mẫu là đoạn bất kỳ từ năm 2023, chỉ tìm trong những đoạn kết thúc trước nó, y như trang tìm theo nến đang chạy.
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { cut, dice, load, pick, stands } from './kho.mjs';
import { LEAD, NAMES, differ, read } from '../../web/js/core/context.js';
import { slot, timeOf } from '../../web/js/core/frame.js';
import { make } from '../../web/js/core/kernel.js';
import { Best, scan } from '../../web/js/core/match.js';
import { CTX_LEN, contextMeta, prepare, score } from '../../web/js/core/score.js';

const EACH = +(process.argv[2] ?? 60), SIZES = (process.argv[3] ?? '1,5,20,60').split(',').map(Number), { MUC, CA, KHUNG = '5m,15m,1h' } = process.env, THREADS = CA ? 3 : 4;
const avg = a => a.reduce((s, v) => s + v, 0) / a.length, vi = (v, k = 0) => v.toFixed(k).replace('.', ',');

if (isMainThread) {
  const t0 = Date.now(), rows = [], all = await load(CA ? [] : ['1m', '3m']);
  await Promise.all(Array.from({ length: THREADS }, (_, k) => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { all, k }, argv: process.argv.slice(2) }).on('message', m => rows.push(m)).on('error', no).on('exit', ok))));
  console.log(`${vi(all.reduce((s, x) => s + x.n, 0) / 1e6, 1)} triệu nến, ${EACH} mẫu mỗi cỡ, ${vi((Date.now() - t0) / 1000)} giây${MUC ? `, mức trừ ${MUC}` : ''}`);
  console.log(`số nến | cách so      | tín hiệu khớp | điểm hình | một luồng   | ${NAMES.map(k => k.padStart(8)).join('')}`);
  for (const n of SIZES) for (const [way, what] of [['bare', 'chỉ hình'], ['full', 'cả tín hiệu']]) {
    const a = rows.filter(r => r.n === n).map(r => r[way]), hits = a.flatMap(r => r.hits), rate = k => { const b = hits.filter(h => h.known.includes(k)); return `${vi(100 * avg(b.map(h => +!h.miss.includes(k))))}%`; };
    console.log(`${String(n).padStart(6)} | ${what.padEnd(12)} | ${`${vi(100 * avg(hits.map(h => 1 - h.miss.length / h.known.length)))}%`.padStart(13)} | ${vi(100 * avg(hits.map(h => h.shape)), 1).padStart(9)} | ${`${vi(avg(a.map(r => r.ms)))} ms`.padEnd(11)} | ${NAMES.map(k => rate(k).padStart(8)).join('')}`);
  }
} else {
  const { all, k } = workerData, wasm = await make(), stand = stands(all), todo = [];
  for (const n of SIZES) for (let id = k; id < EACH; id += THREADS) {
    const r = dice(id * 7919 + n * 104729 + 13), s = pick(r, all.filter(x => KHUNG.split(',').includes(x.tf))), from = Math.max(LEAD, slot(s, Date.UTC(2023, 0, 1))), i = from + Math.floor(r() * (s.n - n - from)), px = cut(s, i, i + n);
    try {
      const meta = contextMeta(px, cut(s, i - CTX_LEN, i), true), full = prepare(px, meta, read(s.px, i + n - 1, stand.get(s))); if (MUC) full.blame = +MUC;
      todo.push({ n, t: timeOf(s, i), aim: full.aim, ways: { bare: { q: prepare(px, meta) }, full: { q: full } } });
    } catch { /* mẫu phẳng */ }
  }
  for (const { ways, n } of todo) for (const w of Object.values(ways)) Object.assign(w, { best: new Best(n, 20), ms: 0 });
  for (const s of all) {
    const held = { ...wasm.hold(s), where: stand.get(s) };
    for (const { n, t, ways } of todo) for (const w of Object.values(ways)) {
      const t0 = performance.now(); w.best.add(scan(w.q, held, Math.min(s.n, slot(s, t) - n + 1), 40, w.best.floor).map(h => ({ store: s.asset, tf: s.tf, s, ...h }))); w.ms += performance.now() - t0;
    }
  }
  for (const { n, aim, ways } of todo) parentPort.postMessage({ n, ...Object.fromEntries(Object.entries(ways).map(([way, { best, ms }]) => [way, { ms, hits: best.list().map(h => ({ shape: score(ways.bare.q, h.s.px, h.i), known: aim.map(x => x.name), miss: differ(aim, h.s.px, h.i + n - 1, stand.get(h.s)) })) }])) });
}

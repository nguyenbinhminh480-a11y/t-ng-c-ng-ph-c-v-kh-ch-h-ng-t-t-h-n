// Đi theo số đông của 20 đoạn giống nhất thì đoán đúng hướng giá bao nhiêu phần trăm?
//     node tests/bench/forecast.mjs [số lượt, mặc định 1500]    khoảng 1 phút
//     PEEK=1 node tests/bench/forecast.mjs 60                   tự kiểm: cho nhìn trước tương lai thì "đoạn giống nhất" phải đúng 100%
// Mỗi lượt: lấy một mẫu bất kỳ kết thúc ở thời điểm T, tìm như trang web vẫn tìm, nhưng chỉ trong những đoạn mà cả phần
// "sau đó" cũng đã xong trước T. Rồi so hướng đi của số đông với hướng giá thật sau T.
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { decode } from '../../web/js/core/codec.js';
import { make } from '../../web/js/core/kernel.js';
import { prepare, scan, Best } from '../../web/js/core/match.js';
import { Store } from '../../web/js/service/store.js';

const DATA = new URL('../../web/data/', import.meta.url), man = JSON.parse(await readFile(new URL('manifest.json', DATA))), ROUNDS = +(process.argv[2] ?? 1500);
const stores = Object.fromEntries(Object.keys(man.assets).map(a => [a, new Store(DATA, man, a)]));

if (isMainThread) {
  const share = a => { const s = new a.constructor(new SharedArrayBuffer(a.byteLength)); s.set(a); return s; };
  const parts = await Promise.all(Object.values(stores).flatMap(s => Object.keys(s.tf).filter(tf => tf !== '1m' && tf !== '3m').flatMap(tf => s.tf[tf].blocks.map(async (f, b) => {
    const { n, px, idle } = decode(await readFile(new URL(f.file, DATA)), f.hash);
    return { asset: s.asset, tf, first: b * man.block, last: b === s.tf[tf].blocks.length - 1, n, px: share(px), idle: share(idle) };
  }))));
  parts.sort((a, b) => a.n - b.n); // dãy ngắn trước để sớm có ngưỡng điểm
  const threads = os.availableParallelism(), rounds = [];
  await Promise.all(Array.from({ length: threads }, (_, k) => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { parts, k, threads }, argv: [ROUNDS] });
    w.on('message', m => { rounds.push(m); if (process.stderr.isTTY) process.stderr.write(`\r${rounds.length}/${ROUNDS}`); }); w.on('error', no); w.on('exit', ok);
  })));
  const moved = rounds.filter(r => r.real), ci = list => { // khoảng tin cậy 95% theo Wilson
    const n = list.length, p = list.filter(Boolean).length / n, z = 1.96, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d, f = v => (100 * v).toFixed(1).replace('.', ',');
    return n ? `${f(p)}%  (khoảng tin cậy 95%: ${f(m - h)} đến ${f(m + h)}%, ${n} lượt)` : 'không có lượt nào';
  };
  const vote = r => r.after.filter(v => v > 0).length - r.after.filter(v => v < 0).length, say = (what, list, guess) => console.log(what.padEnd(40), ci(list.map(r => Math.sign(guess(r)) === Math.sign(r.real))));
  console.log(`${moved.length} thời điểm bất kỳ từ ${new Date(Math.min(...moved.map(r => r.at))).getUTCFullYear()} đến ${new Date(Math.max(...moved.map(r => r.at))).getUTCFullYear()}, giá sau bằng số nến của mẫu:`);
  say('theo số đông của 20 đoạn', moved.filter(vote), vote);
  say('  khi từ 14/20 đoạn trở lên cùng hướng', moved.filter(r => Math.abs(vote(r)) >= 8), vote);
  say('theo đoạn giống nhất', moved.filter(r => r.after[0]), r => r.after[0]);
  say('luôn đoán tăng', moved, () => 1);
} else {
  const { parts, k, threads } = workerData, MIN = { '5m': 5, '15m': 15, '1h': 60, '4h': 240 }, wasm = await make(), todo = [];
  const at = (asset, tf, i) => { const p = parts.find(p => p.asset === asset && p.tf === tf && i >= p.first && (p.last || i < p.first + man.block)); return [0, 1, 2, 3].map(j => p.px[4 * (i - p.first) + j]); };
  for (let id = k; id < ROUNDS; id += threads) {
    let s = id * 7919 + 13; // mỗi lượt một hạt giống riêng, nên đổi số luồng vẫn ra cùng kết quả
    const r = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(r() * a.length)];
    const store = stores[pick(Object.keys(stores))], tf = pick(Object.keys(MIN)), n = pick([20, 40, 60]), from = Date.UTC(2021, 0, 1), end = store.slot(tf, from + r() * (man.built - 100 * MIN[tf] * 60000 - from));
    const rows = Array.from({ length: 2 * n }, (_, j) => at(store.asset, tf, end - n + j)), T = store.timeOf(tf, end);
    try { todo.push({ n, T, q: prepare(rows.slice(0, n).flat()), best: new Best(n), real: Math.sign(rows[2 * n - 1][3] - rows[n - 1][3]) }); } catch { /* mẫu phẳng */ }
  }
  for (const p of parts) { // mỗi khối chỉ chép vào nhân một lần, rồi quét cho mọi lượt
    const home = stores[p.asset], held = wasm.hold(p);
    for (const { n, T, q, best } of todo) {
      const stop = (process.env.PEEK ? home.count(p.tf) : home.slot(p.tf, T)) - 2 * n + 1, starts = Math.min(p.last ? Infinity : man.block, stop - p.first), edges = [];
      if (starts > 0) best.add([...scan(q, held, starts, 40, best.floor, edges), ...edges].map(h => ({ store: home, tf: p.tf, i: p.first + h.i, score: h.score })));
    }
  }
  for (const { n, T, best, real } of todo) {
    const move = (a, t, i) => Math.sign(at(a, t, i + 2 * n - 1)[3] - at(a, t, i + n - 1)[3]);
    parentPort.postMessage({ at: T, real, after: best.list().map(h => move(h.store.asset, h.tf, h.i)) });
  }
}

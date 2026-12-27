// Trong 20 đoạn "giống nhất", bao nhiêu nến có dáng nói ngược với nến cùng vị trí của mẫu (nhấn chìm với nằm trong, doji với nến lớn...)?
//     node tests/bench/shape.mjs [số mẫu mỗi cỡ] [các cỡ, cách nhau dấu phẩy]      mặc định 100 mẫu, cỡ 10,20,40,100, khoảng 40 giây
//     TRU=0 node tests/bench/shape.mjs                                            thử mức trừ khác cho mỗi nến sai dáng (0: không xét dáng)
// Mẫu là đoạn cắt bất kỳ từ kho; tìm trong mọi đồng, mọi khung từ 5 phút, bỏ những đoạn trùng chính nó.
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { decode } from '../../web/js/core/codec.js';
import { make } from '../../web/js/core/kernel.js';
import { Best, scan, LEFT, RIGHT } from '../../web/js/core/match.js';
import { prepare } from '../../web/js/core/score.js';
import { TINY, BIG, ENGULF, INSIDE, looks, against } from '../../web/js/core/shape.js';

const DATA = path.resolve(import.meta.dirname, '../../web/data'), EACH = +(process.argv[2] ?? 100), SIZES = (process.argv[3] ?? '10,20,40,100').split(',').map(Number), TFS = ['5m', '15m', '1h', '4h', '1d'];
const share = a => { const s = new a.constructor(new SharedArrayBuffer(a.byteLength)); s.set(a); return s; };

if (isMainThread) {
  const man = JSON.parse(await readFile(`${DATA}/manifest.json`)), t0 = Date.now(), all = [];
  const parts = (await Promise.all(Object.entries(man.assets).flatMap(([asset, { tf }]) => Object.keys(tf).filter(k => k !== '1m' && k !== '3m').flatMap(k => tf[k].blocks.map(async (f, b, list) => {
    const { n, px, idle } = decode(await readFile(`${DATA}/${f.file}`), f.hash), last = b === list.length - 1;
    return { asset, tf: k, first: b * man.block, starts: last ? n : man.block, last, n, px: share(px), idle: share(idle) };
  }))))).sort((a, b) => a.n - b.n);
  const count = Object.fromEntries(parts.filter(p => p.last).map(p => [`${p.asset}/${p.tf}`, p.first + p.n])), T = os.availableParallelism();
  await Promise.all(Array.from({ length: T }, (_, k) => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { parts, count, k, T, block: man.block }, argv: process.argv.slice(2) }).on('message', m => all.push(m)).on('error', no).on('exit', ok))));
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0), pc = (a, b) => (b ? `${(100 * a / b).toFixed(1).replace('.', ',')}%` : '–').padStart(8);
  console.log(`${all.length} mẫu, ${((Date.now() - t0) / 1000).toFixed(0)} giây${process.env.TRU ? `, mức trừ ${process.env.TRU}` : ''}\nsố nến | đoạn không có nến nào sai dáng | nến sai dáng | nhấn chìm thành nằm trong | doji thành nến lớn | khớp đường giá hạng 1–20`);
  for (const n of SIZES) {
    const a = all.filter(x => x.n === n), g = k => sum(a, x => x[k]);
    console.log(`${String(n).padStart(6)} | ${pc(g('clean'), g('size')).padEnd(30)} | ${pc(g('bad'), g('size') * n).padEnd(12)} | ${pc(g('swallowed'), g('engulf')).padEnd(25)} | ${pc(g('blown'), g('doji')).padEnd(18)} | ${(g('path') / a.length).toFixed(3).replace('.', ',')}`);
  }
} else {
  const { parts, count, k, T, block } = workerData, wasm = await make(), { TRU } = process.env;
  const cut = (asset, tf, i, n) => { const p = parts.findLast(x => x.asset === asset && x.tf === tf && x.first <= i && i + n <= x.first + x.n); return Array.from(p.px.subarray(4 * (i - p.first), 4 * (i - p.first + n))); };
  const jobs = SIZES.flatMap(n => Array.from({ length: EACH }, (_, id) => [n, id])).filter((_, j) => j % T === k), todo = [];
  for (const [n, id] of jobs) {
    let s = id * 7919 + n * 104729 + 13;
    const r = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, pick = a => a[Math.floor(r() * a.length)];
    const asset = pick(['BTC', 'ETH', 'BNB', 'SOL', 'LINK']), tf = pick(TFS), i = Math.floor(r() * (count[`${asset}/${tf}`] - n)), px = cut(asset, tf, i, n);
    try { todo.push({ n, asset, tf, i, px, q: Object.assign(prepare(px), TRU === undefined ? {} : { fine: +TRU }), best: new Best(n, 21) }); } catch { /* mẫu phẳng */ }
  }
  for (const p of parts) {
    const held = wasm.hold(p);
    for (const { q, best } of todo) { const edges = [], hits = scan(q, held, p.last ? p.n : block, 42, best.floor, edges, 0, (p.first && LEFT) | (p.last ? 0 : RIGHT)); best.add([...hits, ...edges].map(h => ({ store: p.asset, tf: p.tf, i: p.first + h.i, score: h.score }))); }
  }
  for (const { n, asset, tf, i, px, q, best } of todo) {
    const want = looks(px, 0, n), row = { n, size: 0, clean: 0, bad: 0, engulf: 0, swallowed: 0, doji: 0, blown: 0, path: 0 };
    for (const h of best.list().filter(x => !(x.store === asset && x.tf === tf && Math.abs(x.i - i) < n)).slice(0, 20)) {
      const y = cut(h.store, h.tf, h.i, n), got = looks(y, 0, n), wrong = want.reduce((t, f, j) => t + against(f, got[j]), 0), mean = y.reduce((t, v) => t + v, 0) / y.length;
      let dot = 0, all = 0;
      y.forEach((v, j) => { dot += q.path[j] * (v - mean); all += (v - mean) ** 2; });
      row.size++; row.bad += wrong; row.clean += !wrong; row.path += dot / Math.sqrt(all);
      want.forEach((f, j) => { if (f & ENGULF) { row.engulf++; row.swallowed += !!(got[j] & INSIDE); } if (f & TINY) { row.doji++; row.blown += !!(got[j] & BIG); } });
    }
    parentPort.postMessage({ ...row, path: row.path / row.size });
  }
}

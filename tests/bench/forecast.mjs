// Đi theo số đông của 20 đoạn giống nhất thì đoán đúng hướng giá bao nhiêu phần trăm?
//     node tests/bench/forecast.mjs [số lượt, mặc định 300] [các cỡ mẫu]     (300 lượt 15 giây, 6000 lượt 5 phút, cỡ 1,5,20,40,60)
//     PEEK=1 node tests/bench/forecast.mjs 60                                tự kiểm: cho nhìn trước tương lai thì "đoạn giống nhất" phải đúng 100%
//     HINH=1 node tests/bench/forecast.mjs                                   chỉ so hình như mẫu từ ảnh, không so tín hiệu bối cảnh
// Mỗi lượt: lấy một mẫu bất kỳ kết thúc ở thời điểm T, tìm như trang web vẫn tìm theo nến đang chạy, nhưng chỉ trong những đoạn mà cả phần
// "sau đó" cũng đã xong trước T. Rồi so hướng đi của số đông với hướng giá thật sau T.
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import os from 'node:os';
import { cut, dice, load, pick, stands } from './kho.mjs';
import { LEAD, read } from '../../web/js/core/context.js';
import { slot, timeOf } from '../../web/js/core/frame.js';
import { make } from '../../web/js/core/kernel.js';
import { Best, scan } from '../../web/js/core/match.js';
import { CTX_LEN, contextMeta, prepare } from '../../web/js/core/score.js';

const ROUNDS = +(process.argv[2] ?? 300), SIZES = (process.argv[3] ?? '1,5,20,40,60').split(',').map(Number), { PEEK, HINH } = process.env;

if (isMainThread) {
  const all = await load(['1m', '3m']), threads = Math.max(1, os.availableParallelism()), rounds = [];
  await Promise.all(Array.from({ length: threads }, (_, k) => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { all, k, threads }, argv: process.argv.slice(2) });
    w.on('message', m => { rounds.push(m); if (process.stderr.isTTY) process.stderr.write(`\r${rounds.length}/${ROUNDS}`); }); w.on('error', no); w.on('exit', ok);
  })));
  const moved = rounds.filter(r => r.real), ci = list => { // khoảng tin cậy 95% theo Wilson
    const n = list.length, p = list.filter(Boolean).length / n, z = 1.96, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d, f = v => (100 * v).toFixed(1).replace('.', ',');
    return n ? `${f(p)}%  (khoảng tin cậy 95%: ${f(m - h)} đến ${f(m + h)}%, ${n} lượt)` : 'không có lượt nào';
  };
  const vote = r => r.after.filter(v => v > 0).length - r.after.filter(v => v < 0).length, say = (what, list, guess) => console.log(what.padEnd(40), ci(list.map(r => Math.sign(guess(r)) === Math.sign(r.real))));
  console.log(`${moved.length} thời điểm bất kỳ từ ${new Date(Math.min(...moved.map(r => r.at))).getUTCFullYear()} đến ${new Date(Math.max(...moved.map(r => r.at))).getUTCFullYear()}, giá sau bằng số nến của mẫu, ${HINH ? 'chỉ so hình' : 'so cả tín hiệu bối cảnh'}:`);
  say('theo số đông của 20 đoạn', moved.filter(vote), vote);
  say('  khi từ 14/20 đoạn trở lên cùng hướng', moved.filter(r => Math.abs(vote(r)) >= 8), vote);
  for (const n of SIZES) say(`  mẫu ${n} nến`, moved.filter(r => r.n === n && vote(r)), vote);
  say('theo đoạn giống nhất', moved.filter(r => r.after[0]), r => r.after[0]);
  say('luôn đoán tăng', moved, () => 1);
} else {
  const { all, k, threads } = workerData, wasm = await make(), stand = stands(all), end = Math.min(...all.filter(s => s.tf === '5m').map(s => timeOf(s, s.n))), FROM = Date.UTC(2021, 0, 1);
  const todo = [];
  for (let id = k; id < ROUNDS; id += threads) {
    const r = dice(id * 7919 + 13), s = pick(r, all.filter(x => ['5m', '15m', '1h', '4h'].includes(x.tf))), n = pick(r, SIZES), i = slot(s, FROM + r() * (end - 100 * s.step - FROM)) - n, px = cut(s, i, i + n), move = (a, j) => Math.sign(a.px[4 * (j + 2 * n - 1) + 3] - a.px[4 * (j + n - 1) + 3]);
    if (i < LEAD) continue;
    try { todo.push({ n, move, T: timeOf(s, i + n), real: move(s, i), best: new Best(n), q: prepare(px, contextMeta(px, cut(s, i - CTX_LEN, i), true), HINH ? null : read(s.px, i + n - 1, stand.get(s))) }); } catch { /* mẫu phẳng */ }
  }
  // Mỗi dãy chỉ chép vào bộ nhớ của WebAssembly một lần, nên đi từng dãy chứ không đi từng lượt.
  for (const s of all) {
    const here = { ...wasm.hold(s), where: stand.get(s) };
    for (const { n, T, q, best } of todo) {
      const starts = PEEK ? s.n - 2 * n + 1 : Math.min(s.n, slot(s, T)) - 2 * n + 1;
      if (starts > 0) best.add(scan(q, here, starts, 40, best.floor).map(h => ({ store: s.asset, tf: s.tf, s, ...h })));
    }
  }
  for (const { n, move, T, real, best } of todo) parentPort.postMessage({ n, at: T, real, after: best.list().map(h => move(h.s, h.i)) });
}

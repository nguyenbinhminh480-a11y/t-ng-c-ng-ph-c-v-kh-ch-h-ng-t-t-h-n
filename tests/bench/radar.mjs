// Bảng "Giống mẫu ngay lúc này" có 20 ô. Mẫu lấy từ một lúc chẳng liên quan thì bao nhiêu phần trăm số bảng vẫn có ô đậm? Đích là khoảng 5%.
//     node tests/bench/radar.mjs [số bảng mỗi cỡ, mặc định 6000] [các cỡ, cách nhau dấu phẩy]      khoảng 15 giây
//     TRU=0 node tests/bench/radar.mjs                                            như thể điểm không trừ nến trái dáng
// Mỗi bảng là một thời điểm bất kỳ trong lịch sử: mỗi ô lấy những nến mới nhất tính tới lúc đó của một đồng ở một khung, hai cách gióng như trang.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { decode } from '../../web/js/core/codec.js';
import { prepare, scan } from '../../web/js/core/match.js';
import { hot } from '../../web/js/core/stats.js';
import { Store } from '../../web/js/service/store.js';

const DATA = new URL('../../web/data/', import.meta.url), man = JSON.parse(await readFile(new URL('manifest.json', DATA)));
const cells = await Promise.all(Object.keys(man.assets).flatMap(a => ['5m', '15m', '1h', '4h'].map(async tf => {
  const store = new Store(DATA, man, a), { blocks, count } = store.tf[tf], px = new Int32Array(4 * count), idle = new Uint8Array(count);
  await Promise.all(blocks.map(async (f, b) => { const x = decode(await readFile(new URL(f.file, DATA)), f.hash); px.set(x.px, 4 * b * man.block); idle.set(x.idle, b * man.block); }));
  return { store, tf, px, idle, count };
})));
const FROM = Math.max(...cells.map(c => c.store.timeOf(c.tf, 400))), TO = Math.min(...cells.map(c => c.store.timeOf(c.tf, c.count - 1))), FAR = 400 * 144e5;
const part = (c, i, n) => ({ n, px: c.px.subarray(4 * i, 4 * (i + n)), idle: c.idle.subarray(i, i + n) });

// Điểm của ô cao nhất trong từng bảng, từ cao xuống thấp, với mẫu n nến.
export function tops(n, rounds, seed = 7) {
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647, out = [];
  while (out.length < rounds) {
    const own = cells[Math.floor(r() * cells.length)], at = Math.floor(r() * (own.count - n)), T = FROM + r() * (TO - FROM);
    if (own.store.timeOf(own.tf, at + n) > T - FAR && own.store.timeOf(own.tf, at) < T) continue; // mẫu không được dính vào những nến của bảng
    let q; try { q = prepare([...part(own, at, n).px]); } catch { continue; } // mẫu phẳng, trang cũng từ chối
    if (process.env.TRU) q.fine = +process.env.TRU || 1e-9;
    out.push(Math.max(...cells.map(c => scan(q, part(c, c.store.indexOf(c.tf, T) - n, n + 1), n + 1, 1, -1)[0]?.score ?? -1)));
  }
  return out.sort((a, b) => b - a);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rounds = +(process.argv[2] ?? 6000), vi = v => `${(100 * v).toFixed(1).replace('.', ',')}%`;
  console.log('số nến | mức ô đậm | bảng có ô đậm do tình cờ | mức ứng với đúng 5%');
  for (const n of (process.argv[3] ?? '5,10,20,40,64,100,200,300').split(',').map(Number)) {
    const all = tops(n, rounds);
    console.log(`${String(n).padStart(6)} | ${vi(hot(n)).padEnd(9)} | ${vi(all.filter(v => v >= hot(n)).length / rounds).padEnd(24)} | ${vi(all[Math.floor(rounds / 20)])}`);
  }
}

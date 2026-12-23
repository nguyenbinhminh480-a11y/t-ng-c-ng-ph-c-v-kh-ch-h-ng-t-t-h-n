import { block as load, join } from './codec.js';
import { prepare, scan, rises } from './match.js';
import { readChart } from './reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
async function scanBlock({ url, unit, hash, n, tail, sample, starts, keep, floor, aheads }) {
  let block = await load({ url, unit, hash, n });
  if (tail) block = join(block, tail);
  const closed = { px: block.px, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  const edges = [], hits = scan(prepare(sample), block, starts ?? block.n, keep, floor, edges);
  return { hits: [...hits, ...edges], rise: aheads.map(k => rises(closed, starts ?? block.n, k)) };
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { self.postMessage({ id: data.id, ok: await run(data) }); }
    catch (e) { self.postMessage({ id: data.id, error: e.message || String(e), code: e.code }); }
  };
}

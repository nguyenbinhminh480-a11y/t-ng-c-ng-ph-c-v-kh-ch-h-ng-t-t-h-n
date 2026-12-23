import { block as load, join } from './codec.js';
import { prepare, scan } from './match.js';
import { readChart } from './reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
async function scanBlock({ url, unit, hash, n, tail, sample, starts, keep, floor }) {
  let block = await load({ url, unit, hash, n });
  if (tail) block = join(block, tail);
  return scan(prepare(sample), block, starts ?? block.n, keep, floor);
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { self.postMessage({ id: data.id, ok: await run(data) }); }
    catch (e) { self.postMessage({ id: data.id, error: e.message || String(e), code: e.code }); }
  };
}

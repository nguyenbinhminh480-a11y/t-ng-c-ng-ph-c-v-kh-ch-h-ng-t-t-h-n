import { decode } from './codec.js';
import { prepare, scan } from './match.js';
import { readChart } from './reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
async function scanBlock({ url, tail, sample, starts, keep, floor }) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được dữ liệu nến (${res.status})`);
  let block = await decode(await res.arrayBuffer());
  if (tail) {
    const px = new Float32Array(block.px.length + tail.px.length);
    px.set(block.px); px.set(tail.px, block.px.length);
    const idle = new Uint8Array(block.n + tail.idle.length);
    idle.set(block.idle); idle.set(tail.idle, block.n);
    block = { n: idle.length, px, idle };
  }
  return scan(prepare(sample), block, starts ?? block.n, keep, floor);
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { self.postMessage({ id: data.id, ok: await run(data) }); }
    catch (e) { self.postMessage({ id: data.id, error: e.message || String(e) }); }
  };
}

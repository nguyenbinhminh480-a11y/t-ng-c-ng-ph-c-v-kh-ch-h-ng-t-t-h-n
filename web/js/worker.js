import { decode } from './codec.js';
import { prepare, scan } from './match.js';

// Mỗi việc: quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
self.onmessage = async ({ data: { id, url, tail, sample, starts, keep, floor } }) => {
  try {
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
    self.postMessage({ id, hits: scan(prepare(sample), block, starts ?? block.n, keep, floor) });
  } catch (e) {
    self.postMessage({ id, error: e.message || String(e) });
  }
};

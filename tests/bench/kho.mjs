// Dùng chung cho các phép đo trên nến thật: cả kho nằm sẵn trong bộ nhớ mà luồng nào cũng đọc được, mỗi đồng mỗi khung một dãy liền.
import { readFile } from 'node:fs/promises';
import { decode } from '../../web/js/core/codec.js';
import { place } from '../../web/js/core/context.js';

const DATA = new URL('../../web/data/', import.meta.url);
// skip: những khung không cần. -> [{ asset, tf, start, step, n, px, idle }], dãy ngắn trước để sớm có ngưỡng điểm
export async function load(skip = []) {
  const { assets, block } = JSON.parse(await readFile(new URL('manifest.json', DATA))), all = [];
  for (const [asset, { tf: list }] of Object.entries(assets)) for (const [tf, { start, step, count: n, blocks }] of Object.entries(list)) if (!skip.includes(tf)) {
    const px = new Int32Array(new SharedArrayBuffer(16 * n)), idle = new Uint8Array(new SharedArrayBuffer(n));
    await Promise.all(blocks.map(async (b, k) => { const part = decode(await readFile(new URL(b.file, DATA)), b.hash), m = Math.min(part.n, block); px.set(part.px.subarray(0, 4 * m), 4 * k * block); idle.set(part.idle.subarray(0, m), k * block); }));
    all.push({ asset, tf, start, step, n, px, idle });
  }
  return all.sort((a, b) => a.n - b.n);
}
// Chỗ đứng của từng dãy, để đọc tín hiệu bối cảnh của mọi đoạn trong đó.
export const stands = all => new Map(all.map(s => { const { start, px } = all.find(x => x.asset === s.asset && x.tf === '8h'); return [s, place({ ...s, eight: { start, px } })]; }));
export const cut = ({ px }, from, to) => Array.from(px.subarray(4 * Math.max(0, from), 4 * to));
// Mỗi lượt một hạt giống riêng, nên đổi số luồng vẫn ra cùng kết quả.
export const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const pick = (r, a) => a[Math.floor(r() * a.length)];

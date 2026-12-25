import { block as load, join } from './codec.js';
import { fold, weave } from './frame.js';
import { prepare, scan, rises } from './match.js';
import { readChart } from './reader.js';

// Quét một khối của một khung. Khối tự chứa phần chồng nên không cần khối bên cạnh.
// Khối có tệp thì tải, rồi gộp luôn thành các khung lớn trong into. Khối của khung gộp thì ghép từ parts, những phần đã gộp như thế.
async function scanBlock({ raw, url, hash, first, n, parts, seam, grid, into = [], tail, sample, meta, begin = 0, scanStarts, starts, keep, floor, aheads }) {
  let block = raw ?? (parts ? weave(parts, first, n, seam) : await load({ url, hash, n }));
  const stored = Boolean(block.stored);
  const folds = {};
  for (const c of into) folds[c.tf] = c.of in folds ? fold(folds[c.of], into.find(x => x.tf === c.of), c) : fold({ first, ...block }, grid, c);
  if (tail) block = join(block, tail);
  const closed = { px: block.px, n: block.n - (tail?.form ? 1 : 0) }; // nến đang chạy chưa tính là diễn biến sau
  const edges = [], hits = scan(prepare(sample, meta), block, scanStarts ?? starts ?? block.n, keep, floor, edges, begin);
  return { folds, hits: [...hits, ...edges], rise: aheads.map(k => rises(closed, starts ?? block.n, k)), stored };
}

export const run = ({ op, args }) => op === 'read' ? readChart(...args) : scanBlock(args[0]);

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { const ok = await run(data); self.postMessage({ id: data.id, ok }, Object.values(ok.folds ?? {}).flatMap(p => [p.px.buffer, p.idle.buffer])); }
    catch (e) { self.postMessage({ id: data.id, error: e.message || String(e), code: e.code }); }
  };
}

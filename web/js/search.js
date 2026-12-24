import { Best } from './match.js';
import { late } from './net.js';

// Tìm trong các dãy nến đã chọn: list = [{ store, tf }]. onProgress(đã quét, tổng số nến).
// Khung lớn nào gộp được từ một khung nhỏ hơn cũng đang tìm thì không tải: khung nhỏ quét tới đâu, khung lớn được gộp tới đó.
// before: chỉ lấy những đoạn kết thúc trước mốc thời gian này (ms).
// aheads: những số nến "sau đó" cần có mốc để so.
// -> { hits: [{ store, tf, i, score }], stale: số dãy không lấy được nến mới, total,
//      rise(store, tf, ahead): [số lần tăng, số lần giảm] sau ahead nến, tính trên mọi đoạn đã quét của dãy đó }
export async function search(...args) {
  const [list, pool, , , signal] = args, { store } = list[0], { built } = store;
  const stopped = new Promise((_, no) => signal?.addEventListener('abort', () => { pool.stop(); no(signal.reason); }));
  stopped.catch(() => {});
  try { return await once(stopped, ...args); } catch (e) {
    if (e.code !== 'stale') throw e;
    pool.stop();
    if (!await Promise.race([stopped, store.renew(built)])) throw e;
  }
  return once(stopped, ...args); // kho vừa có bản mới trong lúc tìm: làm lại từ đầu với danh mục mới
}
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [] } = {}) {
  const n = sample.length / 4, best = new Best(n, keep);
  let stale = 0;
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => late(store.refresh(tf), 9000).catch(() => { stale++; })))]);
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf, list.filter(x => x.store === store).map(x => x.tf));
    if (before == null) return all;
    const stop = store.slot(tf, before) - n + 1; // vị trí bắt đầu phải nhỏ hơn mốc này
    return all.map(j => ({ ...j, starts: Math.max(0, Math.min(j.starts ?? Infinity, stop - j.first)) }));
  });
  const base = jobs.filter(j => j.url), total = jobs.reduce((s, j) => s + weight(j), 0);
  for (const d of jobs) if (!d.url) { // khung gộp: phần thứ k của nó nằm ở khối under[k] của khung nhỏ
    d.parts = []; d.wait = d.under.length;
    d.under.forEach((b, k) => { const j = base.find(j => j.store === d.store && j.tf === d.root && j.first === b * d.store.block); (j.next ??= []).push([d, k]); });
  }
  const table = new Map(), key = (store, tf) => `${store.asset}/${tf}`;
  let done = 0;
  onProgress(0, total);
  const run = async j => {
    const { store: _, wait, next = [], under, root, tf, ...task } = j; // những gì worker không cần thì không gửi
    const found = await pool.run('scan', () => [{ ...task, sample, keep: 2 * keep, floor: best.floor, aheads }], !j.url); // khung gộp đi trước, để nến của nó sớm rời bộ nhớ
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => [0, 0]);
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => [a + found.rise[k][0], b + found.rise[k][1]]));
    best.add(found.hits.map(h => ({ store: j.store, tf: j.tf, i: j.first + h.i, score: h.score })));
    if (j.url) j.store.mark(j.url);
    if (!signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    // Trao các phần vừa gộp. Việc nào đã đủ phần thì chạy ngay.
    await Promise.all(next.filter(([d, k]) => { d.parts[k] = found.folds[d.tf]; return !--d.wait; }).map(([d]) => run(d)));
  };
  await Promise.race([stopped, Promise.all(base.map(run))]);
  // Khi mẫu dài hơn phần chồng sẵn giữa hai khối (overlap + 1), quét bổ sung đúng các đoạn vắt qua ranh giới khối để không sót hạng nào.
  const scanSlice = async (store, tf, from, starts) => {
    const seg = await store.range(tf, from, starts + n - 1, signal);
    if (seg.n < n || signal?.aborted) return;
    const found = await pool.run('scan', () => [{ raw: { px: seg.px, idle: seg.idle, n: seg.n }, sample, starts: Math.min(starts, seg.n - n + 1), keep: 2 * keep, floor: best.floor, aheads: [] }], true);
    best.add(found.hits.map(h => ({ store, tf, i: seg.i + h.i, score: h.score })));
  };
  const extra = [];
  for (const { store, tf } of list) {
    if (n <= store.overlap + 1) continue;
    const totalCount = store.size(tf), limit = before == null ? totalCount - n + 1 : Math.min(totalCount - n + 1, store.slot(tf, before) - n + 1);
    if (limit <= 0) continue;
    if (n > store.block + store.overlap) {
      const chunk = Math.max(store.block, n);
      for (let pos = 0; pos < limit; pos += chunk) extra.push(() => scanSlice(store, tf, pos, Math.min(chunk, limit - pos)));
    } else {
      const blocks = store.tf[tf].blocks.length;
      for (let b = 0; b < blocks - 1; b++) {
        const gapStart = (b + 1) * store.block + store.overlap - n + 1, gapEnd = Math.min((b + 1) * store.block, limit);
        if (gapEnd > gapStart) extra.push(() => scanSlice(store, tf, gapStart, gapEnd - gapStart));
      }
    }
  }
  if (extra.length) await Promise.race([stopped, Promise.all(extra.map(fn => fn()))]);
  return { hits: best.list(), stale, total, rise: (store, tf, ahead) => table.get(key(store, tf))?.[aheads.indexOf(ahead)] };
}
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

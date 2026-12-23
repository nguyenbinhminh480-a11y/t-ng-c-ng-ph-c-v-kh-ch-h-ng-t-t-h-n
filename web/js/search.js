import { merge } from './match.js';

const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('hết giờ')), ms))]);

// Tìm trong các dãy nến đã chọn: list = [{ store, tf }]. onProgress(đã quét, tổng số nến).
// before: chỉ lấy những đoạn kết thúc trước mốc thời gian này (ms).
// aheads: những số nến "sau đó" cần có mốc để so.
// -> { hits: [{ store, tf, i, score }], stale: số dãy không lấy được nến mới, total,
//      rise(store, tf, ahead): [số lần tăng, số lần giảm] sau ahead nến, tính trên mọi đoạn đã quét của dãy đó }
export async function search(...args) {
  const [list, pool] = args, { store } = list[0], { built } = store;
  try { return await once(...args); } catch (e) {
    if (e.code !== 'stale') throw e;
    pool.stop();
    if (!await store.renew(built)) throw e;
  }
  return once(...args); // kho vừa có bản mới trong lúc tìm: làm lại từ đầu với danh mục mới
}
async function once(list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [] } = {}) {
  const n = sample.length / 4;
  let stale = 0;
  const stopped = new Promise((_, no) => signal?.addEventListener('abort', () => { pool.stop(); no(signal.reason); }));
  stopped.catch(() => {});
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => late(store.refresh(tf), 9000).catch(() => { stale++; })))]);
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf);
    if (before == null) return all;
    const stop = store.slot(tf, before) - n + 1; // vị trí bắt đầu phải nhỏ hơn mốc này
    return all.map(j => ({ ...j, starts: Math.max(0, Math.min(j.starts ?? Infinity, stop - j.first)) }));
  });
  const total = jobs.reduce((s, j) => s + weight(j), 0);
  const table = new Map(), key = (store, tf) => `${store.asset}/${tf}`;
  let hits = [], floor = 0, done = 0;
  onProgress(0, total);
  await Promise.race([stopped, Promise.all(jobs.map(async j => {
    const found = await pool.run('scan', () => [{ url: j.url, unit: j.unit, hash: j.hash, n: j.n, tail: j.tail, starts: j.starts, sample, keep: 40, floor, aheads }]);
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => [0, 0]);
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => [a + found.rise[k][0], b + found.rise[k][1]]));
    hits = merge([...hits, ...found.hits.map(h => ({ store: j.store, tf: j.tf, i: j.first + h.i, score: h.score }))], n, 60);
    if (hits.length >= 40) floor = hits[39].score;
    j.store.saved?.add(j.url);
    if (!signal?.aborted) onProgress(done += weight(j), total);
  }))]);
  return { hits: hits.slice(0, keep), stale, total, rise: (store, tf, ahead) => table.get(key(store, tf))?.[aheads.indexOf(ahead)] };
}
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

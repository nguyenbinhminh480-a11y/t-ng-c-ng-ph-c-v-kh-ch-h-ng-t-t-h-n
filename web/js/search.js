import { merge } from './match.js';

const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('hết giờ')), ms))]);

// Tìm trong các khung đã chọn. onProgress(đã quét, tổng số nến). -> { hits, stale: khung không lấy được nến mới }
export async function search(store, pool, tfs, sample, onProgress, signal, keep = 20) {
  const n = sample.length / 4, stale = [];
  const stopped = new Promise((_, no) => signal?.addEventListener('abort', () => { pool.stop(); no(signal.reason); }));
  stopped.catch(() => {});
  await Promise.race([stopped, Promise.all(tfs.map(tf => late(store.refresh(tf), 9000).catch(() => stale.push(tf))))]);
  const jobs = tfs.flatMap(tf => store.jobs(tf));
  const total = jobs.reduce((s, j) => s + weight(store, j), 0);
  let hits = [], floor = 0, done = 0;
  onProgress(0, total);
  await Promise.race([stopped, Promise.all(jobs.map(async j => {
    const found = await pool.run('scan', () => [{ url: j.url, tail: j.tail, starts: j.starts, sample, keep: 40, floor }]);
    hits = merge([...hits, ...found.map(h => ({ tf: j.tf, i: j.first + h.i, score: h.score }))], n, 60);
    if (hits.length >= 40) floor = hits[39].score;
    if (!signal?.aborted) onProgress(done += weight(store, j), total);
  }))]);
  return { hits: hits.slice(0, keep), stale, total };
}
const weight = (store, j) => Math.min(store.block, store.count(j.tf) - j.first);

import { Best, CTX_LEN, prepare } from './match.js';
import { late } from './net.js';

// Tìm trong các dãy nến đã chọn: list = [{ store, tf }]. onProgress(đã quét, tổng số nến).
// Khung lớn nào gộp được từ một khung nhỏ hơn cũng đang tìm thì không tải: khung nhỏ quét tới đâu, khung lớn được gộp tới đó.
// before: chỉ lấy những đoạn kết thúc trước mốc thời gian này (ms).
// aheads: những số nến "sau đó" cần có mốc để so.
// -> { hits: [{ store, tf, i, score }], stale: số dãy không lấy được nến mới, total,
//      rise(store, tf, ahead): [số lần tăng, số lần giảm] sau ahead nến, tính trên mọi đoạn đã quét của dãy đó }
export async function search(...args) {
  const [list, pool, , , signal] = args;
  if (signal?.aborted) throw signal.reason;
  if (!list?.length) return { hits: [], stale: 0, total: 0, rise: () => undefined };
  const { store } = list[0], { built } = store;
  let onAbort;
  const stopped = new Promise((_, no) => {
    if (!signal) return;
    onAbort = () => { pool.stop(); no(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  stopped.catch(() => {});
  try {
    try { return await once(stopped, ...args); } catch (e) {
      if (e?.code !== 'stale') throw e;
      pool.stop();
      if (!await Promise.race([stopped, store.renew(built)])) throw e;
    }
    return await once(stopped, ...args); // kho vừa có bản mới trong lúc tìm: làm lại từ đầu với danh mục mới
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [], meta = null } = {}) {
  const q = prepare(sample, meta), { n } = q, needCtx = q.wSize > 0 && q.rel > 0, best = new Best(n, keep);
  let stale = 0;
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => late(store.refresh(tf), 9000).catch(() => { stale++; })))]);
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf, list.filter(x => x.store === store).map(x => x.tf));
    const stop = before == null ? Infinity : store.slot(tf, before) - n + 1; // vị trí bắt đầu phải nhỏ hơn mốc này
    const shift = needCtx && store.overlap >= CTX_LEN + n - 1 ? CTX_LEN : 0; // tận dụng phần chồng sẵn để giữ đủ 14 nến bối cảnh qua ranh giới khối
    return all.map(j => {
      const starts = before == null ? j.starts : Math.max(0, Math.min(j.starts ?? Infinity, stop - j.first));
      if (!needCtx || all.length <= 1) return before == null ? j : { ...j, starts };
      const begin = j.first > 0 ? CTX_LEN : 0;
      const scanStarts = j.starts == null ? starts : Math.max(0, Math.min(j.starts + shift, stop - j.first));
      return { ...j, starts, begin, scanStarts };
    });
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
    const found = await pool.run('scan', () => [{ ...task, sample, meta, keep: 2 * keep, floor: best.floor, aheads }], !j.url); // khung gộp đi trước, để nến của nó sớm rời bộ nhớ
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => [0, 0]);
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => [a + found.rise[k][0], b + found.rise[k][1]]));
    best.add(found.hits.map(h => ({ store: j.store, tf: j.tf, i: j.first + h.i, score: h.score })));
    if (j.url) j.store.mark(j.url, found.stored);
    if (!signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    // Trao các phần vừa gộp. Việc nào đã đủ phần thì chạy ngay.
    await Promise.all(next.filter(([d, k]) => { d.parts[k] = found.folds[d.tf]; return !--d.wait; }).map(([d]) => run(d)));
  };
  await Promise.race([stopped, Promise.all(base.map(run))]);
  // Khi mẫu dài hơn phần chồng sẵn giữa hai khối (overlap + 1) hoặc cần thêm bối cảnh ở ranh giới với overlap nhỏ, quét bổ sung đúng các đoạn vắt qua ranh giới khối.
  const scanSlice = async (store, tf, from, starts) => {
    const ctx = needCtx ? Math.min(CTX_LEN, from) : 0;
    const seg = await store.range(tf, from - ctx, ctx + starts + n - 1, signal);
    if (seg.n - ctx < n || signal?.aborted) return;
    const found = await pool.run('scan', () => [{ raw: { px: seg.px, idle: seg.idle, n: seg.n }, sample, meta, begin: ctx, starts: Math.min(ctx + starts, seg.n - n + 1), keep: 2 * keep, floor: best.floor, aheads: [] }], true);
    best.add(found.hits.map(h => ({ store, tf, i: seg.i + h.i, score: h.score })));
  };
  const extra = [];
  for (const { store, tf } of list) {
    const needCtxSlice = needCtx && store.overlap < CTX_LEN + n - 1;
    if (n <= store.overlap + 1 && !needCtxSlice) continue;
    const totalCount = store.size(tf), limit = before == null ? totalCount - n + 1 : Math.min(totalCount - n + 1, store.slot(tf, before) - n + 1);
    if (limit <= 0) continue;
    if (n > store.block + store.overlap) {
      const chunk = Math.max(store.block, n);
      for (let pos = 0; pos < limit; pos += chunk) extra.push(() => scanSlice(store, tf, pos, Math.min(chunk, limit - pos)));
    } else {
      const blocks = store.tf[tf].blocks.length;
      for (let b = 0; b < blocks - 1; b++) {
        const seam = (b + 1) * store.block;
        const gapStart = Math.min(seam, seam + store.overlap - n + 1);
        const gapEnd = Math.min(seam + (needCtxSlice ? CTX_LEN : 0), limit);
        if (gapEnd > gapStart) extra.push(() => scanSlice(store, tf, gapStart, gapEnd - gapStart));
      }
    }
  }
  if (extra.length) await Promise.race([stopped, Promise.all(extra.map(fn => fn()))]);
  return { hits: best.list(), stale, total, rise: (store, tf, ahead) => table.get(key(store, tf))?.[aheads.indexOf(ahead)] };
}
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

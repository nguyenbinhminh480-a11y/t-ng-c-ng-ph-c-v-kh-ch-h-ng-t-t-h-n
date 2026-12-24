import { Best, outcome } from '../core/match.js';
import { groups, byChance } from '../core/stats.js';

// Tìm trong các dãy nến đã chọn: list = [{ store, tf }]. onProgress(đã quét, tổng số nến).
// Khung lớn nào gộp được từ một khung nhỏ hơn cũng đang tìm thì không tải: khung nhỏ quét tới đâu, khung lớn được gộp tới đó.
// before: chỉ lấy những đoạn kết thúc trước mốc thời gian này (ms).
// aheads: những số nến "sau đó" cần có mốc để so.
// watch: đồng hồ bấm giờ từng chặng (journal.js).
// -> { hits: [{ store, tf, i, score }], stale: số dãy không lấy được nến mới, total,
//      spent: mọi luồng cộng lại, mỗi việc mất bao nhiêu mili giây; fast: quét bằng WebAssembly hay JavaScript,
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
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [], watch } = {}) {
  const n = sample.length / 4, best = new Best(n, keep);
  let stale = 0;
  const { shelf } = list[0].store;
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => store.refresh(tf, 9000).catch(() => { stale++; })))]);
  watch?.lap('chờ sàn');
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf, list.filter(x => x.store === store).map(x => x.tf));
    if (before == null) return all;
    const stop = store.slot(tf, before) - n + 1; // vị trí bắt đầu phải nhỏ hơn mốc này
    return all.map(j => ({ ...j, starts: Math.max(0, Math.min(j.starts ?? Infinity, stop - j.first)) }));
  });
  const base = jobs.filter(j => j.url), total = jobs.reduce((s, j) => s + weight(j), 0), urls = base.map(j => j.url);
  for (const d of jobs) if (!d.url) { // khung gộp: phần thứ k của nó nằm ở khối under[k] của khung nhỏ
    d.parts = []; d.wait = d.under.length;
    d.under.forEach((b, k) => { const j = base.find(x => x.store === d.store && x.tf === d.root && x.first === b * d.store.block); (j.next ??= []).push([d, k]); });
  }
  await Promise.race([stopped, shelf.ready(urls)]);
  const spent = { 'tải': 0, 'mở nén': 0, 'gộp': 0, so: 0 }, table = new Map(), key = (store, tf) => `${store.asset}/${tf}`;
  let done = 0, fast;
  onProgress(0, total);
  const run = async j => {
    const { store: _, wait: _w, next = [], under: _u, root: _r, tf: _t, ...task } = j; // những gì worker không cần thì không gửi
    const found = await pool.run('scan', () => [{ ...task, sample, keep: 2 * keep, floor: best.floor, aheads }], !j.url); // khung gộp đi trước, để nến của nó sớm rời bộ nhớ
    Object.keys(spent).forEach((k, x) => { spent[k] += found.spent[x]; });
    ({ fast } = found);
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => [0, 0]);
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => [a + found.rise[k][0], b + found.rise[k][1]]));
    best.add(found.hits.map(h => ({ store: j.store, tf: j.tf, i: j.first + h.i, score: h.score })));
    if (j.url) shelf.note(j.url, found.kept, urls);
    if (!signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    // Trao các phần vừa gộp. Việc nào đã đủ phần thì chạy ngay.
    await Promise.all(next.filter(([d, k]) => { d.parts[k] = found.folds[d.tf]; return !--d.wait; }).map(([d]) => run(d)));
  };
  await Promise.race([stopped, Promise.all(base.map(run))]);
  watch?.lap('quét');
  shelf.tell();
  return { hits: best.list(), stale, total, spent, fast, rise: (store, tf, ahead) => table.get(key(store, tf))?.[aheads.indexOf(ahead)] };
}
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

// Nến của từng đoạn giống, và diễn biến trong ahead nến sau đó. full: đã có đủ ahead nến chưa.
export async function aftermath(hits, n, ahead) {
  const parts = await Promise.all(hits.map(h => h.store.range(h.tf, h.i, n + ahead)));
  return hits.map((h, k) => {
    const past = Math.min(ahead, h.store.count(h.tf) - h.i - n); // nến đang chạy chưa tính là diễn biến sau
    const px = parts[k].px.slice(0, 4 * n), after = parts[k].px.slice(4 * n, 4 * (n + Math.max(0, past)));
    return { ...h, n, ahead, px, after, then: outcome(px[4 * n - 1], after), full: after.length / 4 === ahead };
  });
}

// Mốc để so: chọn bừa các đoạn cùng đồng, cùng khung thì thường có từ a đến b đoạn tăng. times: các đoạn rơi vào bao nhiêu thời điểm khác nhau.
export function chance(hits, ahead, rise) {
  const odds = hits.map(h => { const [u, d] = rise(h.store, h.tf, ahead); return u + d ? u / (u + d) : 0.5; });
  const same = groups(hits.map(h => [0, ahead].map(k => h.store.timeOf(h.tf, h.i + h.n + k)))), [a, b] = byChance(odds, same);
  return { a, b, times: new Set(same).size };
}

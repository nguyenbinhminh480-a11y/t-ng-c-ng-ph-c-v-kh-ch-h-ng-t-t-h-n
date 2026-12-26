// Một lượt tìm: chia việc cho các worker, gom kết quả, làm lại từ đầu khi kho vừa có bản mới giữa chừng.
import { LEAD } from '../core/context.js';
import { Best, outcome } from '../core/match.js';
import { CTX_LEN, prepare } from '../core/score.js';
import { survey } from './around.js';

// Tìm trong các dãy nến đã chọn: list = [{ store, tf }]. onProgress(đã quét, tổng số nến).
// Khung lớn nào gộp được từ một khung nhỏ hơn cũng đang tìm thì không tải: khung nhỏ quét tới đâu, khung lớn được gộp tới đó.
// before: chỉ lấy những đoạn kết thúc trước mốc thời gian này (ms).
// aheads: những số nến "sau đó" cần có mốc để so.
// meta: biên độ và bối cảnh của mẫu (contextMeta trong core/score.js), chỉ có nghĩa với mẫu ngắn.
// around: mẫu được cắt ra từ dãy nến nào (service/around.js). Có thì so cả tín hiệu bối cảnh; ảnh thì không biết giờ, không biết giá nên không có.
// ahead: định xem tiếp mấy nến sau mỗi đoạn. Có thì đoạn nào cũng kèm sẵn nến để vẽ (near, xem jobs.js).
// watch: đồng hồ bấm giờ từng chặng (journal.js).
// -> { hits: [{ store, tf, i, score, near, miss: tên những tín hiệu bị lệch }], facts: tín hiệu của mẫu, stale: số dãy không lấy được nến mới, total,
//      spent: mọi luồng cộng lại, mỗi việc mất bao nhiêu mili giây; fast: quét bằng WebAssembly hay JavaScript,
//      rise(store, tf, ahead): [số lần tăng, số lần giảm] sau ahead nến, tính trên mọi đoạn đã quét của dãy đó }
export async function search(...args) {
  const [list, pool, , , signal] = args;
  signal?.throwIfAborted();
  if (!list?.length) return { hits: [], facts: null, stale: 0, total: 0, spent: {}, rise: () => undefined };
  const { store } = list[0], { built } = store;
  let quit;
  const stopped = new Promise((_, no) => { quit = () => { pool.stop('scan'); no(signal.reason); }; });
  stopped.catch(() => {});
  signal?.addEventListener('abort', quit, { once: true });
  try {
    try { return await once(stopped, ...args); } catch (e) {
      if (e?.code !== 'stale') throw e;
      pool.stop('scan');
      if (!await Promise.race([stopped, store.renew(built)])) throw e;
    }
    return await once(stopped, ...args); // kho vừa có bản mới trong lúc tìm: làm lại từ đầu với danh mục mới
  } finally { signal?.removeEventListener('abort', quit); }
}
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [], ahead, meta = null, around, watch } = {}) {
  const q = prepare(sample, meta), { n } = q, best = new Best(n, keep), { shelf, block, overlap } = list[0].store;
  // Kích thước của mẫu ngắn, và mọi tín hiệu bối cảnh, phải nhìn lại những nến đứng trước đoạn: lead nến. Đoạn nằm ngay đầu một khối thì những nến đó
  // ở khối trước, nên mỗi khối nhường các đoạn đầu của mình cho khối trước, miễn là phần chồng đủ dài.
  const lead = Math.max(q.weight > 0 && q.rel > 0 ? CTX_LEN : 0, around ? LEAD + 1 - n : 0), shift = lead && overlap >= lead + n - 1 ? lead : 0;
  const stops = ({ store, tf }) => before == null ? Infinity : store.slot(tf, before) - n + 1; // vị trí bắt đầu phải nhỏ hơn mốc này
  let stale = 0;
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => store.refresh(tf, 9000).catch(() => { stale++; })))]);
  const { facts = null, stand } = around ? await Promise.race([stopped, survey(around, list, before, signal)]) : {};
  watch?.lap('chờ sàn');
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf, list.filter(x => x.store === store).map(x => x.tf)), stop = stops({ store, tf });
    for (const j of all) {
      const { starts, first } = j, upto = more => Math.max(0, Math.min((starts ?? Infinity) + more, stop - first));
      if (before != null) j.starts = upto(0);
      if (lead && all.length > 1) Object.assign(j, { begin: first > 0 ? lead : 0, scanStarts: starts == null ? j.starts : upto(shift) });
      j.stand = stand?.(store, tf, first, j.n + (j.tail?.idle.length ?? 0));
    }
    return all;
  });
  const base = jobs.filter(j => j.url), total = jobs.reduce((s, j) => s + weight(j), 0), urls = base.map(j => j.url);
  for (const d of jobs) if (!d.url) { // khung gộp: phần thứ k của nó nằm ở khối under[k] của khung nhỏ
    d.parts = []; d.wait = d.under.length;
    d.under.forEach((b, k) => { const j = base.find(x => x.store === d.store && x.tf === d.root && x.first === b * d.store.block); (j.next ??= []).push([d, k]); });
  }
  await Promise.race([stopped, shelf.ready(urls)]);
  const spent = { 'tải': 0, 'mở nén': 0, 'gộp': 0, so: 0 }, table = new Map(), key = (store, tf) => `${store.asset}/${tf}`;
  const ask = async (task, soon) => {
    const found = await pool.run('scan', () => [{ ...task, sample, meta, facts, ahead, keep: 2 * keep, floor: best.floor }], soon);
    Object.keys(spent).forEach((k, x) => { spent[k] += found.spent[x]; });
    return found;
  };
  // Nến kèm theo chỉ giữ cho những đoạn còn cơ vào danh sách: cả kho gửi về tới bốn nghìn đoạn. Bỏ rồi mà sau lại được chọn thì aftermath tự lấy lại.
  const gather = (store, tf, first, hits) => {
    const all = [...best.apart, ...hits.map(h => ({ ...h, store, tf, i: first + h.i }))];
    best.add(all.slice(best.apart.length));
    const held = new Set(best.apart);
    for (const h of all) if (!held.has(h)) h.near = null;
  };
  let done = 0, fast;
  onProgress(0, total);
  const run = async j => {
    const { store: _, wait: _w, next = [], under: _u, root: _r, tf: _t, ...task } = j; // những gì worker không cần thì không gửi
    const found = await ask({ ...task, aheads }, !j.url); // khung gộp đi trước, để nến của nó sớm rời bộ nhớ
    ({ fast } = found);
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => [0, 0]);
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => [a + found.rise[k][0], b + found.rise[k][1]]));
    gather(j.store, j.tf, j.first, found.hits);
    if (j.url) shelf.note(j.url, found.kept, urls);
    if (!signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    // Trao các phần vừa gộp. Việc nào đã đủ phần thì chạy ngay.
    await Promise.all(next.filter(([d, k]) => { d.parts[k] = found.folds[d.tf]; return !--d.wait; }).map(([d]) => run(d)));
  };
  await Promise.race([stopped, Promise.all(base.map(run))]);

  // Những đoạn không khối nào chứa trọn: vắt qua chỗ nối vì mẫu dài hơn phần chồng, hoặc thiếu nến đứng trước vì phần chồng ngắn.
  const lack = lead > 0 && !shift, seams = n > overlap + 1 || lack ? list.flatMap(x => {
    const { store, tf } = x, most = Math.min(store.size(tf) - n + 1, stops(x)), span = (from, to) => ({ ...x, from, starts: Math.min(to, most) - from });
    if (n > block + overlap) return Array.from({ length: Math.ceil(Math.max(0, most) / Math.max(block, n)) }, (_, k) => span(k * Math.max(block, n), (k + 1) * Math.max(block, n))); // mẫu dài hơn cả khối: khối nào cũng không chứa nổi một đoạn
    return store.tf[tf].blocks.slice(1).map((_, k) => { const at = (k + 1) * block; return span(Math.min(at, at + overlap - n + 1), at + (lack ? lead : 0)); });
  }).filter(x => x.starts > 0) : [];
  await Promise.race([stopped, Promise.all(seams.map(async ({ store, tf, from, starts }) => {
    const begin = Math.min(lead, from), { i, px, idle, n: size } = await store.range(tf, from - begin, begin + starts + n - 1, signal);
    const found = await ask({ raw: { n: size, px, idle }, begin, starts: Math.min(begin + starts, size - n + 1), aheads: [], stand: stand?.(store, tf, i, size) }, true);
    gather(store, tf, i, found.hits);
  }))]);
  watch?.lap('quét');
  shelf.tell();
  return { hits: best.list(), facts, stale, total, spent, fast, rise: (store, tf, ahead) => table.get(key(store, tf))?.[aheads.indexOf(ahead)] };
}
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

// Diễn biến sau những đoạn vừa tìm được. n: số nến của mẫu; ahead: xem tiếp bao nhiêu nến, đoạn ở cuối kho thì được ít hơn.
// -> mỗi đoạn kèm { n, ahead, px: nến của chính nó, after: nến đứng sau, then: tóm tắt phần đứng sau, null nếu chưa có nến nào }
export function aftermath(hits, n, ahead, signal) {
  return Promise.all(hits.map(async hit => {
    const { store, tf, i } = hit, want = n + Math.max(0, Math.min(ahead, store.count(tf) - i - n)); // chỉ lấy nến đã đóng
    const near = hit.near?.length >= 4 * want ? hit.near : (await store.range(tf, i, want, signal)).px, after = near.slice(4 * n, 4 * want);
    return { ...hit, near, n, ahead, px: near.slice(0, 4 * n), after, then: outcome(near[4 * n - 1], after) };
  }));
}

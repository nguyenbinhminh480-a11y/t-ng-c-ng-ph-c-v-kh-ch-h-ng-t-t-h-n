// Một lượt tìm: chia việc cho worker, gom kết quả, làm lại từ đầu khi kho vừa có bản mới giữa chừng.
import { join } from '../core/candles.js';
import { LEAD } from '../core/context.js';
import { Best, RIGHT, outcome } from '../core/match.js';
import { CTX_LEN, prepare } from '../core/score.js';
import { survey } from './around.js';

/** @param {unknown} e */
const isStale = e => typeof e === 'object' && e !== null && 'code' in e && /** @type {CodedError} */ (e).code === 'stale';

/** @type {SearchFn} */
export const search = async (list, pool, sample, onProgress, signal, opts) => {
  signal?.throwIfAborted();
  const head = list?.[0];
  if (!head) return { hits: [], facts: null, stale: 0, total: 0, spent: {}, rise: () => undefined };
  const { store } = head, { built } = store;
  let quit = () => {};
  /** @type {Promise<never>} */
  const stopped = new Promise((_, no) => { quit = () => { pool.stop('scan'); no(signal?.reason); }; });
  stopped.catch(() => {});
  signal?.addEventListener('abort', quit, { once: true });
  try {
    try { return await once(stopped, list, pool, sample, onProgress, signal, opts); } catch (e) {
      if (!isStale(e)) throw e;
      pool.stop('scan');
      if (!await Promise.race([stopped, store.renew(built)])) throw e;
    }
    return await once(stopped, list, pool, sample, onProgress, signal, opts);
  } finally { signal?.removeEventListener('abort', quit); }
};
/** @param {Promise<never>} stopped @param {SearchTarget[]} list @param {WorkerPoolLike} pool @param {PriceSeries} sample @param {(done: number, total: number) => void} onProgress @param {AbortSignal | null | undefined} signal @param {SearchOptions} [opts] @returns {Promise<SearchResult>} */
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [], ahead, meta = null, around, watch } = {}) {
  const firstEntry = list[0];
  if (!firstEntry) return { hits: [], facts: null, stale: 0, total: 0, spent: {}, rise: () => undefined };
  const q = prepare(sample, meta), { n } = q;
  /** @type {Best<SearchHit>} */
  const best = new Best(n, keep);
  const { shelf, block, overlap } = firstEntry.store;
  const lead = Math.max(q.weight > 0 && q.rel > 0 ? CTX_LEN : 0, around ? LEAD + 1 - n : 0), shift = lead && overlap >= lead + n - 1 ? lead : 0;
  /** @param {SearchTarget} item */
  const stops = ({ store, tf }) => before == null ? Infinity : store.slot(tf, before) - n + 1;
  let stale = 0;
  await Promise.race([stopped, Promise.all(list.map(({ store, tf }) => store.refresh(tf, 9000).catch(() => { stale++; })))]);
  const surveyed = around ? await Promise.race([stopped, survey(around, list, before, signal ?? undefined)]) : null;
  const facts = surveyed?.facts ?? null, stand = surveyed?.stand;
  watch?.lap('chờ sàn');
  const jobs = list.flatMap(({ store, tf }) => {
    const all = store.jobs(tf, list.filter(x => x.store === store).map(x => x.tf)), stop = stops({ store, tf });
    for (const j of all) {
      const { starts, first } = j;
      /** @param {number} more */
      const upto = more => Math.max(0, Math.min((starts ?? Infinity) + more, stop - first));
      if (before != null) j.starts = upto(0);
      if (stop <= first + block + Math.min(0, overlap - n + 1)) j.open &= ~RIGHT; // không được tìm tới khối sau thì khối này là khối cuối
      if (lead && all.length > 1) Object.assign(j, { begin: first > 0 ? lead : 0, scanStarts: starts == null ? j.starts : upto(shift) });
      j.stand = stand?.(store, tf, first, j.n + (j.tail?.idle.length ?? 0));
    }
    return all;
  });
  const base = jobs.filter(j => j.url), total = jobs.reduce((s, j) => s + weight(j), 0);
  const urls = base.map(j => /** @type {string} */ (j.url));
  for (const d of jobs) if (!d.url && d.under) {
    d.parts = []; d.wait = d.under.length;
    d.under.forEach((b, k) => {
      const j = base.find(x => x.store === d.store && x.tf === d.root && x.first === b * d.store.block);
      if (j) (j.next ??= []).push([d, k]);
    });
  }
  // Những đoạn vắt qua chỗ nối hai khối mà không khối nào chứa trọn. Khối quét xong thì trả luôn phần nến ở đầu, ở cuối nó: có đủ hai bên là ghép
  // lại rồi quét, khỏi mở khối lần nữa. Mẫu dài hơn cả một khối thì chia lại dãy nến cho vừa mẫu, và đọc từng khúc từ kho.
  const lack = lead > 0 && !shift;
  /** @type {SeamSpec[]} */
  const seams = n > overlap + 1 || lack ? list.flatMap(({ store, tf }) => {
    const most = Math.min(store.size(tf) - n + 1, stops({ store, tf })), step = Math.max(block, n);
    /** @param {number} from @param {number} to @param {number} [at] @returns {SeamSpec} */
    const span = (from, to, at) => ({ store, tf, from, starts: Math.min(to, most) - from, at, wait: 2, sides: [] });
    if (n > block + overlap) return Array.from({ length: Math.ceil(Math.max(0, most) / step) }, (_, k) => span(k * step, (k + 1) * step));
    return (store.tf[tf]?.blocks ?? []).slice(1).map((_, k) => { const at = (k + 1) * block; return span(Math.min(at, at + overlap - n + 1), at + (lack ? lead : 0), at); });
  }).filter(x => x.starts > 0) : [];
  const loose = seams.filter(s => {
    const { store, tf, at = -1, from, starts } = s, start = from - Math.min(lead, from), end = from + starts + n - 1;
    /** @param {number} first */
    const of = first => jobs.find(j => j.store === store && j.tf === tf && j.first === first);
    const a = of(at - block), b = of(at);
    if (!a || !b || start < a.first || end > at + b.n + (b.tail?.idle.length ?? 0)) return true;
    (a.cuts ??= []).push([start - a.first, block]); (a.sews ??= []).push([s, 0]);
    (b.cuts ??= []).push([0, end - at]); (b.sews ??= []).push([s, 1]);
    return false;
  });
  if (shelf) await Promise.race([stopped, shelf.ready(urls)]);
  /** @type {Record<string, number>} */
  const spent = { 'tải': 0, 'mở nén': 0, 'gộp': 0, so: 0 };
  /** @type {Map<string, Array<[number, number]>>} */
  const table = new Map();
  /** @param {StoreLike} store @param {string} tf */
  const key = (store, tf) => `${store.asset}/${tf}`;
  /** @param {Omit<ScanTaskInput, 'sample' | 'meta' | 'facts' | 'ahead' | 'keep' | 'floor'>} task @param {boolean} soon */
  const ask = async (task, soon) => {
    const found = await /** @type {Promise<ScanBlockResult>} */ (pool.run('scan', () => [{ ...task, sample, meta, facts, ahead, keep: 2 * keep, floor: best.floor }], soon));
    Object.keys(spent).forEach((k, x) => { spent[k] = (spent[k] ?? 0) + (found.spent[x] ?? 0); });
    return found;
  };
  /** @param {StoreLike} store @param {string} tf @param {number} first @param {ScanHit[]} hits */
  const gather = (store, tf, first, hits) => {
    const all = [...best.apart, ...hits.map(h => ({ ...h, store, tf, i: first + h.i }))];
    best.add(all.slice(best.apart.length));
    const held = new Set(best.apart);
    for (const h of all) if (!held.has(h)) h.near = null;
  };
  /** @param {SeamSpec} s */
  const sew = async ({ store, tf, from, starts, sides: [a, b] }) => {
    const begin = Math.min(lead, from), i = from - begin;
    const { n: size, px, idle } = a && b ? join({ n: a.idle.length, ...a }, b) : await store.range(tf, i, begin + starts + n - 1, signal ?? undefined);
    const found = await ask({ raw: { n: size, px, idle }, begin, starts: Math.min(begin + starts, size - n + 1), aheads: [], stand: stand?.(store, tf, i, size) }, true);
    gather(store, tf, i, found.hits);
  };
  let done = 0;
  /** @type {boolean | undefined} */
  let fast;
  onProgress(0, total);
  /** @param {ScanJobSpec} j @returns {Promise<void>} */
  const run = async j => {
    const { store: _, wait: _w, next = [], sews = [], under: _u, root: _r, tf: _t, ...task } = j;
    const found = await ask({ ...task, aheads }, !j.url);
    ({ fast } = found);
    const sum = table.get(key(j.store, j.tf)) ?? aheads.map(() => /** @type {[number, number]} */ ([0, 0]));
    table.set(key(j.store, j.tf), sum.map(([a, b], k) => {
      const r = found.rise[k];
      return /** @type {[number, number]} */ ([a + (r ? r[0] : 0), b + (r ? r[1] : 0)]);
    }));
    gather(j.store, j.tf, j.first, found.hits);
    if (j.url && shelf) void shelf.note(j.url, found.kept, urls);
    if (!signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    await Promise.all([...sews.filter(([s, side], k) => { s.sides[side] = found.cuts[k]; return !--s.wait; }).map(([s]) => sew(s)), ...next.filter(([d, k]) => {
      const folded = found.folds[d.tf];
      if (d.parts && folded) d.parts[k] = folded;
      return d.wait !== undefined && !--d.wait;
    }).map(([d]) => run(d))]);
  };
  await Promise.race([stopped, Promise.all(base.map(run))]);

  await Promise.race([stopped, Promise.all(loose.map(sew))]);
  watch?.lap('quét');
  shelf?.tell();
  return { hits: best.list(), facts, stale, total, spent, fast, rise: (store, tf, a) => table.get(key(store, tf))?.[aheads.indexOf(a)] };
}
/** @param {ScanJobSpec} j */
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);

/** @param {SearchHit[]} hits @param {number} n @param {number} ahead @param {AbortSignal | null | undefined} [signal] @returns {Promise<AftermathHit[]>} */
export function aftermath(hits, n, ahead, signal) {
  return Promise.all(hits.map(async hit => {
    const { store, tf, i } = hit, want = n + Math.max(0, Math.min(ahead, store.count(tf) - i - n));
    const near = hit.near && hit.near.length >= 4 * want ? hit.near : (await store.range(tf, i, want, signal ?? undefined)).px, after = near.slice(4 * n, 4 * want);
    return { ...hit, near, n, ahead, px: near.slice(0, 4 * n), after, then: outcome(near[4 * n - 1] ?? 0, after) };
  }));
}

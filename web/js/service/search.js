// Lượt tìm: dựng kế hoạch DAG (JobGraph O(V+E)), chia việc cho worker và tự chạy lại khi kho đổi bản.
import { ErrorCode, OHLC, isErrorCode, join } from '../core/candles.js';
import { JobGraph } from '../core/ds.js';
import { Best, RIGHT, outcome } from '../core/match-hits.js';
import { survey } from './around.js';

const { STRIDE } = OHLC;
/** @param {StoreLike} store @param {string} tf */
const pairKey = (store, tf) => `${store.asset}/${tf}`;
/** @param {StoreLike} store @param {string} tf @param {number} first */
const blockKey = (store, tf, first) => `${store.asset}/${tf}#${first}`;
/** @param {ScanJobSpec} j */
const weight = j => Math.min(j.store.block, j.store.count(j.tf) - j.first);
/** @returns {SearchResult} */
const empty = () => ({ hits: [], facts: null, stale: 0, spared: 0, total: 0, spent: {}, rise: () => undefined });

/** @type {SearchFn} */
export const search = async (list, pool, sample, onProgress, signal, opts) => {
  signal?.throwIfAborted();
  const head = list?.[0];
  if (!head) return empty();
  const stores = [...new Set(list.map(x => x.store))];
  const builtBefore = new Map(stores.map(s => [s, s.built]));

  let cancel = () => {};
  /** @type {Promise<never>} */
  const stopped = new Promise((_, reject) => {
    cancel = () => {
      pool.stop('scan');
      reject(signal?.reason);
    };
  });
  stopped.catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    try {
      return await once(stopped, list, pool, sample, onProgress, signal, opts);
    } catch (e) {
      if (!isErrorCode(e, ErrorCode.STALE)) throw e;
      pool.stop('scan');
      const renewed = await Promise.race([
        stopped,
        Promise.all(stores.map(s => s.renew(builtBefore.get(s) ?? s.built))),
      ]);
      if (!renewed.some(Boolean)) throw e;
    }
    return await once(stopped, list, pool, sample, onProgress, signal, opts);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
};

/** @param {SearchTarget[]} list @param {number} n @param {number | undefined} before @param {number} lead @param {number} shift @param {StandFn | undefined} stand */
function buildPlan(list, n, before, lead, shift, stand) {
  /** Mẫu trực tiếp chỉ so với nến đã đóng trước nó. Dãy đang thiếu nến thì dừng ở nến đóng cuối cùng nó có: nến đang chạy giữ từ lượt trước là số dở dang.
   * @param {SearchTarget} item */
  const stopAt = ({ store, tf }) => (before === undefined ? Infinity : Math.min(store.slot(tf, before), store.count(tf)) - n + 1);
  /** @type {Map<StoreLike, string[]>} */
  const tfsByStore = new Map();
  for (const { store, tf } of list) {
    const arr = tfsByStore.get(store);
    if (arr) arr.push(tf);
    else tfsByStore.set(store, [tf]);
  }
  const feederJobs = [...tfsByStore].flatMap(([store, tfs]) => (
    (typeof store.needs === 'function' ? store.needs(tfs) : [])
      .filter(root => !tfs.includes(root))
      .flatMap(root => store.jobs(root, tfs))
  ));
  const targetJobs = list.flatMap(({ store, tf }) => {
    const tfs = tfsByStore.get(store) ?? [tf];
    const all = store.jobs(tf, tfs);
    const cutoff = stopAt({ store, tf });
    const { block, overlap } = store;
    for (const j of all) {
      const { starts, first } = j;
      /** @param {number} more */
      const upto = more => Math.max(0, Math.min((starts ?? Infinity) + more, cutoff - first));
      if (before !== undefined) j.starts = upto(0);
      // Không được tìm tới khối sau thì khối này là khối cuối.
      if (cutoff <= first + block + Math.min(0, overlap - n + 1)) j.open &= ~RIGHT;
      if (lead && all.length > 1) {
        j.begin = first > 0 ? lead : 0;
        j.scanStarts = starts === undefined ? j.starts : upto(shift);
      }
      j.stand = stand?.(store, tf, first, j.n + (j.tail?.idle.length ?? 0));
    }
    return all;
  });
  const jobs = [...feederJobs, ...targetJobs];

  /** @type {JobGraph<ScanJobSpec, FoldRun>} */
  const graph = new JobGraph();
  /** @type {ScanJobSpec[]} */
  const roots = [];
  /** @type {string[]} */
  const urls = [];
  let total = 0;
  for (const j of jobs) {
    if (!j.feedOnly) total += weight(j);
    if (j.url) {
      roots.push(j);
      urls.push(j.url);
      graph.registerRoot(blockKey(j.store, j.tf, j.first), j);
    }
  }
  for (const j of jobs) {
    if (!j.url && j.under && j.root) {
      const root = j.root;
      graph.addDependent(j, j.under.map(b => blockKey(j.store, root, b * j.store.block)));
    }
  }
  return { jobs, roots, urls, graph, total, stopAt };
}

/** Chỗ nối giữa hai khối có đoạn vắt qua.
 * @param {SearchTarget[]} list @param {number} n @param {number} lead @param {number} shift @param {(item: SearchTarget) => number} stopAt @returns {SeamSpec[]} */
function findSeams(list, n, lead, shift, stopAt) {
  const first = list[0]?.store;
  if (!first) return [];
  const { block, overlap } = first;
  const lack = lead > 0 && !shift;
  if (!(n > overlap + 1 || lack)) return [];
  return list.flatMap(x => {
    const { store, tf } = x;
    const most = Math.min(store.size(tf) - n + 1, stopAt(x));
    /** @param {number} from @param {number} to @param {number} [at] @returns {SeamSpec} */
    const span = (from, to, at) => ({ store, tf, from, starts: Math.min(to, most) - from, at });
    if (n > block + overlap) {
      const step = Math.max(block, n);
      return Array.from({ length: Math.ceil(Math.max(0, most) / step) }, (_, k) => span(k * step, (k + 1) * step));
    }
    const meta = store.tf[tf];
    if (!meta) return [];
    const blockCount = Math.ceil(meta.count / block);
    return Array.from({ length: Math.max(0, blockCount - 1) }, (_, k) => {
      const at = (k + 1) * block;
      return span(Math.min(at, at + overlap - n + 1), at + (lack ? lead : 0), at);
    });
  }).filter(x => x.starts > 0);
}

/** Ghép hai đầu khối qua cuts; mẫu dài hơn khối để vào loose.
 * @param {SeamSpec[]} seams @param {ScanJobSpec[]} jobs @param {number} n @param {number} lead */
function pairSeams(seams, jobs, n, lead) {
  /** @type {JobGraph<ScanJobSpec, CandleTail, SeamSpec>} */
  const pairs = new JobGraph();
  const byKey = new Map(jobs.map(j => [blockKey(j.store, j.tf, j.first), j]));
  for (const [key, j] of byKey) pairs.registerRoot(key, j);
  const loose = seams.filter(seam => {
    const { store, tf, from, starts, at } = seam;
    if (at === undefined) return true;
    const start = from - Math.min(lead, from);
    const end = from + starts + n - 1;
    const sides = [blockKey(store, tf, at - store.block), blockKey(store, tf, at)];
    const [left, right] = sides.map(key => byKey.get(key));
    if (!left || !right || start < left.first || end > at + right.n + (right.tail?.idle.length ?? 0)) return true;
    (left.cuts ??= []).push([start - left.first, store.block]);
    (right.cuts ??= []).push([0, end - at]);
    pairs.addDependent(seam, sides);
    return false;
  });
  return { pairs, loose };
}

/** @param {Promise<never>} stopped @param {SearchTarget[]} list @param {WorkerPoolLike} pool @param {PriceSeries} sample @param {(done: number, total: number) => void} onProgress @param {AbortSignal | null | undefined} signal @param {SearchOptions} [opts] @returns {Promise<SearchResult>} */
async function once(stopped, list, pool, sample, onProgress, signal, { before, keep = 20, aheads = [], ahead, meta = null, around, watch, engineId } = {}) {
  const firstEntry = list[0];
  if (!firstEntry) return empty();
  const { resolveEngine, summarizeEngineRun } = await import('../core/engine.js');
  const engine = resolveEngine(engineId);
  const q = engine.prepare(sample, meta);
  const { n } = q;
  /** @type {Best<SearchHit>} */
  const best = new Best(n, keep);
  const { shelf, overlap } = firstEntry.store;
  const lead = engine.leadBars(q, Boolean(around));
  const shift = lead && overlap >= lead + n - 1 ? lead : 0;

  const running = before === undefined; // ảnh không rõ chụp lúc nào, cây cuối trong ảnh có thể là nến đang chạy
  const caught = await Promise.race([stopped, Promise.allSettled(list.map(({ store, tf }) => store.catchUp(tf, 9000, running)))]);
  const stale = caught.filter(x => x.status === 'rejected').length;
  const spared = caught.filter(x => x.status === 'fulfilled' && !x.value).length;
  const surveyed = around ? await Promise.race([stopped, survey(around, list, before, signal ?? undefined)]) : null;
  const facts = surveyed?.facts ?? null;
  const stand = surveyed?.stand;
  watch?.lap('chờ sàn');

  const { jobs, roots, urls, graph, total, stopAt } = buildPlan(list, n, before, lead, shift, stand);
  const { pairs, loose } = pairSeams(findSeams(list, n, lead, shift, stopAt), jobs, n, lead);
  if (shelf) await Promise.race([stopped, shelf.ready(urls)]);

  /** @type {Record<string, number>} */
  const spent = { 'tải': 0, 'mở nén': 0, 'gộp': 0, so: 0 };
  const spentKeys = Object.keys(spent);
  /** @type {Map<string, Array<[number, number]>>} */
  const table = new Map();
  let done = 0;
  /** @type {boolean | undefined} */
  let fast;

  /** @param {Omit<ScanTaskInput, 'sample' | 'meta' | 'facts' | 'ahead' | 'keep' | 'floor' | 'engineId'>} task @param {boolean} soon */
  const ask = async (task, soon) => {
    const found = await /** @type {Promise<ScanBlockResult>} */ (
      pool.run('scan', () => [{ ...task, sample, meta, facts, ahead, engineId: engine.id, keep: 2 * keep, floor: best.floor }], soon)
    );
    for (let idx = 0; idx < spentKeys.length; idx++) {
      const k = /** @type {string} */ (spentKeys[idx]);
      spent[k] = (spent[k] ?? 0) + (found.spent[idx] ?? 0);
    }
    return found;
  };

  /** @param {StoreLike} store @param {string} tf @param {number} first @param {ScanHit[]} hits */
  const gather = (store, tf, first, hits) => {
    const incoming = hits.map(h => ({ ...h, store, tf, i: first + h.i }));
    const all = [...best.apart, ...incoming];
    best.add(incoming);
    const held = new Set(best.apart);
    for (const h of all) if (!held.has(h)) h.near = null;
  };

  /** @param {SeamSpec} seam @param {CandleTail[]} [sides] */
  const sew = async ({ store, tf, from, starts }, [a, b] = []) => {
    const begin = Math.min(lead, from);
    const i = from - begin;
    const { n: size, px, idle } = a && b
      ? join({ n: a.idle.length, ...a }, b)
      : await store.range(tf, i, begin + starts + n - 1, signal ?? undefined);
    const found = await ask({ raw: { n: size, px, idle }, begin, starts: Math.min(begin + starts, size - n + 1), aheads: [], stand: stand?.(store, tf, i, size) }, true);
    gather(store, tf, i, found.hits);
  };

  onProgress(0, total);
  /** @param {ScanJobSpec} j @returns {Promise<void>} */
  const runJob = async j => {
    const { store: _, under: _u, root: _r, tf: _t, ...task } = j;
    const found = await ask({ ...task, aheads: j.feedOnly ? [] : aheads }, !j.url);
    if (!j.feedOnly) {
      ({ fast } = found);
      const key = pairKey(j.store, j.tf);
      const sum = table.get(key) ?? aheads.map(() => /** @type {[number, number]} */ ([0, 0]));
      table.set(key, sum.map(([a, b], k) => {
        const r = found.rise[k];
        return /** @type {[number, number]} */ ([a + (r ? r[0] : 0), b + (r ? r[1] : 0)]);
      }));
      gather(j.store, j.tf, j.first, found.hits);
    }
    if (j.url && shelf) void shelf.note(j.url, found.kept, urls);
    if (!j.feedOnly && !signal?.aborted) onProgress(done += weight(j), total);
    j.parts = null;
    let side = 0;
    await Promise.all([
      ...pairs.complete(j, () => found.cuts[side++]).map(({ node, parts }) => sew(node, parts)),
      ...graph.complete(j, d => found.folds[d.tf]).map(({ node, parts }) => {
        node.parts = parts;
        return runJob(node);
      }),
    ]);
  };

  await Promise.race([stopped, Promise.all(roots.map(runJob)).then(() => Promise.all(loose.map(seam => sew(seam))))])
    .catch(e => { graph.abort(); pairs.abort(); if (!signal?.aborted) pool.stop('scan'); throw e; });

  watch?.lap('quét');
  shelf?.tell();
  const hits = best.list();
  return {
    hits,
    facts,
    stale,
    spared,
    total,
    spent,
    fast,
    engine: summarizeEngineRun(engine, { fast, total, hits: hits.length }),
    rise: (store, tf, a) => table.get(pairKey(store, tf))?.[aheads.indexOf(a)],
  };
}

/** @param {SearchHit[]} hits @param {number} n @param {number} ahead @param {AbortSignal | null | undefined} [signal] @returns {Promise<AftermathHit[]>} */
export function aftermath(hits, n, ahead, signal) {
  return Promise.all(hits.map(async hit => {
    const { store, tf, i } = hit;
    const want = n + Math.max(0, Math.min(ahead, store.count(tf) - i - n));
    const near = hit.near && hit.near.length >= STRIDE * want
      ? hit.near
      : (await store.range(tf, i, want, signal ?? undefined)).px;
    const after = near.slice(STRIDE * n, STRIDE * want);
    return { ...hit, near, n, ahead, px: near.slice(0, STRIDE * n), after, then: outcome(near[STRIDE * n - 1] ?? 0, after) };
  }));
}

// Bối cảnh của lượt tìm: đọc 13 tín hiệu của mẫu và dựng chỗ đứng từng khối cho worker.
import { OHLC } from '../core/candles.js';
import { nearby, place, read } from '../core/context.js';

const { STRIDE } = OHLC;

/** @param {AroundInput} around @param {Array<{ store: StoreLike, tf: string }>} list @param {number} [before] @param {AbortSignal} [signal]
 * @returns {Promise<{ facts: ContextFacts, stand: StandFn }>} */
export async function survey({ store, tf, first, px }, list, before = Infinity, signal) {
  const n = px.length / STRIDE;
  /** @type {Map<StoreLike, number>} */
  const until = new Map([[store, store.timeOf(tf, first + n - 1)]]);
  for (const x of list) {
    const cap = Math.min(before - 1, x.store.timeOf(x.tf, x.store.size(x.tf) - 1));
    until.set(x.store, Math.max(until.get(x.store) ?? -Infinity, cap));
  }
  /** @type {Map<StoreLike, EightSessions | null>} */
  const eights = new Map(await Promise.all(
    [...until].map(async ([s, ms]) => /** @type {[StoreLike, EightSessions | null]} */ ([s, await s.sessions(ms, signal)])),
  ));
  const whole = [...eights.values()].every(Boolean);
  /** @type {StandFn} */
  const stand = (s, k, from, size) => {
    const meta = s.tf[k];
    if (!meta) throw new RangeError(`Không có khung ${k}`);
    const eight = eights.get(s) ?? null;
    return {
      tf: k,
      start: meta.start,
      step: meta.step,
      first: from,
      eight: whole && eight ? nearby(eight, s.timeOf(k, from), s.timeOf(k, from + size)) : null,
    };
  };
  return { facts: read(px, n - 1, place(stand(store, tf, first, n))), stand };
}

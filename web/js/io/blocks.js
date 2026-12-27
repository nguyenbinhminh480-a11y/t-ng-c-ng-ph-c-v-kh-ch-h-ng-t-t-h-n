// Khối nến: tải, kiểm toàn vẹn và giữ trong Cache Storage.
import { pull, stale } from './net.js';
import { after } from './tabs.js';
import { OHLC } from '../core/candles.js';
import { check, count, unpack } from '../core/codec.js';
import { fold } from '../core/frame.js';

const { STRIDE } = OHLC;
/** Mở kho Cache Storage hiện hành (không ghim handle cũ để tự hồi phục sau khi xoá dữ liệu máy).
 * @returns {Promise<Cache | null>} */
async function openBox() {
  try {
    return await caches.open('nen');
  } catch {
    return null;
  }
}
/** @param {ArrayBuffer | Uint8Array} buf @param {BlockPart} part */
const sound = (buf, { hash, n }) => {
  const words = check(buf, hash);
  return words && count(words) === n ? words : null;
};
/** @param {unknown} e */
const isQuotaError = e => (
  typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'QuotaExceededError'
);

/** @param {Cache | null} c @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' } | null>} */
async function kept(c, part) {
  const hit = await c?.match(part.url).catch(() => null);
  if (!hit) return null;
  let file = null;
  try {
    file = sound(await hit.arrayBuffer(), part);
  } catch { /* bản lưu hỏng trên đĩa: xoá rồi tải lại */ }
  if (file) return { file, kept: true };
  await c?.delete(part.url).catch(() => {});
  return null;
}

/** @param {Cache | null} c @param {string} url @param {Uint8Array<ArrayBuffer>} buf @returns {Promise<boolean | 'full'>} */
const keep = (c, url, buf) => (
  c
    ? c.put(url, new Response(buf)).then(() => true, e => (isQuotaError(e) ? 'full' : false))
    : Promise.resolve(false)
);

/** @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
export async function fetched(part) {
  const c = await openBox();
  return await kept(c, part) ?? after(part.url, 30000, async () => await kept(c, part) ?? fresh(c, part));
}

/** @param {BlockPart} part @param {BlockCutSpan[]} spans @param {(words: Int32Array) => CandleBlock} [open] @returns {Promise<BlockCutResult>} */
export async function cut(part, spans, open = unpack) {
  const { file, kept: saved } = await fetched(part);
  const { px, idle } = open(file);
  const runs = spans.map(({ a, z, first, grid, into }) => {
    const run = { first, px: px.subarray(STRIDE * a, STRIDE * z), idle: idle.subarray(a, z) };
    return into && grid ? fold(run, grid, into) : { first, px: run.px.slice(), idle: run.idle.slice() };
  });
  return { kept: saved, runs };
}

/** @param {Cache | null} c @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
async function fresh(c, part) {
  for (const cache of /** @type {const} */ (['default', 'reload'])) {
    const buf = await pull(part.url, { cache });
    const file = sound(buf, part);
    if (file) return { file, kept: await keep(c, part.url, buf) };
  }
  throw stale();
}

/** @param {Iterable<string>} urls @param {string} base @returns {Promise<Set<string> | null>} */
export async function prune(urls, base) {
  const c = await openBox();
  if (!c) return null;
  const want = new Set(urls);
  /** @type {Set<string>} */
  const have = new Set();
  for (const r of await c.keys()) {
    if (want.has(r.url)) have.add(r.url);
    else if (r.url.startsWith(base) && r.url.includes('.bin?')) await c.delete(r);
  }
  return have;
}

/** @param {Iterable<string>} urls */
export async function drop(urls) {
  const c = await openBox();
  for (const u of urls) await c?.delete(u);
}

/** @param {string} url @returns {Promise<string | null>} */
export async function recall(url) {
  try {
    const c = await openBox();
    const hit = c ? await c.match(url) : undefined;
    return hit ? await hit.text() : null;
  } catch {
    return null;
  }
}

/** @param {string} url @param {string} text */
export async function remember(url, text) {
  try {
    const c = await openBox();
    if (c) await c.put(url, new Response(text));
  } catch { /* hết chỗ hoặc cấm lưu */ }
}

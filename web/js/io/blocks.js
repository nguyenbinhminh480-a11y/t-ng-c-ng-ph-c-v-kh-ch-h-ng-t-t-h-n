// Khối nến: tải, kiểm, và giữ lại trong Cache Storage cho lần sau.
import { pull, stale } from './net.js';
import { after } from './tabs.js';
import { check, count, unpack } from '../core/codec.js';
import { fold } from '../core/frame.js';

/** @type {Promise<Cache | null>} */
const box = (async () => { try { return await caches.open('nen'); } catch { return null; } })();
/** Đúng tệp trong danh mục và đủ nến thì trả lại, không thì null.
 * @param {ArrayBuffer | Uint8Array} buf @param {BlockPart} part */
const sound = (buf, { hash, n }) => { const words = check(buf, hash); return words && count(words) === n ? words : null; };

/** Địa chỉ khối có mã kiểm nên nội dung không bao giờ cũ: giữ lại để các lần tìm sau (nhất là khi tự tìm lại theo nến trực tiếp) khỏi tải.
 * @param {Cache | null} c @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' } | null>} */
async function kept(c, part) {
  const hit = await c?.match(part.url).catch(() => null);
  if (!hit) return null;
  const file = sound(await hit.arrayBuffer(), part);
  if (file) return { file, kept: true };
  await c?.delete(part.url); // bản lưu hỏng thì tải lại
  return null;
}
/** @param {Cache | null} c @param {string} url @param {Uint8Array<ArrayBuffer>} buf @returns {Promise<boolean | 'full'>} */
const keep = (c, url, buf) => c ? c.put(url, new Response(buf)).then(() => true, (/** @type {unknown} */ e) => (typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'QuotaExceededError') ? 'full' : false) : Promise.resolve(false);

/** part: { url, hash, n }. n: số nến phải có. Tệp thiếu nến mà vẫn dùng thì nến thiếu thành giá 0, thừa nến thì các đoạn bị ghi lệch ngày.
 * -> { file: tệp đã kiểm, kept: đã giữ được trên máy chưa (true), hay máy hết chỗ ('full'), hay trình duyệt không cho lưu (false) }
 * @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
export async function fetched(part) {
  const c = await box;
  return await kept(c, part) ?? after(part.url, 30000, async () => await kept(c, part) ?? fresh(c, part)); // tab khác đang tải đúng khối này thì chờ dùng chung
}
/** Mở một khối rồi chỉ lấy ra vài đoạn, để bên nhận khỏi ôm cả khối 4,5 MB. open: hàm giải nén; worker dùng nhân WebAssembly.
 * spans: [{ a, z: nến [a, z) tính trong khối, first: thứ tự của nến a trong cả dãy, grid, into: có thì gộp luôn từ khung grid thành khung into }]
 * @param {BlockPart} part @param {BlockCutSpan[]} spans @param {(words: Int32Array) => CandleBlock} [open] @returns {Promise<BlockCutResult>} */
export async function cut(part, spans, open = unpack) {
  const { file, kept: saved } = await fetched(part), { px, idle } = open(file);
  return { kept: saved, runs: spans.map(({ a, z, first, grid, into }) => {
    const run = { first, px: px.subarray(4 * a, 4 * z), idle: idle.subarray(a, z) };
    return into && grid ? fold(run, grid, into) : { first, px: run.px.slice(), idle: run.idle.slice() };
  }) };
}
/** @param {Cache | null} c @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
async function fresh(c, part) {
  for (const cache of /** @type {const} */ (['default', 'reload'])) { // reload: phòng khi trình duyệt hay trạm trung chuyển còn giữ bản cũ
    const buf = await pull(part.url, { cache }), file = sound(buf, part);
    if (file) return { file, kept: await keep(c, part.url, buf) };
  }
  throw stale();
}

/** Những khối của kho đặt tại base đang có trên máy; khối nào không còn trong urls thì bỏ luôn. -> tập địa chỉ, null khi trình duyệt không cho lưu.
 * @param {Iterable<string>} urls @param {string} base @returns {Promise<Set<string> | null>} */
export async function prune(urls, base) {
  const c = await box, want = new Set(urls);
  /** @type {Set<string>} */
  const have = new Set();
  if (!c) return null;
  for (const r of await c.keys()) if (want.has(r.url)) have.add(r.url); else if (r.url.startsWith(base) && r.url.includes('.bin?')) await c.delete(r);
  return have;
}
/** @param {Iterable<string>} urls */
export async function drop(urls) { const c = await box; for (const u of urls) await c?.delete(u); }

/** Danh mục của lần mở trước, để mất mạng vẫn mở được kho: mọi khối đang giữ trên máy đều thuộc danh mục đó.
 * @param {string} url @returns {Promise<string | null>} */
export const recall = async url => { try { const c = await box, hit = c ? await c.match(url) : undefined; return hit ? await hit.text() : null; } catch { return null; } };
/** @param {string} url @param {string} text */
export const remember = async (url, text) => { try { const c = await box; if (c) await c.put(url, new Response(text)); } catch { /* hết chỗ, hoặc không được lưu */ } };

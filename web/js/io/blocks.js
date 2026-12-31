// Khối nến: tải, kiểm toàn vẹn 64-bit và lưu ưu tiên trên OPFS (FileSystemSyncAccessHandle trong worker), dự phòng Cache Storage.
import { pull, stale } from './net.js';
import { after } from './tabs.js';
import { OHLC } from '../core/candles.js';
import { check, count, unpack } from '../core/codec.js';
import { fold } from '../core/frame.js';

/** @typedef {{ getSize(): number, read(buf: Uint8Array, opts?: { at?: number }): number, write(buf: Uint8Array, opts?: { at?: number }): number, truncate(size: number): void, flush(): void, close(): void }} OpfsSyncHandle */
/** @typedef {{ write(data: Uint8Array): Promise<void>, close(): Promise<void>, abort?(): Promise<void> }} OpfsWritable */
/** @typedef {{ getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>, createSyncAccessHandle?: (opts?: { mode?: 'read-only' | 'readwrite' | 'readwrite-unsafe' }) => Promise<OpfsSyncHandle>, createWritable?: () => Promise<OpfsWritable> }} OpfsFileHandle */
/** @typedef {{ getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<OpfsDir>, getFileHandle(name: string, opts?: { create?: boolean }): Promise<OpfsFileHandle>, removeEntry(name: string): Promise<void>, keys?: () => AsyncIterable<string>, entries?: () => AsyncIterable<[string, unknown]> }} OpfsDir */

const { STRIDE } = OHLC;
const OPFS_DIR = 'nen-blocks';
const MAX_OPFS_NAME = 240;

/** Mở kho Cache Storage hiện hành (không ghim handle cũ để tự hồi phục sau khi xoá dữ liệu máy).
 * @returns {Promise<Cache | null>} */
async function openBox() {
  try {
    return await caches.open('nen');
  } catch {
    return null;
  }
}

/** Mở thư mục OPFS dành riêng cho khối nến (trả về null ở Safari ẩn danh hoặc môi trường không hỗ trợ OPFS).
 * @returns {Promise<OpfsDir | null>} */
async function openOpfs() {
  try {
    const st = /** @type {{ getDirectory?: () => Promise<OpfsDir> } | undefined} */ (globalThis.navigator?.storage);
    if (typeof st?.getDirectory !== 'function') return null;
    const root = await st.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    return typeof dir.keys === 'function' || typeof dir.entries === 'function' ? dir : null;
  } catch {
    return null;
  }
}

/** @param {string} url @returns {string | null} */
function urlToName(url) {
  const name = encodeURIComponent(url);
  return name.length <= MAX_OPFS_NAME ? name : null;
}

/** @param {string} name @returns {string | null} */
function nameToUrl(name) {
  try {
    return decodeURIComponent(name);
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
const isQuotaError = e => {
  if (typeof e !== 'object' || e === null || !('name' in e)) return false;
  const name = /** @type {{ name?: unknown }} */ (e).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
};

/** Mở handle đọc đồng bộ ưu tiên khoá dùng chung read-only để nhiều worker đọc song song không đụng nhau.
 * @param {OpfsFileHandle} fh @returns {Promise<OpfsSyncHandle | null>} */
async function openSyncRead(fh) {
  if (typeof fh.createSyncAccessHandle !== 'function') return null;
  try {
    return await fh.createSyncAccessHandle({ mode: 'read-only' });
  } catch (e) {
    if (e instanceof TypeError) return fh.createSyncAccessHandle();
    throw e;
  }
}

/** @param {OpfsDir} dir @param {string} name @returns {Promise<Uint8Array | null>} */
async function readOpfs(dir, name) {
  let fh;
  try {
    fh = await dir.getFileHandle(name);
  } catch {
    return null;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (typeof fh.createSyncAccessHandle === 'function') {
      try {
        const access = await openSyncRead(fh);
        if (access) {
          try {
            const size = access.getSize();
            const buf = size > 32 * 1024 * 1024 ? new Uint8Array(0) : new Uint8Array(size);
            if (size > 0 && buf.byteLength === size && access.read(buf, { at: 0 }) !== size) throw new Error('OPFS đọc thiếu byte');
            return buf;
          } finally {
            access.close();
          }
        }
      } catch { /* handle đồng bộ đang bận ở worker khác: chuyển sang đọc ảnh chụp getFile() */ }
    }
    try {
      const file = await fh.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch { /* tệp có thể đang bị khoá đọc/ghi trong tích tắc: thử lại ngắn */ }
    if (attempt < 2) await new Promise(ok => { setTimeout(ok, 15); });
  }
  return null;
}

/** @param {OpfsDir} dir @param {string} name @param {Uint8Array<ArrayBuffer>} buf @returns {Promise<'ok' | 'full' | 'skip'>} */
async function writeOpfs(dir, name, buf) {
  let fh;
  try {
    fh = await dir.getFileHandle(name, { create: true });
  } catch (e) {
    return isQuotaError(e) ? 'full' : 'skip';
  }
  if (typeof fh.createSyncAccessHandle === 'function') {
    try {
      const access = await fh.createSyncAccessHandle();
      try {
        access.truncate(0);
        const written = access.write(buf, { at: 0 });
        if (written !== buf.byteLength) {
          access.close(); await dir.removeEntry(name).catch(() => {});
          return 'full';
        }
        access.flush();
        return 'ok';
      } finally {
        access.close();
      }
    } catch (e) {
      if (!(typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'NoModificationAllowedError')) await dir.removeEntry(name).catch(() => {});
      return isQuotaError(e) ? 'full' : 'skip';
    }
  }
  if (typeof fh.createWritable === 'function') {
    try {
      const writable = await fh.createWritable();
      try {
        await writable.write(buf);
        await writable.close();
        return 'ok';
      } catch (e) {
        await writable.abort?.().catch(() => {});
        throw e;
      }
    } catch (e) {
      if (!(typeof e === 'object' && e !== null && 'name' in e && /** @type {{ name?: unknown }} */ (e).name === 'NoModificationAllowedError')) await dir.removeEntry(name).catch(() => {});
      return isQuotaError(e) ? 'full' : 'skip';
    }
  }
  return 'skip';
}

/** @param {OpfsDir} dir @returns {Promise<string[] | null>} */
async function listOpfs(dir) {
  try {
    /** @type {string[]} */
    const names = [];
    if (typeof dir.keys === 'function') {
      for await (const name of dir.keys()) names.push(name);
      return names;
    }
    if (typeof dir.entries === 'function') {
      for await (const [name] of dir.entries()) names.push(name);
      return names;
    }
    return null;
  } catch {
    return null;
  }
}

/** Đọc khối đã lưu. Chỉ xoá tệp không khớp mã băm khi pruneBad = true (đã giữ khoá URL),
 * tránh xoá nhầm tệp 0 byte mà tab hoặc worker khác đang ghi dở vào OPFS.
 * @param {Cache | null} c @param {OpfsDir | null} dir @param {BlockPart} part @param {boolean} pruneBad
 * @returns {Promise<{ file: Int32Array, kept: boolean | 'full' } | null>} */
async function kept(c, dir, part, pruneBad) {
  if (dir) {
    const name = urlToName(part.url);
    if (name) {
      const raw = await readOpfs(dir, name);
      if (raw) {
        const file = sound(raw, part);
        if (file) return { file, kept: true };
        if (pruneBad) await dir.removeEntry(name).catch(() => {});
      }
    }
  }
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
const keepCache = (c, url, buf) => (
  c
    ? c.put(url, new Response(buf)).then(() => true, e => (isQuotaError(e) ? 'full' : false))
    : Promise.resolve(false)
);

/** @param {Cache | null} c @param {OpfsDir | null} dir @param {string} url @param {Uint8Array<ArrayBuffer>} buf @returns {Promise<boolean | 'full'>} */
async function keep(c, dir, url, buf) {
  if (dir) {
    const name = urlToName(url);
    if (name) {
      const res = await writeOpfs(dir, name, buf);
      if (res === 'ok') return true;
      if (res === 'full') return 'full';
    }
  }
  return keepCache(c, url, buf);
}

/** @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
export async function fetched(part) {
  const dir = await openOpfs();
  if (dir) { const hit = await kept(null, dir, part, false); if (hit) return hit; }
  const c = await openBox();
  return await kept(c, null, part, false)
    ?? after(part.url, 30000, async () => await kept(c, dir, part, true) ?? fresh(c, dir, part));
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

/** @param {Cache | null} c @param {OpfsDir | null} dir @param {BlockPart} part @returns {Promise<{ file: Int32Array, kept: boolean | 'full' }>} */
async function fresh(c, dir, part) {
  for (const cache of /** @type {const} */ (['default', 'reload'])) {
    const buf = await pull(part.url, { cache });
    const file = sound(buf, part);
    if (file) return { file, kept: await keep(c, dir, part.url, buf) };
  }
  throw stale();
}

/** @param {Iterable<string>} urls @param {string} base @returns {Promise<Set<string> | null>} */
export async function prune(urls, base) {
  const [c, dir] = await Promise.all([openBox(), openOpfs()]);
  if (!c && !dir) return null;
  const want = new Set(urls);
  /** @type {Set<string>} */
  const have = new Set();
  if (dir) {
    const names = await listOpfs(dir);
    if (names) {
      for (const name of names) {
        const url = nameToUrl(name);
        if (!url) continue;
        if (want.has(url)) have.add(url);
        else if (url.startsWith(base) && url.includes('.bin?')) await dir.removeEntry(name).catch(() => {});
      }
    }
  }
  if (c) {
    for (const r of await c.keys()) {
      if (want.has(r.url)) have.add(r.url);
      else if (r.url.startsWith(base) && r.url.includes('.bin?')) await c.delete(r);
    }
  }
  return have;
}

/** @param {Iterable<string>} urls */
export async function drop(urls) {
  const [c, dir] = await Promise.all([openBox(), openOpfs()]);
  for (const u of urls) {
    if (dir) {
      const name = urlToName(u);
      if (name) await dir.removeEntry(name).catch(() => {});
    }
    await c?.delete(u);
  }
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

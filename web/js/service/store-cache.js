// Điều phối lưu đệm danh mục, đuôi nến IndexedDB, áp trang kline và lập danh sách việc quét cho Store.
import { recall, remember } from '../io/blocks.js';
import * as db from '../io/db.js';
import { late, pull } from '../io/net.js';
import { ErrorCode, MAX_GAP, UserError, isErrorCode } from '../core/candles.js';
import { catalog } from '../core/catalog.js';
import { LEFT, RIGHT } from '../core/match-hits.js';
import { note, oops } from './journal.js';

/** @param {string} msg */
const warnCatalog = msg => note(msg, { bad: true });

/** Tải và lưu đệm danh mục manifest.json (rơi về bản đã lưu nếu mạng hỏng khi mở trang).
 * @param {string | URL} base @param {readonly string[]} tfs @param {boolean} [opening] */
export async function fetchMenu(base, tfs, opening = false) {
  const { href } = new URL('manifest.json', base);
  const old = opening ? await recall(href) : null;
  try {
    const job = pull(href, { cache: 'no-cache' }, !old);
    const text = new TextDecoder().decode(await (old ? late(job, 6000) : job));
    const man = catalog(text, tfs, warnCatalog);
    void remember(href, text);
    return man;
  } catch (e) {
    if (!old || isErrorCode(e, ErrorCode.OLD)) throw e;
    return catalog(old, tfs, warnCatalog);
  }
}

/** Ghi nhận dung lượng tất cả khối vật lý của tập Store vào Shelf để biết khối nào đã sẵn trên máy.
 * @param {Record<string, { shelf?: import('./shelf.js').Shelf | undefined, tf: Record<string, ManifestTf>, url(tf: string, b: number): string }>} all */
export async function indexShelfSizes(all) {
  const every = Object.values(all);
  const shelf = every[0]?.shelf;
  if (!shelf) return;
  /** @type {Map<string, number>} */
  const sizes = new Map();
  for (const s of every) {
    for (const [tf, m] of Object.entries(s.tf)) {
      m.blocks.forEach((x, b) => sizes.set(s.url(tf, b), x.bytes));
    }
  }
  await shelf.look(sizes);
}

/** Kiểm tra khoảng trống dữ liệu từ trang kline mới kéo về trước khi áp dụng (bảo vệ SCAR-STORE-02).
 * @param {number} count @param {readonly KlineRow[]} page @param {number} floor @param {number} gap @param {(t: number) => number} slotOf */
export function checkKlineGap(count, page, floor, gap, slotOf) {
  let at = count;
  for (const r of page) {
    const i = slotOf(r.t);
    if (i < floor) continue;
    gap += Math.max(0, i - at);
    if (gap > MAX_GAP) throw new UserError('Khoảng trống dữ liệu từ Binance quá lớn');
    if (!r.closed && i === at) break;
    at = i + 1;
  }
  return gap;
}

/** Nạp từng dòng kline vào TailBuffer và điền nến phẳng cho các khe trống nhỏ đã qua kiểm định.
 * @param {ManifestTf} meta @param {import('../core/candles.js').TailBuffer} tail @param {() => number} countOf @param {readonly KlineRow[]} page @param {number} floor @param {(t: number) => number} slotOf */
export function applyKlinePage(meta, tail, countOf, page, floor, slotOf) {
  tail.form = null;
  for (const r of page) {
    const i = slotOf(r.t);
    if (i < floor) continue;
    while (countOf() < i) tail.appendFlat(tail.px.at(-1) ?? meta.close);
    if (!r.closed && i === countOf()) {
      tail.form = r;
      break;
    }
    tail.setClosed(i - meta.count, r.px, r.idle);
  }
}

/** Đọc lại đuôi nến đã cất trong IndexedDB cho một đồng/khung (chỉ chạy một lần mỗi khung).
 * @param {string} asset @param {string} tf @param {number} digits @param {ManifestTf} meta @param {import('../core/candles.js').TailBuffer} tail @param {(t: number) => number} slotOf @param {(i: number) => number} timeOf */
export function recallTail(asset, tf, digits, meta, tail, slotOf, timeOf) {
  const load = async () => {
    const raw = await db.get('tail', `${asset}/${tf}`);
    tail.loadPersisted(raw, digits, meta.close, t => {
      const i = slotOf(t);
      return timeOf(i) === t ? meta.count - i : null;
    });
  };
  return tail.past ??= load().catch(e => {
    oops(e, `đọc đuôi nến ${asset}/${tf}`);
  });
}

/** Cất đuôi nến đã chốt xuống IndexedDB và giữ lại mốc `kept` khi ghi đĩa thất bại (SCAR-STORE-03).
 * @param {string} asset @param {string} tf @param {number} digits @param {ManifestTf} meta @param {import('../core/candles.js').TailBuffer} tail @param {(i: number) => number} timeOf */
export function rememberTail(asset, tf, digits, meta, tail, timeOf) {
  const n = tail.closedCount;
  if (!n || n === tail.kept) return;
  const prev = tail.kept;
  tail.kept = n;
  const rec = { t: timeOf(meta.count), digits, px: Int32Array.from(tail.px), idle: Uint8Array.from(tail.idle) };
  db.put('tail', rec, `${asset}/${tf}`).catch(() => {
    if (tail.kept === n) tail.kept = prev;
  });
}

/** @typedef {{
 *   block: number,
 *   overlap: number,
 *   tf: Record<string, ManifestTf>,
 *   meta(tf: string): ManifestTf,
 *   blockCount(tf: string): number,
 *   needs(tfs: string[]): string[],
 *   finer(tf: string, tfs: readonly string[]): string[],
 *   grid(tf: string): { start: number, step: number },
 *   tail(tf: string): import('../core/candles.js').TailBuffer,
 *   part(tf: string, b: number): BlockPart,
 *   under(f: string, tf: string, from: number, to: number): { lo: number, hi: number, list: number[] },
 *   seam(tf: string): SeamCandle | undefined,
 * }} StoreJobContext */

/** Lập danh sách công việc quét theo từng khối (hỗ trợ cả khối gốc vật lý lẫn khung dẫn xuất gộp từ khung mịn).
 * @param {import('./store.js').Store} store @param {StoreJobContext} ctx @param {string} tf @param {string[]} tfs @returns {ScanJobSpec[]} */
export function buildScanJobs(store, ctx, tf, tfs) {
  const meta = ctx.meta(tf);
  const blockCount = ctx.blockCount(tf);
  const last = blockCount - 1;
  const roots = ctx.needs(tfs);
  const active = Object.keys(ctx.tf).filter(f => roots.includes(f) || tfs.includes(f));
  /** @param {string} f */
  const via = f => (roots.includes(f) ? undefined : ctx.finer(f, active).at(-1));
  /** @param {string} f @returns {string} */
  const rootOf = f => {
    const v = via(f);
    return v ? rootOf(v) : f;
  };
  const root = rootOf(tf);
  const into = active
    .filter(f => f !== tf && rootOf(f) === tf)
    .map(f => {
      const g = ctx.grid(f);
      return { tf: f, of: /** @type {string} */ (via(f)), start: g.start, step: g.step };
    });
  const feedOnly = !tfs.includes(tf);
  const short = meta.count - last * ctx.block <= ctx.overlap;
  const tail = feedOnly ? undefined : ctx.tail(tf).toCandleTail();
  return Array.from({ length: blockCount }, (_, b) => {
    const first = b * ctx.block;
    const n = Math.min(ctx.block + ctx.overlap, meta.count - first);
    const starts = b === last ? undefined : ctx.block;
    const open = (b > 0 ? LEFT : 0) | (b < last ? RIGHT : 0);
    const tailArg = !feedOnly && (b === last || (short && b === last - 1)) ? tail : undefined;
    if (root === tf) {
      const { url, hash } = ctx.part(tf, b);
      return {
        store, tf, first, n, starts: feedOnly ? 0 : starts, open: feedOnly ? 0 : open,
        tail: tailArg, url, hash, grid: ctx.grid(tf), into, ...(feedOnly && { feedOnly: true }),
      };
    }
    return {
      store, tf, first, n, starts, open, tail: tailArg,
      root, under: ctx.under(root, tf, first, first + n).list, seam: ctx.seam(tf),
    };
  });
}

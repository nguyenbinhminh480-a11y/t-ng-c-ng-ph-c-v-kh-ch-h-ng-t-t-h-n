// Đo kích thước (raw/gzip/brotli), khóa ngân sách hiệu năng 4 trụ cột tests/moc.json và xuất bảng Markdown CI.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { ROOT, toPosix } from './safety.mjs';

/** @typedef {{ raw: number, gzip: number, brotli: number }} ByteTriplet */
/** @typedef {{ files: number, rawKb: number, gzipKb: number, brotliKb: number }} GroupSize */
/** @typedef {{ file: string, rawKb: number, gzipKb: number, brotliKb: number }} ChunkSize */
/** @typedef {{ gateCriticalGzipKb: number, postUnlockGzipKb: number, mainThreadJsParseKb: number, lazyChunkGzipKb: number, totalGzipKb: number }} DistBudgets */
/** @typedef {{
 *   gateCritical: GroupSize,
 *   postUnlock: GroupSize,
 *   mainThreadJsParse: GroupSize,
 *   worker: GroupSize,
 *   lazyChunks: GroupSize,
 *   fonts: GroupSize,
 *   assets: GroupSize,
 *   total: GroupSize,
 * }} DistGroupBreakdown */
/** @typedef {{
 *   outDir: string,
 *   files: string[],
 *   gateCriticalGzipKb: number,
 *   gateCriticalBrotliKb: number,
 *   postUnlockGzipKb: number,
 *   postUnlockBrotliKb: number,
 *   mainThreadJsParseKb: number,
 *   maxLazyChunkGzipKb: number,
 *   totalGzipKb: number,
 *   totalBrotliKb: number,
 *   lazyChunkSizes: ChunkSize[],
 *   groups: DistGroupBreakdown,
 *   budgets: DistBudgets,
 *   staticPreloads: string[],
 *   postUnlockChunks: string[],
 *   lazyChunks: string[],
 *   version: string | null,
 * }} BuildReport */

const BROTLI_OPTS = Object.freeze({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } });

/** Đọc và xác thực fail-closed bộ trần ngân sách 4 trụ cột của bản đóng gói từ tests/moc.json.
 * @returns {Promise<DistBudgets>} */
export async function readDistBudgets() {
  const mocRaw = await readFile(path.join(ROOT, 'tests', 'moc.json'), 'utf8');
  const moc = /** @type {{ trang?: Record<string, unknown> }} */ (JSON.parse(mocRaw));
  const page = moc.trang;
  if (!page || typeof page !== 'object') {
    throw new Error('tests/moc.json thiếu mục "trang"');
  }
  /** @param {string} key @returns {number} */
  const pick = key => {
    const val = page[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
      throw new Error(`tests/moc.json thiếu hoặc sai trần số dương "${key}"`);
    }
    return val;
  };
  return {
    gateCriticalGzipKb: pick('trần pha mở cổng bản đóng gói, đã nén (KB)'),
    postUnlockGzipKb: pick('trần pha vào màn chính bản đóng gói, đã nén (KB)'),
    mainThreadJsParseKb: pick('trần phân tích JS luồng chính bản đóng gói (KB)'),
    lazyChunkGzipKb: pick('trần mỗi gói tải lười bản đóng gói, đã nén (KB)'),
    totalGzipKb: pick('trần tổng bản đóng gói, đã nén (KB)'),
  };
}

/** Đo đủ 3 trục kích thước của một bộ đệm (.woff2 giữ nguyên byte thật vì đã nén sẵn).
 * @param {Buffer} buf @param {string} rel @returns {ByteTriplet} */
export function measureBuffer(buf, rel) {
  if (rel.endsWith('.woff2')) return { raw: buf.length, gzip: buf.length, brotli: buf.length };
  return {
    raw: buf.length,
    gzip: gzipSync(buf, { level: 6 }).length,
    brotli: brotliCompressSync(buf, BROTLI_OPTS).length,
  };
}

/** Cộng dồn kích thước raw/gzip/brotli cho một tập tệp trong bản đóng gói.
 * @param {Iterable<string>} rels @param {Map<string, ByteTriplet>} table @param {ByteTriplet[]} [extras] @returns {GroupSize} */
export function sumGroup(rels, table, extras = []) {
  let files = 0;
  let raw = 0;
  let gzip = 0;
  let brotli = 0;
  for (const rel of rels) {
    const entry = table.get(rel);
    if (!entry) throw new Error(`Thiếu tệp khi tổng hợp nhóm ngân sách: ${rel}`);
    files++;
    raw += entry.raw;
    gzip += entry.gzip;
    brotli += entry.brotli;
  }
  for (const extra of extras) {
    files++;
    raw += extra.raw;
    gzip += extra.gzip;
    brotli += extra.brotli;
  }
  return { files, rawKb: raw / 1000, gzipKb: gzip / 1000, brotliKb: brotli / 1000 };
}

/** Kiểm tra fail-closed cả năm chốt chặn ngân sách hiệu năng của bản đóng gói sản xuất.
 * @param {{ gateCriticalGzipKb: number, postUnlockGzipKb: number, mainThreadJsParseKb: number, lazyChunkSizes: ChunkSize[], totalGzipKb: number }} metrics
 * @param {DistBudgets} budgets */
export function assertDistBudgets(metrics, budgets) {
  if (metrics.gateCriticalGzipKb > budgets.gateCriticalGzipKb) {
    throw new Error(`Pha mở cổng bản đóng gói ${metrics.gateCriticalGzipKb.toFixed(1)} KB gzip vượt trần ${budgets.gateCriticalGzipKb} KB`);
  }
  if (metrics.postUnlockGzipKb > budgets.postUnlockGzipKb) {
    throw new Error(`Pha vào màn chính bản đóng gói ${metrics.postUnlockGzipKb.toFixed(1)} KB gzip vượt trần ${budgets.postUnlockGzipKb} KB`);
  }
  if (metrics.mainThreadJsParseKb > budgets.mainThreadJsParseKb) {
    throw new Error(`Khối JS phân tích luồng chính ${metrics.mainThreadJsParseKb.toFixed(1)} KB vượt trần ${budgets.mainThreadJsParseKb} KB`);
  }
  for (const item of metrics.lazyChunkSizes) {
    if (item.gzipKb > budgets.lazyChunkGzipKb) {
      throw new Error(`Gói tải lười ${item.file} nặng ${item.gzipKb.toFixed(1)} KB gzip vượt trần ${budgets.lazyChunkGzipKb} KB`);
    }
  }
  if (metrics.totalGzipKb > budgets.totalGzipKb) {
    throw new Error(`Tổng bản đóng gói nặng ${metrics.totalGzipKb.toFixed(1)} KB gzip vượt trần ${budgets.totalGzipKb} KB`);
  }
}

/** Tạo bảng Markdown phân rã ngân sách hiệu năng 4 trụ cột cho GITHUB_STEP_SUMMARY.
 * @param {BuildReport} report @returns {string} */
export function formatBudgetSummaryMarkdown(report) {
  const { budgets, groups } = report;
  /** @param {string} label @param {number} actual @param {number} limit @param {string} unit @param {string} ref */
  const budgetRow = (label, actual, limit, unit, ref) => {
    const pct = (actual / limit) * 100;
    const left = limit - actual;
    const status = actual <= limit ? 'ĐẠT' : 'VƯỢT';
    return `| ${label} | ${actual.toFixed(1)} ${unit} | ${ref} | ${limit} ${unit} | ${pct.toFixed(1)}% | ${left >= 0 ? '+' : ''}${left.toFixed(1)} ${unit} | ${status} |`;
  };
  /** @param {string} name @param {GroupSize} g */
  const groupRow = (name, g) => `| ${name} | ${g.files} | ${g.rawKb.toFixed(1)} KB | ${g.gzipKb.toFixed(1)} KB | ${g.brotliKb.toFixed(1)} KB |`;
  const sortedLazy = [...report.lazyChunkSizes].sort((a, b) => b.gzipKb - a.gzipKb);
  return [
    `### Ngân sách hiệu năng bản đóng gói \`dist/\`${report.version ? ` (bản \`${report.version}\`)` : ''}`,
    '',
    '| Trụ cột / Chốt chặn | Thực tế | Brotli (q6) | Trần | Mức dùng | Còn dư | Kết quả |',
    '|---|---:|---:|---:|---:|---:|---|',
    budgetRow('Pha mở cổng (Gate Critical)', report.gateCriticalGzipKb, budgets.gateCriticalGzipKb, 'KB gzip', `${report.gateCriticalBrotliKb.toFixed(1)} KB`),
    budgetRow('Pha vào màn chính (Post-Unlock)', report.postUnlockGzipKb, budgets.postUnlockGzipKb, 'KB gzip', `${report.postUnlockBrotliKb.toFixed(1)} KB`),
    budgetRow('Phân tích JS luồng chính (Parse)', report.mainThreadJsParseKb, budgets.mainThreadJsParseKb, 'KB raw', `${groups.mainThreadJsParse.brotliKb.toFixed(1)} KB`),
    budgetRow('Gói tải lười lớn nhất', report.maxLazyChunkGzipKb, budgets.lazyChunkGzipKb, 'KB gzip', `${(sortedLazy[0]?.brotliKb ?? 0).toFixed(1)} KB`),
    budgetRow('Tổng bản đóng gói (App Shell)', report.totalGzipKb, budgets.totalGzipKb, 'KB gzip', `${report.totalBrotliKb.toFixed(1)} KB`),
    '',
    '#### Phân rã theo nhóm tài nguyên',
    '',
    '| Nhóm | Số tệp | Sau minify (raw) | Gzip (mức 6) | Brotli (q6) |',
    '|---|---:|---:|---:|---:|',
    groupRow('`gateCritical` (mở cổng)', groups.gateCritical),
    groupRow('`postUnlock` (vào màn chính + worker + manifest)', groups.postUnlock),
    groupRow('`mainThreadJsParse` (JS luồng chính)', groups.mainThreadJsParse),
    groupRow('`worker` (`js/worker.js`)', groups.worker),
    groupRow('`lazyChunks` (các gói tải lười)', groups.lazyChunks),
    groupRow('`fonts` (`.woff2`)', groups.fonts),
    groupRow('`assets` (HTML, CSS, ảnh, biểu tượng, SW)', groups.assets),
    groupRow('**`total` (toàn bộ `dist/`, trừ `data/` và `.map`)**', groups.total),
    '',
    '#### Chi tiết từng gói tải lười (`js/chunks/`)',
    '',
    '| Gói | Raw | Gzip | Brotli (q6) | Trần |',
    '|---|---:|---:|---:|---:|',
    ...sortedLazy.map(c => `| \`${c.file}\` | ${c.rawKb.toFixed(1)} KB | ${c.gzipKb.toFixed(1)} KB | ${c.brotliKb.toFixed(1)} KB | ${budgets.lazyChunkGzipKb} KB |`),
  ].join('\n');
}

/** Đo toàn bộ tệp runtime trong dist/, đối chiếu 5 chốt chặn tests/moc.json và trả về BuildReport.
 * @param {{
 *   outDir: string,
 *   webDir: string,
 *   allFiles: string[],
 *   staticPreloads: string[],
 *   postUnlockChunks: string[],
 *   workerChunks?: string[],
 *   lazyChunks: string[],
 *   version: string | null,
 * }} input
 * @returns {Promise<BuildReport>} */
export async function measureAndAssertDist({ outDir, webDir, allFiles, staticPreloads, postUnlockChunks, workerChunks = ['js/worker.js'], lazyChunks, version }) {
  const runtimeFiles = allFiles.filter(f => !f.endsWith('.map'));
  const measuredEntries = await Promise.all(runtimeFiles.map(async rel => {
    const buf = await readFile(path.join(outDir, rel));
    return /** @type {const} */ ([rel, measureBuffer(buf, rel)]);
  }));
  /** @type {Map<string, ByteTriplet>} */
  const runtimeTable = new Map(measuredEntries);

  const fontFiles = runtimeFiles.filter(f => f.endsWith('.woff2'));
  const assetFiles = runtimeFiles.filter(f => !f.endsWith('.js') && !f.endsWith('.woff2'));
  const gateJsFiles = ['js/guard.js', 'js/main.js', ...staticPreloads.map(f => `js/${f}.js`)];
  const gateFiles = new Set(['index.html', 'style.css', ...gateJsFiles, ...fontFiles]);
  const postUnlockFiles = new Set([...postUnlockChunks, ...workerChunks.filter(f => !gateFiles.has(f))]);
  const mainThreadJsFiles = new Set([...gateJsFiles, ...postUnlockChunks]);

  /** @type {ByteTriplet[]} */
  const postUnlockExtras = [];
  const manifestPath = path.join(webDir, 'data', 'manifest.json');
  if (existsSync(manifestPath)) {
    postUnlockExtras.push(measureBuffer(await readFile(manifestPath), 'data/manifest.json'));
  }

  const lazyChunkRels = lazyChunks.map(metaPath => toPosix(path.relative(outDir, path.resolve(ROOT, metaPath))));
  /** @type {ChunkSize[]} */
  const lazyChunkSizes = lazyChunkRels.map(rel => {
    const entry = runtimeTable.get(rel);
    if (!entry) throw new Error(`Thiếu gói tải lười trong bản đóng gói: ${rel}`);
    return { file: rel, rawKb: entry.raw / 1000, gzipKb: entry.gzip / 1000, brotliKb: entry.brotli / 1000 };
  });
  const maxLazyChunkGzipKb = lazyChunkSizes.reduce((max, item) => Math.max(max, item.gzipKb), 0);

  /** @type {DistGroupBreakdown} */
  const groups = {
    gateCritical: sumGroup(gateFiles, runtimeTable),
    postUnlock: sumGroup(postUnlockFiles, runtimeTable, postUnlockExtras),
    mainThreadJsParse: sumGroup(mainThreadJsFiles, runtimeTable),
    worker: sumGroup(workerChunks, runtimeTable),
    lazyChunks: sumGroup(lazyChunkRels, runtimeTable),
    fonts: sumGroup(fontFiles, runtimeTable),
    assets: sumGroup(assetFiles, runtimeTable),
    total: sumGroup(runtimeFiles, runtimeTable),
  };

  const gateCriticalGzipKb = groups.gateCritical.gzipKb;
  const gateCriticalBrotliKb = groups.gateCritical.brotliKb;
  const postUnlockGzipKb = groups.postUnlock.gzipKb;
  const postUnlockBrotliKb = groups.postUnlock.brotliKb;
  const mainThreadJsParseKb = groups.mainThreadJsParse.rawKb;
  const totalGzipKb = groups.total.gzipKb;
  const totalBrotliKb = groups.total.brotliKb;

  const budgets = await readDistBudgets();
  assertDistBudgets({ gateCriticalGzipKb, postUnlockGzipKb, mainThreadJsParseKb, lazyChunkSizes, totalGzipKb }, budgets);

  return {
    outDir,
    files: allFiles,
    gateCriticalGzipKb,
    gateCriticalBrotliKb,
    postUnlockGzipKb,
    postUnlockBrotliKb,
    mainThreadJsParseKb,
    maxLazyChunkGzipKb,
    totalGzipKb,
    totalBrotliKb,
    lazyChunkSizes,
    groups,
    budgets,
    staticPreloads,
    postUnlockChunks,
    lazyChunks,
    version,
  };
}

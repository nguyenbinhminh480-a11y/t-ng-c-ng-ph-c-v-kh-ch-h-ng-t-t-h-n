// Đóng gói bản sản xuất từ web/ sang dist/ bằng esbuild:
// - Mục tiêu hiện đại đồng nhất với TS 7 (es2024 + Chrome 120 / Safari 17.4 / Firefox 128)
// - Nén gọn, cắt mã chết (tree-shaking), tách gói tải lười (code splitting) cho bộ đọc ảnh
// - Sinh source map tách rời (.map), không bỏ qua bất kỳ cảnh báo nào, đầu ra tất định theo byte
// - Giữ nguyên khả năng đóng dấu CSP + Service Worker qua tools/stamp.mjs
//     node tools/build-web.mjs [--out dist] [--stamp]
import { cp, link, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { stamp } from './stamp.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const DEFAULT_OUT = path.join(ROOT, 'dist');
const SW_MARKER = "const FILES = {}, CSP = '';";

export const BUILD_TARGET = /** @type {const} */ (['es2024', 'chrome120', 'safari17.4', 'firefox128']);
const CSS_TARGET = /** @type {const} */ (['chrome120', 'safari17.4', 'firefox128']);
const LAZY_ONLY_PATTERN = /(?:^|\/)(?:core\/reader\/|ui\/(?:photo|editor))/;

/** @param {string} label @param {esbuild.BuildResult} result */
function assertZeroWarnings(label, result) {
  if (!result.warnings.length) return;
  const formatted = esbuild.formatMessagesSync(result.warnings, { kind: 'warning', color: false }).join('\n');
  throw new Error(`esbuild cảnh báo ở bước ${label} (không cho phép bỏ qua):\n${formatted}`);
}

/** @param {string} dir @returns {Promise<string[]>} */
async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter(e => e.isFile())
    .map(e => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter(f => !f.startsWith('data/'))
    .sort();
}

/** Gắn kho dữ liệu nến vào thư mục đích bằng hardlink cùng phân vùng (0 byte nhân bản, không vượt ranh giới realpath).
 * @param {string} srcDir @param {string} dstDir */
async function populateDataDir(srcDir, dstDir) {
  const [srcStat, dstParentStat] = await Promise.all([stat(srcDir), stat(path.dirname(dstDir))]);
  if (srcStat.dev !== dstParentStat.dev) {
    await cp(srcDir, dstDir, { recursive: true });
    return;
  }
  const entries = await readdir(srcDir, { recursive: true, withFileTypes: true });
  await mkdir(dstDir, { recursive: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const rel = path.relative(srcDir, path.join(entry.parentPath, entry.name));
      await mkdir(path.join(dstDir, rel), { recursive: true });
    }
  }
  for (const entry of entries) {
    if (entry.isFile()) {
      const src = path.join(entry.parentPath, entry.name);
      const rel = path.relative(srcDir, src);
      await link(src, path.join(dstDir, rel));
    }
  }
}

/** @returns {Promise<number>} */
async function readFirstLoadBudgetKb() {
  const mocRaw = await readFile(path.join(ROOT, 'tests', 'moc.json'), 'utf8');
  const moc = /** @type {{ trang?: Record<string, number> }} */ (JSON.parse(mocRaw));
  const limit = moc.trang?.['trần tải lần mở đầu, đã nén (KB)'];
  return typeof limit === 'number' && limit > 0 ? limit : 160;
}

/** @typedef {{ outDir: string, files: string[], firstLoadGzipKb: number, staticPreloads: string[], lazyChunks: string[], version: string | null }} BuildReport */

/** Đóng gói toàn bộ ứng dụng web vào thư mục đích.
 * @param {{ outDir?: string, stampOutput?: boolean, includeData?: boolean }} [options]
 * @returns {Promise<BuildReport>} */
export async function buildWeb(options = {}) {
  const outDir = path.resolve(options.outDir ?? DEFAULT_OUT);
  const stampOutput = options.stampOutput === true;
  const includeData = options.includeData !== false;

  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, 'js'), { recursive: true });

  // 1. Gói chính (ESM + code splitting giữ riêng nhánh đọc ảnh tải lười)
  const mainResult = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(WEB_DIR, 'js/main.js')],
    outdir: path.join(outDir, 'js'),
    entryNames: '[name]',
    chunkNames: 'chunks/[name]-[hash]',
    bundle: true,
    format: 'esm',
    splitting: true,
    treeShaking: true,
    minify: true,
    sourcemap: 'external',
    target: [...BUILD_TARGET],
    platform: 'browser',
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent',
  });
  assertZeroWarnings('main', mainResult);

  // Xác minh gói tải lần đầu không kéo theo mã đọc ảnh/sửa nến
  const mainMetaEntry = Object.entries(mainResult.metafile.outputs)
    .find(([outPath]) => outPath.split(path.sep).join('/').endsWith('/js/main.js') || outPath.split(path.sep).join('/') === 'js/main.js');
  if (!mainMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/main.js trong metafile');
  const [, mainMeta] = mainMetaEntry;
  for (const inputPath of Object.keys(mainMeta.inputs)) {
    const normalized = inputPath.split(path.sep).join('/');
    if (LAZY_ONLY_PATTERN.test(normalized)) {
      throw new Error(`Gói chính bị lẫn mã tải lười: ${normalized}`);
    }
  }

  const jsDirRel = path.relative(ROOT, path.join(outDir, 'js')).split(path.sep).join('/');
  const staticPreloads = mainMeta.imports
    .filter(imp => imp.kind === 'import-statement' && !imp.external)
    .map(imp => {
      const norm = imp.path.split(path.sep).join('/');
      const rel = path.posix.relative(jsDirRel, norm);
      return rel.endsWith('.js') ? rel.slice(0, -3) : rel;
    })
    .sort();
  const lazyChunks = Object.keys(mainResult.metafile.outputs)
    .map(p => p.split(path.sep).join('/'))
    .filter(p => p.includes('/js/chunks/') && p.endsWith('.js'))
    .sort();

  // 2. Worker độc lập (ESM, tự chứa đầy đủ để giảm lượt xin mạng trong worker)
  const workerResult = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(WEB_DIR, 'js/worker.js')],
    outfile: path.join(outDir, 'js/worker.js'),
    bundle: true,
    format: 'esm',
    splitting: false,
    treeShaking: true,
    minify: true,
    sourcemap: 'external',
    target: [...BUILD_TARGET],
    platform: 'browser',
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent',
  });
  assertZeroWarnings('worker', workerResult);

  // 3. Guard tải sớm (classic script IIFE)
  const guardResult = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(WEB_DIR, 'js/guard.js')],
    outfile: path.join(outDir, 'js/guard.js'),
    bundle: true,
    format: 'iife',
    treeShaking: true,
    minify: true,
    sourcemap: 'external',
    target: [...BUILD_TARGET],
    platform: 'browser',
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent',
  });
  assertZeroWarnings('guard', guardResult);

  // 4. Service worker: nén tối đa nhưng giữ nguyên mốc khai báo FILES/CSP cho tools/stamp.mjs
  const swSource = await readFile(path.join(WEB_DIR, 'sw.js'), 'utf8');
  if (swSource.split(SW_MARKER).length !== 2) {
    throw new Error(`web/sw.js phải có đúng một mốc "${SW_MARKER}"`);
  }
  const swBody = swSource.replace(SW_MARKER, '');
  const swResult = await esbuild.build({
    absWorkingDir: ROOT,
    stdin: { contents: swBody, resolveDir: WEB_DIR, sourcefile: 'web/sw.js', loader: 'js' },
    outfile: path.join(outDir, 'sw.js'),
    bundle: true,
    format: 'iife',
    treeShaking: true,
    minify: true,
    sourcemap: 'external',
    target: [...BUILD_TARGET],
    platform: 'browser',
    legalComments: 'none',
    banner: { js: SW_MARKER },
    metafile: true,
    logLevel: 'silent',
  });
  assertZeroWarnings('sw', swResult);

  // 5. CSS nén gọn kèm source map tách rời
  const cssResult = await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(WEB_DIR, 'style.css')],
    outfile: path.join(outDir, 'style.css'),
    bundle: false,
    minify: true,
    sourcemap: 'external',
    target: [...CSS_TARGET],
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent',
  });
  assertZeroWarnings('css', cssResult);

  // 6. Tài nguyên tĩnh và HTML (cập nhật data-next đúng với các chunk tĩnh của bản đóng gói)
  await Promise.all([
    cp(path.join(WEB_DIR, 'icons'), path.join(outDir, 'icons'), { recursive: true }),
    cp(path.join(WEB_DIR, 'vendor'), path.join(outDir, 'vendor'), { recursive: true }),
    cp(path.join(WEB_DIR, 'manifest.webmanifest'), path.join(outDir, 'manifest.webmanifest')),
    cp(path.join(WEB_DIR, 'sample.webp'), path.join(outDir, 'sample.webp')),
  ]);

  const rawHtml = await readFile(path.join(WEB_DIR, 'index.html'), 'utf8');
  const nextAttrPattern = /(<script src="js\/guard\.js" data-next=")[^"]*(")/;
  if (!nextAttrPattern.test(rawHtml)) {
    throw new Error('web/index.html thiếu thẻ guard.js với thuộc tính data-next');
  }
  const photoChunk = lazyChunks.find(p => /\/js\/chunks\/photo-sample-[\w-]+\.js$/.test(p));
  const photoSpec = photoChunk ? `./${path.posix.relative(jsDirRel, photoChunk)}` : '';
  let distHtml = rawHtml.replace(nextAttrPattern, `$1${staticPreloads.join(' ')}$2`);
  if (photoSpec) {
    distHtml = distHtml.replace('<script type="module" src="js/main.js">', `<script type="module" src="js/main.js" data-photo="${photoSpec}">`);
  }
  await writeFile(path.join(outDir, 'index.html'), distHtml);

  // Liên kết cứng thư mục dữ liệu nến (không nhân bản dung lượng, không vi phạm kiểm tra realpath của máy chủ tĩnh)
  const webDataDir = path.join(WEB_DIR, 'data');
  if (includeData && existsSync(webDataDir)) {
    await populateDataDir(webDataDir, path.join(outDir, 'data'));
  }

  let version = null;
  if (stampOutput) {
    version = await stamp(outDir);
  }

  // 7. Đo tổng dung lượng tải lần đầu (gzip mức 6) và kiểm tra trần ngân sách
  const allFiles = await listFiles(outDir);
  const firstLoadFiles = new Set([
    'index.html',
    'style.css',
    'js/guard.js',
    'js/main.js',
    'js/worker.js',
    ...staticPreloads.map(f => `js/${f}.js`),
    ...allFiles.filter(f => f.endsWith('.woff2')),
  ]);

  let firstLoadBytes = 0;
  for (const rel of firstLoadFiles) {
    const abs = path.join(outDir, rel);
    if (rel.endsWith('.woff2')) {
      firstLoadBytes += (await stat(abs)).size;
    } else {
      firstLoadBytes += gzipSync(await readFile(abs), { level: 6 }).length;
    }
  }
  const manifestPath = path.join(WEB_DIR, 'data', 'manifest.json');
  if (existsSync(manifestPath)) {
    firstLoadBytes += gzipSync(await readFile(manifestPath), { level: 6 }).length;
  }

  const firstLoadGzipKb = firstLoadBytes / 1000;
  const budgetKb = await readFirstLoadBudgetKb();
  if (firstLoadGzipKb > budgetKb) {
    throw new Error(`Bản đóng gói tải lần đầu ${firstLoadGzipKb.toFixed(1)} KB gzip vượt trần ${budgetKb} KB`);
  }

  return { outDir, files: allFiles, firstLoadGzipKb, staticPreloads, lazyChunks, version };
}

if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  let outDir = DEFAULT_OUT;
  let stampOutput = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--stamp') {
      stampOutput = true;
    } else if (a === '--out') {
      const next = args[++i];
      if (!next) throw new Error('Thiếu đường dẫn sau --out');
      outDir = next;
    } else {
      throw new Error(`Tham số không hợp lệ: ${a}`);
    }
  }
  const report = await buildWeb({ outDir, stampOutput });
  console.log(
    `Đóng gói sản xuất đạt: ${report.files.length} tệp (tải đầu ${report.firstLoadGzipKb.toFixed(1)} KB gzip, ${report.lazyChunks.length} gói tải lười, mục tiêu ${BUILD_TARGET.join('/')}${report.version ? `, bản ${report.version}` : ''})`,
  );
}

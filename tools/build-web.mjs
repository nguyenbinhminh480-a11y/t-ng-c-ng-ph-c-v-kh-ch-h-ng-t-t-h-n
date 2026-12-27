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
const WORKER_UI_PATTERN = /(?:^|\/)web\/js\/ui\//;
const FORBIDDEN_SINK = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b|\beval\s*\(|\bnew\s+Function\b/;
const ALLOWED_HOSTS = new Set(['data-api.binance.vision', 'www.w3.org']);

/** @param {string} label @param {esbuild.BuildResult} result */
function assertZeroWarnings(label, result) {
  if (!result.warnings.length) return;
  const formatted = esbuild.formatMessagesSync(result.warnings, { kind: 'warning', color: false }).join('\n');
  throw new Error(`esbuild cảnh báo ở bước ${label} (không cho phép bỏ qua):\n${formatted}`);
}

/** @param {string} label @param {esbuild.Metafile} metafile */
function assertZeroExternalImports(label, metafile) {
  for (const [outPath, meta] of Object.entries(metafile.outputs)) {
    for (const imp of meta.imports) {
      if (imp.external) {
        throw new Error(`Gói ${label} (${outPath}) rò rỉ import bên ngoài: ${imp.path}`);
      }
    }
  }
}

/** Đóng gói một mục JS bằng cấu hình sản xuất thống nhất (UTF-8, cắt debugger, tree-shaking, source map tách rời, 0 cảnh báo, 0 external).
 * @param {string} label @param {esbuild.BuildOptions} opts */
async function buildJs(label, opts) {
  const result = await esbuild.build({
    absWorkingDir: ROOT,
    bundle: true,
    treeShaking: true,
    minify: true,
    charset: 'utf8',
    drop: ['debugger'],
    sourcemap: 'external',
    target: [...BUILD_TARGET],
    platform: 'browser',
    legalComments: 'none',
    logLevel: 'silent',
    ...opts,
    metafile: true,
  });
  assertZeroWarnings(label, result);
  assertZeroExternalImports(label, result.metafile);
  return result;
}

/** Quét lại toàn bộ tệp JS sản xuất đã xuất: cấm XSS/eval sink và chỉ cho phép tên miền thuộc danh sách trắng.
 * @param {string} outDir @param {string[]} jsFiles */
async function assertEmittedJsSafety(outDir, jsFiles) {
  await Promise.all(jsFiles.map(async rel => {
    const code = await readFile(path.join(outDir, rel), 'utf8');
    const sink = code.match(FORBIDDEN_SINK);
    if (sink) throw new Error(`Tệp sản xuất ${rel} chứa hàm nguy hiểm: ${sink[0]}`);
    for (const match of code.matchAll(/https?:\/\/([\w.-]+)/g)) {
      const host = match[1];
      if (!host || !ALLOWED_HOSTS.has(host)) {
        throw new Error(`Tệp sản xuất ${rel} chứa địa chỉ ngoài danh sách trắng: ${match[0]}`);
      }
    }
  }));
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

  const [swSource, rawHtml] = await Promise.all([
    readFile(path.join(WEB_DIR, 'sw.js'), 'utf8'),
    readFile(path.join(WEB_DIR, 'index.html'), 'utf8'),
  ]);
  if (swSource.split(SW_MARKER).length !== 2) {
    throw new Error(`web/sw.js phải có đúng một mốc "${SW_MARKER}"`);
  }
  const swBody = swSource.replace(SW_MARKER, '');

  // Chạy song song toàn bộ 5 mục đóng gói độc lập và chép tài nguyên tĩnh
  const [mainResult, workerResult, , , cssResult] = await Promise.all([
    // 1. Gói chính (ESM + code splitting giữ riêng nhánh đọc ảnh tải lười)
    buildJs('main', {
      entryPoints: [path.join(WEB_DIR, 'js/main.js')],
      outdir: path.join(outDir, 'js'),
      entryNames: '[name]',
      chunkNames: 'chunks/[name]-[hash]',
      format: 'esm',
      splitting: true,
    }),
    // 2. Worker độc lập (ESM tự chứa hoàn toàn)
    buildJs('worker', {
      entryPoints: [path.join(WEB_DIR, 'js/worker.js')],
      outfile: path.join(outDir, 'js/worker.js'),
      format: 'esm',
      splitting: false,
    }),
    // 3. Guard tải sớm (classic script IIFE)
    buildJs('guard', {
      entryPoints: [path.join(WEB_DIR, 'js/guard.js')],
      outfile: path.join(outDir, 'js/guard.js'),
      format: 'iife',
    }),
    // 4. Service worker: nén tối đa nhưng giữ nguyên mốc khai báo FILES/CSP cho tools/stamp.mjs
    buildJs('sw', {
      stdin: { contents: swBody, resolveDir: WEB_DIR, sourcefile: 'web/sw.js', loader: 'js' },
      outfile: path.join(outDir, 'sw.js'),
      format: 'iife',
      banner: { js: SW_MARKER },
    }),
    // 5. CSS nén gọn UTF-8 kèm source map tách rời
    esbuild.build({
      absWorkingDir: ROOT,
      entryPoints: [path.join(WEB_DIR, 'style.css')],
      outfile: path.join(outDir, 'style.css'),
      bundle: false,
      minify: true,
      charset: 'utf8',
      sourcemap: 'external',
      target: [...CSS_TARGET],
      legalComments: 'none',
      metafile: true,
      logLevel: 'silent',
    }),
    // 6. Tài nguyên tĩnh
    cp(path.join(WEB_DIR, 'icons'), path.join(outDir, 'icons'), { recursive: true }),
    cp(path.join(WEB_DIR, 'vendor'), path.join(outDir, 'vendor'), { recursive: true }),
    cp(path.join(WEB_DIR, 'manifest.webmanifest'), path.join(outDir, 'manifest.webmanifest')),
    cp(path.join(WEB_DIR, 'sample.webp'), path.join(outDir, 'sample.webp')),
  ]);
  assertZeroWarnings('css', cssResult);

  // Xác minh ranh giới gói chính (không lẫn mã đọc ảnh/sửa nến) và gói worker (không lẫn tầng ui/)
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
  const workerMetaEntry = Object.entries(workerResult.metafile.outputs)
    .find(([outPath]) => outPath.split(path.sep).join('/').endsWith('/js/worker.js') || outPath.split(path.sep).join('/') === 'js/worker.js');
  if (!workerMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/worker.js trong metafile');
  for (const inputPath of Object.keys(workerMetaEntry[1].inputs)) {
    const normalized = inputPath.split(path.sep).join('/');
    if (WORKER_UI_PATTERN.test(normalized)) {
      throw new Error(`Gói worker bị lẫn tầng giao diện: ${normalized}`);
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

  // Cập nhật index.html với data-next đúng chunk tĩnh và data-photo fail-closed cho nhánh tải lười
  const nextAttrPattern = /(<script src="js\/guard\.js" data-next=")[^"]*(")/;
  if (!nextAttrPattern.test(rawHtml)) {
    throw new Error('web/index.html thiếu thẻ guard.js với thuộc tính data-next');
  }
  const photoChunk = lazyChunks.find(p => /\/js\/chunks\/photo-sample-[\w-]+\.js$/.test(p));
  if (!photoChunk) {
    throw new Error('Không tìm thấy gói tải lười photo-sample trong bản đóng gói');
  }
  const mainScriptTag = '<script type="module" src="js/main.js">';
  if (!rawHtml.includes(mainScriptTag)) {
    throw new Error('web/index.html thiếu thẻ nạp js/main.js');
  }
  const photoSpec = `./${path.posix.relative(jsDirRel, photoChunk)}`;
  const distHtml = rawHtml
    .replace(nextAttrPattern, `$1${staticPreloads.join(' ')}$2`)
    .replace(mainScriptTag, `<script type="module" src="js/main.js" data-photo="${photoSpec}">`);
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

  // 7. Quét an toàn SAST trên toàn bộ tệp JS xuất ra và đo trần ngân sách tải lần đầu (gzip mức 6)
  const allFiles = await listFiles(outDir);
  await assertEmittedJsSafety(outDir, allFiles.filter(f => f.endsWith('.js')));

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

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
const TSCONFIG_RAW = Object.freeze({ compilerOptions: { target: 'ES2024', useDefineForClassFields: true } });
const LAZY_ONLY_PATTERN = /(?:^|\/)(?:core\/reader\/|ui\/(?:photo|editor))/;
const WORKER_UI_PATTERN = /(?:^|\/)web\/js\/ui\//;
const FORBIDDEN_INPUT_PATTERN = /(?:^|\/)node_modules\/|^node:/;
const FORBIDDEN_JS_SINK = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|document\.writeln?)\b|\beval\s*\(|\b(?:new\s+)?Function\s*\(|javascript:/;
const FORBIDDEN_CSS_SINK = /\bexpression\s*\(|javascript:|@import\s+(?:url\s*\(\s*)?['"]?https?:/i;
const ALLOWED_HOSTS = new Set(['data-api.binance.vision', 'www.w3.org']);

/** @param {string} p */
const toPosix = p => p.split(path.sep).join('/');

/** @param {string} label @param {esbuild.BuildResult} result */
function assertZeroWarnings(label, result) {
  if (!result.warnings.length) return;
  const formatted = esbuild.formatMessagesSync(result.warnings, { kind: 'warning', color: false }).join('\n');
  throw new Error(`esbuild cảnh báo ở bước ${label} (không cho phép bỏ qua):\n${formatted}`);
}

/** Cấm mọi import ngoài và mọi đầu vào từ node_modules/ hay node:* (chặn polyfill câm và phụ thuộc runtime ngoài).
 * @param {string} label @param {esbuild.Metafile} metafile @param {{ allowCssUrlTokens?: boolean }} [opts] */
function assertPureBrowserMetafile(label, metafile, { allowCssUrlTokens = false } = {}) {
  for (const inputPath of Object.keys(metafile.inputs)) {
    const norm = toPosix(inputPath);
    if (FORBIDDEN_INPUT_PATTERN.test(norm)) {
      throw new Error(`Gói ${label} kéo theo đầu vào/polyfill bị cấm: ${norm}`);
    }
  }
  for (const [outPath, meta] of Object.entries(metafile.outputs)) {
    for (const imp of meta.imports) {
      if (allowCssUrlTokens && imp.kind === 'url-token') continue;
      if (imp.external) {
        throw new Error(`Gói ${label} (${outPath}) rò rỉ import bên ngoài: ${imp.path}`);
      }
    }
  }
}

/** Đóng gói một mục JS bằng cấu hình sản xuất thống nhất (UTF-8, cắt debugger, tree-shaking, source map tách rời, 0 cảnh báo, 0 external/polyfill).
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
    tsconfigRaw: TSCONFIG_RAW,
    legalComments: 'none',
    logLevel: 'silent',
    ...opts,
    metafile: true,
  });
  assertZeroWarnings(label, result);
  assertPureBrowserMetafile(label, result.metafile);
  return result;
}

/** Thu thập toàn bộ khóa đầu ra tĩnh đạt được theo chiều sâu (BFS) qua import-statement từ entry.
 * @param {esbuild.Metafile} metafile @param {string} entryKey @returns {string[]} */
function collectStaticGraph(metafile, entryKey) {
  /** @type {Set<string>} */
  const visited = new Set([entryKey]);
  const queue = [entryKey];
  for (let i = 0; i < queue.length; i++) {
    const key = /** @type {string} */ (queue[i]);
    const meta = metafile.outputs[key];
    if (!meta) continue;
    for (const imp of meta.imports) {
      if (imp.kind !== 'import-statement' || imp.external) continue;
      if (!visited.has(imp.path)) {
        visited.add(imp.path);
        queue.push(imp.path);
      }
    }
  }
  return [...visited];
}

/** Quét an toàn SAST trên toàn bộ tệp JS xuất ra: cấm XSS/eval sink, cấm rò rỉ sourceMappingURL và chỉ cho phép host trắng.
 * @param {string} outDir @param {string[]} jsFiles */
async function assertEmittedJsSafety(outDir, jsFiles) {
  await Promise.all(jsFiles.map(async rel => {
    const code = await readFile(path.join(outDir, rel), 'utf8');
    const sink = code.match(FORBIDDEN_JS_SINK);
    if (sink) throw new Error(`Tệp sản xuất ${rel} chứa hàm nguy hiểm: ${sink[0]}`);
    if (code.includes('sourceMappingURL=')) {
      throw new Error(`Tệp sản xuất ${rel} rò rỉ liên kết sourceMappingURL nội tuyến`);
    }
    for (const match of code.matchAll(/https?:\/\/([\w.-]+)/g)) {
      const host = match[1];
      if (!host || !ALLOWED_HOSTS.has(host)) {
        throw new Error(`Tệp sản xuất ${rel} chứa địa chỉ ngoài danh sách trắng: ${match[0]}`);
      }
    }
  }));
}

/** Quét an toàn SAST cho dist/index.html: cấm inline script/handler và xác minh mọi tài nguyên/preload đều tồn tại trong dist/.
 * @param {string} outDir @param {string} html @param {Set<string>} fileSet */
function assertEmittedHtmlSafety(outDir, html, fileSet) {
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
    throw new Error('dist/index.html chứa thẻ <script> nội tuyến không có src');
  }
  if (/\son[a-z]+\s*=/i.test(html)) {
    throw new Error('dist/index.html chứa thuộc tính sự kiện nội tuyến on*=');
  }
  if (/javascript:/i.test(html)) {
    throw new Error('dist/index.html chứa liên kết javascript:');
  }
  for (const [, ref] of html.matchAll(/(?:src|href)="(?!data:|#|https?:)([^"]+)"/g)) {
    const clean = (ref ?? '').split(/[?#]/)[0] ?? '';
    if (!clean || clean.startsWith('/') || !fileSet.has(clean)) {
      throw new Error(`dist/index.html tham chiếu tệp không tồn tại trong ${outDir}: ${ref}`);
    }
  }
  const nextList = html.match(/data-next="([^"]*)"/)?.[1]?.split(' ').filter(Boolean) ?? [];
  for (const item of nextList) {
    if (!fileSet.has(`js/${item}.js`)) {
      throw new Error(`dist/index.html data-next trỏ tới tệp không tồn tại: js/${item}.js`);
    }
  }
  const photoAttr = html.match(/data-photo="([^"]+)"/)?.[1] ?? '';
  const photoRel = path.posix.normalize(path.posix.join('js', photoAttr));
  if (!photoAttr || !fileSet.has(photoRel)) {
    throw new Error(`dist/index.html data-photo trỏ tới tệp không tồn tại: ${photoRel}`);
  }
}

/** Quét an toàn SAST cho dist/style.css: cấm expression/javascript/@import ngoài, rò rỉ sourceMappingURL và kiểm tra url() có thật.
 * @param {string} outDir @param {Set<string>} fileSet */
async function assertEmittedCssSafety(outDir, fileSet) {
  const css = await readFile(path.join(outDir, 'style.css'), 'utf8');
  const sink = css.match(FORBIDDEN_CSS_SINK);
  if (sink) throw new Error(`dist/style.css chứa quy tắc nguy hiểm: ${sink[0]}`);
  if (css.includes('sourceMappingURL=')) {
    throw new Error('dist/style.css rò rỉ liên kết sourceMappingURL nội tuyến');
  }
  for (const [, raw] of css.matchAll(/url\(([^)]+)\)/g)) {
    const clean = (raw ?? '').trim().replaceAll(/^['"]|['"]$/g, '').split(/[?#]/)[0] ?? '';
    if (!clean || clean.startsWith('data:')) continue;
    if (clean.startsWith('/') || !fileSet.has(clean)) {
      throw new Error(`dist/style.css tham chiếu tài nguyên không tồn tại: ${clean}`);
    }
  }
}

/** Xác minh mọi source map tách rời đều hợp lệ chuẩn v3, không lộ đường dẫn tuyệt đối và trỏ đúng tệp nguồn có thật.
 * @param {string} outDir @param {string[]} mapFiles */
async function assertSourceMapsValid(outDir, mapFiles) {
  await Promise.all(mapFiles.map(async rel => {
    const mapAbs = path.join(outDir, rel);
    const parsed = /** @type {unknown} */ (JSON.parse(await readFile(mapAbs, 'utf8')));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`Source map hỏng cấu trúc: ${rel}`);
    }
    const map = /** @type {{ version?: unknown, sources?: unknown }} */ (parsed);
    if (map.version !== 3 || !Array.isArray(map.sources)) {
      throw new Error(`Source map không đạt chuẩn v3: ${rel}`);
    }
    const mapDir = path.dirname(mapAbs);
    for (const src of map.sources) {
      if (typeof src !== 'string' || !src) throw new Error(`Source map ${rel} chứa mục nguồn rỗng`);
      if (path.isAbsolute(src) || /^[a-zA-Z]:/.test(src)) {
        throw new Error(`Source map ${rel} rò rỉ đường dẫn tuyệt đối: ${src}`);
      }
      const resolved = path.resolve(mapDir, src);
      if (!existsSync(resolved)) {
        throw new Error(`Source map ${rel} trỏ tới tệp nguồn không tồn tại: ${src}`);
      }
    }
  }));
}

/** @param {string} dir @returns {Promise<string[]>} */
async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter(e => e.isFile())
    .map(e => toPosix(path.relative(dir, path.join(e.parentPath, e.name))))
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

/** @typedef {{ firstLoadGzipKb: number, lazyChunkGzipKb: number, totalGzipKb: number }} DistBudgets */
/** @typedef {{ file: string, gzipKb: number }} ChunkSize */
/** @typedef {{ outDir: string, files: string[], firstLoadGzipKb: number, maxLazyChunkGzipKb: number, totalGzipKb: number, lazyChunkSizes: ChunkSize[], staticPreloads: string[], lazyChunks: string[], version: string | null }} BuildReport */

/** Đọc và xác thực fail-closed bộ trần ngân sách 3 tầng của bản đóng gói từ tests/moc.json.
 * @returns {Promise<DistBudgets>} */
async function readDistBudgets() {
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
    firstLoadGzipKb: pick('trần tải lần mở đầu bản đóng gói, đã nén (KB)'),
    lazyChunkGzipKb: pick('trần mỗi gói tải lười bản đóng gói, đã nén (KB)'),
    totalGzipKb: pick('trần tổng bản đóng gói, đã nén (KB)'),
  };
}

/** Đo dung lượng truyền qua mạng của một tệp (.woff2 giữ nguyên vì đã nén sẵn, còn lại gzip mức 6).
 * @param {string} abs @param {string} rel @returns {Promise<number>} */
async function wireBytes(abs, rel) {
  if (rel.endsWith('.woff2')) return (await stat(abs)).size;
  return gzipSync(await readFile(abs), { level: 6 }).length;
}

/** Kiểm tra fail-closed cả ba tầng ngân sách hiệu năng của bản đóng gói sản xuất.
 * @param {{ firstLoadGzipKb: number, lazyChunkSizes: ChunkSize[], totalGzipKb: number }} metrics
 * @param {DistBudgets} budgets */
export function assertDistBudgets(metrics, budgets) {
  if (metrics.firstLoadGzipKb > budgets.firstLoadGzipKb) {
    throw new Error(`Bản đóng gói tải lần đầu ${metrics.firstLoadGzipKb.toFixed(1)} KB gzip vượt trần ${budgets.firstLoadGzipKb} KB`);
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
      stdin: { contents: swBody, resolveDir: WEB_DIR, sourcefile: 'sw.js', loader: 'js' },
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
  assertPureBrowserMetafile('css', cssResult.metafile, { allowCssUrlTokens: true });

  // Xác minh ranh giới gói chính + màn hình chính (không lẫn mã đọc ảnh/sửa nến) và gói worker (không lẫn tầng ui/)
  const mainMetaEntry = Object.entries(mainResult.metafile.outputs)
    .find(([outPath]) => toPosix(outPath).endsWith('/js/main.js') || toPosix(outPath) === 'js/main.js');
  if (!mainMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/main.js trong metafile');
  const [mainKey] = mainMetaEntry;
  const staticGraphKeys = collectStaticGraph(mainResult.metafile, mainKey);
  const matchScreenKey = Object.keys(mainResult.metafile.outputs)
    .find(outPath => /\/js\/chunks\/match-screen-[\w-]+\.js$/.test(toPosix(outPath)));
  const eagerKeys = new Set([
    ...staticGraphKeys,
    ...(matchScreenKey ? collectStaticGraph(mainResult.metafile, matchScreenKey) : []),
  ]);
  for (const outKey of eagerKeys) {
    const meta = mainResult.metafile.outputs[outKey];
    if (!meta) continue;
    for (const inputPath of Object.keys(meta.inputs)) {
      const normalized = toPosix(inputPath);
      if (LAZY_ONLY_PATTERN.test(normalized)) {
        throw new Error(`Gói tải đầu (${toPosix(outKey)}) bị lẫn mã tải lười: ${normalized}`);
      }
    }
  }
  const workerMetaEntry = Object.entries(workerResult.metafile.outputs)
    .find(([outPath]) => toPosix(outPath).endsWith('/js/worker.js') || toPosix(outPath) === 'js/worker.js');
  if (!workerMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/worker.js trong metafile');
  for (const inputPath of Object.keys(workerMetaEntry[1].inputs)) {
    const normalized = toPosix(inputPath);
    if (WORKER_UI_PATTERN.test(normalized)) {
      throw new Error(`Gói worker bị lẫn tầng giao diện: ${normalized}`);
    }
  }

  const jsDirRel = toPosix(path.relative(ROOT, path.join(outDir, 'js')));
  const staticGraphSet = new Set(staticGraphKeys.map(toPosix));
  const staticPreloads = staticGraphKeys
    .filter(k => k !== mainKey)
    .map(k => {
      const rel = path.posix.relative(jsDirRel, toPosix(k));
      return rel.endsWith('.js') ? rel.slice(0, -3) : rel;
    })
    .sort();
  const lazyChunks = Object.keys(mainResult.metafile.outputs)
    .map(toPosix)
    .filter(p => p.includes('/js/chunks/') && p.endsWith('.js') && !staticGraphSet.has(p))
    .sort();

  // Cập nhật index.html với data-next đúng đồ thị chunk tĩnh và data-photo fail-closed cho nhánh tải lười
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

  // 7. Quét an toàn SAST trên toàn bộ tệp JS/HTML/CSS/source map xuất ra và đo trần ngân sách tải lần đầu (gzip mức 6)
  const allFiles = await listFiles(outDir);
  const fileSet = new Set(allFiles);
  const finalHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');
  await Promise.all([
    assertEmittedJsSafety(outDir, allFiles.filter(f => f.endsWith('.js'))),
    assertEmittedCssSafety(outDir, fileSet),
    assertSourceMapsValid(outDir, allFiles.filter(f => f.endsWith('.map'))),
  ]);
  assertEmittedHtmlSafety(outDir, finalHtml, fileSet);

  const runtimeFiles = allFiles.filter(f => !f.endsWith('.map'));
  const wireEntries = await Promise.all(runtimeFiles.map(async rel => /** @type {const} */ ([rel, await wireBytes(path.join(outDir, rel), rel)])));
  /** @type {Map<string, number>} */
  const runtimeWireBytes = new Map(wireEntries);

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
    const bytes = runtimeWireBytes.get(rel);
    if (bytes === undefined) {
      throw new Error(`Thiếu tệp đường găng mở đầu trong bản đóng gói: ${rel}`);
    }
    firstLoadBytes += bytes;
  }
  const manifestPath = path.join(WEB_DIR, 'data', 'manifest.json');
  if (existsSync(manifestPath)) {
    firstLoadBytes += gzipSync(await readFile(manifestPath), { level: 6 }).length;
  }

  /** @type {ChunkSize[]} */
  const lazyChunkSizes = lazyChunks.map(metaPath => {
    const rel = toPosix(path.relative(outDir, path.resolve(ROOT, metaPath)));
    const bytes = runtimeWireBytes.get(rel);
    if (bytes === undefined) {
      throw new Error(`Thiếu gói tải lười trong bản đóng gói: ${rel}`);
    }
    return { file: rel, gzipKb: bytes / 1000 };
  });
  const maxLazyChunkGzipKb = lazyChunkSizes.reduce((max, item) => Math.max(max, item.gzipKb), 0);

  let totalBytes = 0;
  for (const bytes of runtimeWireBytes.values()) totalBytes += bytes;

  const firstLoadGzipKb = firstLoadBytes / 1000;
  const totalGzipKb = totalBytes / 1000;
  const budgets = await readDistBudgets();
  assertDistBudgets({ firstLoadGzipKb, lazyChunkSizes, totalGzipKb }, budgets);

  return { outDir, files: allFiles, firstLoadGzipKb, maxLazyChunkGzipKb, totalGzipKb, lazyChunkSizes, staticPreloads, lazyChunks, version };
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
    `Đóng gói sản xuất đạt: ${report.files.length} tệp (tải đầu ${report.firstLoadGzipKb.toFixed(1)} KB, gói lười lớn nhất ${report.maxLazyChunkGzipKb.toFixed(1)} KB, tổng ${report.totalGzipKb.toFixed(1)} KB gzip, ${report.lazyChunks.length} gói tải lười, mục tiêu ${BUILD_TARGET.join('/')}${report.version ? `, bản ${report.version}` : ''})`,
  );
}

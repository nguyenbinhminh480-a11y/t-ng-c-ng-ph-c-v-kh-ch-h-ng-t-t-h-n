// Đóng gói bản sản xuất từ web/ sang dist/ bằng esbuild (node tools/build-web.mjs [--out dist] [--stamp]).
// @scar SCAR-BUILD-01 | Đau: bơm sai hex salt/verifier khoá chết bản thật | Bẫy: bỏ kiểm hex
// @reflex Xác thực AUTH_SALT_HEX/VERIFIER_HEX qua validateAuthHexPair | Canh: tests/toolchain.test.js
// @scar SCAR-BUILD-02 | Đau: nới trần ngân sách giấu phình gói | Bẫy: tăng ngưỡng moc.json
// @reflex Giữ nguyên 4 trụ cột ngân sách và đầu ra tất định | Canh: tests/toolchain.test.js
// @scar SCAR-BUILD-03 | Đau: gói ra lẫn XSS sink hoặc rò tên thật | Bẫy: bỏ SAST đầu ra
// @reflex Quét sạch gói dist/ sau esbuild và chặn mọi cảnh báo | Canh: tests/toolchain.test.js
import { appendFile, cp, link, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { validateAuthHexPair } from './make-auth.mjs';
import { parseCssAssets, parseHtmlAssets, scanJsSecurity } from './sast.mjs';
import { SW_ANCHOR_END, SW_ANCHOR_START, stamp } from './stamp.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const AUTH_CORE_FILE = path.join(WEB_DIR, 'js/core/auth.js');
const DEFAULT_OUT = path.join(ROOT, 'dist');
const SW_DEFAULT_STMT = "const FILES = {}, CSP = '';";
const SW_DEFAULT_BLOCK = `${SW_ANCHOR_START}\n${SW_DEFAULT_STMT}\n${SW_ANCHOR_END}`;

export const BUILD_TARGET = /** @type {const} */ (['es2024', 'chrome120', 'safari17.4', 'firefox128']);
const CSS_TARGET = /** @type {const} */ (['chrome120', 'safari17.4', 'firefox128']);
const TSCONFIG_RAW = Object.freeze({ compilerOptions: { target: 'ES2024', useDefineForClassFields: true } });
const LAZY_ONLY_PATTERN = /(?:^|\/)(?:core\/reader\/|ui\/(?:photo|editor))/;
const WORKER_UI_PATTERN = /(?:^|\/)web\/js\/ui\//;
const FORBIDDEN_INPUT_PATTERN = /(?:^|\/)node_modules\/|^node:/;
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

/** Đọc và kiểm định fail-closed cặp AUTH_SALT_HEX / AUTH_VERIFIER_HEX từ biến môi trường khi đóng gói sản xuất.
 * Khi cả hai đều trống (chạy cục bộ/kiểm thử) thì trả null để giữ bộ giả lập trong web/js/core/auth.js.
 * @param {Record<string, string | undefined>} [env] @returns {{ saltHex: string, verifierHex: string } | null} */
export function resolveBuildAuth(env = process.env) {
  const rawSalt = env['AUTH_SALT_HEX']?.trim() ?? '';
  const rawVerifier = env['AUTH_VERIFIER_HEX']?.trim() ?? '';
  if (!rawSalt && !rawVerifier) return null;
  if (!rawSalt || !rawVerifier) {
    throw new Error('Phải khai báo đồng thời cả AUTH_SALT_HEX và AUTH_VERIFIER_HEX (không chỉ một trong hai).');
  }
  return validateAuthHexPair(rawSalt, rawVerifier);
}

/** Tạo plugin esbuild thay đúng 2 hằng số xác thực trong web/js/core/auth.js khi đóng gói sản xuất.
 * @param {{ saltHex: string, verifierHex: string }} pair @returns {esbuild.Plugin} */
function createAuthInjectPlugin(pair) {
  const target = path.resolve(AUTH_CORE_FILE);
  return {
    name: 'minhno1-auth-inject',
    setup(build) {
      build.onLoad({ filter: /[\\/]web[\\/]js[\\/]core[\\/]auth\.js$/ }, async args => {
        if (path.resolve(args.path) !== target) return null;
        const src = await readFile(args.path, 'utf8');
        const saltRe = /export const AUTH_SALT_HEX = '[0-9a-f]+';/i;
        const verRe = /export const AUTH_VERIFIER_HEX = '[0-9a-f]{64}';/i;
        if (!saltRe.test(src) || !verRe.test(src)) {
          throw new Error('web/js/core/auth.js không khớp mẫu hằng AUTH_SALT_HEX / AUTH_VERIFIER_HEX để bơm cấu hình sản xuất.');
        }
        const contents = src
          .replace(saltRe, `export const AUTH_SALT_HEX = '${pair.saltHex}';`)
          .replace(verRe, `export const AUTH_VERIFIER_HEX = '${pair.verifierHex}';`);
        return { contents, loader: 'js', resolveDir: path.dirname(args.path) };
      });
    },
  };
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

/** Thu thập toàn bộ khóa đầu ra đạt được theo chiều sâu (BFS) từ entry (tĩnh hoặc cả dynamic-import).
 * @param {esbuild.Metafile} metafile @param {string} entryKey @param {boolean} [includeDynamic] @returns {string[]} */
function collectReachableGraph(metafile, entryKey, includeDynamic = false) {
  /** @type {Set<string>} */
  const visited = new Set([entryKey]);
  const queue = [entryKey];
  for (let i = 0; i < queue.length; i++) {
    const key = /** @type {string} */ (queue[i]);
    const meta = metafile.outputs[key];
    if (!meta) continue;
    for (const imp of meta.imports) {
      const okKind = imp.kind === 'import-statement' || (includeDynamic && imp.kind === 'dynamic-import');
      if (!okKind || imp.external) continue;
      if (!visited.has(imp.path)) {
        visited.add(imp.path);
        queue.push(imp.path);
      }
    }
  }
  return [...visited];
}

/** Quét an toàn SAST mức lexer + gấp hằng chuỗi trên toàn bộ tệp JS xuất ra: cấm XSS/eval/mạng bị cấm, cấm import động ngoài vùng cho phép, cấm rò rỉ sourceMappingURL và chỉ cho phép host trắng.
 * @param {string} outDir @param {string[]} jsFiles */
async function assertEmittedJsSafety(outDir, jsFiles) {
  await Promise.all(jsFiles.map(async rel => {
    const code = await readFile(path.join(outDir, rel), 'utf8');
    // Chỉ nhánh thử lại photo-sample trong match-screen chunk được dùng import(url.href) cùng gốc
    const violations = scanJsSecurity(code, {
      worker: rel === 'js/worker.js',
      allowDynamicImport: rel.startsWith('js/chunks/match-screen-'),
      allowedHosts: ALLOWED_HOSTS,
    });
    if (violations.length) {
      throw new Error(`Tệp sản xuất ${rel} vi phạm SAST:\n- ${violations.join('\n- ')}`);
    }
    if (code.includes('sourceMappingURL=')) {
      throw new Error(`Tệp sản xuất ${rel} rò rỉ liên kết sourceMappingURL nội tuyến`);
    }
  }));
}

/** Xác minh gói dist/js/worker.js sau khi đóng gói hoàn toàn không đụng tới DOM/Storage của trang (kể cả qua ghép chuỗi/const).
 * @param {string} outDir */
async function assertEmittedWorkerIsolation(outDir) {
  const code = await readFile(path.join(outDir, 'js/worker.js'), 'utf8');
  const hits = scanJsSecurity(code, { worker: true, allowedHosts: ALLOWED_HOSTS });
  if (hits.length) {
    throw new Error(`Gói dist/js/worker.js rò rỉ tham chiếu môi trường trang: ${hits.join('; ')}`);
  }
}

/** Xác minh dist/sw.js giữ đúng cặp điểm neo @inject:manifest:start/end và hợp đồng FILES/CSP trước và sau khi đóng dấu.
 * @param {string} outDir @param {boolean} stamped */
async function assertEmittedSwContract(outDir, stamped) {
  const sw = await readFile(path.join(outDir, 'sw.js'), 'utf8');
  const startIdx = sw.indexOf(SW_ANCHOR_START);
  const endIdx = sw.indexOf(SW_ANCHOR_END);
  if (startIdx === -1 || endIdx <= startIdx) {
    throw new Error(`dist/sw.js thiếu cặp điểm neo "${SW_ANCHOR_START}" ... "${SW_ANCHOR_END}"`);
  }
  const block = sw.slice(startIdx + SW_ANCHOR_START.length, endIdx).trim();
  if (!stamped) {
    if (block !== SW_DEFAULT_STMT) {
      throw new Error(`dist/sw.js trước khi đóng dấu phải giữ khai báo "${SW_DEFAULT_STMT}" trong khối neo`);
    }
    return;
  }
  if (block === SW_DEFAULT_STMT || !/^const FILES = \{.+\}, CSP = ".+";$/.test(block)) {
    throw new Error('dist/sw.js đã đóng dấu nhưng thiếu bảng FILES hoặc chuỗi CSP hợp lệ trong khối neo');
  }
}

/** Xác minh dist/manifest.webmanifest hợp lệ JSON và mọi start_url/icons[].src đều tồn tại trong dist/.
 * @param {string} outDir @param {Set<string>} fileSet */
async function assertEmittedManifestSafety(outDir, fileSet) {
  const parsed = /** @type {unknown} */ (JSON.parse(await readFile(path.join(outDir, 'manifest.webmanifest'), 'utf8')));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('dist/manifest.webmanifest sai cấu trúc JSON');
  }
  const app = /** @type {{ start_url?: unknown, icons?: unknown }} */ (parsed);
  if (typeof app.start_url !== 'string' || !app.start_url || app.start_url.startsWith('/')) {
    throw new Error(`dist/manifest.webmanifest có start_url không hợp lệ: ${String(app.start_url)}`);
  }
  const startRel = app.start_url === './' ? 'index.html' : path.posix.normalize(app.start_url.split(/[?#]/)[0] ?? '');
  if (!fileSet.has(startRel)) {
    throw new Error(`dist/manifest.webmanifest start_url trỏ tới tệp không tồn tại: ${app.start_url}`);
  }
  if (!Array.isArray(app.icons) || !app.icons.length) {
    throw new Error('dist/manifest.webmanifest thiếu danh sách icons');
  }
  for (const icon of app.icons) {
    const src = typeof icon === 'object' && icon !== null && 'src' in icon ? /** @type {{ src?: unknown }} */ (icon).src : undefined;
    if (typeof src !== 'string' || !src || src.startsWith('/') || !fileSet.has(path.posix.normalize(src.split(/[?#]/)[0] ?? ''))) {
      throw new Error(`dist/manifest.webmanifest tham chiếu biểu tượng không tồn tại: ${String(src)}`);
    }
  }
}

/** Quét an toàn SAST cho dist/index.html (bỏ qua chú thích <!-- -->, hỗ trợ nháy đơn/kép/không nháy): cấm inline script/handler và xác minh mọi tài nguyên/preload đều tồn tại trong dist/.
 * @param {string} outDir @param {string} html @param {Set<string>} fileSet */
function assertEmittedHtmlSafety(outDir, html, fileSet) {
  const parsed = parseHtmlAssets(html);
  if (parsed.inlineScript) {
    throw new Error('dist/index.html chứa thẻ <script> nội tuyến không có src');
  }
  if (parsed.inlineHandler) {
    throw new Error(`dist/index.html chứa thuộc tính sự kiện nội tuyến ${parsed.inlineHandler}=`);
  }
  if (parsed.hasJavascriptUrl) {
    throw new Error('dist/index.html chứa liên kết javascript:');
  }
  for (const ref of parsed.refs) {
    const clean = ref.split(/[?#]/)[0] ?? '';
    if (!clean || clean.startsWith('/') || !fileSet.has(clean)) {
      throw new Error(`dist/index.html tham chiếu tệp không tồn tại trong ${outDir}: ${ref}`);
    }
  }
  for (const item of parsed.dataNext) {
    if (!fileSet.has(`js/${item}.js`)) {
      throw new Error(`dist/index.html data-next trỏ tới tệp không tồn tại: js/${item}.js`);
    }
  }
  const photoRel = parsed.dataPhoto ? path.posix.normalize(path.posix.join('js', parsed.dataPhoto)) : '';
  if (!parsed.dataPhoto || !fileSet.has(photoRel)) {
    throw new Error(`dist/index.html data-photo trỏ tới tệp không tồn tại: ${photoRel}`);
  }
}

/** Quét an toàn SAST cho dist/style.css (bỏ qua chú thích /* ... * /, hỗ trợ mọi kiểu nháy url()): cấm expression/javascript/@import ngoài, rò rỉ sourceMappingURL và kiểm tra url() có thật.
 * @param {string} outDir @param {Set<string>} fileSet */
async function assertEmittedCssSafety(outDir, fileSet) {
  const css = await readFile(path.join(outDir, 'style.css'), 'utf8');
  if (css.includes('sourceMappingURL=')) {
    throw new Error('dist/style.css rò rỉ liên kết sourceMappingURL nội tuyến');
  }
  const parsed = parseCssAssets(css);
  if (parsed.violations.length) {
    throw new Error(`dist/style.css vi phạm SAST: ${parsed.violations.join('; ')}`);
  }
  for (const raw of parsed.urls) {
    const clean = raw.split(/[?#]/)[0] ?? '';
    if (!clean) continue;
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
      if (/^\.\.(?:[/\\]|$)/.test(path.relative(ROOT, resolved)) || path.isAbsolute(path.relative(ROOT, resolved)) || !existsSync(resolved)) {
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
    gateCriticalGzipKb: pick('trần pha mở cổng bản đóng gói, đã nén (KB)'),
    postUnlockGzipKb: pick('trần pha vào màn chính bản đóng gói, đã nén (KB)'),
    mainThreadJsParseKb: pick('trần phân tích JS luồng chính bản đóng gói (KB)'),
    lazyChunkGzipKb: pick('trần mỗi gói tải lười bản đóng gói, đã nén (KB)'),
    totalGzipKb: pick('trần tổng bản đóng gói, đã nén (KB)'),
  };
}

/** Đo đủ 3 trục kích thước của một bộ đệm (.woff2 giữ nguyên byte thật vì đã nén sẵn).
 * @param {Buffer} buf @param {string} rel @returns {ByteTriplet} */
function measureBuffer(buf, rel) {
  if (rel.endsWith('.woff2')) return { raw: buf.length, gzip: buf.length, brotli: buf.length };
  return {
    raw: buf.length,
    gzip: gzipSync(buf, { level: 6 }).length,
    brotli: brotliCompressSync(buf, BROTLI_OPTS).length,
  };
}

/** Cộng dồn kích thước raw/gzip/brotli cho một tập tệp trong bản đóng gói.
 * @param {Iterable<string>} rels @param {Map<string, ByteTriplet>} table @param {ByteTriplet[]} [extras] @returns {GroupSize} */
function sumGroup(rels, table, extras = []) {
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

/** Đóng gói toàn bộ ứng dụng web vào thư mục đích.
 * @param {{ outDir?: string, stampOutput?: boolean, includeData?: boolean, summaryPath?: string | null, env?: Record<string, string | undefined> }} [options]
 * @returns {Promise<BuildReport>} */
export async function buildWeb(options = {}) {
  const outDir = path.resolve(options.outDir ?? DEFAULT_OUT);
  const stampOutput = options.stampOutput === true;
  const includeData = options.includeData !== false;
  const summaryPath = options.summaryPath ?? null;
  const authOverride = resolveBuildAuth(options.env ?? process.env);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, 'js'), { recursive: true });

  const [swSource, rawHtml] = await Promise.all([
    readFile(path.join(WEB_DIR, 'sw.js'), 'utf8'),
    readFile(path.join(WEB_DIR, 'index.html'), 'utf8'),
  ]);
  const startIdx = swSource.indexOf(SW_ANCHOR_START);
  const endIdx = swSource.indexOf(SW_ANCHOR_END);
  if (swSource.split(SW_ANCHOR_START).length !== 2 || swSource.split(SW_ANCHOR_END).length !== 2 || endIdx <= startIdx) {
    throw new Error(`web/sw.js phải có đúng một cặp điểm neo "${SW_ANCHOR_START}" ... "${SW_ANCHOR_END}"`);
  }
  const swBody = swSource.slice(0, startIdx) + swSource.slice(endIdx + SW_ANCHOR_END.length);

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
      ...(authOverride ? { plugins: [createAuthInjectPlugin(authOverride)] } : {}),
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
    // 4. Service worker: nén tối đa nhưng giữ nguyên cặp điểm neo @inject:manifest cho tools/stamp.mjs
    buildJs('sw', {
      stdin: { contents: swBody, resolveDir: WEB_DIR, sourcefile: 'sw.js', loader: 'js' },
      outfile: path.join(outDir, 'sw.js'),
      format: 'iife',
      banner: { js: SW_DEFAULT_BLOCK },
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
  ]);
  assertZeroWarnings('css', cssResult);
  assertPureBrowserMetafile('css', cssResult.metafile, { allowCssUrlTokens: true });

  // Xác minh ranh giới gói chính + màn hình chính (không lẫn mã đọc ảnh/sửa nến) và gói worker (không lẫn tầng ui/)
  const mainMetaEntry = Object.entries(mainResult.metafile.outputs)
    .find(([outPath]) => toPosix(outPath).endsWith('/js/main.js') || toPosix(outPath) === 'js/main.js');
  if (!mainMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/main.js trong metafile');
  const [mainKey] = mainMetaEntry;
  const staticGraphKeys = collectReachableGraph(mainResult.metafile, mainKey, false);
  const fullGraphSet = new Set(collectReachableGraph(mainResult.metafile, mainKey, true).map(toPosix));
  for (const outPath of Object.keys(mainResult.metafile.outputs)) {
    const norm = toPosix(outPath);
    if (norm.endsWith('.js') && !fullGraphSet.has(norm)) {
      throw new Error(`Phát hiện gói JS mồ côi không thể tới từ js/main.js: ${norm}`);
    }
  }
  const matchScreenKey = Object.keys(mainResult.metafile.outputs)
    .find(outPath => /\/js\/chunks\/match-screen-[\w-]+\.js$/.test(toPosix(outPath)));
  if (!matchScreenKey) {
    throw new Error('Không tìm thấy gói màn chính match-screen trong bản đóng gói');
  }
  const matchScreenGraphKeys = collectReachableGraph(mainResult.metafile, matchScreenKey, false);
  const eagerKeys = new Set([
    ...staticGraphKeys,
    ...matchScreenGraphKeys,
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
  const postUnlockChunks = matchScreenGraphKeys
    .map(toPosix)
    .filter(k => !staticGraphSet.has(k))
    .map(k => toPosix(path.relative(outDir, path.resolve(ROOT, k))))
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

  // 7. Quét an toàn SAST trên toàn bộ tệp JS/HTML/CSS/SW/manifest/source map xuất ra và đo ngân sách 4 trụ cột (raw + gzip + brotli)
  const allFiles = await listFiles(outDir);
  const fileSet = new Set(allFiles);
  const finalHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');
  await Promise.all([
    assertEmittedJsSafety(outDir, allFiles.filter(f => f.endsWith('.js'))),
    assertEmittedWorkerIsolation(outDir),
    assertEmittedSwContract(outDir, stampOutput),
    assertEmittedManifestSafety(outDir, fileSet),
    assertEmittedCssSafety(outDir, fileSet),
    assertSourceMapsValid(outDir, allFiles.filter(f => f.endsWith('.map'))),
  ]);
  assertEmittedHtmlSafety(outDir, finalHtml, fileSet);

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
  const postUnlockFiles = new Set([...postUnlockChunks, 'js/worker.js']);
  const mainThreadJsFiles = new Set([...gateJsFiles, ...postUnlockChunks]);

  /** @type {ByteTriplet[]} */
  const postUnlockExtras = [];
  const manifestPath = path.join(WEB_DIR, 'data', 'manifest.json');
  if (existsSync(manifestPath)) {
    postUnlockExtras.push(measureBuffer(await readFile(manifestPath), 'data/manifest.json'));
  }

  const lazyChunkRels = lazyChunks.map(metaPath => toPosix(path.relative(outDir, path.resolve(ROOT, metaPath))));
  /** @type {ChunkSize[]} */
  const lazyChunkSizes = lazyChunkRels.map(rel => {
    const entry = runtimeTable.get(rel);
    if (!entry) {
      throw new Error(`Thiếu gói tải lười trong bản đóng gói: ${rel}`);
    }
    return { file: rel, rawKb: entry.raw / 1000, gzipKb: entry.gzip / 1000, brotliKb: entry.brotli / 1000 };
  });
  const maxLazyChunkGzipKb = lazyChunkSizes.reduce((max, item) => Math.max(max, item.gzipKb), 0);

  /** @type {DistGroupBreakdown} */
  const groups = {
    gateCritical: sumGroup(gateFiles, runtimeTable),
    postUnlock: sumGroup(postUnlockFiles, runtimeTable, postUnlockExtras),
    mainThreadJsParse: sumGroup(mainThreadJsFiles, runtimeTable),
    worker: sumGroup(['js/worker.js'], runtimeTable),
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

  /** @type {BuildReport} */
  const report = {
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
  if (summaryPath) {
    await appendFile(summaryPath, `${formatBudgetSummaryMarkdown(report)}\n`, 'utf8');
  }
  return report;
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
  const envSummary = process.env['GITHUB_STEP_SUMMARY']?.trim() || null;
  const report = await buildWeb({ outDir, stampOutput, summaryPath: envSummary });
  console.log(
    `Đóng gói sản xuất đạt: ${report.files.length} tệp (mở cổng ${report.gateCriticalGzipKb.toFixed(1)} KB, màn chính ${report.postUnlockGzipKb.toFixed(1)} KB, parse JS ${report.mainThreadJsParseKb.toFixed(1)} KB, gói lười ≤ ${report.maxLazyChunkGzipKb.toFixed(1)} KB, tổng ${report.totalGzipKb.toFixed(1)} KB gzip / ${report.totalBrotliKb.toFixed(1)} KB br, ${report.lazyChunks.length} gói tải lười, mục tiêu ${BUILD_TARGET.join('/')}${report.version ? `, bản ${report.version}` : ''})`,
  );
}

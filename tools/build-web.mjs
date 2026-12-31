// Đóng gói bản sản xuất từ web/ sang dist/ bằng esbuild (node tools/build-web.mjs [--out dist] [--stamp]).
// @scar SCAR-BUILD-01 | Đau: bơm sai hex salt/verifier khoá chết bản thật | Bẫy: bỏ kiểm hex
// @reflex Xác thực AUTH_SALT_HEX/VERIFIER_HEX qua validateAuthHexPair | Canh: tests/toolchain.test.js
// @scar SCAR-BUILD-02 | Đau: nới trần ngân sách giấu phình gói | Bẫy: tăng ngưỡng moc.json
// @reflex Giữ nguyên 4 trụ cột ngân sách và đầu ra tất định | Canh: tests/toolchain.test.js
// @scar SCAR-BUILD-03 | Đau: gói ra lẫn XSS sink hoặc rò tên thật | Bẫy: bỏ SAST đầu ra
// @reflex Quét sạch gói dist/ sau esbuild và chặn mọi cảnh báo | Canh: tests/toolchain.test.js
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { assertDistBudgets, formatBudgetSummaryMarkdown, measureAndAssertDist } from './build-web/budget.mjs';
import {
  ROOT,
  SW_DEFAULT_STMT,
  assertEmittedCssSafety,
  assertEmittedHtmlSafety,
  assertEmittedJsSafety,
  assertEmittedManifestSafety,
  assertEmittedSwContract,
  assertEmittedWorkerIsolation,
  assertPureBrowserMetafile,
  assertSourceMapsValid,
  assertZeroWarnings,
  collectReachableGraph,
  listFiles,
  populateDataDir,
  toPosix,
} from './build-web/safety.mjs';
import { validateAuthHexPair } from './make-auth.mjs';
import { SW_ANCHOR_END, SW_ANCHOR_START, stamp } from './stamp.mjs';

export { assertDistBudgets, formatBudgetSummaryMarkdown };

/** @typedef {import('./build-web/budget.mjs').BuildReport} BuildReport */

const WEB_DIR = path.join(ROOT, 'web');
const AUTH_CORE_FILE = path.join(WEB_DIR, 'js/core/auth.js');
const DEFAULT_OUT = path.join(ROOT, 'dist');
const SW_DEFAULT_BLOCK = `${SW_ANCHOR_START}\n${SW_DEFAULT_STMT}\n${SW_ANCHOR_END}`;

export const BUILD_TARGET = /** @type {const} */ (['es2024', 'chrome120', 'safari17.4', 'firefox128']);
const CSS_TARGET = /** @type {const} */ (['chrome120', 'safari17.4', 'firefox128']);
const TSCONFIG_RAW = Object.freeze({ compilerOptions: { target: 'ES2024', useDefineForClassFields: true } });
const LAZY_ONLY_PATTERN = /(?:^|\/)(?:core\/reader\/|ui\/(?:photo|editor))/;
const WORKER_UI_PATTERN = /(?:^|\/)web\/js\/ui\//;

/** Đọc và kiểm định fail-closed cặp AUTH_SALT_HEX / AUTH_VERIFIER_HEX từ biến môi trường khi đóng gói sản xuất.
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

/** Đóng gói một mục JS bằng cấu hình sản xuất thống nhất.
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

/** Xác minh ranh giới đồ thị gói chính, màn hình chính và worker; trả về danh sách chunk cho mỗi pha.
 * @param {esbuild.Metafile} mainMeta @param {string} outDir */
function verifyBundleBoundaries(mainMeta, outDir) {
  const mainMetaEntry = Object.entries(mainMeta.outputs)
    .find(([outPath]) => toPosix(outPath).endsWith('/js/main.js') || toPosix(outPath) === 'js/main.js');
  if (!mainMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/main.js trong metafile');
  const [mainKey] = mainMetaEntry;
  const staticGraphKeys = collectReachableGraph(mainMeta, mainKey, false);
  const fullGraphSet = new Set(collectReachableGraph(mainMeta, mainKey, true).map(toPosix));
  for (const outPath of Object.keys(mainMeta.outputs)) {
    const norm = toPosix(outPath);
    if (norm.endsWith('.js') && norm !== 'js/worker.js' && !norm.endsWith('/js/worker.js') && !fullGraphSet.has(norm)) {
      throw new Error(`Phát hiện gói JS mồ côi không thể tới từ js/main.js: ${norm}`);
    }
  }
  const matchScreenKey = Object.keys(mainMeta.outputs)
    .find(outPath => /\/js\/chunks\/match-screen-[\w-]+\.js$/.test(toPosix(outPath)));
  if (!matchScreenKey) {
    throw new Error('Không tìm thấy gói màn chính match-screen trong bản đóng gói');
  }
  const matchScreenGraphKeys = collectReachableGraph(mainMeta, matchScreenKey, false);
  for (const outKey of new Set([...staticGraphKeys, ...matchScreenGraphKeys])) {
    const meta = mainMeta.outputs[outKey];
    if (!meta) continue;
    for (const inputPath of Object.keys(meta.inputs)) {
      const normalized = toPosix(inputPath);
      if (LAZY_ONLY_PATTERN.test(normalized)) {
        throw new Error(`Gói tải đầu (${toPosix(outKey)}) bị lẫn mã tải lười: ${normalized}`);
      }
    }
  }
  const workerMetaEntry = Object.entries(mainMeta.outputs)
    .find(([outPath]) => toPosix(outPath).endsWith('/js/worker.js') || toPosix(outPath) === 'js/worker.js');
  if (!workerMetaEntry) throw new Error('Không tìm thấy tệp đầu ra js/worker.js trong metafile');
  const workerFullKeys = collectReachableGraph(mainMeta, workerMetaEntry[0], true);
  for (const inputPath of workerFullKeys.flatMap(k => Object.keys(mainMeta.outputs[k]?.inputs ?? {}))) {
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
  const workerChunks = workerFullKeys.filter(k => !/\/js\/chunks\/reader-/.test(toPosix(k))).map(k => toPosix(path.relative(outDir, path.resolve(ROOT, k)))).sort();
  const lazyChunks = Object.keys(mainMeta.outputs)
    .map(toPosix)
    .filter(p => p.includes('/js/chunks/') && p.endsWith('.js') && !staticGraphSet.has(p))
    .sort();
  return { jsDirRel, staticPreloads, postUnlockChunks, lazyChunks, workerChunks, workerFiles: workerFullKeys.map(k => toPosix(path.relative(outDir, path.resolve(ROOT, k)))) };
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

  const [mainResult, , , cssResult] = await Promise.all([
    buildJs('main', {
      entryPoints: [path.join(WEB_DIR, 'js/main.js'), path.join(WEB_DIR, 'js/worker.js')],
      outdir: path.join(outDir, 'js'),
      entryNames: '[name]',
      chunkNames: 'chunks/[name]-[hash]',
      format: 'esm',
      splitting: true,
      ...(authOverride ? { plugins: [createAuthInjectPlugin(authOverride)] } : {}),
    }),
    buildJs('guard', {
      entryPoints: [path.join(WEB_DIR, 'js/guard.js')],
      outfile: path.join(outDir, 'js/guard.js'),
      format: 'iife',
    }),
    buildJs('sw', {
      stdin: { contents: swBody, resolveDir: WEB_DIR, sourcefile: 'sw.js', loader: 'js' },
      outfile: path.join(outDir, 'sw.js'),
      format: 'iife',
      banner: { js: SW_DEFAULT_BLOCK },
    }),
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
    cp(path.join(WEB_DIR, 'icons'), path.join(outDir, 'icons'), { recursive: true }),
    cp(path.join(WEB_DIR, 'vendor'), path.join(outDir, 'vendor'), { recursive: true }),
    cp(path.join(WEB_DIR, 'manifest.webmanifest'), path.join(outDir, 'manifest.webmanifest')),
  ]);
  assertZeroWarnings('css', cssResult);
  assertPureBrowserMetafile('css', cssResult.metafile, { allowCssUrlTokens: true });

  const { jsDirRel, staticPreloads, postUnlockChunks, lazyChunks, workerChunks, workerFiles } = verifyBundleBoundaries(mainResult.metafile, outDir);

  const nextAttrPattern = /(<script src="js\/guard\.js" data-next=")[^"]*(")/;
  if (!nextAttrPattern.test(rawHtml)) throw new Error('web/index.html thiếu thẻ guard.js với thuộc tính data-next');
  const photoChunk = lazyChunks.find(p => /\/js\/chunks\/photo-sample-[\w-]+\.js$/.test(p));
  if (!photoChunk) throw new Error('Không tìm thấy gói tải lười photo-sample trong bản đóng gói');
  const mainScriptTag = '<script type="module" src="js/main.js">';
  if (!rawHtml.includes(mainScriptTag)) throw new Error('web/index.html thiếu thẻ nạp js/main.js');
  const photoSpec = `./${path.posix.relative(jsDirRel, photoChunk)}`;
  const distHtml = rawHtml
    .replace(nextAttrPattern, `$1${staticPreloads.join(' ')}$2`)
    .replace(mainScriptTag, `<script type="module" src="js/main.js" data-photo="${photoSpec}">`);
  await writeFile(path.join(outDir, 'index.html'), distHtml);

  const webDataDir = path.join(WEB_DIR, 'data');
  if (includeData && existsSync(webDataDir)) {
    await populateDataDir(webDataDir, path.join(outDir, 'data'));
  }

  const version = stampOutput ? await stamp(outDir) : null;

  const allFiles = await listFiles(outDir);
  const fileSet = new Set(allFiles);
  const finalHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');
  await Promise.all([
    assertEmittedJsSafety(outDir, allFiles.filter(f => f.endsWith('.js')), new Set(workerFiles)),
    assertEmittedWorkerIsolation(outDir),
    assertEmittedSwContract(outDir, stampOutput),
    assertEmittedManifestSafety(outDir, fileSet),
    assertEmittedCssSafety(outDir, fileSet),
    assertSourceMapsValid(outDir, allFiles.filter(f => f.endsWith('.map'))),
  ]);
  assertEmittedHtmlSafety(outDir, finalHtml, fileSet);

  const report = await measureAndAssertDist({
    outDir,
    webDir: WEB_DIR,
    allFiles,
    staticPreloads,
    postUnlockChunks,
    workerChunks,
    lazyChunks,
    version,
  });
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
    if (a === '--stamp') stampOutput = true;
    else if (a === '--out') {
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

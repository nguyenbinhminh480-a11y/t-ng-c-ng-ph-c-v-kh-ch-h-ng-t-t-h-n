// Kiểm định an toàn SAST đầu ra dist/ (JS, Worker, SW, Manifest, HTML, CSS, Source Map) và liên kết kho data/.
import { existsSync } from 'node:fs';
import { cp, link, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { parseCssAssets, parseHtmlAssets, scanJsSecurity } from '../sast.mjs';
import { SW_ANCHOR_END, SW_ANCHOR_START } from '../stamp.mjs';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const SW_DEFAULT_STMT = "const FILES = {}, CSP = '';";
const FORBIDDEN_INPUT_PATTERN = /(?:^|\/)node_modules\/|^node:/;
const ALLOWED_HOSTS = new Set(['data-api.binance.vision', 'www.w3.org']);

/** @param {string} p */
export const toPosix = p => p.split(path.sep).join('/');

/** @param {string} label @param {esbuild.BuildResult} result */
export function assertZeroWarnings(label, result) {
  if (!result.warnings.length) return;
  const formatted = esbuild.formatMessagesSync(result.warnings, { kind: 'warning', color: false }).join('\n');
  throw new Error(`esbuild cảnh báo ở bước ${label} (không cho phép bỏ qua):\n${formatted}`);
}

/** Cấm mọi import ngoài và mọi đầu vào từ node_modules/ hay node:* (chặn polyfill câm và phụ thuộc runtime ngoài).
 * @param {string} label @param {esbuild.Metafile} metafile @param {{ allowCssUrlTokens?: boolean }} [opts] */
export function assertPureBrowserMetafile(label, metafile, { allowCssUrlTokens = false } = {}) {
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

/** Thu thập toàn bộ khóa đầu ra đạt được theo chiều sâu (BFS) từ entry (tĩnh hoặc cả dynamic-import).
 * @param {esbuild.Metafile} metafile @param {string} entryKey @param {boolean} [includeDynamic] @returns {string[]} */
export function collectReachableGraph(metafile, entryKey, includeDynamic = false) {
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

/** Quét an toàn SAST mức lexer + gấp hằng chuỗi trên toàn bộ tệp JS xuất ra.
 * @param {string} outDir @param {string[]} jsFiles @param {ReadonlySet<string>} [workerSet] */
export async function assertEmittedJsSafety(outDir, jsFiles, workerSet = new Set(['js/worker.js'])) {
  await Promise.all(jsFiles.map(async rel => {
    const code = await readFile(path.join(outDir, rel), 'utf8');
    const violations = scanJsSecurity(code, {
      worker: workerSet.has(rel),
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

/** Xác minh gói dist/js/worker.js hoàn toàn không đụng tới DOM/Storage của trang.
 * @param {string} outDir */
export async function assertEmittedWorkerIsolation(outDir) {
  const code = await readFile(path.join(outDir, 'js/worker.js'), 'utf8');
  const hits = scanJsSecurity(code, { worker: true, allowedHosts: ALLOWED_HOSTS });
  if (hits.length) {
    throw new Error(`Gói dist/js/worker.js rò rỉ tham chiếu môi trường trang: ${hits.join('; ')}`);
  }
}

/** Xác minh dist/sw.js giữ đúng cặp điểm neo @inject:manifest:start/end và hợp đồng FILES/CSP.
 * @param {string} outDir @param {boolean} stamped */
export async function assertEmittedSwContract(outDir, stamped) {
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
export async function assertEmittedManifestSafety(outDir, fileSet) {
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

/** Quét an toàn SAST cho dist/index.html: cấm inline script/handler và xác minh tài nguyên/preload.
 * @param {string} outDir @param {string} html @param {Set<string>} fileSet */
export function assertEmittedHtmlSafety(outDir, html, fileSet) {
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

/** Quét an toàn SAST cho dist/style.css.
 * @param {string} outDir @param {Set<string>} fileSet */
export async function assertEmittedCssSafety(outDir, fileSet) {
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

/** Xác minh mọi source map tách rời đều hợp lệ chuẩn v3, không lộ đường dẫn tuyệt đối và trỏ đúng tệp nguồn.
 * @param {string} outDir @param {string[]} mapFiles */
export async function assertSourceMapsValid(outDir, mapFiles) {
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
export async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter(e => e.isFile())
    .map(e => toPosix(path.relative(dir, path.join(e.parentPath, e.name))))
    .filter(f => !f.startsWith('data/'))
    .sort();
}

/** Gắn kho dữ liệu nến vào thư mục đích bằng hardlink cùng phân vùng.
 * @param {string} srcDir @param {string} dstDir */
export async function populateDataDir(srcDir, dstDir) {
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

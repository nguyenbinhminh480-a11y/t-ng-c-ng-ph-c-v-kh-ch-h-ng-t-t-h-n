// Kiểm định hợp đồng chuỗi công cụ biên dịch, kiểm kiểu TS 7 và đóng gói sản xuất esbuild.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertDistBudgets, buildWeb, BUILD_TARGET, formatBudgetSummaryMarkdown } from '../tools/build-web.mjs';
import { auditKernelSource, FLAGS as KERNEL_FLAGS, SOURCE as KERNEL_SOURCE } from '../tools/kernel/build.mjs';
import { parseCssAssets, parseHtmlAssets, scanJsSecurity } from '../tools/sast.mjs';
import { CSP, replaceSwManifest, stamp, SW_ANCHOR_END, SW_ANCHOR_START } from '../tools/stamp.mjs';
import { PROJECTS } from '../tools/typecheck.mjs';
import { ReadError } from '../web/js/core/reader.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const at = f => path.join(ROOT, f);
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = path.join(dir, e.name);
  return e.isDirectory() ? walk(full) : e.isFile() ? [full] : [];
});

test('cấu hình TypeScript giữ toàn bộ cờ nghiêm ngặt cao nhất, cô lập tầng core ES2024, khớp mục tiêu esbuild và bao phủ 100% mã nguồn', () => {
  const base = JSON.parse(readFileSync(at('tsconfig.base.json'), 'utf8'));
  const co = base.compilerOptions;
  const requiredTrue = [
    'allowJs',
    'checkJs',
    'noEmit',
    'strict',
    'strictBuiltinIteratorReturn',
    'useDefineForClassFields',
    'noUncheckedIndexedAccess',
    'exactOptionalPropertyTypes',
    'noImplicitOverride',
    'noFallthroughCasesInSwitch',
    'noImplicitReturns',
    'noPropertyAccessFromIndexSignature',
    'noUnusedLocals',
    'noUnusedParameters',
    'verbatimModuleSyntax',
    'isolatedModules',
    'erasableSyntaxOnly',
    'noUncheckedSideEffectImports',
    'resolvePackageJsonExports',
    'resolvePackageJsonImports',
    'stableTypeOrdering',
    'deduplicatePackages',
    'noErrorTruncation',
    'forceConsistentCasingInFileNames',
  ];
  for (const flag of requiredTrue) assert.equal(co[flag], true, `tsconfig.base.json thiếu ${flag}: true`);
  for (const flag of ['allowUnreachableCode', 'allowUnusedLabels', 'allowUmdGlobalAccess', 'libReplacement', 'skipDefaultLibCheck', 'skipLibCheck']) {
    assert.equal(co[flag], false, `tsconfig.base.json thiếu ${flag}: false`);
  }
  assert.equal(co.maxNodeModuleJsDepth, 0, 'tsconfig.base.json phải đặt maxNodeModuleJsDepth: 0');
  assert.equal(co.target, 'ES2024');
  assert.ok(BUILD_TARGET.includes(co.target.toLowerCase()), `BUILD_TARGET phải chứa mục tiêu ${co.target.toLowerCase()}`);

  const coreCfg = JSON.parse(readFileSync(at('tsconfig.core.json'), 'utf8'));
  assert.deepEqual(coreCfg.compilerOptions.lib, ['ES2024'], 'tsconfig.core.json chỉ được dùng lib ES2024 thuần');
  assert.deepEqual(coreCfg.compilerOptions.types, [], 'tsconfig.core.json không được nạp kiểu toàn cục @types/*');
  const coreDts = readFileSync(at('types/core.d.ts'), 'utf8');
  assert.doesNotMatch(coreDts, /\b(?:declare\s+(?:var|const|function|class|namespace)\s+(?:window|document|fetch|localStorage|sessionStorage|caches|indexedDB|setTimeout|setInterval|performance|navigator|BroadcastChannel|Worker|XMLHttpRequest|WebSocket|EventSource|console))\b/, 'types/core.d.ts không được mở API DOM/mạng/lưu trữ/timer');
  assert.deepEqual(PROJECTS.map(p => p.config), ['tsconfig.core.json', 'tsconfig.io.json', 'tsconfig.service.json', 'tsconfig.json', 'tsconfig.worker.json', 'tsconfig.tools.json']);

  const tscBin = at('node_modules/typescript/bin/tsc');
  const listFiles = cfg => new Set(
    execFileSync(process.execPath, [tscBin, '-p', cfg, '--listFiles'], { cwd: ROOT, encoding: 'utf8' })
      .trim().split('\n').map(f => path.relative(ROOT, f).split(path.sep).join('/')),
  );
  const coreFiles = listFiles('tsconfig.core.json');
  const ioFiles = listFiles('tsconfig.io.json');
  const serviceFiles = listFiles('tsconfig.service.json');
  const browserFiles = listFiles('tsconfig.json');
  const workerFiles = listFiles('tsconfig.worker.json');
  const toolsFiles = listFiles('tsconfig.tools.json');
  const checked = new Set([...coreFiles, ...ioFiles, ...serviceFiles, ...browserFiles, ...workerFiles, ...toolsFiles]);

  const coreTargets = walk(at('web/js/core')).filter(f => f.endsWith('.js'))
    .map(f => path.relative(ROOT, f).split(path.sep).join('/'));
  const ioTargets = walk(at('web/js/io')).filter(f => f.endsWith('.js'))
    .map(f => path.relative(ROOT, f).split(path.sep).join('/'));
  const serviceTargets = walk(at('web/js/service')).filter(f => f.endsWith('.js'))
    .map(f => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.deepEqual(coreTargets.filter(f => !coreFiles.has(f)), [], 'tsconfig.core.json phải bao phủ 100% tệp trong web/js/core/');
  assert.deepEqual(ioTargets.filter(f => !ioFiles.has(f)), [], 'tsconfig.io.json phải bao phủ 100% tệp trong web/js/io/');
  assert.deepEqual(serviceTargets.filter(f => !serviceFiles.has(f)), [], 'tsconfig.service.json phải bao phủ 100% tệp trong web/js/service/');

  const prodTargets = [
    ...walk(at('web/js')).filter(f => f.endsWith('.js')),
    at('web/sw.js'),
    ...walk(at('tools')).filter(f => f.endsWith('.mjs')),
  ].map(f => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.deepEqual(prodTargets.filter(f => !checked.has(f)), [], 'Mọi tệp JS/MJS sản xuất và công cụ phải được tsc kiểm kiểu');

  // Toàn bộ đồ thị phụ thuộc thực tế của web/js/worker.js phải nằm trong tsconfig.worker.json
  const needs = f => [...readFileSync(at(f), 'utf8').matchAll(/^(?:import|export)[^'"]*?from ['"](\.[^'"]+)['"]|^import ['"](\.[^'"]+)['"]|\bimport\(['"](\.[^'"]+)['"]\)/gm)]
    .map(m => path.posix.join(path.posix.dirname(f), m[1] ?? m[2] ?? m[3]));
  const workerGraph = new Set();
  const visit = f => { if (workerGraph.has(f)) return; workerGraph.add(f); for (const g of needs(f)) visit(g); };
  visit('web/js/worker.js');
  assert.deepEqual([...workerGraph].filter(f => !workerFiles.has(f)), [], 'tsconfig.worker.json phải bao phủ toàn bộ đồ thị phụ thuộc của worker.js');
});

test('cấu hình Oxlint và Ruff tách biệt env, bật đầy đủ danh mục SAST/hiệu năng/chống né lỗi', () => {
  const oxlint = JSON.parse(readFileSync(at('.oxlintrc.json'), 'utf8'));
  assert.equal(oxlint.categories.correctness, 'error');
  assert.equal(oxlint.categories.suspicious, 'error');
  assert.equal(oxlint.categories.perf, 'error');
  assert.equal(oxlint.env.browser, undefined, 'root .oxlintrc.json không được trộn env browser vào mọi tệp');
  assert.equal(oxlint.env.worker, undefined, 'root .oxlintrc.json không được trộn env worker vào mọi tệp');
  assert.equal(oxlint.env.node, undefined, 'root .oxlintrc.json không được trộn env node vào mọi tệp');
  for (const plugin of ['unicorn', 'oxc', 'typescript', 'import', 'promise', 'jsdoc', 'node']) {
    assert.ok(oxlint.plugins.includes(plugin), `.oxlintrc.json thiếu plugin ${plugin}`);
  }
  for (const rule of ['eqeqeq', 'no-eq-null', 'no-useless-assignment', 'no-loop-func', 'guard-for-in', 'prefer-const', 'typescript/ban-ts-comment', 'typescript/no-explicit-any', 'unicorn/no-abusive-eslint-disable', 'unicorn/custom-error-definition', 'unicorn/prefer-number-properties']) {
    assert.ok(oxlint.rules[rule], `.oxlintrc.json thiếu luật nghiêm ngặt ${rule}`);
  }
  const coreIsolationOverride = oxlint.overrides.find(o => o.files.length === 1 && o.files[0] === 'web/js/core/**');
  assert.equal(coreIsolationOverride?.env?.browser, false, '.oxlintrc.json phải tắt env browser cho tầng thuần web/js/core/**');
  assert.ok(coreIsolationOverride?.rules?.['no-restricted-imports'], '.oxlintrc.json phải chặn import chéo tầng từ web/js/core/**');
  assert.deepEqual(
    Object.keys(coreIsolationOverride?.globals ?? {}).sort(),
    ['Blob', 'DecompressionStream', 'Response', 'WebAssembly', 'atob', 'btoa'],
    '.oxlintrc.json chỉ được mở đúng 6 hàm thuần trong types/core.d.ts cho web/js/core/**',
  );
  const ioLayerOverride = oxlint.overrides.find(o => o.files.length === 1 && o.files[0] === 'web/js/io/**');
  assert.ok(ioLayerOverride?.rules?.['no-restricted-imports'], '.oxlintrc.json phải chặn web/js/io/** gọi service/ui');
  const serviceLayerOverride = oxlint.overrides.find(o => o.files.length === 1 && o.files[0] === 'web/js/service/**');
  assert.equal(serviceLayerOverride?.env?.browser, false, '.oxlintrc.json phải tắt env browser cho web/js/service/**');
  assert.ok(serviceLayerOverride?.rules?.['no-restricted-imports'], '.oxlintrc.json phải chặn web/js/service/** gọi ui');
  const webSecurityOverride = oxlint.overrides.find(o => o.files.includes('web/js/**') && o.files.includes('web/sw.js') && o.rules?.['no-restricted-properties']);
  assert.ok(webSecurityOverride, '.oxlintrc.json phải cấm XSS sink qua no-restricted-properties cho cả web/js/** và web/sw.js');
  assert.equal(webSecurityOverride.rules['import/no-nodejs-modules'], 'error', '.oxlintrc.json phải cấm import node:* trong mã trình duyệt');
  const prodOverride = oxlint.overrides.find(o => o.files.includes('web/js/**') && o.files.includes('tools/**'));
  assert.equal(prodOverride?.rules?.['require-await'], 'error');
  assert.equal(prodOverride?.rules?.['import/no-commonjs'], 'error');
  assert.ok(prodOverride?.rules?.['import/extensions']);
  const toolsOverride = oxlint.overrides.find(o => o.files.length === 1 && o.files[0] === 'tools/**');
  assert.ok(toolsOverride?.rules?.['no-restricted-imports'], '.oxlintrc.json phải cấm exec/execSync shell injection trong tools/**');

  const checkSrc = readFileSync(at('tools/check.mjs'), 'utf8');
  assert.ok(checkSrc.includes('--report-unused-disable-directives-severity=error'), 'tools/check.mjs phải cấm chỉ thị disable thừa ở mức error');
  assert.ok(checkSrc.includes("pyopt: { what: 'kiểm thử Python (-O)'"), 'tools/check.mjs phải khóa bước pyopt chạy python3 -O');

  const ruffSrc = readFileSync(at('ruff.toml'), 'utf8');
  for (const code of ['"W"', '"I"', '"S"', '"PGH"', '"PERF"', '"DTZ"', '"NPY"', '"BLE"', '"PLE"', '"PLW"', '"PLC"', '"FURB"', '"PTH"', '"RET"', '"ARG"', '"TRY"', '"ASYNC"', '"EXE"', '"FA"', '"INT"', '"PLR0402"', '"PLR1714"']) {
    assert.ok(ruffSrc.includes(code), `ruff.toml thiếu nhóm quy tắc ${code}`);
  }
  const err = new ReadError('mẫu lỗi');
  assert.equal(err.name, 'ReadError', 'ReadError phải đặt đúng thuộc tính name = "ReadError"');
});

test('không có đường tắt né kiểm tra đa ngôn ngữ (@ts-*, any, disable, noqa, nosec, pragma/NOLINT, Rust allow) trong mã nguồn', () => {
  const jsTargets = [
    ...walk(at('web/js')).filter(f => f.endsWith('.js')),
    at('web/sw.js'),
    ...walk(at('tools')).filter(f => f.endsWith('.mjs')),
    ...walk(at('types')).filter(f => f.endsWith('.d.ts')),
  ];
  const testJsTargets = walk(at('tests'))
    .filter(f => /\.(?:js|mjs|cjs)$/.test(f) && !f.includes(`${path.sep}vendor${path.sep}`) && path.basename(f) !== 'toolchain.test.js');
  const pyTargets = [
    ...walk(at('tools')).filter(f => f.endsWith('.py')),
    ...walk(at('tests')).filter(f => f.endsWith('.py')),
  ];
  const nativeTargets = ['tools', 'crates', 'native']
    .filter(d => existsSync(at(d)))
    .flatMap(d => walk(at(d)))
    .filter(f => /\.(?:c|cc|cpp|cxx|h|hpp|rs)$/.test(f));
  assert.ok(jsTargets.length >= 66);
  assert.ok(testJsTargets.length >= 25);
  assert.ok(pyTargets.length >= 6);
  assert.ok(nativeTargets.some(f => f.endsWith(`${path.sep}scan.c`)), 'phải bao phủ mã nguồn C nhân WASM tools/kernel/scan.c');

  const bypasses = [];
  const forbiddenJs = /@ts-(?:ignore|expect-error|nocheck)\b|eslint-disable|oxlint-disable|@(?:type|param|returns|typedef)\s*\{[^}]*\bany\b[^}]*\}|:\s*any\b|\bas\s+any\b|<any>|\bany\[\]/;
  const forbiddenTestJs = /(?:\/\/|\/\*)\s*(?:@ts-(?:ignore|expect-error|nocheck)\b|eslint-disable|oxlint-disable)/;
  const forbiddenPy = /#\s*(?:noqa|type:\s*ignore|nosec)\b/i;
  const forbiddenC = /#\s*pragma\s+(?:clang|GCC)\s+diagnostic\s+ignored\b|\b(?:NOLINT(?:NEXTLINE|BEGIN|END)?|cppcheck-suppress)\b/;
  const forbiddenRust = /#!?\[allow\([^)]*(?:warnings|clippy::|unsafe_code|dead_code|unused)/;
  for (const abs of jsTargets) {
    if (forbiddenJs.test(readFileSync(abs, 'utf8'))) bypasses.push(path.relative(ROOT, abs));
  }
  for (const abs of testJsTargets) {
    if (forbiddenTestJs.test(readFileSync(abs, 'utf8'))) bypasses.push(path.relative(ROOT, abs));
  }
  for (const abs of pyTargets) {
    if (forbiddenPy.test(readFileSync(abs, 'utf8'))) bypasses.push(path.relative(ROOT, abs));
  }
  for (const abs of nativeTargets) {
    const src = readFileSync(abs, 'utf8');
    if (abs.endsWith('.rs') ? forbiddenRust.test(src) : forbiddenC.test(src)) bypasses.push(path.relative(ROOT, abs));
  }
  assert.deepEqual(bypasses, []);
});

test('nhân C WebAssembly SIMD (tools/kernel/scan.c) khóa chuẩn gnu17, cờ cảnh báo nghiêm ngặt, cổng SAST fail-closed và CI push/PR', () => {
  for (const flag of [
    '--target=wasm32',
    '-std=gnu17',
    '-O2',
    '-msimd128',
    '-nostdlib',
    '-ffreestanding',
    '-fno-math-errno',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-Wundef',
    '-Wstrict-prototypes',
    '-Wimplicit-fallthrough',
    '-Wformat=2',
    '-Wwrite-strings',
    '-Wl,--no-entry',
    '-Wl,--strip-all',
    '-Wl,-z,stack-size=16384',
  ]) {
    assert.ok(KERNEL_FLAGS.includes(flag), `tools/kernel/build.mjs thiếu cờ C nghiêm ngặt ${flag}`);
  }
  const scanSrc = readFileSync(KERNEL_SOURCE, 'utf8');
  assert.doesNotThrow(() => auditKernelSource(scanSrc));
  const auditOut = execFileSync(process.execPath, [at('tools/kernel/build.mjs'), '--audit'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(auditOut, /SAST C đạt:/);

  for (const badBypass of [
    '#pragma clang diagnostic ignored "-Wshadow"',
    '#pragma GCC diagnostic ignored "-Wall"',
    'int x = 1; // NOLINT',
    '/* cppcheck-suppress uninitvar */',
  ]) {
    assert.throws(() => auditKernelSource(badBypass), /né kiểm tra C bị cấm/);
  }
  for (const badSink of [
    'void f(void) { malloc(16); }',
    'void f(char *a) { strcpy(a, "x"); }',
    'void f(void) { system("id"); }',
    'void f(void) { __asm__("nop"); }',
    'void f(void) { const char *s = "//"; malloc(16); }',
    'void f(void) { mal\\\nloc(16); }',
    '#define ALLOC malloc\nvoid f(void) { ALLOC(16); }',
    '#define JOIN(a, b) a##b\nvoid f(void) { JOIN(mal, loc)(16); }',
  ]) {
    assert.throws(() => auditKernelSource(badSink), /lời gọi C không an toàn|đánh tráo hàm C không an toàn|nối token ##/, badSink);
  }
  assert.doesNotThrow(() => auditKernelSource('// comment mentions malloc(16) and system("x")\nconst char *s = "malloc(16) // not code";\nint ok(void) { return 0; }'));

  const checkYml = readFileSync(at('.github/workflows/check.yml'), 'utf8');
  assert.match(checkYml, /^ {2}push: \{ branches-ignore: \[main\] \}$/m, 'check.yml phải chạy trên mọi push nhánh phụ (nhánh main đã chạy qua pages.yml)');
  assert.match(checkYml, /^ {2}pull_request:$/m, 'check.yml phải chạy trên mọi pull_request');
  assert.match(checkYml, /nguon:[\s\S]*actions\/setup-node@[\da-f]{40} # v\d+[\s\S]*node-version: 24/, 'job nguon phải ghim Node 24 đồng nhất');
});

test('bản đóng gói esbuild tất định từng byte, UTF-8 gọn, tách gói tải lười, đủ source map tách rời và tương thích đóng dấu CSP/SW', async () => {
  const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-toolchain-'));
  try {
    const dirA = path.join(tmpBase, 'a');
    const dirB = path.join(tmpBase, 'b');
    const summaryFile = path.join(tmpBase, 'step-summary.md');
    const repA = await buildWeb({ outDir: dirA, stampOutput: false, includeData: false, summaryPath: summaryFile });
    const repB = await buildWeb({ outDir: dirB, stampOutput: false, includeData: false });

    assert.ok(BUILD_TARGET.includes('es2024'));
    assert.deepEqual(repA.files, repB.files);
    assert.ok(repA.lazyChunks.length >= 1, 'phải tách ít nhất một gói tải lười cho bộ đọc ảnh');
    assert.ok(repA.postUnlockChunks.length >= 1, 'phải tách đồ thị pha vào màn chính match-screen');
    const staticSet = new Set(repA.staticPreloads.map(f => `js/${f}.js`));
    assert.deepEqual(repA.lazyChunks.filter(p => staticSet.has(p.slice(p.indexOf('js/')))), [], 'lazyChunks không được lẫn gói tải đầu tĩnh');
    assert.deepEqual(repA.postUnlockChunks.filter(p => staticSet.has(p)), [], 'postUnlockChunks không được trùng staticPreloads');
    const moc = JSON.parse(readFileSync(at('tests/moc.json'), 'utf8'));
    const gateBudgetKb = moc['trang']['trần pha mở cổng bản đóng gói, đã nén (KB)'];
    const postBudgetKb = moc['trang']['trần pha vào màn chính bản đóng gói, đã nén (KB)'];
    const parseBudgetKb = moc['trang']['trần phân tích JS luồng chính bản đóng gói (KB)'];
    const lazyBudgetKb = moc['trang']['trần mỗi gói tải lười bản đóng gói, đã nén (KB)'];
    const totalBudgetKb = moc['trang']['trần tổng bản đóng gói, đã nén (KB)'];
    assert.equal(repA.lazyChunkSizes.length, repA.lazyChunks.length, 'phải đo đầy đủ từng gói tải lười');
    assert.ok(repA.gateCriticalGzipKb > 10 && repA.gateCriticalGzipKb <= gateBudgetKb, `pha mở cổng vượt trần: ${repA.gateCriticalGzipKb} KB > ${gateBudgetKb} KB`);
    assert.ok(repA.gateCriticalBrotliKb > 10 && repA.gateCriticalBrotliKb <= repA.gateCriticalGzipKb + 1, 'Brotli pha mở cổng phải hợp lệ');
    assert.ok(repA.postUnlockGzipKb > 10 && repA.postUnlockGzipKb <= postBudgetKb, `pha vào màn chính vượt trần: ${repA.postUnlockGzipKb} KB > ${postBudgetKb} KB`);
    assert.ok(repA.postUnlockBrotliKb > 10 && repA.postUnlockBrotliKb <= repA.postUnlockGzipKb + 1, 'Brotli pha vào màn chính phải hợp lệ');
    assert.ok(repA.mainThreadJsParseKb > 20 && repA.mainThreadJsParseKb <= parseBudgetKb, `JS parse luồng chính vượt trần: ${repA.mainThreadJsParseKb} KB > ${parseBudgetKb} KB`);
    assert.ok(repA.maxLazyChunkGzipKb > 1 && repA.maxLazyChunkGzipKb <= lazyBudgetKb, `gói tải lười vượt trần: ${repA.maxLazyChunkGzipKb} KB > ${lazyBudgetKb} KB`);
    assert.ok(repA.totalGzipKb >= repA.gateCriticalGzipKb && repA.totalGzipKb <= totalBudgetKb, `tổng bản đóng gói vượt trần: ${repA.totalGzipKb} KB > ${totalBudgetKb} KB`);
    assert.ok(repA.totalBrotliKb > 10 && repA.totalBrotliKb <= repA.totalGzipKb + 1, 'Brotli tổng phải hợp lệ');
    assert.deepEqual(Object.keys(repA.groups).sort(), ['assets', 'fonts', 'gateCritical', 'lazyChunks', 'mainThreadJsParse', 'postUnlock', 'total', 'worker']);
    const summaryMd = readFileSync(summaryFile, 'utf8');
    assert.ok(summaryMd.includes('Pha mở cổng (Gate Critical)') && summaryMd.includes('Pha vào màn chính (Post-Unlock)') && summaryMd.includes('Phân tích JS luồng chính (Parse)'), 'GITHUB_STEP_SUMMARY phải ghi đủ 4 trụ cột');

    // Đầu ra JS dùng UTF-8 thuần (không phình chuỗi tiếng Việt thành \uXXXX) và HTML gắn đúng data-photo
    const mainJs = readFileSync(path.join(dirA, 'js/main.js'), 'utf8');
    assert.doesNotMatch(mainJs, /\\u[0-9a-fA-F]{4}/, 'js/main.js không được mã hóa ASCII \\uXXXX làm phình chuỗi tiếng Việt');
    assert.doesNotMatch(mainJs, /sourceMappingURL=/, 'js/main.js không được rò rỉ sourceMappingURL nội tuyến');
    const rawDistHtml = readFileSync(path.join(dirA, 'index.html'), 'utf8');
    assert.match(rawDistHtml, /<script type="module" src="js\/main\.js" data-photo="\.\/chunks\/photo-sample-[\w-]+\.js">/);

    // Mọi tệp trong hai lần build độc lập phải giống hệt từng byte (cùng SHA-256)
    for (const rel of repA.files) {
      const hashA = createHash('sha256').update(readFileSync(path.join(dirA, rel))).digest('hex');
      const hashB = createHash('sha256').update(readFileSync(path.join(dirB, rel))).digest('hex');
      assert.equal(hashA, hashB, `tệp không tất định giữa hai lần đóng gói: ${rel}`);
    }

    // Mọi tệp JS/CSS/SW xuất ra đều có source map tách rời hợp lệ chuẩn v3 và trỏ đúng tệp nguồn có thật
    const mapped = ['js/main.js', 'js/worker.js', 'js/guard.js', 'sw.js', 'style.css', ...repA.files.filter(f => f.startsWith('js/chunks/') && f.endsWith('.js'))];
    for (const rel of mapped) {
      assert.ok(repA.files.includes(`${rel}.map`), `thiếu source map cho ${rel}`);
      const mapAbs = path.join(dirA, `${rel}.map`);
      const mapJson = JSON.parse(readFileSync(mapAbs, 'utf8'));
      assert.equal(mapJson.version, 3, `source map không phải chuẩn v3: ${rel}.map`);
      assert.ok(Array.isArray(mapJson.sources), `source map thiếu trường sources: ${rel}.map`);
      if (!rel.startsWith('js/chunks/chunk-')) {
        assert.ok(mapJson.sources.length >= 1, `source map rỗng: ${rel}.map`);
      }
      for (const src of mapJson.sources) {
        assert.ok(!path.isAbsolute(src), `source map ${rel}.map rò rỉ đường dẫn tuyệt đối: ${src}`);
        assert.ok(existsSync(path.resolve(path.dirname(mapAbs), src)), `source map ${rel}.map trỏ tới tệp nguồn không tồn tại: ${src}`);
      }
    }
    const swMap = JSON.parse(readFileSync(path.join(dirA, 'sw.js.map'), 'utf8'));
    assert.ok(swMap.sources.every(s => s.endsWith('/web/sw.js') && !s.includes('/web/web/')), `sw.js.map sai đường dẫn nguồn: ${swMap.sources.join(', ')}`);
    const swRaw = readFileSync(path.join(dirA, 'sw.js'), 'utf8');
    assert.ok(swRaw.includes(SW_ANCHOR_START) && swRaw.includes(SW_ANCHOR_END), 'dist/sw.js trước khi đóng dấu phải giữ đủ cặp neo @inject:manifest');
    assert.ok(swRaw.includes("const FILES = {}, CSP = '';"), 'dist/sw.js trước khi đóng dấu phải giữ mốc FILES/CSP');
    assert.throws(() => replaceSwManifest('const FILES = {};', 'const FILES = {a:1};'), /phải có đúng một cặp điểm neo/);
    assert.doesNotMatch(readFileSync(path.join(dirA, 'js/worker.js'), 'utf8'), /\b(?:document|window|localStorage|sessionStorage)\b/, 'dist/js/worker.js không được chứa tham chiếu DOM/Storage');
    assert.match(readFileSync(at('tests/e2e.cjs'), 'utf8'), /publishDist\(/, 'tests/e2e.cjs phải chạy kiểm thử E2E trên bản đóng gói dist/');

    // Đóng dấu bản sản xuất phải gắn CSP, số hiệu bản và loại trừ .map khỏi danh sách bộ nhớ đệm ngoại tuyến của SW
    const version = await stamp(dirA);
    assert.match(version, /^[0-9a-f]{8}$/);
    const html = readFileSync(path.join(dirA, 'index.html'), 'utf8');
    assert.ok(html.includes(`data-version="${version}"`));
    assert.ok(html.includes(`content="${CSP}"`));

    const swText = readFileSync(path.join(dirA, 'sw.js'), 'utf8');
    const filesMatch = swText.match(/const FILES = (\{.*?\}), CSP = (".*?");/);
    assert.ok(filesMatch, 'sw.js sau đóng gói và đóng dấu không khớp định dạng FILES/CSP');
    const swFiles = JSON.parse(filesMatch[1]);
    assert.equal(JSON.parse(filesMatch[2]), CSP);
    assert.ok(Object.keys(swFiles).includes('js/main.js'));
    assert.ok(Object.keys(swFiles).includes('js/worker.js'));
    assert.ok(Object.keys(swFiles).includes('index.html'));
    assert.deepEqual(Object.keys(swFiles).filter(f => f.endsWith('.map')), [], 'không được đưa tệp .map vào bộ nhớ đệm ngoại tuyến của SW');
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('bản đóng gói dist/ phục vụ đầy đủ kho nến và đường dẫn thử lại data-photo đúng HTTP 200 qua máy chủ tĩnh', async () => {
  const { createStaticServer } = await import('../tools/serve.mjs');
  const distDir = at('dist');
  await buildWeb({ outDir: distDir, stampOutput: false, includeData: true });
  const html = readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const scriptMatch = html.match(/<script type="module" src="([^"]+)" data-photo="([^"]+)">/);
  assert.ok(scriptMatch, 'dist/index.html thiếu thẻ main.js kèm data-photo');
  const [, mainSrc, dataPhoto] = scriptMatch;
  const server = createStaticServer(distDir);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}/`;
    const retryPhotoUrl = new URL(dataPhoto, new URL(mainSrc, base));
    retryPhotoUrl.searchParams.set('r', '1');
    assert.doesNotMatch(retryPhotoUrl.pathname, /\/chunks\/chunks\//, 'URL thử lại data-photo không được lặp /chunks/chunks/');
    for (const reqUrl of [`${base}`, `${base}js/main.js`, `${base}js/worker.js`, `${base}data/manifest.json`, retryPhotoUrl.href]) {
      const res = await fetch(reqUrl);
      assert.equal(res.status, 200, `${reqUrl} phải trả HTTP 200`);
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise(ok => server.close(ok));
  }
});

test('quy trình phát hành GitHub Pages đóng gói dist/ đã đóng dấu và trích đúng số hiệu bản 8 ký tự hex', async () => {
  const { execFileSync } = await import('node:child_process');
  const pagesYml = readFileSync(at('.github/workflows/pages.yml'), 'utf8');
  assert.match(pagesYml, /run: npm ci --ignore-scripts/);
  assert.match(pagesYml, /node tools\/build-web\.mjs --stamp/);
  assert.match(pagesYml, /with: \{ path: dist \}/);

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-pages-cli-'));
  const tmpOut = path.join(tmpRoot, 'dist');
  const stepSummary = path.join(tmpRoot, 'github-step-summary.md');
  try {
    const out = execFileSync(process.execPath, [at('tools/build-web.mjs'), '--out', tmpOut, '--stamp'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary },
    }).trim();
    const matched = out.match(/, bản ([0-9a-f]{8})\)$/);
    assert.ok(matched, `Đầu ra CLI tools/build-web.mjs --stamp không khớp mẫu lấy số hiệu của pages.yml: ${out}`);
    const html = readFileSync(path.join(tmpOut, 'index.html'), 'utf8');
    assert.ok(html.includes(`data-version="${matched[1]}"`));
    const summaryMd = readFileSync(stepSummary, 'utf8');
    assert.ok(summaryMd.includes(`(bản \`${matched[1]}\`)`), 'GITHUB_STEP_SUMMARY phải ghi đúng số hiệu bản');
    assert.ok(summaryMd.includes('Phân rã theo nhóm tài nguyên'), 'GITHUB_STEP_SUMMARY phải có bảng phân rã theo nhóm');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ngân sách hiệu năng 4 trụ cột bản đóng gói chặn đúng khi vượt từng chốt và xuất bảng tóm tắt CI', () => {
  const budgets = { gateCriticalGzipKb: 68, postUnlockGzipKb: 105, mainThreadJsParseKb: 155, lazyChunkGzipKb: 35, totalGzipKb: 230 };
  const ok = {
    gateCriticalGzipKb: 68,
    postUnlockGzipKb: 105,
    mainThreadJsParseKb: 155,
    lazyChunkSizes: [{ file: 'js/chunks/reader-a.js', rawKb: 48, gzipKb: 35, brotliKb: 34 }],
    totalGzipKb: 230,
  };
  assert.doesNotThrow(() => assertDistBudgets(ok, budgets));
  assert.throws(
    () => assertDistBudgets({ ...ok, gateCriticalGzipKb: 68.1 }, budgets),
    /Pha mở cổng bản đóng gói 68\.1 KB gzip vượt trần 68 KB/,
  );
  assert.throws(
    () => assertDistBudgets({ ...ok, postUnlockGzipKb: 105.1 }, budgets),
    /Pha vào màn chính bản đóng gói 105\.1 KB gzip vượt trần 105 KB/,
  );
  assert.throws(
    () => assertDistBudgets({ ...ok, mainThreadJsParseKb: 155.1 }, budgets),
    /Khối JS phân tích luồng chính 155\.1 KB vượt trần 155 KB/,
  );
  assert.throws(
    () => assertDistBudgets({ ...ok, lazyChunkSizes: [{ file: 'js/chunks/reader-a.js', rawKb: 50, gzipKb: 35.1, brotliKb: 34.5 }] }, budgets),
    /Gói tải lười js\/chunks\/reader-a\.js nặng 35\.1 KB gzip vượt trần 35 KB/,
  );
  assert.throws(
    () => assertDistBudgets({ ...ok, totalGzipKb: 230.1 }, budgets),
    /Tổng bản đóng gói nặng 230\.1 KB gzip vượt trần 230 KB/,
  );

  const g = { files: 1, rawKb: 10, gzipKb: 5, brotliKb: 4.5 };
  const md = formatBudgetSummaryMarkdown({
    outDir: 'dist',
    files: [],
    gateCriticalGzipKb: 57.2,
    gateCriticalBrotliKb: 55.7,
    postUnlockGzipKb: 90.6,
    postUnlockBrotliKb: 87.1,
    mainThreadJsParseKb: 133.2,
    maxLazyChunkGzipKb: 21.8,
    totalGzipKb: 199.6,
    totalBrotliKb: 194.2,
    lazyChunkSizes: [{ file: 'js/chunks/reader-a.js', rawKb: 47.4, gzipKb: 21.8, brotliKb: 21.4 }],
    groups: { gateCritical: g, postUnlock: g, mainThreadJsParse: g, worker: g, lazyChunks: g, fonts: g, assets: g, total: g },
    budgets,
    staticPreloads: [],
    postUnlockChunks: [],
    lazyChunks: [],
    version: 'a1b2c3d4',
  });
  for (const piece of ['a1b2c3d4', '57.2 KB gzip', '90.6 KB gzip', '133.2 KB raw', '199.6 KB gzip', '194.2 KB', '`gateCritical`', '`postUnlock`', '`mainThreadJsParse`', '`worker`', '`fonts`', '`assets`', '`js/chunks/reader-a.js`']) {
    assert.ok(md.includes(piece), `bảng tóm tắt CI thiếu mục ${piece}`);
  }
});

test('tools/assets.mjs: kiểm định tools/assets.json, giải nén tar an toàn (chặn path traversal, symlink, hỏng checksum) và kiểm mã SHA-256 fail-closed', async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { ensureAssets, extractTarSafe, readAssetManifest, releaseAssetUrl } = await import('../tools/assets.mjs');

  const manifest = await readAssetManifest();
  assert.ok(manifest.packs.candles && manifest.packs.bench, 'tools/assets.json phải khai báo đủ gói candles và bench');
  assert.match(releaseAssetUrl(manifest.repo, manifest.tag, manifest.packs.candles.file), /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/candles-base-v2\.tar$/);

  /** Dựng một khối ustar 512B + dữ liệu cho kiểm thử giải nén. */
  const makeTar = entries => {
    const chunks = [];
    for (const { name, body = Buffer.alloc(0), type = '0', badSum = false } of entries) {
      const hdr = Buffer.alloc(512, 0);
      hdr.write(name, 0, 100, 'utf8');
      hdr.write('0000644\0', 100, 8, 'ascii');
      hdr.write('0000000\0', 108, 8, 'ascii');
      hdr.write('0000000\0', 116, 8, 'ascii');
      hdr.write(`${body.byteLength.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
      hdr.write('00000000000\0', 136, 12, 'ascii');
      hdr.fill(32, 148, 156);
      hdr[156] = type.charCodeAt(0);
      hdr.write('ustar\0', 257, 6, 'ascii');
      hdr.write('00', 263, 2, 'ascii');
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += hdr[i];
      if (badSum) sum += 1;
      hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
      chunks.push(hdr);
      if (body.byteLength > 0) {
        const pad = (512 - (body.byteLength % 512)) % 512;
        chunks.push(body, Buffer.alloc(pad, 0));
      }
    }
    chunks.push(Buffer.alloc(1024, 0));
    return Buffer.concat(chunks);
  };

  const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-assets-'));
  try {
    // 1. Giải nén tar hợp lệ và chặn path traversal / symlink / sai checksum.
    const okTar = makeTar([{ name: 'sub/ok.bin', body: Buffer.from('hello-minhno1') }]);
    const outOk = path.join(tmpBase, 'ok');
    assert.equal(await extractTarSafe(okTar, outOk), 1);
    assert.equal(readFileSync(path.join(outOk, 'sub/ok.bin'), 'utf8'), 'hello-minhno1');

    for (const [label, badTar, pat] of [
      ['path traversal', makeTar([{ name: '../escape.bin', body: Buffer.from('x') }]), /vượt ranh giới/],
      ['đường dẫn tuyệt đối', makeTar([{ name: '/etc/evil', body: Buffer.from('x') }]), /không an toàn/],
      ['symlink', makeTar([{ name: 'link', type: '2' }]), /Từ chối mục tar/],
      ['hỏng checksum', makeTar([{ name: 'a.bin', body: Buffer.from('x'), badSum: true }]), /hỏng checksum/],
    ]) {
      await assert.rejects(extractTarSafe(badTar, path.join(tmpBase, 'bad')), pat, label);
    }

    // 2. ensureAssets() kiểm SHA-256, dùng lại dấu stamp ở lần 2 và chặn gói bị sửa 1 byte.
    const rootDir = path.join(tmpBase, 'repo');
    const localDir = path.join(tmpBase, 'local');
    mkdirSync(path.join(rootDir, 'tools'), { recursive: true });
    mkdirSync(localDir, { recursive: true });
    const packTar = makeTar([{ name: 'btc/5m-00.bin', body: Buffer.from('payload-v2') }]);
    const sha = createHash('sha256').update(packTar).digest('hex');
    writeFileSync(path.join(localDir, 'sample.tar'), packTar);
    writeFileSync(path.join(rootDir, 'tools/assets.json'), JSON.stringify({
      repo: 'owner/repo',
      tag: 'assets-v2',
      packs: {
        sample: { file: 'sample.tar', sha256: sha, bytes: packTar.byteLength, dest: 'web/data', marker: 'btc/5m-00.bin', files: 1 },
      },
    }));

    const first = await ensureAssets(['sample'], { rootDir, localDir });
    assert.deepEqual(first, [{ name: 'sample', files: 1, cached: false }]);
    assert.equal(readFileSync(path.join(rootDir, 'web/data/btc/5m-00.bin'), 'utf8'), 'payload-v2');
    const second = await ensureAssets(['sample'], { rootDir, localDir });
    assert.deepEqual(second, [{ name: 'sample', files: 1, cached: true }]);

    // Sửa 1 byte trong gói cục bộ + xoá cache -> ensureAssets phải chặn bằng lỗi SHA-256.
    const tampered = Buffer.from(packTar);
    tampered[tampered.byteLength - 1] ^= 1;
    writeFileSync(path.join(localDir, 'sample.tar'), tampered);
    rmSync(path.join(rootDir, '.cache'), { recursive: true, force: true });
    await assert.rejects(ensureAssets(['sample'], { rootDir, localDir, force: true }), /sai mã băm SHA-256/);
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('buildWeb bơm AUTH_SALT_HEX và AUTH_VERIFIER_HEX từ env vào dist/ và chặn cấu hình env không hợp lệ (fail-closed)', async () => {
  const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-auth-build-'));
  try {
    const customSalt = '0123456789abcdef0123456789abcdef';
    const customVerifier = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    const outDir = path.join(tmpBase, 'prod');
    await buildWeb({
      outDir,
      stampOutput: false,
      includeData: false,
      env: { AUTH_SALT_HEX: customSalt, AUTH_VERIFIER_HEX: customVerifier },
    });
    const jsFiles = walk(path.join(outDir, 'js')).filter(f => f.endsWith('.js'));
    const allJs = jsFiles.map(f => readFileSync(f, 'utf8')).join('\n');
    assert.ok(allJs.includes(customSalt), 'dist/ phải chứa AUTH_SALT_HEX được bơm từ env');
    assert.ok(allJs.includes(customVerifier), 'dist/ phải chứa AUTH_VERIFIER_HEX được bơm từ env');

    await assert.rejects(
      buildWeb({ outDir: path.join(tmpBase, 'half'), stampOutput: false, includeData: false, env: { AUTH_SALT_HEX: customSalt } }),
      /đồng thời cả AUTH_SALT_HEX và AUTH_VERIFIER_HEX/,
    );
    await assert.rejects(
      buildWeb({ outDir: path.join(tmpBase, 'bad'), stampOutput: false, includeData: false, env: { AUTH_SALT_HEX: 'not-hex', AUTH_VERIFIER_HEX: customVerifier } }),
      /AUTH_SALT_HEX/,
    );
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('sàn SAST nội bộ (tools/sast.mjs) bắt vượt rào gấp hằng chuỗi JS và trích tài nguyên HTML/CSS bỏ qua chú thích', () => {
  const bypasses = [
    "window['ev' + 'al']('1')",
    ['globalThis[`ev$', "{'al'}`]('1')"].join(''),
    "const k = 'inner' + 'HTML'; el[k] = 'x';",
    "const g = 'local' + 'Storage'; window[g];",
    "new Function('return 1')()",
    "Function('return 1')()",
    "Reflect.get(globalThis, 'ev' + 'al')('1')",
    "setTimeout('alert(1)', 0)",
    "const u = './x.js'; import(u);", 'let x=1; x++/2; eval("1"); // /', 'let x=1; x--\n/a\\/*/\neval("1"); /* */', 'if(x==="(")/a\\/*/\neval("1"); /* */', 'if(1)/"/.test("x"); eval("1"); // "', 'if(0){}else/a\\/*/\neval("1"); /* */', 'do/a\\/*/\nwhile(0); eval("1"); /* */', 'export default /a\\/*/\neval("1"); /* */', '{}/a\\/*/\neval("1"); /* */', 'const x=({}/2); eval("1"); // /', ['const x=`$', '{/a\\/*/}`; eval("1"); /* */'].join(''), 'o.return/2; eval("1"); // /',
  ];
  for (const snippet of bypasses) {
    const v = scanJsSecurity(snippet, { worker: snippet.includes('local') });
    assert.ok(v.length > 0, `SAST phải bắt mẫu vượt rào: ${snippet}`);
  }
  assert.deepEqual(scanJsSecurity("const x = 'https://data-api.binance.vision/api/v3/time'; const fn = () => 1; setTimeout(fn, 10);"), []);

  const html = parseHtmlAssets(`
    <!-- <script src="evil.js"></script><a href="javascript:alert(1)"></a> -->
    <link rel='stylesheet' href='style.css'>
    <script type=module src=js/main.js></script>
    <img src="https://evil.example/a.png">
  `);
  assert.deepEqual(html.refs, ['style.css', 'js/main.js', 'https://evil.example/a.png']);
  assert.equal(html.inlineScript, false);
  assert.equal(html.inlineHandler, null);
  assert.equal(html.hasJavascriptUrl, false);
  const badHtml = parseHtmlAssets('<div onclick="evil()"><a href="javascript:void(0)">x</a></div>');
  assert.equal(badHtml.inlineHandler, 'onclick');
  assert.equal(badHtml.hasJavascriptUrl, true); assert.deepEqual(parseHtmlAssets('<link rel="preload" as="image" imagesrcset="https://evil.example/x.png 1x">').refs, ['https://evil.example/x.png 1x']); for (const h of ['<!x <!-- ><script>alert(1)</script> -->', '<?x <!-- ><script>alert(1)</script> -->', '</ <!-- ><script>alert(1)</script> -->', '<noscript><!--</noscript><script>alert(1)</script> -->', '<a href="data:application/ecmascript,alert(1)">x</a>']) { const r = parseHtmlAssets(h); assert.ok(r.inlineScript || r.inlineHandler || r.refs.length > 0, `phải chặn HTML ${h}`); }

  const css = parseCssAssets(`
    /* background: url(fake.png); width: expression(1); */
    @font-face { src: url('vendor/fonts/inter-400.woff2'), url("vendor/fonts/inter-500.woff2"), url(vendor/fonts/inter-600.woff2); }
  `);
  assert.deepEqual(css.urls, ['vendor/fonts/inter-400.woff2', 'vendor/fonts/inter-500.woff2', 'vendor/fonts/inter-600.woff2']);
  assert.deepEqual(css.violations, []);
  assert.ok(parseCssAssets('body { width: expression(alert(1)); }').violations.length > 0);
});




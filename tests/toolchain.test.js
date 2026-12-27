// Kiểm định hợp đồng chuỗi công cụ biên dịch, kiểm kiểu TS 7 và đóng gói sản xuất esbuild.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildWeb, BUILD_TARGET } from '../tools/build-web.mjs';
import { CSP, stamp } from '../tools/stamp.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const at = f => path.join(ROOT, f);
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const full = path.join(dir, e.name);
  return e.isDirectory() ? walk(full) : e.isFile() ? [full] : [];
});

test('cấu hình TypeScript giữ toàn bộ cờ nghiêm ngặt cao nhất, khớp mục tiêu esbuild và không tắt kiểm tra thư viện', () => {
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
    'forceConsistentCasingInFileNames',
  ];
  for (const flag of requiredTrue) assert.equal(co[flag], true, `tsconfig.base.json thiếu ${flag}: true`);
  assert.equal(co.allowUnreachableCode, false);
  assert.equal(co.allowUnusedLabels, false);
  assert.equal(co.skipLibCheck, false);
  assert.equal(co.target, 'ES2024');
  assert.ok(BUILD_TARGET.includes(co.target.toLowerCase()), `BUILD_TARGET phải chứa mục tiêu ${co.target.toLowerCase()}`);

  const workerCfg = JSON.parse(readFileSync(at('tsconfig.worker.json'), 'utf8'));
  assert.ok(workerCfg.include.includes('web/js/io/tabs.js'), 'tsconfig.worker.json phải bao phủ toàn bộ nhánh worker kể cả io/tabs.js');
});

test('cấu hình Oxlint và Ruff bật đầy đủ danh mục SAST/hiệu năng/chống né lỗi', () => {
  const oxlint = JSON.parse(readFileSync(at('.oxlintrc.json'), 'utf8'));
  assert.equal(oxlint.categories.correctness, 'error');
  assert.equal(oxlint.categories.suspicious, 'error');
  assert.equal(oxlint.categories.perf, 'error');
  for (const plugin of ['unicorn', 'oxc', 'typescript', 'import', 'promise', 'jsdoc', 'node']) {
    assert.ok(oxlint.plugins.includes(plugin), `.oxlintrc.json thiếu plugin ${plugin}`);
  }
  const checkSrc = readFileSync(at('tools/check.mjs'), 'utf8');
  assert.ok(checkSrc.includes('--report-unused-disable-directives-severity=error'), 'tools/check.mjs phải cấm chỉ thị disable thừa ở mức error');

  const ruffSrc = readFileSync(at('ruff.toml'), 'utf8');
  for (const code of ['"S"', '"PERF"', '"DTZ"', '"NPY"', '"BLE"', '"PLE"', '"PLW"']) {
    assert.ok(ruffSrc.includes(code), `ruff.toml thiếu nhóm quy tắc ${code}`);
  }
});

test('không có đường tắt né kiểm tra (@ts-*, any, disable, noqa, nosec) trong web/, tools/ và types/', () => {
  const jsTargets = [
    ...walk(at('web/js')).filter(f => f.endsWith('.js')),
    at('web/sw.js'),
    ...walk(at('tools')).filter(f => f.endsWith('.mjs')),
    ...walk(at('types')).filter(f => f.endsWith('.d.ts')),
  ];
  const pyTargets = walk(at('tools')).filter(f => f.endsWith('.py'));
  assert.ok(jsTargets.length >= 65);
  assert.ok(pyTargets.length >= 5);

  const bypasses = [];
  const forbiddenJs = /@ts-(?:ignore|expect-error|nocheck)\b|eslint-disable|oxlint-disable|@(?:type|param|returns|typedef)\s*\{[^}]*\bany\b[^}]*\}|:\s*any\b|\bas\s+any\b|<any>|\bany\[\]/;
  const forbiddenPy = /#\s*(?:noqa|type:\s*ignore|nosec)\b/i;
  for (const abs of jsTargets) {
    if (forbiddenJs.test(readFileSync(abs, 'utf8'))) bypasses.push(path.relative(ROOT, abs));
  }
  for (const abs of pyTargets) {
    if (forbiddenPy.test(readFileSync(abs, 'utf8'))) bypasses.push(path.relative(ROOT, abs));
  }
  assert.deepEqual(bypasses, []);
});

test('bản đóng gói esbuild tất định từng byte, UTF-8 gọn, tách gói tải lười, đủ source map tách rời và tương thích đóng dấu CSP/SW', async () => {
  const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-toolchain-'));
  try {
    const dirA = path.join(tmpBase, 'a');
    const dirB = path.join(tmpBase, 'b');
    const repA = await buildWeb({ outDir: dirA, stampOutput: false, includeData: false });
    const repB = await buildWeb({ outDir: dirB, stampOutput: false, includeData: false });

    assert.ok(BUILD_TARGET.includes('es2024'));
    assert.deepEqual(repA.files, repB.files);
    assert.ok(repA.lazyChunks.length >= 1, 'phải tách ít nhất một gói tải lười cho bộ đọc ảnh');
    const moc = JSON.parse(readFileSync(at('tests/moc.json'), 'utf8'));
    const budgetKb = moc['trang']['trần tải lần mở đầu, đã nén (KB)'];
    assert.ok(repA.firstLoadGzipKb > 10 && repA.firstLoadGzipKb <= budgetKb, `tải đầu vượt trần: ${repA.firstLoadGzipKb} KB > ${budgetKb} KB`);
    assert.ok(repA.firstLoadGzipKb < 140, `bản đóng gói chưa tối ưu nén đủ: ${repA.firstLoadGzipKb} KB`);

    // Đầu ra JS dùng UTF-8 thuần (không phình chuỗi tiếng Việt thành \uXXXX) và HTML gắn đúng data-photo
    const mainJs = readFileSync(path.join(dirA, 'js/main.js'), 'utf8');
    assert.doesNotMatch(mainJs, /\\u[0-9a-fA-F]{4}/, 'js/main.js không được mã hóa ASCII \\uXXXX làm phình chuỗi tiếng Việt');
    const rawDistHtml = readFileSync(path.join(dirA, 'index.html'), 'utf8');
    assert.match(rawDistHtml, /<script type="module" src="js\/main\.js" data-photo="\.\/chunks\/photo-sample-[\w-]+\.js">/);

    // Mọi tệp trong hai lần build độc lập phải giống hệt từng byte (cùng SHA-256)
    for (const rel of repA.files) {
      const hashA = createHash('sha256').update(readFileSync(path.join(dirA, rel))).digest('hex');
      const hashB = createHash('sha256').update(readFileSync(path.join(dirB, rel))).digest('hex');
      assert.equal(hashA, hashB, `tệp không tất định giữa hai lần đóng gói: ${rel}`);
    }

    // Mọi tệp JS/CSS/SW xuất ra đều có source map tách rời hợp lệ chuẩn v3
    const mapped = ['js/main.js', 'js/worker.js', 'js/guard.js', 'sw.js', 'style.css', ...repA.files.filter(f => f.startsWith('js/chunks/') && f.endsWith('.js'))];
    for (const rel of mapped) {
      assert.ok(repA.files.includes(`${rel}.map`), `thiếu source map cho ${rel}`);
      const mapJson = JSON.parse(readFileSync(path.join(dirA, `${rel}.map`), 'utf8'));
      assert.equal(mapJson.version, 3, `source map không phải chuẩn v3: ${rel}.map`);
      assert.ok(Array.isArray(mapJson.sources), `source map thiếu trường sources: ${rel}.map`);
      if (!rel.startsWith('js/chunks/chunk-')) {
        assert.ok(mapJson.sources.length >= 1, `source map rỗng: ${rel}.map`);
      }
    }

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

test('bản đóng gói dist/ phục vụ đầy đủ kho nến qua máy chủ tĩnh mà không vi phạm ranh giới realpath', async () => {
  const { createStaticServer } = await import('../tools/serve.mjs');
  const distDir = at('dist');
  await buildWeb({ outDir: distDir, stampOutput: false, includeData: true });
  const server = createStaticServer(distDir);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try {
    const { port } = server.address();
    for (const reqPath of ['/', '/js/main.js', '/js/worker.js', '/data/manifest.json']) {
      const res = await fetch(`http://127.0.0.1:${port}${reqPath}`);
      assert.equal(res.status, 200, `dist${reqPath} phải trả HTTP 200`);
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

  const tmpOut = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-pages-cli-'));
  try {
    const out = execFileSync(process.execPath, [at('tools/build-web.mjs'), '--out', tmpOut, '--stamp'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
    const matched = out.match(/, bản ([0-9a-f]{8})\)$/);
    assert.ok(matched, `Đầu ra CLI tools/build-web.mjs --stamp không khớp mẫu lấy số hiệu của pages.yml: ${out}`);
    const html = readFileSync(path.join(tmpOut, 'index.html'), 'utf8');
    assert.ok(html.includes(`data-version="${matched[1]}"`));
  } finally {
    rmSync(tmpOut, { recursive: true, force: true });
  }
});

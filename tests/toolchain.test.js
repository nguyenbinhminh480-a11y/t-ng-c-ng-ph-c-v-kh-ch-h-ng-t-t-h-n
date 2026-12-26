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

test('cấu hình TypeScript giữ toàn bộ cờ nghiêm ngặt cao nhất và không tắt kiểm tra thư viện', () => {
  const base = JSON.parse(readFileSync(at('tsconfig.base.json'), 'utf8'));
  const co = base.compilerOptions;
  const requiredTrue = [
    'allowJs',
    'checkJs',
    'noEmit',
    'strict',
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
});

test('không có đường tắt né kiểu (@ts-ignore, @ts-expect-error, @ts-nocheck, any) trong web/, tools/ và types/', () => {
  const targets = [
    ...walk(at('web/js')).filter(f => f.endsWith('.js')),
    at('web/sw.js'),
    ...walk(at('tools')).filter(f => f.endsWith('.mjs')),
    ...walk(at('types')).filter(f => f.endsWith('.d.ts')),
  ];
  assert.ok(targets.length >= 65);
  const bypasses = [];
  const forbidden = /@ts-ignore\b|@ts-expect-error\b|@ts-nocheck\b|@type\s*\{\s*any\s*\}|:\s*any\b|\bas\s+any\b/;
  for (const abs of targets) {
    const src = readFileSync(abs, 'utf8');
    if (forbidden.test(src)) bypasses.push(path.relative(ROOT, abs));
  }
  assert.deepEqual(bypasses, []);
});

test('bản đóng gói esbuild tất định từng byte, tách gói tải lười, đủ source map tách rời và tương thích đóng dấu CSP/SW', async () => {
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

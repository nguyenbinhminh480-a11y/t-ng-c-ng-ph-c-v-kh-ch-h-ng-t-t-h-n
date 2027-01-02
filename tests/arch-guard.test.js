// Kiểm thử hàng rào cơ học AI-Native: Ratchet LOC Gate, Test Anti-Tampering, Cổng 3/7/9 và kiểm kiểu .d.ts tức thời.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LOC_CAPS,
  checkArchBaselineRegression,
  checkArchGuard,
  checkNamedExports,
  checkScopeContract,
  checkSingleFileLoc,
  checkTestTampering,
  countLines,
} from '../tools/arch-guard.mjs';
import { analyzeImpact, buildArchMap } from '../tools/arch-map.mjs';
import { checkBashCommand } from '../tools/hooks/bash-guard.mjs';
import { checkEditedFile } from '../tools/hooks/file-check.mjs';
import { checkFileEdit } from '../tools/hooks/gates.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const at = f => path.join(ROOT, f);

test('arch-guard.mjs: kho hiện tại đạt 100%, đếm dòng chuẩn và chặn vượt trần tệp mới lẫn tăng +1 dòng trên baseline', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\nb\n'), 2);
  assert.equal(countLines('a\nb'), 2);

  const live = checkArchGuard(ROOT);
  assert.equal(live.ok, true, live.violations.join('\n'));
  assert.ok(live.checkedFiles >= 180, `phải quét đủ toàn kho, hiện chỉ có ${live.checkedFiles}`);

  const baseline = { caps: { ...LOC_CAPS }, files: { 'web/js/service/store.js': 479 } };
  // Tệp mới vượt trần theo từng nhóm
  assert.ok(checkSingleFileLoc('web/js/core/new-mod.js', 'x\n'.repeat(401), baseline).length > 0);
  assert.equal(checkSingleFileLoc('web/js/core/new-mod.js', 'x\n'.repeat(400), baseline).length, 0);
  assert.ok(checkSingleFileLoc('tools/new-tool.mjs', 'x\n'.repeat(401), baseline).length > 0);
  assert.ok(checkSingleFileLoc('tests/new-suite.test.js', 'x\n'.repeat(501), baseline).length > 0);
  assert.ok(checkSingleFileLoc('types/domains/new.d.ts', 'x\n'.repeat(301), baseline).length > 0);

  // Tệp cũ trong baseline: cấm tăng dù chỉ +1 dòng, cho phép giữ nguyên hoặc giảm
  assert.ok(checkSingleFileLoc('web/js/service/store.js', 'x\n'.repeat(480), baseline).length > 0);
  assert.equal(checkSingleFileLoc('web/js/service/store.js', 'x\n'.repeat(479), baseline).length, 0);
  assert.equal(checkSingleFileLoc('web/js/service/store.js', 'x\n'.repeat(410), baseline).length, 0);

  // Tự siết bánh cóc: nếu tệp trong baseline đã rút xuống <= trần hoặc bị xoá, checkArchGuard phải bắt xoá khỏi baseline
  const scratch = path.join(os.homedir(), '.cache', 'minhno1-scratch', `arch-guard-${process.pid}-${Date.now()}`);
  mkdirSync(path.join(scratch, 'tools'), { recursive: true });
  mkdirSync(path.join(scratch, 'web', 'js', 'core'), { recursive: true });
  try {
    writeFileSync(path.join(scratch, 'web', 'js', 'core', 'shrunk.js'), 'export const x = 1;\n');
    writeFileSync(
      path.join(scratch, 'tools', 'arch-baseline.json'),
      JSON.stringify({ caps: LOC_CAPS, files: { 'web/js/core/shrunk.js': 420, 'web/js/core/gone.js': 450 } }),
    );
    const stale = checkArchGuard(scratch);
    assert.equal(stale.ok, false);
    assert.ok(stale.violations.some(v => v.includes('shrunk.js') && v.includes('xoá khỏi tools/arch-baseline.json')));
    assert.ok(stale.violations.some(v => v.includes('gone.js') && v.includes('không còn tồn tại')));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('Cổng 3 (arch-baseline.json) và bash-guard: cấm nới trần, cấm thêm tệp ngoại lệ mới và chặn shell mutators', () => {
  const diskText = readFileSync(at('tools/arch-baseline.json'), 'utf8');
  const prev = JSON.parse(diskText);
  assert.equal(Object.keys(prev.files).length, 0, 'tools/arch-baseline.json phải giữ sạch 0 tệp nợ LOC cũ');

  const widenCap = structuredClone(prev);
  widenCap.caps.web_js = 450;
  assert.ok(checkArchBaselineRegression(JSON.stringify(widenCap), diskText).length > 0);

  const addFile = structuredClone(prev);
  addFile.files['web/js/core/extra.js'] = 410;
  assert.ok(checkArchBaselineRegression(JSON.stringify(addFile), diskText).length > 0);

  // Kiểm thử cơ chế bánh cóc không cho phình/cho phép thu gọn trên baseline giả lập có tệp cũ
  const synthBase = { caps: prev.caps, files: { 'tests/legacy-demo.test.js': 520 } };
  const synthText = JSON.stringify(synthBase);
  const inflate = structuredClone(synthBase);
  inflate.files['tests/legacy-demo.test.js'] += 1;
  assert.ok(checkArchBaselineRegression(JSON.stringify(inflate), synthText).length > 0);

  const tighter = structuredClone(synthBase);
  tighter.files['tests/legacy-demo.test.js'] -= 5;
  assert.deepEqual(checkArchBaselineRegression(JSON.stringify(tighter), synthText), []);

  // Tích hợp qua checkFileEdit + bash-guard
  const editDeny = checkFileEdit({ filePath: 'tools/arch-baseline.json', content: JSON.stringify(addFile), diskContent: diskText });
  assert.equal(editDeny.ok, false);
  assert.ok(editDeny.violations.some(v => v.includes('Cổng 3')));

  assert.equal(checkBashCommand('sed -i "s/479/999/" tools/arch-baseline.json').ok, false);
  assert.equal(checkBashCommand('rm -f tools/arch-guard.mjs').ok, false);
});

test('Cổng 7 (Test Anti-Tampering & SCAR-AUTH-01 mở rộng) và Cổng 9 (Ratchet LOC) hoạt động qua gates.mjs', () => {
  const jsSkip = ['test.sk', 'ip("x", () => {});\n'].join('');
  const jsOnly = ['test.on', 'ly("x", () => {});\n'].join('');
  const jsOptSkip = ['test("x", { sk', 'ip: true }, () => {});\n'].join('');
  const pySkip = ['@unittest.sk', 'ip("reason")\ndef test_x(self): pass\n'].join('');

  for (const sample of [jsSkip, jsOnly, jsOptSkip]) {
    assert.ok(checkTestTampering('tests/sample.test.js', sample).length > 0);
    const res = checkFileEdit({ filePath: 'tests/sample.test.js', content: sample, diskContent: '' });
    assert.equal(res.ok, false);
    assert.ok(res.violations.some(v => v.includes('Cổng 7')));
  }
  assert.ok(checkTestTampering('tests/py/test_x.py', pySkip).length > 0);

  // Không báo oan cho hàm domain fit() hoặc chuỗi/chú thích
  assert.deepEqual(checkTestTampering('tests/codec.test.js', ['const y = fit(x);\n// test.', 'skip()\n'].join('')), []);

  // SCAR-AUTH-01 và cấm giảm assert áp dụng cho toàn bộ nhóm tests/auth-*.test.js và các tệp bảo mật
  const cipherHit = checkFileEdit({
    filePath: 'tests/auth-lock.test.js',
    content: 'assert.equal(ciphertext.includes("x"), false);\n',
    diskContent: 'assert.equal(1, 1);\n',
  });
  assert.equal(cipherHit.ok, false);
  assert.ok(cipherHit.violations.some(v => v.includes('SCAR-AUTH-01')));

  const tlsDrop = checkFileEdit({
    filePath: 'tests/tls.test.js',
    content: 'assert.equal(1, 1);\n',
    diskContent: 'assert.equal(1, 1);\nassert.equal(2, 2);\n',
  });
  assert.equal(tlsDrop.ok, false);
  assert.ok(tlsDrop.violations.some(v => v.includes('Cổng 7')));

  // Cổng 9 trong checkFileEdit chặn ngay thao tác phình quá mốc bánh cóc
  const locHit = checkFileEdit({
    filePath: 'web/js/service/store.js',
    content: 'export const x = 1;\n'.repeat(481),
    diskContent: '',
  });
  assert.equal(locHit.ok, false);
  assert.ok(locHit.violations.some(v => v.includes('Cổng 9')));
});

test('file-check.mjs kích hoạt kiểm kiểu TS 7 ngay khi sửa tệp types/**/*.d.ts', () => {
  const okRes = checkEditedFile(at('types/domains/auth.d.ts'), { rootDir: ROOT });
  assert.equal(okRes.ok, true, okRes.errors.join('\n'));
});

test('Tiêu chuẩn 5 (Named Exports) & Cổng 10 (Spec Scope Guard MINHNO1_SCOPE_FILES)', () => {
  // Cấm export default trên web/js/ và tools/, không báo oan trong chú thích/chuỗi hay tệp tests/
  assert.ok(checkNamedExports('web/js/core/x.js', 'export default function f() {}\n').length > 0);
  assert.ok(checkNamedExports('tools/x.mjs', 'export default 1;\n').length > 0);
  assert.deepEqual(checkNamedExports('web/js/core/x.js', '// export default x\nexport const ok = 1;\n'), []);
  assert.deepEqual(checkNamedExports('tests/x.test.js', 'export default 1;\n'), []);

  const defHit = checkFileEdit({ filePath: 'web/js/core/x.js', content: 'export default 1;\n', diskContent: '' });
  assert.equal(defHit.ok, false);
  assert.ok(defHit.violations.some(v => v.includes('AST Named Export')));

  // Cổng 10: kiểm phạm vi tệp chính xác, tiền tố thư mục và wildcard
  const scope = 'web/js/core/auth.js, tests/auth-*.test.js, docs/adr/';
  assert.deepEqual(checkScopeContract('web/js/core/auth.js', scope), []);
  assert.deepEqual(checkScopeContract('tests/auth-vault.test.js', scope), []);
  assert.deepEqual(checkScopeContract('docs/adr/ADR-001-auth-vault-lock.md', scope), []);
  assert.ok(checkScopeContract('web/js/ui/photo.js', scope).length > 0);

  const scopeDeny = checkFileEdit({
    filePath: 'web/js/ui/photo.js',
    content: 'export const a = 1;\n',
    diskContent: '',
    scopeFiles: scope,
  });
  assert.equal(scopeDeny.ok, false);
  assert.ok(scopeDeny.violations.some(v => v.includes('Cổng 10')));
});

test('Tiêu chuẩn 12: arch-map.mjs phân tích đúng Blast Radius / ánh xạ test 1-1 và CLI xuất --format=json chuẩn', () => {
  const map = buildArchMap(ROOT);
  assert.ok(map.totalFiles >= 200);
  assert.ok(map.adrs.length >= 5);

  const impact = analyzeImpact('web/js/core/auth.js', ROOT);
  assert.equal(impact.ok, true);
  if (!impact.ok) return;
  assert.ok(impact.exports.includes('timingSafeEqual'));
  assert.ok(impact.directDependents.includes('web/js/io/vault.js'));
  assert.ok(impact.directDependents.includes('web/js/io/prefs.js'));
  assert.ok(impact.relatedTests.includes('tests/auth-vault.test.js'));
  assert.ok(impact.relatedAdrs.includes('docs/adr/ADR-001-auth-vault-lock.md'));
  assert.ok(impact.relatedTypes.includes('types/domains/auth.d.ts'));

  // Kiểm CLI --format=json trên arch-guard.mjs, arch-map.mjs và check.mjs
  const guardJson = JSON.parse(execFileSync(process.execPath, [at('tools/arch-guard.mjs'), '--format=json'], { cwd: ROOT, encoding: 'utf8' }));
  assert.equal(guardJson.ok, true);
  assert.deepEqual(guardJson.issues, []);

  const mapJson = JSON.parse(execFileSync(process.execPath, [at('tools/arch-map.mjs'), '--impact', 'web/js/core/auth.js', '--format=json'], { cwd: ROOT, encoding: 'utf8' }));
  assert.equal(mapJson.ok, true);
  assert.ok(Array.isArray(mapJson.relatedTests) && mapJson.relatedTests.includes('tests/auth-vault.test.js'));

  const checkJson = JSON.parse(execFileSync(process.execPath, [at('tools/check.mjs'), 'kernel-audit', '--format=json'], { cwd: ROOT, encoding: 'utf8' }));
  assert.equal(checkJson.ok, true);
  assert.equal(checkJson.steps[0]?.step, 'kernel-audit');

  // Kiểm tools/affected.mjs chọn lọc đúng miền bị ảnh hưởng (không lẫn tệp .py vào jsTests)
  const affJson = JSON.parse(execFileSync(process.execPath, [at('tools/affected.mjs'), '--dry-run', '--format=json'], { cwd: ROOT, encoding: 'utf8' }));
  assert.ok(Array.isArray(affJson.jsTests));
  assert.equal(affJson.jsTests.every((/** @type {string} */ f) => f.endsWith('.test.js')), true);
});

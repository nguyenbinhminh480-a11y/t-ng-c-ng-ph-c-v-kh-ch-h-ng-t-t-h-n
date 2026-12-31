// Kiểm thử đơn vị cho giao thức --agent JSON gọn (tools/agent-report.mjs) và 4 CLI Node (check, affected, typecheck, arch-guard).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { extractIssues, formatAgentReport } from '../tools/agent-report.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('formatAgentReport() xuất 1 dòng JSON khi xanh và tối đa 5 lỗi gốc khi đỏ', () => {
  const okLine = formatAgentReport({ cmd: 'typecheck', ok: true, ms: 412 });
  assert.equal(okLine.includes('\n'), false, 'đầu ra --agent khi xanh phải là đúng 1 dòng');
  assert.deepEqual(JSON.parse(okLine), { status: 'ok', cmd: 'typecheck', ms: 412 });

  const manyIssues = Array.from({ length: 12 }, (_, i) => ({
    file: `web/js/core/f${i}.js`,
    line: i + 1,
    rule_id: 'TS2322',
    what_failed: `Lỗi thứ ${i + 1}`,
    fix_hint: 'Kiểm tra kiểu dữ liệu.',
  }));
  const failLine = formatAgentReport({
    cmd: 'affected',
    ok: false,
    ms: 1500,
    failedSteps: ['tsc', 'js-affected'],
    issues: manyIssues,
  });
  assert.equal(failLine.includes('\n'), false, 'đầu ra --agent khi đỏ phải compact 1 dòng');
  const parsed = JSON.parse(failLine);
  assert.equal(parsed.status, 'fail');
  assert.equal(parsed.total_errors, 12);
  assert.equal(parsed.shown, 5);
  assert.equal(parsed.issues.length, 5);
  assert.deepEqual(parsed.failed_steps, ['tsc', 'js-affected']);
});

test('extractIssues() phân tích đúng định dạng lỗi tsc, oxlint, ruff và node --test kèm fix_hint tiếng Việt', () => {
  const tscOut = [
    "web/js/core/codec.js(142,5): error TS2322: Type 'number | undefined' is not assignable to type 'number'.",
    "tools/check.mjs(18,3): error TS2375: Type '{ a: undefined }' is not assignable with 'exactOptionalPropertyTypes: true'.",
  ].join('\n');
  const tscIssues = extractIssues('tsc', tscOut);
  assert.equal(tscIssues.length, 2);
  assert.equal(tscIssues[0]?.file, 'web/js/core/codec.js');
  assert.equal(tscIssues[0]?.line, 142);
  assert.equal(tscIssues[0]?.rule_id, 'TS2322');
  assert.ok(tscIssues[0]?.fix_hint.includes('noUncheckedIndexedAccess'));
  assert.ok(tscIssues[1]?.fix_hint.includes('exactOptionalPropertyTypes'));

  const ruffOut = 'tools/build.py:44:9: S603 `subprocess` call: check for execution of untrusted input';
  const ruffIssues = extractIssues('ruff', ruffOut);
  assert.equal(ruffIssues.length, 1);
  assert.equal(ruffIssues[0]?.file, 'tools/build.py');
  assert.equal(ruffIssues[0]?.line, 44);
  assert.equal(ruffIssues[0]?.rule_id, 'S603');

  const oxOut = [
    '  x eslint(no-unused-vars): Variable x is declared but never used.',
    '   ,-[tools/affected.mjs:25:7]',
  ].join('\n');
  const oxIssues = extractIssues('oxlint', oxOut);
  assert.equal(oxIssues.length, 1);
  assert.equal(oxIssues[0]?.file, 'tools/affected.mjs');
  assert.equal(oxIssues[0]?.line, 25);
});

test('CLI thật của typecheck, arch-guard và check --agent trả đúng 1 dòng JSON hợp lệ', () => {
  for (const args of [
    ['tools/typecheck.mjs', '--agent'],
    ['tools/arch-guard.mjs', '--agent'],
    ['tools/check.mjs', 'kernel-audit', '--agent'],
  ]) {
    const out = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.equal(out.includes('\n'), false, `${args.join(' ')} phải trả đúng 1 dòng`);
    const data = JSON.parse(out);
    assert.equal(data.status, 'ok');
    assert.equal(typeof data.ms, 'number');
  }
});

// Kiểm thử 0-Token Offloading có cờ { autofix } trong tools/hooks/file-check.mjs:
// PostToolUse / afterFileEdit bật autofix: true, còn git-pre-commit.mjs giữ autofix: false (không làm bẩn working tree).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateAntigravityEvent } from '../tools/hooks/antigravity-adapter.mjs';
import { evaluateCursorEvent } from '../tools/hooks/cursor-adapter.mjs';
import { checkEditedFile } from '../tools/hooks/file-check.mjs';
import { runPreCommit } from '../tools/hooks/git-pre-commit.mjs';
import { evaluatePostEdit } from '../tools/hooks/post-edit.mjs';
import { evaluatePreCompact } from '../tools/hooks/pre-compact.mjs';
import { TASK_SPEC_REL } from '../tools/hooks/task-spec.mjs';

const HAS_RUFF = spawnSync('ruff', ['--version'], { stdio: 'ignore' }).status === 0;

test('checkEditedFile() mặc định autofix:false giữ nguyên tệp trên đĩa, còn autofix:true tự format + fix .py tại chỗ', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-autofix-'));
  try {
    mkdirSync(path.join(tmp, 'tools'), { recursive: true });
    const pyRel = 'tools/sample_fmt.py';
    const pyAbs = path.join(tmp, pyRel);
    const messy = 'import sys\nimport os\n\n\ndef add(a:int,b:int)->int:\n    return a+b\n';
    writeFileSync(pyAbs, messy);

    // 1. autofix: false (và git-pre-commit) tuyệt đối không ghi sửa tệp trên đĩa
    const checkOnly = checkEditedFile(pyRel, { rootDir: tmp, autofix: false });
    assert.equal(readFileSync(pyAbs, 'utf8'), messy, 'autofix:false cấm sửa đĩa');
    assert.equal(Array.isArray(checkOnly.fixed), true);
    assert.equal(checkOnly.fixed.length, 0);

    await runPreCommit({ rootDir: tmp, stagedFiles: [pyRel], skipSyncCheck: true });
    assert.equal(readFileSync(pyAbs, 'utf8'), messy, 'runPreCommit cấm làm bẩn working tree bằng autofix');

    // 2. Trên môi trường có ruff (cục bộ / CI static), autofix:true phải tự định dạng lại tệp .py
    const fixed = checkEditedFile(pyRel, { rootDir: tmp, autofix: true });
    if (HAS_RUFF) {
      assert.equal(fixed.ok, true, fixed.errors.join('\n'));
      const after = readFileSync(pyAbs, 'utf8');
      assert.notEqual(after, messy, 'autofix:true phải tự định dạng lại tệp .py');
      assert.ok(after.includes('def add(a: int, b: int) -> int:'));
      assert.ok(fixed.fixed.length > 0, 'fixed[] phải ghi nhận công cụ đã tự sửa');

      // 3. Cả 3 adapter PostToolUse / afterFileEdit đều kích hoạt autofix:true
      writeFileSync(pyAbs, messy);
      evaluatePostEdit({ tool_input: { file_path: pyAbs } }, { rootDir: tmp });
      assert.ok(readFileSync(pyAbs, 'utf8').includes('def add(a: int, b: int) -> int:'), 'post-edit phải bật autofix');

      writeFileSync(pyAbs, messy);
      evaluateAntigravityEvent('PostToolUse', { tool_input: { TargetFile: pyAbs } }, { rootDir: tmp });
      assert.ok(readFileSync(pyAbs, 'utf8').includes('def add(a: int, b: int) -> int:'), 'antigravity PostToolUse phải bật autofix');

      writeFileSync(pyAbs, messy);
      evaluateCursorEvent('afterFileEdit', { file_path: pyAbs }, { rootDir: tmp });
      assert.ok(readFileSync(pyAbs, 'utf8').includes('def add(a: int, b: int) -> int:'), 'cursor afterFileEdit phải bật autofix');
    } else {
      assert.equal(Array.isArray(fixed.fixed), true, 'job thuần Node không cài ruff vẫn trả cấu trúc hợp lệ');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('pre-compact.mjs hỗ trợ SessionStart(compact) và tự tái bơm tóm tắt .cache/agent/task-spec.json', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-compact-'));
  try {
    mkdirSync(path.join(tmp, '.cache', 'agent'), { recursive: true });
    writeFileSync(
      path.join(tmp, TASK_SPEC_REL),
      JSON.stringify({
        task_id: 'fix-store-race',
        scope_files: ['web/js/service/store.js', 'tests/asks.test.js'],
        accept_cmd: 'node tools/affected.mjs --agent',
        lock_existing_tests: true,
      }),
    );
    const out = evaluatePreCompact({ rootDir: tmp, eventName: 'SessionStart' });
    assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.ok(out.hookSpecificOutput.additionalContext.includes('fix-store-race'));
    assert.ok(out.hookSpecificOutput.additionalContext.includes('web/js/service/store.js'));
    assert.ok(out.hookSpecificOutput.additionalContext.includes('node tools/affected.mjs --agent'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

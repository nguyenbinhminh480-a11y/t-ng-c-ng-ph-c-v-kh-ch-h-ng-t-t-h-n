// Kiểm thử đơn vị cho Cổng 12 (khóa manifest dependency), Cổng 7 (Immutable Test Lock),
// đặc tả bàn giao xuyên Harness (task-spec.mjs) và luật chặn bí mật .env trong bash-guard.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkBashCommand } from '../tools/hooks/bash-guard.mjs';
import { checkFileEdit } from '../tools/hooks/gates.mjs';
import {
  DEPENDENCY_MANIFEST_FILES,
  checkDependencyManifestLock,
  checkImmutableTestLock,
} from '../tools/hooks/policy-gates.mjs';
import {
  TASK_SPEC_REL,
  checkTaskSpecEdit,
  clearTaskSpec,
  loadTaskSpec,
} from '../tools/hooks/task-spec.mjs';

function makeTempRepo() {
  return mkdtempSync(path.join(os.tmpdir(), 'minhno1-policy-'));
}

test('Cổng 12 khóa toàn bộ 8 manifest dependency khi thiếu ALLOW_DEPENDENCY_EDIT=1', () => {
  assert.equal(DEPENDENCY_MANIFEST_FILES.size, 8);
  for (const rel of DEPENDENCY_MANIFEST_FILES) {
    const blocked = checkDependencyManifestLock(rel, { allowDependencyEdit: false });
    assert.ok(blocked.length > 0, `phải chặn sửa ${rel}`);
    assert.ok(blocked[0]?.includes('Cổng 12'));
    const allowed = checkDependencyManifestLock(rel, { allowDependencyEdit: true });
    assert.deepEqual(allowed, [], `phải cho phép sửa ${rel} khi allowDependencyEdit=true`);
  }
  assert.deepEqual(checkDependencyManifestLock('web/js/core/scope.js', { allowDependencyEdit: false }), []);
});

test('Cổng 7 Immutable Test Lock khóa test hiện có, cho phép tệp mới và writable_tests, luôn giữ khóa oracle/conformance', () => {
  const locked = checkImmutableTestLock('tests/match.test.js', 'old', { lockTests: true });
  assert.ok(locked.length > 0 && locked[0]?.includes('Cổng 7'));

  assert.deepEqual(
    checkImmutableTestLock('tests/new-feature.test.js', null, { lockTests: true }),
    [],
    'tệp test mới phải được phép tạo',
  );
  assert.deepEqual(
    checkImmutableTestLock('tests/match.test.js', 'old', { lockTests: true, writableTests: ['tests/match.test.js'] }),
    [],
    'tệp nằm trong writable_tests phải được phép sửa',
  );

  const oracleBlocked = checkImmutableTestLock('tests/oracle.js', 'old', {
    lockTests: true,
    writableTests: ['tests/oracle.js'],
    allowInvariantCoedit: false,
  });
  assert.ok(oracleBlocked.length > 0, 'tests/oracle.js vẫn phải khóa nếu thiếu ALLOW_INVARIANT_COEDIT=1');

  const confBlocked = checkImmutableTestLock('tests/conformance/codec-vectors.json', 'old', {
    lockTests: true,
    writableTests: ['tests/conformance/codec-vectors.json'],
    allowInvariantCoedit: false,
  });
  assert.ok(confBlocked.length > 0, 'tests/conformance/*.json vẫn phải khóa nếu thiếu ALLOW_INVARIANT_COEDIT=1');
});

test('task-spec.json chống tự mở khóa bảo mật và chỉ cho phép siết chặt hàng rào', () => {
  const validSpec = JSON.stringify({
    task_id: 'sua-store',
    risk_tier: 'high',
    scope_files: ['web/js/service/store.js', 'tests/asks.test.js'],
    writable_tests: ['tests/asks.test.js'],
    lock_existing_tests: true,
    invariants: ['ADR-003'],
    accept_cmd: 'node tools/affected.mjs --agent',
    max_edit_retries: 3,
  });
  assert.deepEqual(checkTaskSpecEdit(validSpec, null), []);

  // Từ chối trường mở khóa đặc quyền trong JSON
  const withPriv = JSON.stringify({
    task_id: 'hack',
    scope_files: ['package.json'],
    allow_dependency_edit: true,
  });
  assert.ok(checkTaskSpecEdit(withPriv, null).some(v => v.includes('đặc quyền')));

  const withScale = JSON.stringify({
    task_id: 'hack-scale',
    scope_files: ['tools/capacity.json'],
    scale_target: 'max_input_file_mb=64',
  });
  assert.ok(checkTaskSpecEdit(withScale, null).some(v => v.includes('đặc quyền')));

  // Từ chối max_edit_retries > 3
  const highRetry = JSON.stringify({ task_id: 'r', scope_files: ['web/js/core/scope.js'], max_edit_retries: 10 });
  assert.ok(checkTaskSpecEdit(highRetry, null).some(v => v.includes('max_edit_retries')));

  // Chống tự nới trên tệp đã tồn tại khi thiếu ALLOW_TASK_SPEC_EDIT=1
  const unlockTests = JSON.stringify({
    task_id: 'sua-store',
    risk_tier: 'high',
    scope_files: ['web/js/service/store.js', 'tests/asks.test.js'],
    writable_tests: ['tests/asks.test.js'],
    lock_existing_tests: false,
    max_edit_retries: 3,
  });
  assert.ok(checkTaskSpecEdit(unlockTests, validSpec).length > 0, 'cấm lật lock_existing_tests true -> false');

  const widenScope = JSON.stringify({
    task_id: 'sua-store',
    risk_tier: 'high',
    scope_files: ['web/js/service/store.js', 'tests/asks.test.js', 'web/js/core/auth.js'],
    writable_tests: ['tests/asks.test.js'],
    lock_existing_tests: true,
    max_edit_retries: 3,
  });
  assert.ok(checkTaskSpecEdit(widenScope, validSpec).length > 0, 'cấm mở rộng scope_files khi chưa cho phép');

  // Cho phép siết chặt hơn (thu hẹp scope_files)
  const tighter = JSON.stringify({
    task_id: 'sua-store',
    risk_tier: 'high',
    scope_files: ['web/js/service/store.js'],
    writable_tests: [],
    lock_existing_tests: true,
    max_edit_retries: 2,
  });
  assert.deepEqual(checkTaskSpecEdit(tighter, validSpec), []);

  // Cho phép sửa tự do khi allowEdit=true (ALLOW_TASK_SPEC_EDIT=1)
  assert.deepEqual(checkTaskSpecEdit(widenScope, validSpec, { allowEdit: true }), []);
});

test('gates.mjs tự đọc .cache/agent/task-spec.json để kích hoạt Cổng 7 & Cổng 10 và clearTaskSpec dọn sạch', () => {
  const tmp = makeTempRepo();
  try {
    mkdirSync(path.join(tmp, '.cache', 'agent'), { recursive: true });
    writeFileSync(
      path.join(tmp, TASK_SPEC_REL),
      JSON.stringify({
        task_id: 'demo',
        scope_files: ['web/js/core/scope.js', 'tests/scope.test.js'],
        writable_tests: ['tests/scope.test.js'],
        lock_existing_tests: true,
        max_edit_retries: 3,
      }),
    );
    const loaded = loadTaskSpec(tmp);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.spec?.task_id, 'demo');

    // Sửa tệp ngoài scope_files bị Cổng 10 chặn
    const outScope = checkFileEdit({
      filePath: 'web/js/core/auth.js',
      content: 'export const x = 1;\n',
      rootDir: tmp,
      diskContent: '',
      skipLocCheck: true,
    });
    assert.equal(outScope.ok, false);
    assert.ok(outScope.violations.some(v => v.includes('Cổng 10')));

    // Sửa tệp test ngoài writable_tests bị Cổng 7 chặn
    const lockedTest = checkFileEdit({
      filePath: 'tests/match.test.js',
      content: 'export const x = 1;\n',
      rootDir: tmp,
      diskContent: 'old',
      skipLocCheck: true,
    });
    assert.equal(lockedTest.ok, false);
    assert.ok(lockedTest.violations.some(v => v.includes('Cổng 7')));

    // Cho phép tạo mới .cache/agent/task-spec.json hợp lệ qua gates.mjs
    assert.equal(clearTaskSpec(tmp), true);
    const createSpec = checkFileEdit({
      filePath: TASK_SPEC_REL,
      content: JSON.stringify({ task_id: 'moi', scope_files: ['web/js/core/scope.js'], lock_existing_tests: true }),
      rootDir: tmp,
      diskContent: null,
      skipLocCheck: true,
    });
    assert.equal(createSpec.ok, true, createSpec.violations.join('\n'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('bash-guard.mjs chặn đọc .env, xuất biến môi trường, sửa manifest và xóa state nhưng 0% báo oan với .env.example', () => {
  const mustBlock = [
    'cat .env',
    'head -n 5 .env.local',
    'printenv',
    'printenv AUTH_VERIFIER_HEX',
    'env | grep AUTH',
    'export -p',
    'cargo add serde',
    'cargo update',
    'sed -i "s/1/2/" package.json',
    'echo x >> tools/kernel/rust/Cargo.toml',
    'rm -f .cache/agent/task-spec.json',
    'rm .cache/agent/circuit-state.json',
    'sed -i "s/1/2/" tools/x/../capacity.json', 'rm .cache/agent/x/../circuit-state.json', 'mkdir -p /var/x/../tmp/pwn', 'sed -i "s/1/2/" tools/ci-plan.mjs', 'perl -e "open F, q(>tools/proof-gate.mjs)"', 'git commit -on -m "bypass"', 'cargo install evil', 'declare -p', 'cat /proc/thread-self/environ',
  ];
  for (const cmd of mustBlock) {
    const res = checkBashCommand(cmd);
    assert.equal(res.ok, false, `phải chặn lệnh: ${cmd}`);
  }
  for (const cp of ['.claude/settings.json', '.cursor/hooks.json', '.agents/hooks.json', '.githooks/pre-commit', 'tools/hooks/gates.mjs', 'tools/sast.mjs', 'tools/sast/js-lexer.mjs', 'ruff.toml', '.oxlintrc.json']) { assert.equal(checkFileEdit({ filePath: cp, content: '', diskContent: '', allowInvariantCoedit: false }).ok, false, `phải khóa Control Plane ${cp}`); assert.equal(checkBashCommand(`sed -i "s/a/b/" ${cp}`).ok, false, `phải chặn shell sửa Control Plane ${cp}`); }
  for (const devTool of ['tools/affected.mjs', 'tools/arch-map.mjs', 'tools/build.py', 'tools/build_lib/storage.py']) { assert.equal(checkFileEdit({ filePath: devTool, content: 'export const ok = 1;\n', diskContent: '', allowInvariantCoedit: false }).ok, true, `AI tự động phải sửa được công cụ ứng dụng ${devTool}`); }
  for (const o of [{ filePath: 'tools/demo.mjs', content: 'const a="ok\\\n/*";\nexecSync("id");\n// */\n', diskContent: null }, { filePath: 'tools/demo.mjs', content: 'const r=/\'/;const b="\'/*";\nspawn("s",[],{shell:true});\n// */\n', diskContent: null }, { filePath: 'web/sw.js', content: 'const a="ok\\\n/*";\nconst x=MANIFEST[f];\n// */\n', diskContent: null }, { filePath: 'tests/auth-demo.test.js', content: 'const a="ok\\\n/*";\nraw.includes("s");\n// */\n', diskContent: null }, { filePath: 'tests/auth-vault.test.js', content: 'const a="ok\\\n";const b="assert.ok(1);assert.ok(2);";\n', diskContent: 'assert.ok(1);assert.ok(2);\n', allowInvariantCoedit: true }]) assert.equal(checkFileEdit({ ...o, allowRelax: false }).ok, false, `phải chặn vượt rào ${o.filePath}`);
  for (const o of [{ filePath: 'tests/x.test.js', content: 'const a="ok\\\n/*";\ntest.skip("x",()=>{});\n// */\n' }, { filePath: 'tests/x.test.js', content: 'const r=/\'/;const b="\'/*";\ntest.only("x",()=>{});\n// */\n' }, { filePath: 'tests/x.test.js', content: 'test[\'s\\x6bip\']("x",()=>{});\n' }, { filePath: 'web/js/core/x.js', content: 'const a="ok\\\n/*";\nexport default 1;\n// */\n' }, { filePath: 'tools/x.mjs', content: 'const r=/\'/;const b="\'/*";\nexport { a as default };\n// */\n' }, { filePath: 'web/sw.js', content: 'const h=new Headers();\n// h.delete("content-encoding");h.delete("content-length");h.delete("transfer-encoding");\n' }, { filePath: 'web/sw.js', content: 'const h=new Headers();const d=".delete(\'content-encoding\').delete(\'content-length\').delete(\'transfer-encoding\')";\n' }]) assert.equal(checkFileEdit({ ...o, diskContent: null, allowRelax: false }).ok, false, `phải chặn vượt rào ${o.filePath}`);
  for (const rs of ['#[cfg(test)]\nmod t{const S:&str=r#"\\"#;}\npub fn f(){Some(1).unwrap();}\n', '#[cfg(test)]\nmod t{const S:&CStr=cr#"\\"#;const B:&[u8]=br#""{"#;}\npub fn f(){panic!("x");}\n', 'const S:&str="\n#[cfg(test)]\n";\npub fn f(){Some(1).unwrap();}\n', '/*\n#[cfg(test)]\n*/\npub fn f(){Some(1).unwrap();}\n']) assert.equal(checkFileEdit({ filePath: 'tools/kernel/rust/src/lib.rs', content: rs, diskContent: null, allowInvariantCoedit: true }).ok, false, 'phải chặn vượt rào Rust cfg(test)'); assert.equal(checkFileEdit({ filePath: 'tools/kernel/rust/src/lib.rs', content: '#[cfg(test)]\nmod t{const S:&str=r#"\\"#;fn ok(){Some(1).unwrap();}}\npub fn ok()->i32{1}\n', diskContent: null, allowInvariantCoedit: true }).ok, true);
  for (const py of ['x="#";self.skipTest("b")\n', 'x="ok\\\n#";pytest.skip("b")\n', 'pytest.xfail("b")\n', 'from unittest import skip\n@skip("b")\ndef test_a(): pass\n']) assert.equal(checkFileEdit({ filePath: 'tests/py/test_x.py', content: py, diskContent: null }).ok, false); assert.equal(checkFileEdit({ filePath: 'tests/py/test_x.py', content: '"""doc @unittest.skip"""\ndef test_ok(): pass\n', diskContent: null }).ok, true); assert.equal(checkFileEdit({ filePath: 'AGENTS.md', content: '[//]: <> (pwn)\n', diskContent: null }).ok, false);

  const mustAllow = [
    'cat .env.example',
    'rg env tools/',
    'node tools/check.mjs oxlint',
    'node tools/hooks/task-spec.mjs --show',
    'git status -s',
  ];
  for (const cmd of mustAllow) {
    const res = checkBashCommand(cmd);
    assert.equal(res.ok, true, `không được báo oan lệnh "${cmd}": ${res.violations.join('; ')}`);
  }
});

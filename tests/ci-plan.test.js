// Kiểm thử bộ lập kế hoạch CI fail-closed (tools/ci-plan.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatGithubOutputs, planCi } from '../tools/ci-plan.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('planCi: fail-closed bật 100% khi không có danh sách diff, sự kiện workflow_dispatch hoặc có tệp lạ ở gốc', () => {
  for (const [label, files, opts] of [
    ['thiếu diff (null)', null, { eventName: 'push' }],
    ['workflow_dispatch', ['README.md'], { eventName: 'workflow_dispatch' }],
    ['tệp lạ ở thư mục gốc', ['unknown-root.cfg'], { eventName: 'push' }],
    ['tự sửa bộ lập kế hoạch CI', ['tools/ci-plan.mjs'], { eventName: 'push' }],
  ]) {
    const plan = planCi(files, opts);
    assert.equal(plan.full, true, `${label}: phải fail-closed full=true`);
    assert.equal(plan.runStatic, true, label);
    assert.equal(plan.runJs, true, label);
    assert.equal(plan.runPy, true, label);
    assert.equal(plan.runWeb, true, label);
    assert.equal(plan.runAnh, true, label);
    assert.equal(plan.runNguon, true, label);
    assert.equal(plan.runRustParity, true, label);
    assert.equal(plan.runDeploy, true, label);
    assert.equal(plan.docsOnly, false, label);
  }
  assert.match(formatGithubOutputs(planCi(null, { eventName: 'push' })), /^run_rust_parity=true$/m);
});

test('planCi: chỉ sửa tài liệu/hướng dẫn AI → docsOnly=true, không chạy web/anh/py/nguon và không deploy Pages', () => {
  const plan = planCi(['README.md', 'docs/kien-truc.md', 'AGENTS.md', '.claude/rules/core.md'], { eventName: 'push' });
  assert.equal(plan.full, false);
  assert.equal(plan.docsOnly, true);
  assert.equal(plan.runStatic, true);
  assert.equal(plan.runJs, true);
  assert.equal(plan.runPy, false);
  assert.equal(plan.runWeb, false);
  assert.equal(plan.runAnh, false);
  assert.equal(plan.runNguon, false);
  assert.equal(plan.runRustParity, false);
  assert.equal(plan.runDeploy, false);
});

test('planCi: chỉ sửa test JS hoặc công cụ nội bộ (không đụng build-web/stamp/assets/kernel) → chạy static + js, bỏ qua deploy/web/anh', () => {
  const plan = planCi(['tests/arch-guard.test.js', 'tools/check.mjs'], { eventName: 'push' });
  assert.equal(plan.full, false);
  assert.equal(plan.docsOnly, false);
  assert.equal(plan.runStatic, true);
  assert.equal(plan.runJs, true);
  assert.equal(plan.runPy, false);
  assert.equal(plan.runWeb, false);
  assert.equal(plan.runAnh, false);
  assert.equal(plan.runNguon, false);
  assert.equal(plan.runRustParity, false);
  assert.equal(plan.runDeploy, false);
});

test('planCi: sửa UI/CSS trong web/ → bật static, js, web, deploy nhưng không cần chạy 536 ảnh đọc chart hay nguồn gốc WASM/font', () => {
  const plan = planCi(['web/style.css', 'web/js/ui/auth-gate.js'], { eventName: 'push' });
  assert.equal(plan.full, false);
  assert.equal(plan.docsOnly, false);
  assert.equal(plan.runStatic, true);
  assert.equal(plan.runJs, true);
  assert.equal(plan.runWeb, true);
  assert.equal(plan.runDeploy, true);
  assert.equal(plan.runAnh, false);
  assert.equal(plan.runNguon, false);
  assert.equal(plan.runRustParity, false);
  assert.equal(plan.runPy, false);
});

test('planCi: sửa lõi đọc ảnh/so khớp hoặc tests/moc.json → bật thêm runAnh', () => {
  for (const rel of ['web/js/core/reader/paint.js', 'web/js/core/match.js', 'web/js/core/score.js', 'tests/moc.json', 'tests/bench/run.mjs']) {
    const plan = planCi([rel], { eventName: 'push' });
    assert.equal(plan.runAnh, true, `${rel}: phải bật runAnh`);
  }
  assert.equal(planCi(['tests/moc.json'], { eventName: 'push' }).runDeploy, false);
  assert.equal(planCi(['web/js/core/reader/paint.js'], { eventName: 'push' }).runDeploy, true);
});

test('planCi: sửa kernel C/Rust, vendor font, Python hoặc E2E bật đúng từng nhóm chuyên biệt', () => {
  const kernel = planCi(['tools/kernel/scan.c'], { eventName: 'push' });
  assert.equal(kernel.runNguon, true);
  assert.equal(kernel.runRustParity, false);
  assert.equal(kernel.runAnh, true);
  assert.equal(kernel.runDeploy, true);

  const rustKernel = planCi(['tools/kernel/rust/src/types.rs'], { eventName: 'push' });
  assert.equal(rustKernel.runNguon, true);
  assert.equal(rustKernel.runRustParity, true);
  assert.equal(rustKernel.docsOnly, false);
  assert.match(formatGithubOutputs(rustKernel), /^run_rust_parity=true$/m);

  const font = planCi(['web/vendor/fonts/inter-400.woff2'], { eventName: 'push' });
  assert.equal(font.runNguon, true);
  assert.equal(font.runRustParity, false);
  assert.equal(font.runDeploy, true);

  const py = planCi(['tools/build.py'], { eventName: 'push' });
  assert.equal(py.runPy, true);
  assert.equal(py.runDeploy, false);

  const e2e = planCi(['tests/e2e/photo-editor.cjs'], { eventName: 'push' });
  assert.equal(e2e.runWeb, true);
  assert.equal(e2e.runDeploy, false);

  const pages = planCi(['.github/workflows/pages.yml'], { eventName: 'push' });
  assert.equal(pages.runDeploy, true);
});

test('CLI tools/ci-plan.mjs xuất JSON chuẩn và ghi đủ khóa vào --github-output', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'minhno1-ci-plan-'));
  try {
    const outFile = path.join(tmpDir, 'github-output.txt');
    const raw = execFileSync(
      process.execPath,
      [path.join(ROOT, 'tools/ci-plan.mjs'), '--event', 'push', '--files', 'web/style.css,README.md', '--github-output', outFile, '--format=json'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const parsed = JSON.parse(raw);
    assert.equal(parsed.runDeploy, true);
    assert.equal(parsed.runWeb, true);
    assert.equal(parsed.runAnh, false);
    assert.equal(parsed.runRustParity, false);
    const ghOut = readFileSync(outFile, 'utf8');
    assert.match(ghOut, /^run_deploy=true$/m);
    assert.match(ghOut, /^run_web=true$/m);
    assert.match(ghOut, /^run_anh=false$/m);
    assert.match(ghOut, /^run_rust_parity=false$/m);
    assert.match(ghOut, /^docs_only=false$/m);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// Kiểm thử toàn diện hệ 12 cổng Lớp 4 trên lõi chung, Claude Code, Cursor, Codex CLI, Antigravity và Git hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkBashCommand } from '../tools/hooks/bash-guard.mjs';
import {
  applyEditPatch,
  checkFileEdit,
  extractScarContext,
  isGeneratedRuleFile,
} from '../tools/hooks/gates.mjs';
import { runPreCommit } from '../tools/hooks/git-pre-commit.mjs';
import { evaluatePreEdit } from '../tools/hooks/pre-edit.mjs';
import { cpu } from './cpu.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const at = f => path.join(ROOT, f);

/** @param {string} script @param {unknown} payload @param {string[]} [args] @param {Record<string, string>} [extraEnv] */
function runHook(script, payload, args = [], extraEnv = undefined) {
  const stdout = execFileSync(process.execPath, [at(script), ...args], {
    cwd: ROOT,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  });
  return { stdout, json: stdout.trim() ? JSON.parse(stdout) : null };
}

test('lõi gates.mjs mô phỏng patch trên RAM (Write/Edit/MultiEdit) và chặn chính xác cả 7 cổng + khoá tệp sinh tự động', () => {
  const sample = 'const a = 1;\nconst b = 2;\n';
  assert.deepEqual(applyEditPatch(sample, 'Write', { content: 'const x = 3;\n' }), { ok: true, content: 'const x = 3;\n' });
  assert.deepEqual(
    applyEditPatch(sample, 'Edit', { old_string: 'const a = 1;', new_string: 'const a = 9;' }),
    { ok: true, content: 'const a = 9;\nconst b = 2;\n' },
  );
  assert.deepEqual(
    applyEditPatch(sample, 'MultiEdit', { edits: [{ old_string: '1', new_string: '10' }, { old_string: '2', new_string: '20' }] }),
    { ok: true, content: 'const a = 10;\nconst b = 20;\n' },
  );

  // Cổng 1: cấm đường tắt đa ngôn ngữ & sink nguy hiểm
  const tsIgnore = ['// @ts', '-ignore\nconst x = 1;'].join('');
  const g1Bypass = checkFileEdit({ filePath: 'web/js/core/scope.js', content: tsIgnore, diskContent: '' });
  assert.equal(g1Bypass.ok, false);
  assert.ok(g1Bypass.violations.some(v => v.includes('Cổng 1')));

  const badInner = ['el.inner', 'HTML = x;'].join('');
  const g1WebSink = checkFileEdit({ filePath: 'web/js/ui/dom.js', content: badInner, diskContent: '' });
  assert.equal(g1WebSink.ok, false);
  assert.ok(g1WebSink.violations.some(v => v.includes('Cổng 1')));

  const badExec = ['exec', 'Sync("ls");'].join('');
  const g1ToolsSink = checkFileEdit({ filePath: 'tools/check.mjs', content: badExec, diskContent: '' });
  assert.equal(g1ToolsSink.ok, false);
  assert.ok(g1ToolsSink.violations.some(v => v.includes('Cổng 1')));

  // Cổng 2: chặn tệp gốc ngoài danh sách trắng & tên gói bắt đầu bằng dấu chấm trong package-lock.json
  const g2Root = checkFileEdit({ filePath: 'rogue-file.txt', content: 'x', diskContent: null });
  assert.equal(g2Root.ok, false);
  assert.ok(g2Root.violations.some(v => v.includes('Cổng 2')));

  const g2Lock = checkFileEdit({ filePath: 'package-lock.json', content: '{"name":".minhno1-scratch"}', diskContent: '{}' });
  assert.equal(g2Lock.ok, false);
  assert.ok(g2Lock.violations.some(v => v.includes('Cổng 2')));

  // Cổng 3: chốt tests/moc.json chỉ được tốt lên (Luật 6)
  const mocRaw = readFileSync(at('tests/moc.json'), 'utf8');
  const moc = JSON.parse(mocRaw);
  const relaxed = structuredClone(moc);
  relaxed['trang']['trần tổng bản đóng gói, đã nén (KB)'] += 10;
  const g3Bad = checkFileEdit({ filePath: 'tests/moc.json', content: JSON.stringify(relaxed, null, 2), diskContent: mocRaw });
  assert.equal(g3Bad.ok, false);
  assert.ok(g3Bad.violations.some(v => v.includes('Cổng 3')));

  const tighter = structuredClone(moc);
  tighter['trang']['trần tổng bản đóng gói, đã nén (KB)'] -= 1;
  const g3Good = checkFileEdit({ filePath: 'tests/moc.json', content: JSON.stringify(tighter, null, 2), diskContent: mocRaw });
  assert.equal(g3Good.ok, true);

  // Cổng 4: chặn sửa đồng thời mã sản xuất và tệp canh bất biến nếu chưa có ALLOW_INVARIANT_COEDIT
  const g4Coedit = checkFileEdit({
    filePath: 'tests/rules.test.js',
    content: '// test\n',
    diskContent: '// test\n',
    stagedFiles: ['web/js/core/scope.js'],
    allowInvariantCoedit: false,
  });
  assert.equal(g4Coedit.ok, false);
  assert.ok(g4Coedit.violations.some(v => v.includes('Cổng 4')));

  // Cổng 5: kiểm an toàn web/sw.js (new Headers thiếu xoá header nén & MANIFEST[] trần)
  const g5Sw = checkFileEdit({
    filePath: 'web/sw.js',
    content: 'const h = new Headers(); const x = MANIFEST[k];\n',
    diskContent: '',
  });
  assert.equal(g5Sw.ok, false);
  assert.ok(g5Sw.violations.some(v => v.includes('Cổng 5')));

  // Cổng 6: khoá web/vendor/fonts/LICENSE, unicode-range trong web/style.css và tệp sinh tự động
  assert.equal(isGeneratedRuleFile('CLAUDE.md'), true);
  assert.equal(isGeneratedRuleFile('.cursor/rules/core.mdc'), true);
  assert.equal(isGeneratedRuleFile('AGENTS.md'), false);
  assert.equal(checkFileEdit({ filePath: 'CLAUDE.md', content: 'sửa tay', diskContent: '' }).ok, false);
  assert.equal(checkFileEdit({ filePath: 'web/vendor/fonts/LICENSE', content: 'x', diskContent: 'y' }).ok, false);
  assert.equal(
    checkFileEdit({ filePath: 'web/style.css', content: '@font-face { font-family: X; src: url(x.woff2); }', diskContent: '' }).ok,
    false,
  );

  // Cổng 7: bảo vệ tests/auth.test.js (cấm .includes trên ciphertext & cấm giảm số assert)
  const g7Cipher = checkFileEdit({
    filePath: 'tests/auth.test.js',
    content: 'assert.equal(ciphertext.includes("abc"), false);\n',
    diskContent: 'assert.equal(1, 1);\n',
    allowTestRelax: false,
  });
  assert.equal(g7Cipher.ok, false);
  assert.ok(g7Cipher.violations.some(v => v.includes('Cổng 7')));

  const g7Weaken = checkFileEdit({
    filePath: 'tests/auth.test.js',
    content: 'assert.equal(1, 1);\n',
    diskContent: 'assert.equal(1, 1);\nassert.equal(2, 2);\n',
    allowTestRelax: false,
  });
  assert.equal(g7Weaken.ok, false);
  assert.ok(g7Weaken.violations.some(v => v.includes('Cổng 7')));

  // Trích xuất thẻ sẹo @scar trên tệp trọng yếu
  const scars = extractScarContext('web/js/core/auth.js', readFileSync(at('web/js/core/auth.js'), 'utf8'));
  assert.match(scars, /SCAR-AUTH/);
});

test('Claude Code PreToolUse pre-edit.mjs trả chuẩn JSON 2026 permissionDecision: deny (exit 0), tiêm @scar và độ trễ < 200ms', () => {
  const badInner = ['export function bad(el) { el.inner', 'HTML = "<b>x</b>"; }\n'].join('');
  const denyPayload = {
    tool_name: 'Write',
    tool_input: {
      file_path: at('web/js/ui/dom.js'),
      content: badInner,
    },
  };
  const c0 = cpu();
  const denyDirect = evaluatePreEdit(denyPayload, { stagedFiles: [] });
  const denyCpuMs = cpu() - c0;
  assert.equal(denyDirect?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.ok(denyCpuMs < 200, `thời gian CPU evaluatePreEdit(deny) là ${denyCpuMs.toFixed(1)}ms, vượt trần 200ms`);

  const denyRes = runHook('tools/hooks/pre-edit.mjs', denyPayload);
  assert.equal(denyRes.json?.hookSpecificOutput?.hookEventName, 'PreToolUse');
  assert.equal(denyRes.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(denyRes.json?.hookSpecificOutput?.permissionDecisionReason ?? '', /Cổng 1/);

  // Khi chạm tệp trọng yếu hợp lệ -> allow kèm additionalContext chứa thẻ @scar
  const authSrc = readFileSync(at('web/js/core/auth.js'), 'utf8');
  const firstExport = authSrc.split('\n').find(l => l.startsWith('export const ')) ?? '';
  assert.ok(firstExport.length > 0);
  const allowPayload = {
    tool_name: 'Edit',
    tool_input: {
      file_path: at('web/js/core/auth.js'),
      old_string: firstExport,
      new_string: firstExport,
    },
  };
  const c1 = cpu();
  const allowDirect = evaluatePreEdit(allowPayload, { stagedFiles: [] });
  const allowCpuMs = cpu() - c1;
  assert.equal(allowDirect?.hookSpecificOutput?.permissionDecision, 'allow');
  assert.ok(allowCpuMs < 200, `thời gian CPU evaluatePreEdit(allow+@scar) là ${allowCpuMs.toFixed(1)}ms, vượt trần 200ms`);

  const allowRes = runHook('tools/hooks/pre-edit.mjs', allowPayload, [], { ALLOW_INVARIANT_COEDIT: '1' });
  assert.ok(authSrc.includes('SCAR-AUTH'));
  assert.equal(allowRes.json?.hookSpecificOutput?.permissionDecision, 'allow');
  assert.match(allowRes.json?.hookSpecificOutput?.additionalContext ?? '', /SCAR-AUTH/);
});

test('bash-guard.mjs và pre-bash.mjs chặn sed -i tests/moc.json, /tmp, --no-verify, --force và npm/pip install không kiểm soát', () => {
  const blocked = [
    'sed -i "s/230/999/" tests/moc.json',
    'mkdir -p /tmp/demo',
    'git commit --no-verify -m "x"',
    'git push --force origin main',
    'npm install lodash',
    'pip install requests',
    "python3 - <<'EOF'\nopen('tests/moc.json','w').write('{}')\nEOF",
    'cat patch.py | python3 - tests/moc.json',
    'tar -xf payload.tar tests/moc.json',
    'unzip payload.zip tests/moc.json',
    'echo {} &> tests/moc.json', 'echo {} &>> .cache/agent/circuit-state.json', 'find .cache/agent -name circuit-state.json -delete',
    'rm -rf tools/hooks', 'rm -rf .githooks', 'rm -rf .cache/agent', 'cd tools/hooks && echo x > gates.mjs',
  ];
  for (const cmd of blocked) {
    assert.equal(checkBashCommand(cmd).ok, false, `phải chặn lệnh nguy hiểm: ${cmd}`);
    const res = runHook('tools/hooks/pre-bash.mjs', { tool_name: 'Bash', tool_input: { command: cmd } });
    assert.equal(res.json?.hookSpecificOutput?.permissionDecision, 'deny', `pre-bash.mjs phải deny: ${cmd}`);
  }
  for (const okCmd of ['npm run check', 'npm ci --ignore-scripts', 'node tools/typecheck.mjs', 'python3 -m unittest tests/test_build.py', 'npm run check 2>&1 | grep tests/moc.json']) {
    assert.equal(checkBashCommand(okCmd).ok, true, `không được chặn nhầm lệnh hợp lệ: ${okCmd}`);
  }
});

test('stop-gate.mjs tránh vòng lặp vô hạn khi stop_hook_active=true, có bước ruff và pre-compact.mjs xuất tóm tắt bất biến', () => {
  const stopRes = runHook('tools/hooks/stop-gate.mjs', { stop_hook_active: true });
  assert.equal(stopRes.stdout.trim(), '');
  assert.match(readFileSync(at('tools/hooks/stop-gate.mjs'), 'utf8'), /label:\s*'ruff'/);
  const compactRes = runHook('tools/hooks/pre-compact.mjs', {});
  assert.equal(compactRes.json?.hookSpecificOutput?.hookEventName, 'PreCompact');
  assert.match(compactRes.json?.hookSpecificOutput?.additionalContext ?? '', /MINHNO1/);
});

test('Cursor adapter, cấu hình 4 agent và Git hooks (commit-msg + runPreCommit) hoạt động chuẩn 100%', async () => {
  // Kiểm cấu hình tĩnh của Claude Code, Cursor và Codex CLI
  const claudeSettings = JSON.parse(readFileSync(at('.claude/settings.json'), 'utf8'));
  assert.ok(claudeSettings.hooks?.PreToolUse && claudeSettings.hooks?.PostToolUse && claudeSettings.hooks?.Stop && claudeSettings.hooks?.PreCompact);
  const cursorHooks = JSON.parse(readFileSync(at('.cursor/hooks.json'), 'utf8'));
  assert.equal(cursorHooks.version, 1);
  assert.ok(cursorHooks.hooks?.beforeShellExecution && cursorHooks.hooks?.afterFileEdit && cursorHooks.hooks?.stop);
  const codexToml = readFileSync(at('.codex/config.toml'), 'utf8');
  assert.match(codexToml, /project_doc_max_bytes/);
  assert.match(codexToml, /sandbox_mode\s*=\s*"workspace-write"/);

  // Cursor adapter: beforeShellExecution chặn lệnh vi phạm
  const curDeny = runHook('tools/hooks/cursor-adapter.mjs', { command: 'git push --force' }, ['beforeShellExecution']);
  assert.equal(curDeny.json?.permission, 'deny');
  const curAllow = runHook('tools/hooks/cursor-adapter.mjs', { command: 'npm run typecheck' }, ['beforeShellExecution']);
  assert.equal(curAllow.json?.permission, 'allow');

  // Cursor adapter: stop với stop_hook_active=true không lặp
  const curStop = runHook('tools/hooks/cursor-adapter.mjs', { stop_hook_active: true }, ['stop']);
  assert.deepEqual(curStop.json, {});

  // Git hook commit-msg: chặn tiếng Anh / quá ngắn, chấp nhận tiếng Việt (dùng scratch ngoài repo, KHÔNG dùng /tmp)
  const scratch = path.join(os.homedir(), '.minhno1-scratch', `hooks-${process.pid}-${Date.now()}`);
  mkdirSync(scratch, { recursive: true });
  try {
    const msgFile = path.join(scratch, 'COMMIT_EDITMSG');
    writeFileSync(msgFile, 'fix bug\n');
    assert.throws(
      () => execFileSync(at('.githooks/commit-msg'), [msgFile], { cwd: ROOT, stdio: 'pipe' }),
      /tiếng Việt|quá ngắn|Command failed/,
    );
    writeFileSync(msgFile, 'feat: bổ sung quản lý vòng đời Scope cho các thành phần UI\n');
    execFileSync(at('.githooks/commit-msg'), [msgFile], { cwd: ROOT, stdio: 'pipe' });

    // runPreCommit trên tệp hợp lệ phải xanh (bao gồm kiểm sync-agents)
    const preRes = await runPreCommit({ stagedFiles: ['web/js/core/scope.js'] });
    assert.equal(preRes.ok, true, preRes.errors.join('\n'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('Cổng 8 (Tầng 1 & Tầng 3): chặn ảnh ngoài danh sách trắng ở pre-edit, bash-guard, pre-mcp, cursor-adapter và magic bytes pre-commit', async () => {
  const { checkImageBlobPolicy, checkImagePathPolicy, detectImageMagic } = await import('../tools/hooks/image-guard.mjs');

  // 1. Nhận diện chính xác chữ ký nhị phân (magic bytes) và không báo nhầm văn bản ASCII
  const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const jpgHead = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const gifHead = Buffer.from('GIF89a\u0001\u0000', 'latin1');
  const webpHead = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x12, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  const avifHead = Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  const bmpHead = Buffer.alloc(32, 0);
  bmpHead[0] = 0x42; bmpHead[1] = 0x4d; bmpHead[10] = 54;
  assert.equal(detectImageMagic(pngHead), 'PNG');
  assert.equal(detectImageMagic(jpgHead), 'JPEG');
  assert.equal(detectImageMagic(gifHead), 'GIF');
  assert.equal(detectImageMagic(webpHead), 'WEBP');
  assert.equal(detectImageMagic(avifHead), 'AVIF');
  assert.equal(detectImageMagic(bmpHead), 'BMP');
  assert.equal(detectImageMagic(Buffer.from('BM văn bản thường không phải ảnh BMP chút nào', 'utf8')), null);
  assert.equal(detectImageMagic(Buffer.from('export const x = 1;\n', 'utf8')), null);

  // 2. Đường dẫn ảnh hợp lệ vs vi phạm Cổng 8
  assert.equal(checkImagePathPolicy('web/sample.webp').ok, true);
  assert.equal(checkImagePathPolicy('tests/fixtures/5-37.png').ok, true);
  assert.equal(checkImagePathPolicy('docs/leak.png').ok, false);
  assert.equal(checkImagePathPolicy('public/assets/aistudio/x.jpeg').ok, false);
  assert.equal(checkImagePathPolicy('screenshots/check-1.png').ok, false);
  assert.equal(checkImageBlobPolicy('docs/disguised.dat', pngHead).ok, false);

  // 3. Claude Code PreToolUse pre-edit.mjs chặn tạo ảnh rác < 200ms CPU
  const editPayload = {
    tool_name: 'Write',
    tool_input: { file_path: at('docs/check-ui.png'), content: 'fake' },
  };
  const cImg = cpu();
  assert.equal(evaluatePreEdit(editPayload, { stagedFiles: [] })?.hookSpecificOutput?.permissionDecision, 'deny');
  const imgCpuMs = cpu() - cImg;
  assert.ok(imgCpuMs < 200, `thời gian CPU pre-edit.mjs (Cổng 8) là ${imgCpuMs.toFixed(1)}ms, vượt trần 200ms`);
  const editDeny = runHook('tools/hooks/pre-edit.mjs', editPayload);
  assert.equal(editDeny.json?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(editDeny.json?.hookSpecificOutput?.permissionDecisionReason ?? '', /Cổng 8/);

  // 4. bash-guard.mjs & pre-bash.mjs chặn mọi lệnh ghi/chép/tải/chụp ảnh vào kho (kể cả khi nhắc thư mục scratch)
  const blockedImgCmds = [
    'cp $HOME/.cache/minhno1-scratch/a.png ./leak.png',
    'cp $HOME/.cache/minhno1-scratch/a.png docs/',
    'mv ~/shot.webp tests/shot.webp',
    'curl -sSL -o docs/out.png https://example.com/a.png',
    'npx playwright screenshot http://127.0.0.1:8000 ui-check.png',
    'node -e "fs.writeFileSync(\'tests/snap.png\', buf)"',
    'echo test > public/leak.txt',
  ];
  for (const cmd of blockedImgCmds) {
    assert.equal(checkBashCommand(cmd).ok, false, `phải chặn lệnh xả ảnh vào kho: ${cmd}`);
    const res = runHook('tools/hooks/pre-bash.mjs', { tool_name: 'Bash', tool_input: { command: cmd } });
    assert.equal(res.json?.hookSpecificOutput?.permissionDecision, 'deny', `pre-bash.mjs phải deny: ${cmd}`);
  }
  const allowedImgCmds = [
    'cp $HOME/.cache/minhno1-scratch/a.png $HOME/.cache/minhno1-scratch/b.png',
    'playwright screenshot http://127.0.0.1:8000 $HOME/.cache/minhno1-scratch/ui.png',
    'ls -la tests/fixtures/1.png',
  ];
  for (const cmd of allowedImgCmds) {
    assert.equal(checkBashCommand(cmd).ok, true, `không được chặn nhầm lệnh hợp lệ: ${cmd}`);
  }

  // 5. pre-mcp.mjs chặn MCP Playwright chụp ảnh vào trong kho, cho phép ARIA snapshot & đường dẫn ngoài kho
  const mcpDenyRel = runHook('tools/hooks/pre-mcp.mjs', {
    tool_name: 'mcp__playwright__browser_take_screenshot',
    tool_input: { filename: 'check-1.png' },
  });
  assert.equal(mcpDenyRel.json?.hookSpecificOutput?.permissionDecision, 'deny');
  const mcpDenyAbs = runHook('tools/hooks/pre-mcp.mjs', {
    tool_name: 'mcp__playwright__browser_take_screenshot',
    tool_input: { path: at('docs/check-2.png') },
  });
  assert.equal(mcpDenyAbs.json?.hookSpecificOutput?.permissionDecision, 'deny');
  const mcpAllowSnap = runHook('tools/hooks/pre-mcp.mjs', {
    tool_name: 'mcp__playwright__browser_snapshot',
    tool_input: {},
  });
  assert.equal(mcpAllowSnap.json, null);
  const mcpAllowScratch = runHook('tools/hooks/pre-mcp.mjs', {
    tool_name: 'mcp__playwright__browser_take_screenshot',
    tool_input: { filename: path.join(os.homedir(), '.cache', 'minhno1-scratch', 'ok.png') },
  });
  assert.equal(mcpAllowScratch.json, null);

  // 6. Cursor adapter & .claude/settings.json bao phủ Cổng 8
  const curImgShell = runHook('tools/hooks/cursor-adapter.mjs', { command: 'cp $HOME/.cache/minhno1-scratch/a.png ./leak.png' }, ['beforeShellExecution']);
  assert.equal(curImgShell.json?.permission, 'deny');
  const curImgEdit = runHook('tools/hooks/cursor-adapter.mjs', { file_path: at('docs/leak.png') }, ['afterFileEdit']);
  assert.equal(curImgEdit.json?.status, 'error');
  const claudeSettings = JSON.parse(readFileSync(at('.claude/settings.json'), 'utf8'));
  assert.ok(claudeSettings.permissions.deny.includes('Write(./public/**)'));
  assert.ok(claudeSettings.permissions.deny.includes('Write(./screenshots/**)'));
  assert.ok(claudeSettings.hooks.PreToolUse.some(h => new RegExp(h.matcher).test('mcp__playwright__browser_take_screenshot')));

  // 7. Git pre-commit (runPreCommit) chặn cả ảnh rác .png lẫn ảnh đổi đuôi .dat qua magic bytes
  const scratchRepo = path.join(os.homedir(), '.minhno1-scratch', `precommit-img-${process.pid}-${Date.now()}`);
  mkdirSync(path.join(scratchRepo, 'docs'), { recursive: true });
  try {
    writeFileSync(path.join(scratchRepo, 'docs', 'leak.png'), pngHead);
    writeFileSync(path.join(scratchRepo, 'docs', 'fake.dat'), pngHead);
    const badPng = await runPreCommit({ rootDir: scratchRepo, stagedFiles: ['docs/leak.png'], skipSyncCheck: true });
    assert.equal(badPng.ok, false);
    assert.ok(badPng.errors.some(e => e.includes('Cổng 8')));
    const badMagic = await runPreCommit({ rootDir: scratchRepo, stagedFiles: ['docs/fake.dat'], skipSyncCheck: true });
    assert.equal(badMagic.ok, false);
    assert.ok(badMagic.errors.some(e => e.includes('magic bytes PNG')));
  } finally {
    rmSync(scratchRepo, { recursive: true, force: true });
  }
});

test('Antigravity hooks (.agents/hooks.json & antigravity-adapter.mjs): chặn 8 cổng, chống lặp Stop và fail-closed', () => {
  const cfg = JSON.parse(readFileSync(at('.agents/hooks.json'), 'utf8'));
  assert.ok(Array.isArray(cfg.PreToolUse) && cfg.PreToolUse.length >= 3);
  assert.ok(Array.isArray(cfg.PostToolUse) && cfg.PostToolUse.length >= 1);
  assert.ok(Array.isArray(cfg.Stop) && cfg.Stop.length >= 1);
  for (const list of [cfg.PreToolUse, cfg.PostToolUse, cfg.Stop]) {
    for (const h of list) {
      assert.match(h.command, /^node \.\/tools\/hooks\/antigravity-adapter\.mjs (?:PreToolUse|PostToolUse|Stop)$/);
    }
  }

  // PreToolUse file: chặn đường tắt, tệp rác ở gốc và ảnh ngoài danh sách trắng; bơm thẻ @scar cho tệp trọng yếu
  const badBypass = ['// @ts', '-ignore\nexport const x = 1;\n'].join('');
  const denyBypass = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'write_to_file',
    tool_input: { TargetFile: at('web/js/core/scope.js'), CodeContent: badBypass },
  }, ['PreToolUse']);
  assert.equal(denyBypass.json?.decision, 'deny');
  assert.match(denyBypass.json?.reason ?? '', /Cổng 1/);

  const denyRoot = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'write_file',
    tool_input: { file_path: at('stray-report.md'), content: '# rác\n' },
  }, ['PreToolUse']);
  assert.equal(denyRoot.json?.decision, 'deny');
  assert.match(denyRoot.json?.reason ?? '', /Cổng 2/);

  const denyImg = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'write_to_file',
    tool_input: { TargetFile: at('docs/leak.png'), CodeContent: 'x' },
  }, ['PreToolUse']);
  assert.equal(denyImg.json?.decision, 'deny');
  assert.match(denyImg.json?.reason ?? '', /Cổng 8/);

  const allowScar = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'replace_file_content',
    tool_input: {
      TargetFile: at('web/js/core/codec.js'),
      TargetContent: 'export const HEAD = 6',
      ReplacementContent: 'export const HEAD = 6',
    },
  }, ['PreToolUse'], { ALLOW_INVARIANT_COEDIT: '1' });
  assert.equal(allowScar.json?.decision, 'allow');
  assert.match(allowScar.json?.additionalContext ?? '', /SCAR-CODEC-01/);

  // PreToolUse shell & MCP: chặn /tmp, --no-verify và chụp ảnh vào kho
  const denyShell = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'run_command',
    tool_input: { CommandLine: 'echo x > /tmp/leak.txt' },
  }, ['PreToolUse']);
  assert.equal(denyShell.json?.decision, 'deny');

  const denyMcp = runHook('tools/hooks/antigravity-adapter.mjs', {
    tool_name: 'mcp__chrome__take_screenshot',
    tool_input: { filename: 'docs/snap.png' },
  }, ['PreToolUse']);
  assert.equal(denyMcp.json?.decision, 'deny');

  // Stop: chống vòng lặp vô hạn khi continuationActive === true
  const stopSkip = runHook('tools/hooks/antigravity-adapter.mjs', { continuationActive: true }, ['Stop']);
  assert.equal(stopSkip.json, null);

  // Fail-closed khi JSON đầu vào hỏng (thoát mã 0 + decision: deny)
  const brokenOut = execFileSync(process.execPath, [at('tools/hooks/antigravity-adapter.mjs'), 'PreToolUse'], {
    cwd: ROOT,
    input: '{invalid-json',
    encoding: 'utf8',
  });
  const brokenJson = JSON.parse(brokenOut);
  assert.equal(brokenJson.decision, 'deny');
  assert.match(brokenJson.reason, /fail-closed/);

  // Cổng 1 Rust Edition 2024: chặn thuộc tính né cảnh báo, .unwrap() và macro hoảng loạn ngoài #[cfg(test)]
  const badRustAllow = ['#[al', 'low(warnings)]\npub fn f() {}\n'].join('');
  const badRustUnwrap = ['pub fn f(x: Option<i32>) -> i32 { x.un', 'wrap() }\n'].join('');
  const okRust = 'pub fn f(x: Option<i32>) -> i32 { x.unwrap_or(0) }\n#[cfg(test)]\nmod t { #[test] fn ok() { assert_eq!(Some(1).expect("ok"), 1); } }\n';
  for (const [label, code] of [['allow', badRustAllow], ['unwrap', badRustUnwrap]]) {
    const res = runHook('tools/hooks/antigravity-adapter.mjs', {
      tool_name: 'write_to_file',
      tool_input: { TargetFile: at('tools/kernel/rust/src/types.rs'), CodeContent: code },
    }, ['PreToolUse']);
    assert.equal(res.json?.decision, 'deny', `phải chặn đường tắt Rust (${label})`);
    assert.match(res.json?.reason ?? '', /Cổng 1/);
  }
  const goodRust = checkFileEdit({ filePath: 'tools/kernel/rust/src/types.rs', content: okRust, diskContent: '' });
  assert.equal(goodRust.ok, true, goodRust.violations.join('\n'));
  const spacedRust = 'pub fn f(x: Option<i32>) -> i32 { x.unwrap_or(0) }\n#[ cfg( test ) ]\nmod t { #[test] fn ok() { let _ = Some(1).unwrap(); } }\n';
  assert.equal(checkFileEdit({ filePath: 'tools/kernel/rust/src/types.rs', content: spacedRust, diskContent: '' }).ok, true);
  // Cổng 7: xoá assert.* nằm trong chú thích/chuỗi của tests/auth.test.js không được chặn oan
  const g7CommentClean = checkFileEdit({
    filePath: 'tests/auth.test.js',
    diskContent: '// assert.equal(1, 2);\nconst note = "assert.ok(false)";\nassert.equal(1, 1);\n',
    content: 'assert.equal(1, 1);\n',
  });
  assert.equal(g7CommentClean.ok, true, g7CommentClean.violations.join('\n'));
});



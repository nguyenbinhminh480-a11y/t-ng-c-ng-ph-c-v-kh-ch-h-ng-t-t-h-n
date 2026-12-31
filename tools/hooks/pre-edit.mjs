// Adapter Claude Code PreToolUse cho Write / Edit / MultiEdit:
// Mô phỏng bản vá trong RAM, chạy đủ 12 cổng (< 200 ms), từ chối qua permissionDecision: "deny" (exit 0)
// và bơm thẻ @scar qua additionalContext khi chạm 13 tệp trọng yếu.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readCircuitState } from './circuit-breaker.mjs';
import { INVARIANT_GUARD_FILES, ROOT, applyEditPatch, checkFileEdit, toRelPath } from './gates.mjs';
import { checkImagePathPolicy } from './image-guard.mjs';
import { appendTelemetryEvent, extractGateIds } from './telemetry.mjs';

/** Đọc JSON từ stdin (hoặc trả {} nếu rỗng). */
function readStdinJson() {
  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) return /** @type {Record<string, unknown>} */ ({});
  return /** @type {Record<string, unknown>} */ (JSON.parse(raw));
}

/** Lấy danh sách tệp đang sửa trong git (nếu có .git) để phục vụ Cổng 4.
 * @param {string} rootDir @returns {string[]} */
export function dirtyFiles(rootDir) {
  if (!existsSync(path.join(rootDir, '.git'))) return [];
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\n')
      .flatMap(l => l.slice(3).trim().split(' -> ').map(s => s.replaceAll(/^"|"$/g, '')))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Xử lý đầu vào PreToolUse (tách hàm thuần để dễ kiểm thử đơn vị).
 * @param {Record<string, unknown>} input @param {{ rootDir?: string, stagedFiles?: readonly string[] }} [opts] */
export function evaluatePreEdit(input, opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const circuit = readCircuitState(rootDir);
  if (circuit.tripped) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: circuit.card,
      },
    };
  }
  const toolName = String(input['tool_name'] ?? 'Write');
  const toolInput = typeof input['tool_input'] === 'object' && input['tool_input'] !== null
    ? /** @type {Record<string, unknown>} */ (input['tool_input'])
    : {};
  const filePath = String(toolInput['file_path'] ?? toolInput['path'] ?? '');
  if (!filePath) return null;

  const rel = toRelPath(filePath, rootDir);
  const imgCheck = checkImagePathPolicy(rel);
  if (!imgCheck.ok) {
    appendTelemetryEvent({ kind: 'hook_block', harness: 'claude', rel, gates: extractGateIds(imgCheck.violations) }, rootDir);
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: imgCheck.violations.join('\n'),
      },
    };
  }
  const abs = path.join(rootDir, rel);
  const diskContent = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
  const patched = applyEditPatch(diskContent, toolName, toolInput);
  if (!patched.ok) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Không thể kiểm định bản vá trước khi ghi (${rel}): ${patched.reason}`,
      },
    };
  }

  // Kiểm trước các cổng tức thời (< 5 ms), tránh gọi git status thừa nếu đã có vi phạm.
  let res = checkFileEdit({
    filePath: rel,
    content: patched.content,
    rootDir,
    diskContent,
  });
  if (res.ok && (rel.startsWith('web/') || rel.startsWith('tools/') || INVARIANT_GUARD_FILES.has(rel))) {
    const staged = opts.stagedFiles ?? dirtyFiles(rootDir);
    if (staged.length > 0) {
      res = checkFileEdit({
        filePath: rel,
        content: patched.content,
        rootDir,
        diskContent,
        stagedFiles: staged,
      });
    }
  }

  if (!res.ok) {
    appendTelemetryEvent({ kind: 'hook_block', harness: 'claude', rel, gates: extractGateIds(res.violations) }, rootDir);
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: res.violations.join('\n'),
      },
    };
  }

  if (res.scarContext) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        additionalContext: res.scarContext,
      },
    };
  }

  return null;
}

if (import.meta.filename === process.argv[1]) {
  try {
    const out = evaluatePreEdit(readStdinJson());
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Lỗi nội bộ pre-edit hook (fail-closed): ${e instanceof Error ? e.message : String(e)}`,
      },
    };
    process.stdout.write(`${JSON.stringify(deny)}\n`);
  }
}

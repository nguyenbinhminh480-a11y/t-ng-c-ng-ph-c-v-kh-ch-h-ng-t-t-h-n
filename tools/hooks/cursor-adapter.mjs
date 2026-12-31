// Adapter Cursor hooks gọi 3 lõi dùng chung (bash-guard.mjs, gates.mjs, file-check.mjs, stop-gate.mjs).
// Hỗ trợ 3 sự kiện: beforeShellExecution, afterFileEdit, stop.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkBashCommand } from './bash-guard.mjs';
import { isCircuitTripped, recordEditOutcome } from './circuit-breaker.mjs';
import { checkEditedFile } from './file-check.mjs';
import { INVARIANT_GUARD_FILES, ROOT, checkFileEdit, toRelPath } from './gates.mjs';
import { checkImagePathPolicy, checkMcpImageTool } from './image-guard.mjs';
import { dirtyFiles } from './pre-edit.mjs';
import { evaluateStopGate } from './stop-gate.mjs';
import { appendTelemetryEvent, extractGateIds } from './telemetry.mjs';

/** @param {string} event @param {Record<string, unknown>} input @param {{ rootDir?: string, checks?: Array<{ label: string, run: () => string | null }> }} [opts] */
export function evaluateCursorEvent(event, input, opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;

  if (event === 'beforeShellExecution') {
    const cmd = String(input['command'] ?? '');
    const res = checkBashCommand(cmd, { rootDir });
    if (!res.ok) {
      appendTelemetryEvent({ kind: 'hook_block', harness: 'cursor', gates: extractGateIds(res.violations) }, rootDir);
      return {
        permission: 'deny',
        userMessage: res.violations.join('\n'),
        agentMessage: res.violations.join('\n'),
      };
    }
    return { permission: 'allow' };
  }

  if (event === 'beforeMCPExecution') {
    const name = String(input['tool_name'] ?? input['toolName'] ?? ''), raw = input['tool_input'] ?? input['arguments'], res = checkMcpImageTool(name, typeof raw === 'object' && raw !== null ? /** @type {Record<string, unknown>} */ (raw) : {}, { rootDir });
    if (!res.ok) appendTelemetryEvent({ kind: 'hook_block', harness: 'cursor', rel: name, gates: extractGateIds(res.violations) }, rootDir);
    return res.ok ? { permission: 'allow' } : { permission: 'deny', userMessage: res.violations.join('\n'), agentMessage: res.violations.join('\n') };
  }
  if (event === 'beforeReadFile') return /(?:^|\/)\.env(?:\.(?!example$)[^/]+)?$/i.test(toRelPath(String(input['file_path'] ?? input['path'] ?? ''), rootDir)) ? { permission: 'deny', userMessage: 'Cổng 12: cấm đọc tệp .env chứa bí mật.', agentMessage: 'Cổng 12: cấm đọc tệp .env chứa bí mật.' } : { permission: 'allow' };
  if (event === 'afterFileEdit') {
    const filePath = String(input['file_path'] ?? input['path'] ?? '');
    if (!filePath) return { status: 'ok' };
    const rel = toRelPath(filePath, rootDir);
    const imgCheck = checkImagePathPolicy(rel);
    if (!imgCheck.ok) {
      appendTelemetryEvent({ kind: 'hook_block', harness: 'cursor', rel, gates: extractGateIds(imgCheck.violations) }, rootDir);
      return {
        status: 'error',
        followup_message: `Phát hiện vi phạm Cổng 8 sau khi sửa ${rel}:\n${imgCheck.violations.join('\n')}`,
      };
    }
    const abs = path.join(rootDir, rel);
    const content = typeof input['content'] === 'string'
      ? input['content']
      : (existsSync(abs) ? readFileSync(abs, 'utf8') : '');
    const diskContent = typeof input['content'] !== 'string' && existsSync(path.join(rootDir, '.git')) ? (() => { try { return execFileSync('git', ['show', `HEAD:${rel}`], { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return null; } })() : undefined;
    const gate = checkFileEdit({ filePath: rel, content, rootDir, ...(diskContent !== undefined ? { diskContent } : {}), stagedFiles: rel.startsWith('web/') || rel.startsWith('tools/') || INVARIANT_GUARD_FILES.has(rel) ? dirtyFiles(rootDir) : [] });
    if (!gate.ok) appendTelemetryEvent({ kind: 'hook_block', harness: 'cursor', rel, gates: extractGateIds(gate.violations) }, rootDir);
    const lint = existsSync(abs) ? checkEditedFile(rel, { rootDir, autofix: true }) : { ok: true, errors: [], notes: [], fixed: [] };
    const allErrors = [...gate.violations, ...lint.errors];
    const cb = recordEditOutcome({ rootDir, rel, ok: allErrors.length === 0, errors: allErrors });
    if (allErrors.length || cb.tripped) {
      const msg = cb.tripped ? `${cb.card}\n\n${allErrors.join('\n')}` : `Phát hiện vi phạm sau khi sửa ${rel}:\n${allErrors.join('\n')}`;
      return { status: 'error', followup_message: msg };
    }
    return {
      status: 'ok',
      ...(gate.scarContext ? { additionalContext: gate.scarContext } : {}),
    };
  }

  if (event === 'stop') {
    if (input['stop_hook_active'] === true || (typeof input['loop_count'] === 'number' && input['loop_count'] >= 1) || isCircuitTripped(rootDir)) return {};
    const res = evaluateStopGate(input, opts);
    if (res) {
      return { followup_message: res.reason };
    }
    return {};
  }

  return { status: 'ignored' };
}

if (import.meta.filename === process.argv[1]) {
  const event = process.argv[2] ?? '';
  try {
    const raw = readFileSync(0, 'utf8').trim();
    const input = raw ? /** @type {Record<string, unknown>} */ (JSON.parse(raw)) : {};
    const out = evaluateCursorEvent(event, input);
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({
      permission: 'deny',
      agentMessage: `Lỗi nội bộ cursor-adapter (fail-closed): ${e instanceof Error ? e.message : String(e)}`,
    })}\n`);
  }
}

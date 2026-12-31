// Adapter Antigravity hooks dùng chung lõi với Claude Code, Cursor và Git pre-commit (< 200 ms cho PreToolUse).
// Hỗ trợ 3 sự kiện: PreToolUse (file/shell/MCP), PostToolUse (file-check tức thời) và Stop (cổng chốt, chống lặp vô hạn).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkBashCommand } from './bash-guard.mjs';
import { isCircuitTripped, readCircuitState, recordEditOutcome } from './circuit-breaker.mjs';
import { checkEditedFile } from './file-check.mjs';
import { INVARIANT_GUARD_FILES, ROOT, applyEditPatch, checkFileEdit, toRelPath } from './gates.mjs';
import { checkImagePathPolicy, checkMcpImageTool } from './image-guard.mjs';
import { dirtyFiles } from './pre-edit.mjs';
import { evaluateStopGate } from './stop-gate.mjs';
import { appendTelemetryEvent, extractGateIds } from './telemetry.mjs';

const FILE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'Write',
  'Edit',
  'MultiEdit', 'delete_file',
]);
const SHELL_TOOLS = new Set(['run_command', 'Bash', 'shell']);

/** Chuẩn hóa tên công cụ & tham số ghi/sửa của Antigravity về hợp đồng applyEditPatch() của gates.mjs.
 * @param {string} toolName @param {Record<string, unknown>} toolInput */
function normalizePatchRequest(toolName, toolInput) {
  if (toolName === 'write_file' || toolName === 'write_to_file' || toolName === 'Write' || toolName === 'delete_file') {
    const content = toolName === 'delete_file' ? '' : (toolInput['content'] ?? toolInput['CodeContent']);
    return { name: 'Write', input: { content } };
  }
  if (toolName === 'replace_file_content' || toolName === 'edit_file' || toolName === 'Edit') {
    const oldStr = toolInput['old_string'] ?? toolInput['TargetContent'];
    const newStr = toolInput['new_string'] ?? toolInput['ReplacementContent'];
    const replaceAll = toolInput['replace_all'] === true || toolInput['AllowMultiple'] === true;
    return { name: 'Edit', input: { old_string: oldStr, new_string: newStr, replace_all: replaceAll } };
  }
  if (toolName === 'multi_replace_file_content') {
    const raw = toolInput['ReplacementChunks'] ?? toolInput['edits'];
    return { name: 'MultiEdit', input: { edits: Array.isArray(raw) ? raw.map(c => (c && typeof c === 'object' ? { old_string: c['old_string'] ?? c['TargetContent'], new_string: c['new_string'] ?? c['ReplacementContent'], replace_all: c['replace_all'] === true || c['AllowMultiple'] === true } : c)) : raw } };
  }
  return { name: toolName, input: toolInput };
}

/** Trích đường dẫn tệp từ payload công cụ Antigravity.
 * @param {Record<string, unknown>} toolInput */
function extractFilePath(toolInput) {
  return String(
    toolInput['file_path']
      ?? toolInput['path']
      ?? toolInput['TargetFile']
      ?? toolInput['AbsolutePath']
      ?? '',
  );
}

/** Xử lý đầu vào hook Antigravity (tách hàm thuần phục vụ kiểm thử đơn vị).
 * @param {string} event
 * @param {Record<string, unknown>} input
 * @param {{ rootDir?: string, homeDir?: string, env?: NodeJS.ProcessEnv, checks?: Array<{ label: string, run: () => string | null }> }} [opts] */
export function evaluateAntigravityEvent(event, input, opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const toolName = String(input['tool_name'] ?? input['toolName'] ?? '');
  const toolInput = typeof input['tool_input'] === 'object' && input['tool_input'] !== null
    ? /** @type {Record<string, unknown>} */ (input['tool_input'])
    : {};

  if (event === 'PreToolUse') {
    if (SHELL_TOOLS.has(toolName)) {
      const command = String(toolInput['command'] ?? toolInput['CommandLine'] ?? '');
      const res = checkBashCommand(command, { rootDir, ...(opts.homeDir ? { homeDir: opts.homeDir } : {}) });
      if (!res.ok) {
        appendTelemetryEvent({ kind: 'hook_block', harness: 'antigravity', gates: extractGateIds(res.violations) }, rootDir);
        return { decision: 'deny', reason: res.violations.join('\n') };
      }
      return { decision: 'allow' };
    }

    if (toolName.startsWith('mcp__') || !checkMcpImageTool(toolName, toolInput, opts).ok) {
      const mcp = checkMcpImageTool(toolName, toolInput, opts);
      if (!mcp.ok) { appendTelemetryEvent({ kind: 'hook_block', harness: 'antigravity', rel: toolName, gates: extractGateIds(mcp.violations) }, rootDir); return { decision: 'deny', reason: mcp.violations.join('\n') }; }
      return { decision: 'allow' };
    }
    if (/^(?:view_file|read_file|Read|view_file_outline|view_code_item)$/.test(toolName) && /(?:^|\/)\.env(?:\.(?!example$)[^/]+)?$/i.test(toRelPath(extractFilePath(toolInput), rootDir))) return { decision: 'deny', reason: 'Cổng 12: cấm đọc tệp .env chứa bí mật (chỉ cho phép .env.example).' };

    if (FILE_TOOLS.has(toolName) || (!toolName && extractFilePath(toolInput))) {
      const circuit = readCircuitState(rootDir);
      if (circuit.tripped) return { decision: 'deny', reason: circuit.card };
      const filePath = extractFilePath(toolInput);
      if (!filePath) return { decision: 'allow' };
      const rel = toRelPath(filePath, rootDir);
      const img = checkImagePathPolicy(rel);
      if (!img.ok) {
        appendTelemetryEvent({ kind: 'hook_block', harness: 'antigravity', rel, gates: extractGateIds(img.violations) }, rootDir);
        return { decision: 'deny', reason: img.violations.join('\n') };
      }

      const abs = path.join(rootDir, rel);
      const diskContent = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
      const norm = normalizePatchRequest(toolName || 'Write', (toolInput['Append'] === true || toolInput['append'] === true) && diskContent !== null ? { ...toolInput, content: diskContent + String(toolInput['content'] ?? toolInput['CodeContent'] ?? '') } : toolInput);
      const patched = applyEditPatch(diskContent, norm.name, norm.input);
      if (!patched.ok) {
        return { decision: 'deny', reason: `Không thể kiểm định bản vá trước khi ghi (${rel}): ${patched.reason}` };
      }

      const gate = checkFileEdit({ filePath: rel, content: patched.content, rootDir, diskContent, stagedFiles: rel.startsWith('web/') || rel.startsWith('tools/') || INVARIANT_GUARD_FILES.has(rel) ? dirtyFiles(rootDir) : [] });
      if (!gate.ok) {
        appendTelemetryEvent({ kind: 'hook_block', harness: 'antigravity', rel, gates: extractGateIds(gate.violations) }, rootDir);
        return { decision: 'deny', reason: gate.violations.join('\n') };
      }
      return gate.scarContext
        ? { decision: 'allow', additionalContext: gate.scarContext }
        : { decision: 'allow' };
    }

    return { decision: 'allow' };
  }

  if (event === 'PostToolUse') {
    const filePath = extractFilePath(toolInput);
    if (!filePath) return null;
    const res = checkEditedFile(filePath, { rootDir, autofix: true });
    const cb = recordEditOutcome({ rootDir, rel: res.rel, ok: res.ok, errors: res.errors });
    if (!res.ok || cb.tripped) {
      const msg = cb.tripped ? `${cb.card}\n\n${res.errors.join('\n')}` : `Kiểm tra tức thời phát hiện lỗi tại ${res.rel}:\n${res.errors.join('\n')}`;
      return { decision: 'block', reason: msg };
    }
    return res.notes.length ? { additionalContext: res.notes.join('\n') } : null;
  }

  if (event === 'Stop') {
    // Bắt buộc kiểm continuationActive, stop_hook_active và ngắt mạch trước mọi thứ để chống lặp vô hạn.
    if (input['continuationActive'] === true || input['stop_hook_active'] === true || isCircuitTripped(rootDir)) return null;
    const gate = evaluateStopGate(input, opts);
    if (gate) {
      return { decision: 'continue', reason: gate.reason };
    }
    return null;
  }

  return null;
}

if (import.meta.filename === process.argv[1]) {
  const event = process.argv[2] ?? '';
  try {
    const raw = readFileSync(0, 'utf8').trim();
    const input = raw ? /** @type {Record<string, unknown>} */ (JSON.parse(raw)) : {};
    const out = evaluateAntigravityEvent(event, input);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    const msg = `Lỗi nội bộ antigravity-adapter (fail-closed): ${e instanceof Error ? e.message : String(e)}`;
    const fallback = event === 'PreToolUse'
      ? { decision: 'deny', reason: msg }
      : { decision: 'block', reason: msg };
    process.stdout.write(`${JSON.stringify(fallback)}\n`);
  }
}

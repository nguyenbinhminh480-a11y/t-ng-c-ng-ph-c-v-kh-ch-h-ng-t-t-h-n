// Adapter Claude Code PreToolUse cho các công cụ MCP trình duyệt/chụp ảnh (mcp__playwright__.*).
// Chặn lưu ảnh kiểm định vào trong kho mã nguồn theo nguyên tắc fail-closed (JSON 2026).
import { readFileSync } from 'node:fs';
import { checkMcpImageTool } from './image-guard.mjs';
import { appendTelemetryEvent, extractGateIds } from './telemetry.mjs';

/** Xử lý đầu vào PreToolUse cho công cụ MCP (tách hàm thuần phục vụ kiểm thử đơn vị).
 * @param {Record<string, unknown>} input
 * @param {{ rootDir?: string, homeDir?: string, env?: NodeJS.ProcessEnv }} [opts] */
export function evaluatePreMcp(input, opts = {}) {
  const toolName = String(input['tool_name'] ?? '');
  const toolInput = typeof input['tool_input'] === 'object' && input['tool_input'] !== null
    ? /** @type {Record<string, unknown>} */ (input['tool_input'])
    : {};
  const res = checkMcpImageTool(toolName, toolInput, opts);
  if (!res.ok) {
    appendTelemetryEvent({ kind: 'hook_block', harness: 'claude', rel: toolName, gates: extractGateIds(res.violations) }, opts.rootDir);
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: res.violations.join('\n'),
      },
    };
  }
  return null;
}

if (import.meta.filename === process.argv[1]) {
  try {
    const raw = readFileSync(0, 'utf8').trim();
    const input = raw ? /** @type {Record<string, unknown>} */ (JSON.parse(raw)) : {};
    const out = evaluatePreMcp(input);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Lỗi nội bộ pre-mcp hook (fail-closed): ${e instanceof Error ? e.message : String(e)}`,
      },
    };
    process.stdout.write(`${JSON.stringify(deny)}\n`);
  }
}

// Adapter Claude Code PreToolUse cho công cụ Bash: chặn lệnh shell lách luật theo giao thức JSON 2026.
import { readFileSync } from 'node:fs';
import { checkBashCommand } from './bash-guard.mjs';
import { appendTelemetryEvent, extractGateIds } from './telemetry.mjs';

/** @param {Record<string, unknown>} input @param {{ rootDir?: string, homeDir?: string, allowDependencyEdit?: boolean, allowTaskSpecEdit?: boolean }} [opts] */
export function evaluatePreBash(input, opts = {}) {
  const toolInput = typeof input['tool_input'] === 'object' && input['tool_input'] !== null
    ? /** @type {Record<string, unknown>} */ (input['tool_input'])
    : {};
  const command = String(toolInput['command'] ?? '');
  const res = checkBashCommand(command, opts);
  if (!res.ok) {
    appendTelemetryEvent({ kind: 'hook_block', harness: 'claude', gates: extractGateIds(res.violations) }, opts.rootDir);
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
    const out = evaluatePreBash(input);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    const deny = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Lỗi nội bộ pre-bash hook (fail-closed): ${e instanceof Error ? e.message : String(e)}`,
      },
    };
    process.stdout.write(`${JSON.stringify(deny)}\n`);
  }
}

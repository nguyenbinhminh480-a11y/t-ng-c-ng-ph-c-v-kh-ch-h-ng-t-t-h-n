// Adapter Claude Code PostToolUse cho Write / Edit / MultiEdit:
// Chạy oxlint + tsc đúng tầng (hoặc ruff / scan.c SAST) và trả lỗi rõ dòng ngay sau khi sửa.
import { readFileSync } from 'node:fs';
import { recordEditOutcome } from './circuit-breaker.mjs';
import { checkEditedFile } from './file-check.mjs';
import { ROOT } from './gates.mjs';

/** @param {Record<string, unknown>} input @param {{ rootDir?: string }} [opts] */
export function evaluatePostEdit(input, opts = {}) {
  const toolInput = typeof input['tool_input'] === 'object' && input['tool_input'] !== null
    ? /** @type {Record<string, unknown>} */ (input['tool_input'])
    : {};
  const filePath = String(toolInput['file_path'] ?? toolInput['path'] ?? '');
  if (!filePath) return null;

  const rootDir = opts.rootDir ?? ROOT;
  const res = checkEditedFile(filePath, { rootDir, autofix: true });
  const cb = recordEditOutcome({ rootDir, rel: res.rel, ok: res.ok, errors: res.errors });
  if (!res.ok || cb.tripped) {
    const msg = cb.tripped ? `${cb.card}\n\n${res.errors.join('\n')}` : `Kiểm tra tức thời phát hiện lỗi tại ${res.rel}:\n${res.errors.join('\n')}`;
    return {
      decision: 'block',
      reason: msg,
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: msg,
      },
    };
  }
  if (res.notes.length) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: res.notes.join('\n'),
      },
    };
  }
  return null;
}

if (import.meta.filename === process.argv[1]) {
  try {
    const raw = readFileSync(0, 'utf8').trim();
    const input = raw ? /** @type {Record<string, unknown>} */ (JSON.parse(raw)) : {};
    const out = evaluatePostEdit(input);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({
      decision: 'block',
      reason: `Lỗi nội bộ post-edit hook: ${e instanceof Error ? e.message : String(e)}`,
    })}\n`);
  }
}

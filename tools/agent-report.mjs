// Chuẩn hóa báo cáo --agent JSON 1 dòng dùng chung cho 5 CLI (check, affected, typecheck, arch-guard, rust_agent_gate).
// Xanh: {"status":"ok","cmd":"...","ms":123} | Đỏ: tối đa 5 lỗi gốc kèm fix_hint tiếng Việt ngắn gọn.

/** @typedef {{ file: string, line: number, rule_id: string, what_failed: string, fix_hint: string }} AgentIssue */

const MAX_DEFAULT_ISSUES = 5;

/** Gợi ý khắc phục ngắn gọn theo mã lỗi/bước kiểm định.
 * @param {string} ruleId @param {string} message @returns {string} */
export function hintForRule(ruleId, message) {
  if (ruleId === 'TS2375' || ruleId === 'TS2379' || message.includes('exactOptionalPropertyTypes')) {
    return 'Không truyền thuộc tính tùy chọn có giá trị undefined (exactOptionalPropertyTypes).';
  }
  if (/^TS(?:2322|2532|18048)$/.test(ruleId) || message.includes('undefined')) {
    return 'Kiểm tra biên chỉ số / giá trị có thể undefined do bật noUncheckedIndexedAccess.';
  }
  if (ruleId.startsWith('TS')) return 'Kiểm tra JSDoc/kiểu TS 7 nghiêm ngặt và chạy npm run typecheck.';
  if (ruleId.startsWith('S') || ruleId.startsWith('B')) return 'Sửa cảnh báo bảo mật/độ tin cậy Ruff theo ruff.toml (cấm dùng chú thích bỏ qua).';
  if (ruleId.includes('oxlint') || ruleId.includes('eslint') || ruleId.includes('unicorn')) {
    return 'Sửa lỗi Oxlint theo .oxlintrc.json (cấm dùng chú thích tắt luật).';
  }
  if (message.includes('Ratchet LOC')) return 'Tách nhỏ tệp xuống dưới trần LOC thay vì nới arch-baseline.json.';
  if (message.includes('export default')) return 'Đổi sang Named Export theo quy tắc kiến trúc.';
  if (message.includes('sync-agents')) return 'Chạy node tools/sync-agents.mjs để đồng bộ tệp quy tắc từ AGENTS.md.';
  return 'Xem đúng tệp và dòng lỗi trên, sửa nguyên nhân gốc rồi chạy lại kiểm định.';
}

/** Trích danh sách lỗi có cấu trúc từ stdout/stderr của tsc, oxlint, ruff hoặc test runner.
 * @param {string} stepName @param {string} rawOutput @returns {AgentIssue[]} */
export function extractIssues(stepName, rawOutput) {
  const text = String(rawOutput ?? '').trim();
  if (!text) return [];
  const lines = text.split('\n');
  /** @type {AgentIssue[]} */
  const issues = [];

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (!line) continue;

    // 1. TypeScript: path(line,col): error TSxxxx: msg
    const tsMatch = /^(.+?)\((\d+),\d+\):\s*error\s+(TS\d+):\s*(.+)$/.exec(line);
    if (tsMatch) {
      const ruleId = tsMatch[3] ?? 'TS';
      const msg = tsMatch[4] ?? line;
      issues.push({
        file: tsMatch[1] ?? stepName,
        line: Number(tsMatch[2] ?? 1),
        rule_id: ruleId,
        what_failed: msg.slice(0, 220),
        fix_hint: hintForRule(ruleId, msg),
      });
      continue;
    }

    // 2. Oxlint: x rule(...): msg + dòng kế ,-[file:line:col]
    const oxMatch = /^(?:x|×|!)\s+([a-z0-9_-]+\([^)]+\)):\s*(.+)$/i.exec(line);
    if (oxMatch) {
      let file = stepName;
      let lineNo = 1;
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const loc = /,-\[([^:\]]+):(\d+):\d+\]/.exec(lines[j] ?? '');
        if (loc) {
          file = loc[1] ?? stepName;
          lineNo = Number(loc[2] ?? 1);
          break;
        }
      }
      const ruleId = oxMatch[1] ?? 'oxlint';
      const msg = oxMatch[2] ?? line;
      issues.push({ file, line: lineNo, rule_id: ruleId, what_failed: msg.slice(0, 220), fix_hint: hintForRule(ruleId, msg) });
      continue;
    }

    // 3. Ruff / path:line:col: CODE msg
    const ruffMatch = /^([^:\s][^:]*\.(?:py|[cm]?js|ts|rs|c)):(\d+):(?:\d+:)?\s*([A-Z]\d+[A-Z0-9]*)\s+(.+)$/.exec(line);
    if (ruffMatch) {
      const ruleId = ruffMatch[3] ?? stepName;
      const msg = ruffMatch[4] ?? line;
      issues.push({
        file: ruffMatch[1] ?? stepName,
        line: Number(ruffMatch[2] ?? 1),
        rule_id: ruleId,
        what_failed: msg.slice(0, 220),
        fix_hint: hintForRule(ruleId, msg),
      });
      continue;
    }

    // 4. Node test / unittest failure
    const testFail = /^(?:not ok \d+ - |FAIL:\s+|ERROR:\s+)(.+)$/.exec(line);
    if (testFail) {
      const msg = testFail[1] ?? line;
      issues.push({
        file: stepName,
        line: 1,
        rule_id: `${stepName}:fail`,
        what_failed: msg.slice(0, 220),
        fix_hint: 'Chạy riêng bài kiểm thất bại trên để xem nguyên nhân gốc.',
      });
    }
  }

  if (!issues.length) {
    const first = lines.find(l => l.trim().length > 0)?.trim() ?? `Bước ${stepName} thất bại.`;
    issues.push({
      file: stepName,
      line: 1,
      rule_id: stepName,
      what_failed: first.slice(0, 220),
      fix_hint: hintForRule(stepName, first),
    });
  }
  return issues;
}

/** Kết xuất 1 dòng JSON siêu gọn theo hợp đồng --agent.
 * @param {{
 *   cmd: string,
 *   ok: boolean,
 *   ms: number,
 *   failedSteps?: readonly string[],
 *   issues?: readonly AgentIssue[],
 *   maxIssues?: number,
 * }} opts
 * @returns {string} */
export function formatAgentReport(opts) {
  const ms = Math.max(0, Math.round(opts.ms));
  if (opts.ok) {
    return JSON.stringify({ status: 'ok', cmd: opts.cmd, ms });
  }
  const all = opts.issues ?? [];
  const cap = opts.maxIssues ?? MAX_DEFAULT_ISSUES;
  const shown = all.slice(0, cap);
  return JSON.stringify({
    status: 'fail',
    cmd: opts.cmd,
    ms,
    failed_steps: [...(opts.failedSteps ?? [])],
    total_errors: all.length,
    shown: shown.length,
    issues: shown,
  });
}

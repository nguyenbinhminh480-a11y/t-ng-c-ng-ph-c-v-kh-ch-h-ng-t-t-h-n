// Lõi chặn lệnh shell lách luật dùng chung cho Claude Code và Cursor (< 50 ms).
// Chặn ghi đè tệp bất biến bằng shell, dùng /tmp, --no-verify, --force, cài gói tự phát và xả ảnh vào kho.
import { checkBashImageLeak } from './image-guard.mjs';

const PROTECTED_TARGETS = [
  'tests/moc.json',
  'web/vendor/fonts/LICENSE',
  'tests/rules.test.js',
  'tests/toolchain.test.js',
  'tests/oracle.js',
  'tools/arch-baseline.json',
  'tools/arch-guard.mjs',
  'tools/capacity.json',
  'tools/proof-gate.mjs',
  'package-lock.json',
  '.claude/rules/',
  '.cursor/rules/',
  '.agent/rules/',
  '.claude/settings.json', '.cursor/hooks.json', '.agents/hooks.json', '.githooks/', 'tools/hooks/',
];

const SHELL_MUTATORS_RE = /\b(?:sed\b[^\n;|&]*(?:\s-[a-zA-Z]*i|--in-place\b)|perl\b[^\n;|&]*\s-[a-zA-Z0-9]*i|awk\b[^\n;|&]*\s-i\b|tee\b|cp\b|mv\b|rm\b|ln\b|install\b|rsync\b|unlink\b|shred\b|patch\b|truncate\b|dd\b|git\b[^\n;|&]*\s(?:checkout|restore)\b|node\b[^\n;|&]*\s(?:-[ep]|--(?:eval|print))\b|python3?\b[^\n;|&]*(?:\s-c\b|\s*<<|\s+-(?:\s|$))|tar\b[^\n;|&]*\s(?:-[a-zA-Z]*x|--extract\b)|unzip\b)|(?:^|[^&])>>?\s*\S/;
const TMP_PATH_RE = /(?:^|[\s"'=:,(<>])\/(?:var\/)?tmp(?:\/|$|[\s"':;,)|&<>])/;
const GIT_NO_VERIFY_RE = /\bgit\b[^\n;|&]*(?:\b(?:commit|push|merge|rebase|am|cherry-pick)\b[^\n;|&]*--no-v(?:e(?:r(?:i(?:f(?:y)?)?)?)?)?\b|\bcommit\b[^\n;|&]*\s-[aAsSvqem]*n[mqsSv]?(?:[\s"'=]|$)|core\.hooks[Pp]ath\b)/;
const GIT_FORCE_PUSH_RE = /\bgit\b[^\n;|&]*\bpush\b[^\n;|&]*(?:--force\b|\s-[a-zA-Z0-9]*f[a-zA-Z0-9]*(?:\s|$)|\s['"]?\+\S)/;
const UNMANAGED_INSTALL_RE = /\b(?:npm\b[^\n;|&]*\s(?:install|i|add)\b|npm\b(?![^\n;|&]*--ignore-scripts\b)[^\n;|&]*\sci\b|(?:yarn|pnpm|bun)\b[^\n;|&]*\s(?:add|install|i)\b|pip3?\s+install\b)/;

/** Kiểm tra một câu lệnh shell trước khi thực thi.
 * @param {string} command
 * @param {{ rootDir?: string, homeDir?: string }} [opts]
 * @returns {{ ok: boolean, violations: string[] }} */
export function checkBashCommand(command, opts = {}) {
  /** @type {string[]} */
  const violations = [];
  const cmd = String(command ?? '').trim();
  if (!cmd) return { ok: true, violations };

  if (TMP_PATH_RE.test(cmd.replaceAll(/['"\\]/g, '').replaceAll(/\/+(?:\.\/+)*/g, '/'))) {
    violations.push('Cấm dùng /tmp trong lệnh shell; hãy dùng thư mục scratch ngoài repo và dọn sạch sau khi xong.');
  }

  if (GIT_NO_VERIFY_RE.test(cmd)) {
    violations.push('Cấm chạy git commit --no-verify / -n bỏ qua móc kiểm định.');
  }

  if (GIT_FORCE_PUSH_RE.test(cmd)) {
    violations.push('Cấm chạy git push --force / -f.');
  }

  if (UNMANAGED_INSTALL_RE.test(cmd)) {
    violations.push('Cấm cài thêm gói không kiểm soát (npm/yarn/pnpm/bun/pip install); chỉ dùng npm ci --ignore-scripts khi đã được duyệt.');
  }

  if (SHELL_MUTATORS_RE.test(cmd)) {
    for (const target of PROTECTED_TARGETS) {
      if (cmd.replaceAll(/['"\\]/g, '').replaceAll(/\/+(?:\.\/+)*/g, '/').includes(target)) {
        violations.push(`Cấm dùng lệnh shell chỉnh/ghi đè tệp được bảo vệ "${target}".`);
      }
    }
  }

  const imgLeak = checkBashImageLeak(cmd, opts);
  if (!imgLeak.ok) {
    violations.push(...imgLeak.violations);
  }

  return { ok: violations.length === 0, violations };
}

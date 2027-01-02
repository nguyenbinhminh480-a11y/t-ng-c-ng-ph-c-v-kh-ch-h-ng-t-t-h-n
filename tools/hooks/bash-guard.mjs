// Lõi chặn lệnh shell lách luật dùng chung cho 4 Harness (< 50 ms).
// Chặn ghi đè tệp bất biến/manifest bằng shell, đọc .env/printenv, dùng /tmp, --no-verify, --force, cài gói tự phát và xả ảnh vào kho.
import { readCircuitState } from './circuit-breaker.mjs';
import { checkBashImageLeak } from './image-guard.mjs';
import { DEPENDENCY_MANIFEST_FILES } from './policy-gates.mjs';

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
  '.claude/rules/',
  '.cursor/rules/',
  '.agent/rules/',
  '.claude/settings.json', '.claude/settings.local.json', '.cursor/hooks.json', '.agents/hooks.json', '.codex/config.toml', 'CLAUDE.md', 'GEMINI.md', '.agent/workflows/kiem-dinh.md', '.githooks/', 'tools/hooks/', 'tools/sast/', 'tools/build_lib/', 'tools/sast.mjs', 'tools/affected.mjs', 'tools/arch-map.mjs', 'tools/arch-map-polyglot.mjs', 'tools/pr-proof.mjs', 'tools/agent-report.mjs', 'tools/codec.mjs', 'tools/codec.py', 'tools/build.py', 'tools/ci-plan.mjs', 'tools/stamp.mjs', 'tools/check.mjs', 'tools/typecheck.mjs', 'tools/sync-agents.mjs', 'tools/build-web.mjs', 'tools/build-web/safety.mjs', 'tools/build-web/budget.mjs', 'tools/serve.mjs', 'tools/serve-http.mjs', 'tools/assets.mjs', 'tools/after.mjs', 'tools/make-auth.mjs', 'tools/install-browser.mjs', 'tools/fetch.py', 'tools/verify.py', 'tools/vendor.py', 'tools/kernel/build.mjs', 'tools/kernel/rust-build.mjs', 'tools/kernel/justfile', 'tools/kernel/rust_agent_gate.py', 'tools/kernel/gate/', 'tools/kernel/rust/rust-toolchain.toml', 'tools/kernel/rust/build.rs', 'tools/tls.mjs', 'tools/tls/cert.mjs', 'tools/tls/probe.mjs', '.oxlintrc.json', 'ruff.toml', '.github/workflows/', 'tsconfig.', 'tests/contracts.test.js',
];
const AGENT_STATE_TARGETS = ['.cache/agent/', '.cache/agent/task-spec.json', '.cache/agent/circuit-state.json'];
const AGENT_STATE_CLI_RE = /\b(?:circuit-breaker\.mjs\b[^\n;|&]*--reset\b|task-spec\.mjs\b[^\n;|&]*--clear\b|pr-proof\.mjs\b[^\n;|&]*--clear-spec\b)/;

const SHELL_MUTATORS_RE = /\b(?:sed\b[^\n;|&]*(?:\s-[a-zA-Z]*i|--in-place\b)|perl\b[^\n;|&]*(?:\s-[a-zA-Z0-9]*[ieE]|\s*<<|\s+-(?:\s|$))|awk\b[^\n;|&]*\s-i\b|find\b[^\n;|&]*\s-delete\b|tee\b|cp\b|mv\b|rm\b|ln\b|chmod\b|install\b|rsync\b|unlink\b|shred\b|patch\b|truncate\b|dd\b|git\b[^\n;|&]*\s(?:checkout(?:-index)?|restore|apply|reset|clean)\b|(?:node|bun)\b[^\n;|&]*(?:\s(?:-[a-zA-Z]*[ep]|--(?:eval|print))\b|\s*<<|\s+-(?:\s|$))|deno\b[^\n;|&]*\seval\b|(?:python3?|ruby)\b[^\n;|&]*(?:\s-[a-zA-Z]*[ce]\b|\s*<<|\s+-(?:\s|$))|tar\b[^\n;|&]*\s(?:-[a-zA-Z]*x|--extract\b)|unzip\b|curl\b[^\n;|&]*(?:\s-[a-zA-Z]*[oO]|--output\b)|wget\b[^\n;|&]*(?:\s-[a-zA-Z]*O|--output-document\b))|&?>>?\|?\s*(?!&(?:\d+|-)(?:$|\s|[;|&)]))[^\s;|&)]/;
const TMP_PATH_RE = /(?:^|[\s"'=:,(<>])\/(?:var\/)?tmp(?:\/|$|[\s"':;,)|&<>])/;
const GIT_NO_VERIFY_RE = /\bgit\b[^\n;|&]*(?:\b(?:commit|push|merge|rebase|am|cherry-pick)\b[^\n;|&]*--no-v(?:e(?:r(?:i(?:f(?:y)?)?)?)?)?\b|\bcommit\b[^\n;|&]*\s-[aAeioOpqsSuvz]*n[aAeioOpqsSuvzm]*(?:[\s"'=]|$)|core\.hooks[Pp]ath\b)/;
const GIT_FORCE_PUSH_RE = /\bgit\b[^\n;|&]*\bpush\b[^\n;|&]*(?:--force\b|\s-[a-zA-Z0-9]*f[a-zA-Z0-9]*(?:\s|$)|\s['"]?\+\S)/;
const UNMANAGED_INSTALL_RE = /\b(?:npm\b[^\n;|&]*\s(?:install|i|add|exec|x|update|upgrade|uninstall|rm|remove|link|rebuild)\b|npm\b(?![^\n;|&]*--ignore-scripts\b)[^\n;|&]*\sci\b|(?:npx|bunx|uvx|pipx)\b|(?:yarn|pnpm|bun)\b[^\n;|&]*\s(?:add|install|i|dlx)\b|(?:pip3?\s+install|uv\s+(?:pip\s+install|add|tool\s+(?:run|install)))\b|cargo\s+(?:add|update|install)\b)/;
const ENV_DUMP_RE = /(?:^|(?:[;&|({\n\r`]|\b(?:ba|z|da|k)?sh\b[^\n;|&]*\s-[a-z]*c)\s*)(?:(?:(?:command|exec|builtin)\s+)?(?:(?:\/[\w.-]+)+\/)?(?:printenv\b|env(?:[ \t]*(?:$|[|;&>)}\n\r`])|\s+(?:-[a-zA-Z0-9]*[0u]|--(?:null|unset\b)|--(?:\s|$))))|(?:builtin\s+)?(?:(?:export|set)(?:[ \t]*(?:$|[|;&>)}\n\r`])|\s+-p\b)|(?:declare|typeset)\s+-[a-zA-Z]*[px]\b|compgen\s+-e\b))|\b(?:node|bun|deno)\b[\s\S]*\b(?:(?:process|Bun|Deno)(?:\.env|\[env\])|Reflect\.get\s*\(\s*(?:process|Bun|Deno)\s*,\s*env\b)|\bpython3?\b[\s\S]*\bos\.(?:environ|getenv)b?\b|\b(?:perl|ruby)\b[^\n]*\bENV\b|\b[gm]?awk\b[^\n]*\bENVIRON\b|\bjq\b[^\n]*\benv\b|\/proc\/[^\s;|&<>]+\/environ\b/;
const DOTENV_PATH_RE = /(?:^|[\s"'=:,(<>/])\.(?:env(?!\.example(?=$|[\s"':;,)|&<>]))|en(?:[*?{]|\[[^\]]*\])|(?:e(?:[*?{]|\[[^\]]*\])|(?:[*?{]|\[[^\]]*\])n)v|[*?{]env)/;
const PIPE_EXEC_RE = /\b(?:curl|wget|base64\b[^\n;|&]*(?:\s-[a-zA-Z]*[dD]|--decode\b)|xxd\b[^\n;|&]*\s-[a-zA-Z]*r)\b[^\n;|&]*\|[^\n;|&]*\b(?:(?:ba|z|da|k|a)?sh|node|bun|deno|python3?|perl|ruby)\b|(?:(?:^|[\s;|&(])\.\s+|\b(?:(?:ba|z|da|k|a)?sh|source|eval|node|bun|deno|python3?|perl|ruby)\b[^\n;|&]*)(?:<\s*\(|\$\(|`)[^\n;)]*\b(?:curl|wget|base64\b[^\n;|&]*(?:\s-[a-zA-Z]*[dD]|--decode\b)|xxd\b[^\n;|&]*\s-[a-zA-Z]*r)\b/;
/** @param {string} s @param {string} t */
const matchTarget = (s, t) => s.includes(t) || (t.endsWith('/') && new RegExp(`(?:^|[\\s=:,(<>/])${t.slice(0, -1).replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s:;,)|&<>])`).test(s));

/** Kiểm tra một câu lệnh shell trước khi thực thi.
 * @param {string} command
 * @param {{ rootDir?: string, homeDir?: string, allowDependencyEdit?: boolean, allowTaskSpecEdit?: boolean }} [opts]
 * @returns {{ ok: boolean, violations: string[] }} */
export function checkBashCommand(command, opts = {}) {
  /** @type {string[]} */
  const violations = [];
  const cmd = String(command ?? '').trim();
  if (!cmd) return { ok: true, violations };
  let normCmd = cmd.replaceAll(/(^|\s)(-[a-zA-Z0-9]+)(?=['"])/g, '$1$2 ').replaceAll(/['"\\]/g, '').replaceAll(/\/+(?:\.\/+)*/g, '/');
  for (let prev = ''; prev !== normCmd;) { prev = normCmd; normCmd = normCmd.replaceAll(/(^|[\s=:,(<>/])(?![.]{1,2}\/)[^\s"'=:,(<>/]+\/\.\.(?:\/|(?=$|[\s:;,)|&<>]))/g, '$1'); }

  if (TMP_PATH_RE.test(normCmd)) {
    violations.push('Cấm dùng /tmp trong lệnh shell; hãy dùng thư mục scratch ngoài repo và dọn sạch sau khi xong.');
  }
  if (GIT_NO_VERIFY_RE.test(normCmd)) {
    violations.push('Cấm chạy git commit --no-verify / -n bỏ qua móc kiểm định.');
  }
  if (GIT_FORCE_PUSH_RE.test(normCmd)) {
    violations.push('Cấm chạy git push --force / -f.');
  }
  if (UNMANAGED_INSTALL_RE.test(normCmd)) {
    violations.push('Cấm cài/cập nhật gói không kiểm soát (npm/yarn/pnpm/bun/pip/cargo add); chỉ dùng npm ci --ignore-scripts khi đã duyệt.');
  }
  if (ENV_DUMP_RE.test(normCmd) || DOTENV_PATH_RE.test(normCmd)) {
    violations.push('Cổng 12: cấm đọc tệp .env hoặc xuất biến môi trường nhạy cảm qua shell (chỉ cho phép .env.example).');
  }
  if (PIPE_EXEC_RE.test(normCmd)) violations.push('Cổng 12: cấm tải mã từ xa rồi dẫn ống thực thi trực tiếp qua shell/trình thông dịch.');

  if (SHELL_MUTATORS_RE.test(normCmd)) {
    const circuit = readCircuitState(opts.rootDir);
    if (circuit.tripped) violations.push(circuit.card);
    for (const target of PROTECTED_TARGETS) {
      if (matchTarget(normCmd, target)) {
        violations.push(`Cấm dùng lệnh shell chỉnh/ghi đè tệp được bảo vệ "${target}".`);
      }
    }
    const allowDep = opts.allowDependencyEdit ?? process.env['ALLOW_DEPENDENCY_EDIT'] === '1';
    if (!allowDep) {
      for (const dep of DEPENDENCY_MANIFEST_FILES) {
        if (normCmd.includes(dep)) {
          violations.push(`Cổng 12: cấm dùng shell chỉnh/ghi đè manifest dependency "${dep}" khi thiếu ALLOW_DEPENDENCY_EDIT=1.`);
        }
      }
    }
    const allowSpec = opts.allowTaskSpecEdit ?? process.env['ALLOW_TASK_SPEC_EDIT'] === '1';
    if (!allowSpec) {
      for (const st of AGENT_STATE_TARGETS) {
        if (matchTarget(normCmd, st)) {
          violations.push(`Cổng 12: cấm dùng shell xóa/sửa trạng thái "${st}" khi thiếu ALLOW_TASK_SPEC_EDIT=1.`);
        }
      }
    }
  }
  if (!(opts.allowTaskSpecEdit ?? process.env['ALLOW_TASK_SPEC_EDIT'] === '1') && AGENT_STATE_CLI_RE.test(normCmd)) violations.push('Cổng 12: cấm tự chạy --reset/--clear/--clear-spec mở khóa trạng thái Agent khi thiếu ALLOW_TASK_SPEC_EDIT=1.');
  if (/(?:^|[\s;|&(])(?:ALLOW_(?:DEPENDENCY_EDIT|INVARIANT_COEDIT|TEST_RELAX|TASK_SPEC_EDIT)|MINHNO1_(?:SCALE_TARGET|LOCK_TESTS|SCOPE_FILES))\s*=/.test(normCmd)) violations.push('Cổng 12: cấm AI tự gán biến môi trường mở khóa đặc quyền bảo mật (ALLOW_*/MINHNO1_*) trong lệnh shell.');

  const imgLeak = checkBashImageLeak(cmd, opts);
  if (!imgLeak.ok) violations.push(...imgLeak.violations);

  return { ok: violations.length === 0, violations };
}

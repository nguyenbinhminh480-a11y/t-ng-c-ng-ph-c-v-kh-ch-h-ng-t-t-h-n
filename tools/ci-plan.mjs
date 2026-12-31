// Bộ lập kế hoạch CI fail-closed theo tệp thay đổi (dùng chung cho GitHub Actions và tools/affected.mjs).
//   node tools/ci-plan.mjs [--base <sha>] [--head <sha>] [--event <name>] [--files <a,b>] [--github-output <path>] [--format=json]
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** @typedef {{
 *   full: boolean,
 *   runStatic: boolean,
 *   runJs: boolean,
 *   runPy: boolean,
 *   runWeb: boolean,
 *   runAnh: boolean,
 *   runNguon: boolean,
 *   runRustParity: boolean,
 *   runDeploy: boolean,
 *   docsOnly: boolean,
 *   reason: string,
 *   changedCount: number,
 * }} CiPlan */

const ZERO_SHA = /^0+$/;
const DOCS_ONLY_RE = /^(?:(?:README|CLAUDE|GEMINI|ARCHITECTURE|AGENTS)\.md|(?:web\/js\/(?:core|io|service|ui)|tools|tests)\/AGENTS\.md|(?:docs|\.claude\/(?:rules|skills)|\.cursor\/rules|\.agent\/(?:rules|workflows))\/.+|\.github\/CODEOWNERS)$/;
const KNOWN_FILE_RE = /^(?:(?:web|tools|tests|types|docs|\.github|\.claude|\.cursor|\.codex|\.agent|\.agents|\.githooks)\/.+|(?:README|CLAUDE|GEMINI|ARCHITECTURE|AGENTS)\.md|package(?:-lock)?\.json|tsconfig(?:\.[a-z]+)?\.json|\.oxlintrc\.json|ruff\.toml|\.gitignore|\.env\.example)$/;
const FULL_TRIGGER_RE = /^(?:package(?:-lock)?\.json|tools\/(?:assets\.json|ci-plan\.mjs)|\.github\/workflows\/check\.yml)$/;
const DEPLOY_TRIGGER_RE = /^(?:web\/.+|tools\/(?:build-web|sast)(?:\.mjs|\/.+)|tools\/(?:stamp|make-auth)\.mjs|tools\/assets\.json|tools\/kernel\/.+|package(?:-lock)?\.json|\.github\/workflows\/pages\.yml)$/;
const ANH_TRIGGER_RE = /^(?:web\/js\/core\/(?:reader(?:\.js|\/.+)|match(?:-[\w-]+)?\.js|score\.js|shape\.js|kernel(?:-code)?\.js|fft\.js|codec\.js|frame\.js|candles\.js|context\.js|ds\.js)|tools\/kernel\/.+|tests\/bench\/.+|tests\/moc\.json|tools\/assets\.json|package(?:-lock)?\.json|\.github\/workflows\/check\.yml)$/;
const NGUON_TRIGGER_RE = /^(?:tools\/kernel\/.+|tools\/vendor(?:\.py|\.json)|tools\/requirements-fonts\.txt|web\/vendor\/.+|tests\/bench\/vendor\/.+|\.github\/workflows\/check\.yml)$/;
const RUST_PARITY_TRIGGER_RE = /^(?:tools\/kernel\/rust\/.+|tools\/kernel\/rust-build\.mjs|\.github\/workflows\/check\.yml)$/;
const PY_TRIGGER_RE = /(?:\.py$|^ruff\.toml$|^tools\/requirements(?:-[\w-]+)?\.txt$|^tests\/conformance\/.+|^\.github\/workflows\/check\.yml$)/;
const WEB_TRIGGER_RE = /^(?:web\/.+|tools\/build-web(?:\.mjs|\/.+)|tools\/stamp\.mjs|tools\/serve(?:-http)?\.mjs|tools\/assets\.json|tools\/install-browser\.mjs|tests\/e2e(?:\.cjs|\/.+)|tests\/site\.cjs|tests\/fake-binance\.js|tests\/fixtures\/.+|package(?:-lock)?\.json|\.github\/workflows\/check\.yml)$/;

/** Tạo kế hoạch chạy đủ 100% (fail-closed).
 * @param {string} reason @param {number} changedCount @returns {CiPlan} */
function fullPlan(reason, changedCount) {
  return {
    full: true,
    runStatic: true,
    runJs: true,
    runPy: true,
    runWeb: true,
    runAnh: true,
    runNguon: true,
    runRustParity: true,
    runDeploy: true,
    docsOnly: false,
    reason,
    changedCount,
  };
}

/** Phân loại tập tệp thay đổi thành kế hoạch CI fail-closed.
 * @param {readonly string[] | null} changedFiles @param {{ eventName?: string }} [opts] @returns {CiPlan} */
export function planCi(changedFiles, opts = {}) {
  const eventName = opts.eventName ?? 'push';
  if (eventName === 'workflow_dispatch') {
    return fullPlan('workflow_dispatch luôn chạy đủ 100%', changedFiles?.length ?? 0);
  }
  if (!Array.isArray(changedFiles)) {
    return fullPlan('không xác định được danh sách tệp thay đổi (fail-closed)', 0);
  }
  const files = [...new Set(changedFiles.map(f => f.trim().replaceAll('\\', '/').replace(/^\.\//, '')).filter(Boolean))].sort();
  if (!files.length) {
    return fullPlan('danh sách tệp thay đổi rỗng (fail-closed)', 0);
  }

  for (const rel of files) {
    if (!KNOWN_FILE_RE.test(rel)) {
      return fullPlan(`tệp ngoài bảng phân loại: ${rel} (fail-closed)`, files.length);
    }
    if (FULL_TRIGGER_RE.test(rel)) {
      return fullPlan(`tệp nền tảng thay đổi: ${rel}`, files.length);
    }
  }

  const docsOnly = files.every(rel => DOCS_ONLY_RE.test(rel));
  if (docsOnly) {
    return {
      full: false,
      runStatic: true,
      runJs: true,
      runPy: false,
      runWeb: false,
      runAnh: false,
      runNguon: false,
      runRustParity: false,
      runDeploy: false,
      docsOnly: true,
      reason: 'chỉ thay đổi tài liệu/hướng dẫn AI',
      changedCount: files.length,
    };
  }

  const runDeploy = files.some(rel => DEPLOY_TRIGGER_RE.test(rel));
  const runAnh = files.some(rel => ANH_TRIGGER_RE.test(rel));
  const runNguon = files.some(rel => NGUON_TRIGGER_RE.test(rel));
  const runRustParity = files.some(rel => RUST_PARITY_TRIGGER_RE.test(rel));
  const runPy = files.some(rel => PY_TRIGGER_RE.test(rel));
  const runWeb = runDeploy || files.some(rel => WEB_TRIGGER_RE.test(rel));

  /** @type {string[]} */
  const tags = [];
  if (runDeploy) tags.push('deploy');
  if (runWeb) tags.push('web');
  if (runAnh) tags.push('anh');
  if (runNguon) tags.push('nguon');
  if (runRustParity) tags.push('rust-parity');
  if (runPy) tags.push('py');

  return {
    full: false,
    runStatic: true,
    runJs: true,
    runPy,
    runWeb,
    runAnh,
    runNguon,
    runRustParity,
    runDeploy,
    docsOnly: false,
    reason: tags.length ? `chạy chọn lọc (${tags.join(', ')})` : 'chỉ thay đổi công cụ/kiểm thử JS nội bộ',
    changedCount: files.length,
  };
}

/** Lấy danh sách tệp thay đổi giữa base và head qua git diff; trả về null nếu không xác định chắc chắn.
 * @param {string | undefined} base @param {string | undefined} head @param {string} [rootDir] @returns {string[] | null} */
export function diffChangedFiles(base, head, rootDir = ROOT) {
  const b = (base ?? '').trim();
  const h = (head ?? 'HEAD').trim() || 'HEAD';
  if (!b || ZERO_SHA.test(b)) return null;
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${b}...${h}`], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const list = out.split('\n').map(s => s.trim()).filter(Boolean);
    return list.length ? list : null;
  } catch {
    return null;
  }
}

/** Định dạng kế hoạch thành các dòng key=value cho $GITHUB_OUTPUT.
 * @param {CiPlan} plan @returns {string} */
export function formatGithubOutputs(plan) {
  return [
    `full=${plan.full}`,
    `run_static=${plan.runStatic}`,
    `run_js=${plan.runJs}`,
    `run_py=${plan.runPy}`,
    `run_web=${plan.runWeb}`,
    `run_anh=${plan.runAnh}`,
    `run_nguon=${plan.runNguon}`,
    `run_rust_parity=${plan.runRustParity}`,
    `run_deploy=${plan.runDeploy}`,
    `docs_only=${plan.docsOnly}`,
    `changed_count=${plan.changedCount}`,
  ].join('\n') + '\n';
}

if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  /** @param {string} flag */
  const valueOf = flag => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : undefined;
  };
  const asJson = args.includes('--json') || args.includes('--format=json');
  const eventName = valueOf('--event') ?? process.env['GITHUB_EVENT_NAME'] ?? 'push';
  const filesArg = valueOf('--files');
  const filesFrom = valueOf('--files-from');
  const baseSha = valueOf('--base');
  const headSha = valueOf('--head');
  const githubOut = valueOf('--github-output');

  /** @type {string[] | null} */
  let changed;
  if (filesArg !== undefined) {
    changed = filesArg.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
  } else if (filesFrom) {
    try {
      changed = readFileSync(filesFrom, 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
    } catch {
      changed = null;
    }
  } else {
    changed = diffChangedFiles(baseSha, headSha, ROOT);
  }

  const plan = planCi(changed, { eventName });
  if (githubOut) appendFileSync(githubOut, formatGithubOutputs(plan), 'utf8');
  if (asJson) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    console.log(`CI plan (${plan.changedCount} tệp): ${plan.reason} | static=${plan.runStatic} js=${plan.runJs} py=${plan.runPy} web=${plan.runWeb} anh=${plan.runAnh} nguon=${plan.runNguon} deploy=${plan.runDeploy}`);
  }
}

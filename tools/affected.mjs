// Chạy kiểm thử chọn lọc theo đồ thị phụ thuộc thực tế (Affected-Only Execution):
//   node tools/affected.mjs [--base <ref>] [--dry-run] [--format=json]
// Kết hợp git diff + tools/arch-map.mjs để chỉ chạy đúng các bài kiểm bị ảnh hưởng trong ~2–4 giây.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { extractIssues, formatAgentReport } from './agent-report.mjs';
import { analyzeImpact } from './arch-map.mjs';
import { planCi } from './ci-plan.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Lấy danh sách tệp thay đổi so với một mốc Git (hoặc working tree hiện tại).
 * @param {string} [baseRef] @param {string} [rootDir] @returns {string[]} */
export function listChangedFiles(baseRef, rootDir = ROOT) {
  /** @type {Set<string>} */
  const files = new Set();
  if (baseRef) {
    const out = execFileSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const line of out.split('\n').map(s => s.trim()).filter(Boolean)) files.add(line);
    return [...files].sort();
  }
  const status = execFileSync('git', ['status', '--porcelain'], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const line of status.split('\n')) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const parts = raw.split(' -> ').map(s => s.replaceAll(/^"|"$/g, ''));
    for (const p of parts) if (p) files.add(p);
  }
  return [...files].sort();
}

/** Tính danh sách bài kiểm thử JS và Python cần chạy cho một tập tệp thay đổi.
 * @param {readonly string[]} changed @param {string} [rootDir] */
export function selectAffectedTests(changed, rootDir = ROOT) {
  /** @type {Set<string>} */
  const jsTests = new Set();
  const ci = changed.length ? planCi(changed, { eventName: 'push' }) : null;
  let runPython = ci?.runPy ?? false;
  let runFast = false;

  for (const rel of changed) {
    if (rel.startsWith('web/') || rel.startsWith('tools/') || rel.startsWith('types/') || rel.startsWith('tests/')) {
      runFast = true;
    }
    if (rel.endsWith('.py') || rel.startsWith('tests/conformance/') || rel === 'ruff.toml') {
      runPython = true;
    }
    if (rel.startsWith('tests/conformance/')) {
      jsTests.add('tests/conformance.test.js');
    }
    if (rel === 'AGENTS.md' || rel.endsWith('/AGENTS.md') || rel.startsWith('docs/') || rel.startsWith('.github/') || rel === 'package.json') {
      jsTests.add('tests/rules.test.js');
    }
    if (rel === 'tools/capacity.json' || rel === 'tools/proof-gate.mjs' || rel === 'tools/arch-guard.mjs' || rel === 'tools/arch-baseline.json' || rel.startsWith('tools/hooks/')) {
      jsTests.add('tests/gate-canaries.test.js');
      jsTests.add('tests/arch-guard.test.js');
      jsTests.add('tests/hooks.test.js');
    }
    if (rel.startsWith('types/')) {
      jsTests.add('tests/toolchain.test.js');
    }
    if (/^tests\/.*\.test\.js$/.test(rel) && existsSync(path.join(rootDir, rel))) {
      jsTests.add(rel);
      continue;
    }
    const impact = analyzeImpact(rel, rootDir);
    if (impact.ok) {
      for (const t of impact.relatedTests) {
        if (/^tests\/.*\.test\.js$/.test(t) && existsSync(path.join(rootDir, t))) jsTests.add(t);
      }
    }
  }

  return {
    changed: [...changed],
    runFast,
    runPython,
    runWeb: ci?.runWeb ?? false,
    runAnh: ci?.runAnh ?? false,
    runDeploy: ci?.runDeploy ?? false,
    jsTests: [...jsTests].sort(),
  };
}

if (import.meta.filename === process.argv[1]) {
  const rawArgs = process.argv.slice(2);
  const asAgent = rawArgs.includes('--agent');
  const asJson = !asAgent && (rawArgs.includes('--json') || rawArgs.includes('--format=json'));
  const silent = asAgent || asJson;
  const dryRun = rawArgs.includes('--dry-run');
  const baseIdx = rawArgs.indexOf('--base');
  const baseRef = baseIdx !== -1 ? rawArgs[baseIdx + 1] : undefined;

  const changed = listChangedFiles(baseRef, ROOT);
  const plan = selectAffectedTests(changed, ROOT);

  if (dryRun) {
    if (asJson || asAgent) console.log(JSON.stringify(plan, null, asAgent ? 0 : 2));
    else {
      console.log(`Tệp thay đổi (${plan.changed.length}): ${plan.changed.join(', ') || '(trống)'}`);
      console.log(`Kiểm nhanh (oxlint/tsc/ruff/arch-guard): ${plan.runFast ? 'có' : 'không'}`);
      console.log(`Bài kiểm JS (${plan.jsTests.length}): ${plan.jsTests.join(' ') || '(không có)'}`);
      console.log(`Bài kiểm Python: ${plan.runPython ? 'có' : 'không'} | E2E web: ${plan.runWeb ? 'có' : 'không'} | Đọc ảnh: ${plan.runAnh ? 'có' : 'không'} | Deploy Pages: ${plan.runDeploy ? 'có' : 'không'}`);
    }
    process.exit(0);
  }

  const t0 = Date.now();
  /** @type {Array<{ label: string, ok: boolean, ms: number, output: string }>} */
  const steps = [];
  /** @param {string} label @param {string} bin @param {string[]} args */
  const runOne = (label, bin, args) => {
    const s = Date.now();
    try {
      execFileSync(bin, args, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: silent ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
      });
      steps.push({ label, ok: true, ms: Date.now() - s, output: '' });
    } catch (e) {
      const err = /** @type {{ stdout?: string | Buffer, stderr?: string | Buffer, message?: string }} */ (e);
      const output = `${String(err.stdout ?? '')}\n${String(err.stderr ?? '')}`.trim() || String(err.message ?? e);
      steps.push({ label, ok: false, ms: Date.now() - s, output });
      process.exitCode = 1;
    }
  };

  if (plan.runFast) {
    runOne('fast', process.execPath, ['tools/check.mjs', 'oxlint', 'tsc', 'ruff']);
    runOne('arch-guard', process.execPath, ['tools/arch-guard.mjs']);
    runOne('sync-agents', process.execPath, ['tools/sync-agents.mjs', '--check']);
  }
  if (plan.jsTests.length) {
    runOne('js-affected', process.execPath, [
      '--test',
      '--test-timeout=30000',
      `--test-concurrency=${availableParallelism()}`,
      ...plan.jsTests,
    ]);
  }
  if (plan.runPython) {
    runOne('py', 'python3', ['-m', 'unittest', 'tests/test_build.py']);
  }

  const ok = steps.every(s => s.ok);
  const ms = Date.now() - t0;
  if (asAgent) {
    const failed = steps.filter(s => !s.ok);
    const issues = failed.flatMap(s => extractIssues(s.label, s.output));
    console.log(formatAgentReport({ cmd: 'affected', ok, ms, failedSteps: failed.map(s => s.label), issues }));
  } else if (asJson) {
    console.log(JSON.stringify({ ok, durationMs: ms, plan, steps }, null, 2));
  } else {
    console.log(
      `${ok ? 'ĐẠT' : 'HỎNG'} affected (${plan.jsTests.length} tệp JS${plan.runPython ? ' + Python' : ''}) trong ${(ms / 1000).toFixed(1)} giây.`,
    );
  }
}

// Adapter Claude Code Stop hook: kiểm chốt đồng bộ AGENTS.md, oxlint và typecheck 6 cấu hình trước khi kết thúc.
// Luôn kiểm input.stop_hook_active đầu tiên để tránh vòng lặp vô hạn.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isCircuitTripped } from './circuit-breaker.mjs';
import { ROOT } from './gates.mjs';

const OXLINT_BIN = path.join(ROOT, 'node_modules', '.bin', 'oxlint');

/** @param {string} bin @param {readonly string[]} args @param {string} cwd @param {{ optional?: boolean }} [opts] */
function runStep(bin, args, cwd, opts = {}) {
  try {
    execFileSync(bin, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    return null;
  } catch (e) {
    const err = /** @type {{ code?: string, stdout?: string | Buffer, stderr?: string | Buffer, message?: string }} */ (e);
    if (opts.optional && err.code === 'ENOENT') return null;
    return `${String(err.stdout ?? '')}\n${String(err.stderr ?? '')}`.trim() || String(err.message ?? e);
  }
}

/** @param {Record<string, unknown>} input @param {{ rootDir?: string, checks?: Array<{ label: string, run: () => string | null }> }} [opts] */
export function evaluateStopGate(input, opts = {}) {
  // Bắt buộc kiểm stop_hook_active trước mọi thứ để tránh vòng lặp dừng vô hạn.
  if (input['stop_hook_active'] === true) return null;

  const rootDir = opts.rootDir ?? ROOT;
  // Khi mạch ngắt Ping-Pong đã bật, nhường dừng sạch để Agent giao Human Escalation Card cho người dùng.
  if (isCircuitTripped(rootDir)) return null;
  const checks = opts.checks ?? [
    {
      label: 'sync-agents --check',
      run: () => runStep(process.execPath, ['tools/sync-agents.mjs', '--check'], rootDir),
    },
    {
      label: 'arch-guard',
      run: () => runStep(process.execPath, ['tools/arch-guard.mjs'], rootDir),
    },
    ...(existsSync(OXLINT_BIN)
      ? [{
          label: 'oxlint',
          run: () => runStep(OXLINT_BIN, ['-c', '.oxlintrc.json', '--deny-warnings', '--report-unused-disable-directives-severity=error', 'web/js', 'web/sw.js', 'tests', 'tools'], rootDir),
        }]
      : []),
    {
      label: 'ruff',
      run: () => runStep('ruff', ['check', '.'], rootDir, { optional: true }),
    },
    {
      label: 'typecheck 6/6',
      run: () => runStep(process.execPath, ['tools/typecheck.mjs'], rootDir),
    },
    { label: 'rust-audit', run: () => runStep(process.execPath, ['tools/kernel/rust-build.mjs', '--audit'], rootDir) },
    { label: 'kernel-audit', run: () => runStep(process.execPath, ['tools/kernel/build.mjs', '--audit'], rootDir) },
    { label: 'proof-gate', run: () => runStep(process.execPath, ['tools/proof-gate.mjs'], rootDir) },
  ];

  /** @type {string[]} */
  const failures = [];
  for (const step of checks) {
    const err = step.run();
    if (err) failures.push(`[${step.label}]\n${err.slice(0, 1200)}`);
  }

  if (failures.length) {
    return {
      decision: 'block',
      reason: `Chưa thể kết thúc phiên — còn lỗi kiểm định:\n${failures.join('\n\n')}`,
    };
  }
  return null;
}

if (import.meta.filename === process.argv[1]) {
  try {
    const raw = readFileSync(0, 'utf8').trim();
    const input = raw ? /** @type {Record<string, unknown>} */ (JSON.parse(raw)) : {};
    const out = evaluateStopGate(input);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({
      decision: 'block',
      reason: `Lỗi nội bộ stop-gate hook: ${e instanceof Error ? e.message : String(e)}`,
    })}\n`);
  }
}

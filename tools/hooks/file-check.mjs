// Lõi kiểm tra tức thời sau khi sửa tệp (dùng chung cho Claude Code, Cursor và Git pre-commit).
// Chạy oxlint + tsc đúng tầng cho .js/.mjs/.cjs, ruff cho .py, và auditKernelSource cho scan.c.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { auditKernelSource } from '../kernel/build.mjs';
import { auditRustKernelSource } from '../kernel/rust-build.mjs';
import { ROOT, toRelPath } from './gates.mjs';
import { checkImageBlobPolicy } from './image-policy.mjs';

const OXLINT_BIN = path.join(ROOT, 'node_modules', '.bin', 'oxlint');
const TSC_BIN = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/** Ánh xạ đường dẫn tệp JS về đúng tệp tsconfig của tầng tương ứng.
 * @param {string} rel @returns {string | null} */
export function tsconfigForFile(rel) {
  if (rel.startsWith('web/js/core/')) return 'tsconfig.core.json';
  if (rel.startsWith('web/js/io/')) return 'tsconfig.io.json';
  if (rel.startsWith('web/js/service/')) return 'tsconfig.service.json';
  if (rel === 'web/js/worker.js' || rel === 'web/sw.js') return 'tsconfig.worker.json';
  if (rel.startsWith('web/js/')) return 'tsconfig.json';
  if (rel.startsWith('tools/')) return 'tsconfig.tools.json';
  return null;
}

/** Chạy lệnh con an toàn bằng execFileSync (không mở shell).
 * @param {string} bin @param {readonly string[]} args @param {string} cwd
 * @returns {{ ok: boolean, output: string, missing?: boolean }} */
function runTool(bin, args, cwd) {
  try {
    const out = execFileSync(bin, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    return { ok: true, output: out.trim() };
  } catch (e) {
    const err = /** @type {{ code?: string, stdout?: string | Buffer, stderr?: string | Buffer, message?: string }} */ (e);
    if (err.code === 'ENOENT') {
      return { ok: true, output: '', missing: true };
    }
    const text = `${String(err.stdout ?? '')}\n${String(err.stderr ?? '')}`.trim() || String(err.message ?? e);
    return { ok: false, output: text };
  }
}

/** Kiểm tra tức thời một tệp vừa sửa và trả về danh sách lỗi rõ dòng.
 * Khi autofix=true (chỉ dùng tại PostToolUse / afterFileEdit), tự chạy rustfmt, ruff format/check --fix và sync-agents.mjs.
 * @param {string} filePath @param {{ rootDir?: string, autofix?: boolean }} [opts]
 * @returns {{ ok: boolean, rel: string, errors: string[], notes: string[], fixed: string[] }} */
export function checkEditedFile(filePath, opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const autofix = opts.autofix === true;
  const rel = toRelPath(filePath, rootDir);
  const abs = path.join(rootDir, rel);
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const fixed = [];

  if (!existsSync(abs)) return { ok: true, rel, errors, notes, fixed };
  const img = checkImageBlobPolicy(rel, readFileSync(abs)); if (!img.ok) return { ok: false, rel, errors: img.violations, notes, fixed };

  if (autofix && (rel === 'AGENTS.md' || rel.endsWith('/AGENTS.md')) && existsSync(path.join(rootDir, 'tools', 'sync-agents.mjs'))) {
    const sync = runTool(process.execPath, ['tools/sync-agents.mjs'], rootDir);
    if (sync.ok) fixed.push('sync-agents');
    else errors.push(`[sync-agents ${rel}]\n${sync.output}`);
    return { ok: errors.length === 0, rel, errors, notes, fixed };
  }

  if (rel === 'tools/kernel/scan.c') {
    try {
      auditKernelSource(readFileSync(abs, 'utf8'));
    } catch (e) {
      errors.push(`[scan.c SAST] ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ok: errors.length === 0, rel, errors, notes, fixed };
  }

  if (rel.endsWith('.rs')) {
    if (autofix) {
      const fmt = runTool('rustfmt', ['--edition', '2024', rel], rootDir);
      if (fmt.missing) notes.push(`Bỏ qua rustfmt cho ${rel}: chưa cài nhị phân rustfmt trong môi trường.`);
      else if (fmt.ok) fixed.push('rustfmt');
      else errors.push(`[rustfmt ${rel}]\n${fmt.output}`);
    } else {
      const fmt = runTool('rustfmt', ['--edition', '2024', '--check', rel], rootDir);
      if (fmt.missing) notes.push(`Bỏ qua rustfmt cho ${rel}: chưa cài nhị phân rustfmt trong môi trường.`);
      else if (!fmt.ok) errors.push(`[rustfmt ${rel}]\n${fmt.output}`);
    }
    try {
      auditRustKernelSource(readFileSync(abs, 'utf8'), rel);
    } catch (e) {
      errors.push(`[rust SAST ${rel}] ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ok: errors.length === 0, rel, errors, notes, fixed };
  }

  if (rel.endsWith('.py')) {
    if (autofix) {
      const rf = runTool('ruff', ['format', rel], rootDir);
      if (!rf.missing && rf.ok) fixed.push('ruff-format');
      const rfix = runTool('ruff', ['check', '--fix', rel], rootDir);
      if (!rfix.missing && rfix.ok) fixed.push('ruff-fix');
    }
    const r = runTool('ruff', ['check', rel], rootDir);
    if (r.missing) {
      notes.push(`Bỏ qua ruff cho ${rel}: chưa cài nhị phân ruff trong môi trường.`);
    } else if (!r.ok) {
      errors.push(`[ruff ${rel}]\n${r.output}`);
    }
    return { ok: errors.length === 0, rel, errors, notes, fixed };
  }

  if (rel.startsWith('types/') && rel.endsWith('.d.ts')) {
    const tc = runTool(process.execPath, ['tools/typecheck.mjs'], rootDir);
    if (!tc.ok) {
      const lines = tc.output.split('\n').filter(Boolean);
      errors.push(`[typecheck ${rel}]\n${lines.slice(0, 25).join('\n')}`);
    }
    return { ok: errors.length === 0, rel, errors, notes, fixed };
  }

  if (/\.(?:[cm]?js)$/.test(rel) && !rel.startsWith('web/vendor/') && !rel.startsWith('tests/bench/vendor/')) {
    if (existsSync(OXLINT_BIN)) {
      const lint = runTool(OXLINT_BIN, ['-c', '.oxlintrc.json', '--deny-warnings', '--report-unused-disable-directives-severity=error', ...(autofix ? ['--fix'] : []), rel], rootDir);
      if (!lint.ok) errors.push(`[oxlint ${rel}]\n${lint.output}`);
    }
    const cfg = tsconfigForFile(rel);
    if (cfg && existsSync(TSC_BIN)) {
      mkdirSync(path.join(rootDir, '.cache', 'tsc'), { recursive: true });
      const tc = runTool(process.execPath, [TSC_BIN, '-p', cfg, '--noEmit', '--incremental', '--tsBuildInfoFile', path.join(rootDir, '.cache', 'tsc', `${cfg}.tsbuildinfo`), '--pretty', 'false'], rootDir);
      if (!tc.ok) {
        const lines = tc.output.split('\n').filter(Boolean);
        const focused = lines.filter(l => l.includes(rel));
        const shown = focused.length ? focused : lines.slice(0, 20);
        errors.push(`[tsc ${cfg}]\n${shown.join('\n')}`);
      }
    }
  }

  return { ok: errors.length === 0, rel, errors, notes, fixed };
}

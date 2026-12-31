// Kiểm kiểu TypeScript nghiêm ngặt (TS 7) trên cả bốn môi trường: tầng thuần core (ES2024), trình duyệt (DOM), Worker/SW, và công cụ Node ESM.
//     node tools/typecheck.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { extractIssues, formatAgentReport } from './agent-report.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TSC_BIN = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const CACHE_DIR = path.join(ROOT, '.cache', 'tsc');

export const PROJECTS = /** @type {const} */ ([
  { name: 'core', config: 'tsconfig.core.json' },
  { name: 'io', config: 'tsconfig.io.json' },
  { name: 'service', config: 'tsconfig.service.json' },
  { name: 'browser', config: 'tsconfig.json' },
  { name: 'worker', config: 'tsconfig.worker.json' },
  { name: 'tools', config: 'tsconfig.tools.json' },
]);

/** @param {string} config @returns {Promise<{ config: string, ok: boolean, output: string }>} */
function checkProject(config) {
  return new Promise(resolve => {
    let output = '';
    const child = spawn(process.execPath, [TSC_BIN, '-p', config, '--incremental', '--tsBuildInfoFile', path.join(CACHE_DIR, `${config}.tsbuildinfo`), '--pretty', 'false'], {
      cwd: ROOT,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    /** @param {string} chunk */
    const append = chunk => { output += chunk; };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', append);
    }
    child.on('error', err => resolve({ config, ok: false, output: `${err.message}\n` }));
    child.on('close', code => resolve({ config, ok: code === 0, output }));
  });
}

/** Chạy kiểm kiểu toàn bộ cấu hình TypeScript của dự án.
 * @returns {Promise<{ ok: boolean, passed: number, total: number, results: Array<{ config: string, ok: boolean, output: string }> }>} */
export async function runTypecheck() {
  if (!existsSync(TSC_BIN)) {
    throw new Error(`Thiếu trình biên dịch TypeScript tại ${TSC_BIN}. Hãy chạy npm ci.`);
  }
  mkdirSync(CACHE_DIR, { recursive: true });
  const results = await Promise.all(PROJECTS.map(p => checkProject(p.config)));
  const passed = results.filter(r => r.ok).length;
  return { ok: passed === results.length, passed, total: results.length, results };
}

if (import.meta.filename === process.argv[1]) {
  const args = new Set(process.argv.slice(2));
  const asAgent = args.has('--agent');
  const asJson = !asAgent && (args.has('--json') || args.has('--format=json'));
  const t0 = Date.now();
  const report = await runTypecheck();
  const ms = Date.now() - t0;
  if (asAgent) {
    const failed = report.results.filter(r => !r.ok);
    const issues = failed.flatMap(r => extractIssues('tsc', r.output));
    console.log(formatAgentReport({ cmd: 'typecheck', ok: report.ok, ms, failedSteps: failed.map(r => r.config), issues }));
    process.exitCode = report.ok ? 0 : 1;
  } else if (asJson) {
    console.log(JSON.stringify({ ...report, durationMs: ms }, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } else {
    for (const r of report.results) {
      if (!r.ok) console.error(`[${r.config}]\n${r.output.trim()}`);
    }
    if (!report.ok) {
      console.error(`TypeScript nghiêm ngặt: hỏng ${report.total - report.passed}/${report.total} cấu hình`);
      process.exitCode = 1;
    } else {
      console.log(`TypeScript nghiêm ngặt: đạt ${report.passed}/${report.total} cấu hình (${PROJECTS.map(p => p.config).join(', ')})`);
    }
  }
}

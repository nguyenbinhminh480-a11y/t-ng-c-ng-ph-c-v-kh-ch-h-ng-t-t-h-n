// Một cửa kiểm, dùng chung cho người, cho AI và cho GitHub.
//     npm test                        phần nhanh (js, py): khoảng 40 giây, cần Node, npm ci (esbuild) và numpy
//     npm run check                   mọi bước, khoảng 3 phút. Đạt hết mới được coi là xong việc
//     node tools/check.mjs web anh    chỉ vài bước
// Hỏng thì hỏng hẳn: thiếu công cụ, không có bài nào chạy hay có bài bị bỏ qua đều tính là hỏng. Bước đạt in một dòng, bước hỏng chỉ in phần hỏng.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PIP = 'pip install --require-hashes -r tools/requirements.txt', NPM = 'npm ci', PW = 'npm run browser';
/** @typedef {{ what: string, run: [string, ...string[]], proof: RegExp, need: string, heavy?: boolean }} CheckStep */
/** tên: việc gì, lệnh, dấu hiệu trong kết quả chứng tỏ đã chạy thật, cách cài khi thiếu. Bước nặng dùng hết các nhân nên chạy lần lượt.
 * @type {Record<string, CheckStep>} */
const STEPS = {
  ruff: { what: 'soát mã Python', run: ['ruff', 'check', '.'], proof: /All checks passed/, need: PIP },
  oxlint: { what: 'soát mã JavaScript', run: ['node', 'node_modules/oxlint/bin/oxlint', '--deny-warnings', '--report-unused-disable-directives-severity=error', '--format', 'default', 'web/js', 'web/sw.js', 'tests', 'tools'], proof: /Found 0 warnings and 0 errors[\s\S]*?on [1-9]\d* files/, need: NPM },
  tsc: { what: 'kiểm kiểu TypeScript nghiêm ngặt', run: ['node', 'tools/typecheck.mjs'], proof: /TypeScript nghiêm ngặt: đạt (\d+\/\d+) cấu hình/, need: NPM, heavy: true },
  bundle: { what: 'đóng gói bản sản xuất esbuild', run: ['node', 'tools/build-web.mjs'], proof: /Đóng gói sản xuất đạt: (\d+) tệp/, need: NPM, heavy: true },
  'kernel-audit': { what: 'kiểm định SAST nhân C WASM', run: ['node', 'tools/kernel/build.mjs', '--audit'], proof: /SAST C đạt:/, need: NPM },
  'rust-audit': { what: 'kiểm định SAST nhân Rust Edition 2024', run: ['node', 'tools/kernel/rust-build.mjs', '--audit'], proof: /SAST Rust Edition 2024 đạt:/, need: NPM },
  js: { what: 'kiểm thử JavaScript', run: ['node', '--test', '--test-timeout=60000', `--test-concurrency=${availableParallelism()}`, '--test-reporter=spec', 'tests/*.test.js'], proof: /pass ([1-9]\d*)/, need: '' },
  py: { what: 'kiểm thử Python', run: ['python3', '-m', 'unittest', 'tests/test_build.py'], proof: /Ran ([1-9]\d*) test/, need: PIP },
  pyopt: { what: 'kiểm thử Python (-O)', run: ['python3', '-O', '-m', 'unittest', 'tests/test_build.py'], proof: /Ran ([1-9]\d*) test/, need: PIP },
  web: { what: 'thao tác thật trong trình duyệt', run: ['node', 'tests/e2e.cjs'], proof: /([1-9]\d*) kịch bản đạt/, need: `${NPM} && ${PW}`, heavy: true },
  anh: { what: 'bộ đọc ảnh, tìm lại đúng đoạn gốc', run: ['node', 'tests/bench/run.mjs', 'moc'], proof: /tìm lại đúng đoạn gốc: ([1-9]\d*\/\d+ ảnh)/, need: `${NPM} && ${PW}`, heavy: true },
};
const NOISE = /^\s*(?:✔|ok |\(node:\d+\) Experimental|\(Use `node --trace|ℹ (?!fail)|at .*\(node:internal)|^\s*$/, SKIPPED = /\b(?:skipped|todo|cancelled)[ =][1-9]/, MISSING = /Cannot find (?:module|package)|No module named|Executable doesn't exist|ENOENT/;

/** @param {number} ms */
const secs = ms => `${(ms / 1000).toFixed(1).replace('.', ',')} giây`;
/** @param {string} name @param {boolean} silent
 * @returns {Promise<{ step: string, ok: boolean, ms: number, summary: string, output: string }>} */
function step(name, silent) {
  const spec = STEPS[name];
  if (!spec) return Promise.resolve({ step: name, ok: false, ms: 0, summary: 'không tồn tại', output: '' });
  const { what, run: [cmd, ...args], proof, need } = spec, t = Date.now();
  return new Promise(done => {
    let out = '';
    /** @param {number} code */
    const end = code => {
      const ms = Date.now() - t;
      const seen = out.match(proof), why = code ? '' : !seen ? 'không thấy dấu hiệu là đã chạy thật' : SKIPPED.test(out) ? 'có bài bị bỏ qua' : '', ok = !code && !why;
      const summary = `${what}${ok && seen?.[1] ? `: ${seen[1]}` : ''}${why ? ` (${why})` : ''}`;
      const cleanOut = ok ? '' : `${out.split('\n').filter(l => !NOISE.test(l)).join('\n')}${need && MISSING.test(out) ? `\nThiếu công cụ? Cài bằng: ${need}` : ''}`.trim();
      if (!silent) {
        console.log(`${ok ? 'đạt ' : 'HỎNG'} ${name.padEnd(6)} ${what}${ok && seen?.[1] ? `: ${seen[1]}` : ''}  (${secs(ms)})${why ? ` ${why}` : ''}`);
        const note = out.match(/^TỐT HƠN MỐC.*$/m);
        if (!ok) console.log(`${out.split('\n').filter(l => !NOISE.test(l)).map(l => `    ${l}\n`).join('')}${need && MISSING.test(out) ? `    Thiếu công cụ? Cài bằng: ${need}\n` : ''}`); else if (note) console.log(`     ${note[0]}`);
      }
      done({ step: name, ok, ms, summary, output: cleanOut });
    };
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
    /** @param {string} d */
    const append = d => { out += d; };
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', append);
    p.on('error', e => { out += `${e.message}\n`; end(1); }); p.on('close', code => { if (p.pid) end(code ?? 1); });
  });
}

const rawArgs = process.argv.slice(2);
const asJson = rawArgs.includes('--json') || rawArgs.includes('--format=json');
const names = rawArgs.filter(a => a !== '--json' && a !== '--format=json');
const chosen = names.length ? names : Object.keys(STEPS);
const odd = names.filter(n => !Object.hasOwn(STEPS, n));
if (odd.length) {
  const msg = `Không có bước ${odd.join(', ')}. Các bước: ${Object.keys(STEPS).join(', ')}`;
  if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
  else console.error(msg);
  process.exit(2);
}
const t0 = Date.now();
const results = await Promise.all(chosen.filter(name => !STEPS[name]?.heavy).map(name => step(name, asJson)));
for (const heavyName of chosen.filter(name => STEPS[name]?.heavy)) results.push(await step(heavyName, asJson));
const bad = results.filter(r => !r.ok).length;
if (asJson) {
  console.log(JSON.stringify({
    ok: bad === 0,
    failedCount: bad,
    durationMs: Date.now() - t0,
    steps: results,
  }, null, 2));
} else {
  console.log(bad ? `HỎNG ${bad}/${results.length} bước, sau ${secs(Date.now() - t0)}` : `ĐẠT cả ${results.length} bước trong ${secs(Date.now() - t0)}`);
}
process.exitCode = bad ? 1 : 0;

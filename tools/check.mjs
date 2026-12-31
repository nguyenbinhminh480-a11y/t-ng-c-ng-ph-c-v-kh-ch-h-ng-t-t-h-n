// Một cửa kiểm, dùng chung cho người, cho AI và cho GitHub.
//     npm test                                      phần nhanh (js, py, pyopt)
//     npm run check                                 mọi bước. Đạt hết mới được coi là xong việc
//     node tools/check.mjs web --shard=1/3          chạy song song từng lát trên CI
// Hỏng thì hỏng hẳn: thiếu công cụ, không có bài nào chạy hay có bài bị bỏ qua đều tính là hỏng.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { extractIssues, formatAgentReport } from './agent-report.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PIP = 'pip install --require-hashes -r tools/requirements.txt', NPM = 'npm ci', PW = 'npm run browser';
/** @typedef {{ index: number, total: number }} ShardSpec */
/** @typedef {{ what: string, run: [string, ...string[]], proof: RegExp, need: string, heavy?: boolean }} CheckStep */

/** Phân tích và kiểm định fail-closed tham số --shard=k/N (1-indexed).
 * @param {string} raw @returns {ShardSpec} */
export function parseShardSpec(raw) {
  const m = /^(\d+)\/(\d+)$/.exec(raw.trim());
  if (!m) throw new RangeError(`Tham số --shard không hợp lệ: ${raw}`);
  const index = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    throw new RangeError(`Tham số --shard ngoài biên: ${raw}`);
  }
  return { index, total };
}

/** Chọn đều các phần tử thuộc lát thứ index/total (không sót, không trùng).
 * @template T @param {readonly T[]} items @param {ShardSpec} shard @returns {T[]} */
export function pickShardItems(items, shard) {
  return items.filter((_, idx) => idx % shard.total === shard.index - 1);
}

/** tên: việc gì, lệnh, dấu hiệu trong kết quả chứng tỏ đã chạy thật, cách cài khi thiếu. Bước nặng (trình duyệt) chạy lần lượt.
 * @type {Record<string, CheckStep>} */
const STEPS = {
  ruff: { what: 'soát mã Python', run: ['ruff', 'check', '.'], proof: /All checks passed/, need: PIP },
  oxlint: { what: 'soát mã JavaScript', run: ['node', 'node_modules/oxlint/bin/oxlint', '--deny-warnings', '--report-unused-disable-directives-severity=error', '--format', 'default', 'web/js', 'web/sw.js', 'tests', 'tools'], proof: /Found 0 warnings and 0 errors[\s\S]*?on [1-9]\d* files/, need: NPM },
  tsc: { what: 'kiểm kiểu TypeScript nghiêm ngặt', run: ['node', 'tools/typecheck.mjs'], proof: /TypeScript nghiêm ngặt: đạt (\d+\/\d+) cấu hình/, need: NPM },
  bundle: { what: 'đóng gói bản sản xuất esbuild', run: ['node', 'tools/build-web.mjs'], proof: /Đóng gói sản xuất đạt: (\d+) tệp/, need: NPM },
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

const HEAVY_JS_TESTS = [
  'tests/asks.test.js',
  'tests/match.test.js',
  'tests/data.test.js',
  'tests/reader-drawn.test.js',
  'tests/reader-over.test.js',
  'tests/reader.test.js',
  'tests/store-core.test.js',
  'tests/reader-none.test.js',
  'tests/around.test.js',
  'tests/soak.test.js',
];

/** Sắp xếp danh sách tests/*.test.js theo LPT (tệp nặng chạy trước) để cân bằng tải lõi CPU và lát shard.
 * @returns {string[]} */
function listOrderedJsTests() {
  const all = readdirSync(path.join(ROOT, 'tests')).filter(f => f.endsWith('.test.js')).sort().map(f => `tests/${f}`);
  const rank = new Map(HEAVY_JS_TESTS.map((f, i) => [f, i]));
  return all.toSorted((a, b) => (rank.get(a) ?? 999) - (rank.get(b) ?? 999) || a.localeCompare(b));
}

/** Tạo lệnh thực thi thực tế cho một bước khi có cờ --shard hoặc --out-json.
 * @param {string} name @param {CheckStep} spec @param {ShardSpec | null} shard @param {string} outJson */
function resolveStepCommand(name, spec, shard, outJson) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' };
  let run = [...spec.run];
  let proof = spec.proof;
  if (name === 'js') {
    const files = listOrderedJsTests();
    const chosenFiles = shard ? pickShardItems(files, shard) : files;
    if (!chosenFiles.length) throw new Error(`Lát js ${shard ? `${shard.index}/${shard.total}` : 'full'} không có tệp test nào`);
    run = ['node', '--test', '--test-timeout=60000', `--test-concurrency=${availableParallelism()}`, '--test-reporter=spec', ...chosenFiles];
  } else if (shard) {
    const tag = `${shard.index}/${shard.total}`;
    if (name === 'web') {
      env['E2E_SHARD'] = tag;
    } else if (name === 'anh') {
      run = ['node', 'tests/bench/run.mjs', 'moc', `--shard=${tag}`, ...(outJson ? [`--out-json=${outJson}`] : [])];
      proof = /lát \d+\/\d+ đạt: ([1-9]\d* ảnh, \d+ vùng)/;
    }
  }
  return { cmd: /** @type {string} */ (run[0]), args: run.slice(1), proof, env };
}

/** @param {string} name @param {boolean} silent @param {ShardSpec | null} shard @param {string} outJson
 * @returns {Promise<{ step: string, ok: boolean, ms: number, summary: string, output: string }>} */
function step(name, silent, shard, outJson) {
  const spec = STEPS[name];
  if (!spec) return Promise.resolve({ step: name, ok: false, ms: 0, summary: 'không tồn tại', output: '' });
  const { what, need } = spec, t = Date.now();
  const { cmd, args, proof, env } = resolveStepCommand(name, spec, shard, outJson);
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
    const p = spawn(cmd, args, { cwd: ROOT, env });
    /** @param {string} d */
    const append = d => { out += d; };
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', append);
    p.on('error', e => { out += `${e.message}\n`; end(1); }); p.on('close', code => { if (p.pid) end(code ?? 1); });
  });
}

if (import.meta.filename === process.argv[1]) {
  const rawArgs = process.argv.slice(2);
  const asAgent = rawArgs.includes('--agent');
  const asJson = !asAgent && (rawArgs.includes('--json') || rawArgs.includes('--format=json'));
  const silent = asAgent || asJson;
  const shardArg = rawArgs.find(a => a.startsWith('--shard='))?.slice(8) ?? '';
  const outJson = rawArgs.find(a => a.startsWith('--out-json='))?.slice(11) ?? '';
  const shard = shardArg ? parseShardSpec(shardArg) : null;
  const names = rawArgs.filter(a => !a.startsWith('--'));
  const chosen = names.length ? names : Object.keys(STEPS);
  const odd = names.filter(n => !Object.hasOwn(STEPS, n));
  if (odd.length) {
    const msg = `Không có bước ${odd.join(', ')}. Các bước: ${Object.keys(STEPS).join(', ')}`;
    if (asAgent) console.log(formatAgentReport({ cmd: 'check', ok: false, ms: 0, failedSteps: odd, issues: extractIssues('check', msg) }));
    else if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(msg);
    process.exit(2);
  }
  const t0 = Date.now();
  const results = await Promise.all(chosen.filter(name => !STEPS[name]?.heavy).map(name => step(name, silent, shard, outJson)));
  for (const heavyName of chosen.filter(name => STEPS[name]?.heavy)) results.push(await step(heavyName, silent, shard, outJson));
  const bad = results.filter(r => !r.ok);
  const ms = Date.now() - t0;
  if (asAgent) {
    const issues = bad.flatMap(r => extractIssues(r.step, r.output || r.summary));
    console.log(formatAgentReport({ cmd: 'check', ok: bad.length === 0, ms, failedSteps: bad.map(r => r.step), issues }));
  } else if (asJson) {
    console.log(JSON.stringify({ ok: bad.length === 0, failedCount: bad.length, durationMs: ms, steps: results }, null, 2));
  } else {
    console.log(bad.length ? `HỎNG ${bad.length}/${results.length} bước, sau ${secs(ms)}` : `ĐẠT cả ${results.length} bước trong ${secs(ms)}`);
  }
  process.exitCode = bad.length ? 1 : 0;
}

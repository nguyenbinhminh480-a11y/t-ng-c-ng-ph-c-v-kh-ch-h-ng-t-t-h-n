// Quy trình đăng trang (.github/workflows/pages.yml), chạy thử trên giấy: gặp tình huống nào thì việc nào chạy, trên bản mã nào.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const doc = readFileSync(path.resolve(import.meta.dirname, '../.github/workflows/pages.yml'), 'utf8');
const jobs = doc.split(/^jobs:\n/m)[1].split(/^(?= {2}\w+:)/m).map(body => ({
  body, name: body.match(/^ {2}(\w+):/)[1], cond: body.match(/^ {4}if: (?:\$\{\{ )?(.+?)(?: \}\})?(?: # .*)?$/m)?.[1],
  needs: (body.match(/^ {4}needs: \[?([\w, ]+)\]?$/m)?.[1] ?? '').split(', ').filter(Boolean),
}));
const evaluate = (code, scope) => vm.runInNewContext(code, scope);

/** Chạy cả chuỗi việc như GitHub: việc nào không tự hỏi trạng thái thì chỉ chạy khi mọi việc đứng trước, kể cả việc đứng rất xa, đều đạt; một việc bị bỏ qua cũng làm đứt chuỗi.
 * told: việc nào ra kết quả gì, để lại số liệu gì. -> { tên việc: 'success' | 'failure' | 'skipped' } */
function play(event, told) {
  const done = {}, before = {};
  for (const { name, cond, needs } of jobs) {
    before[name] = new Set(needs.flatMap(n => [n, ...before[n]]));
    const clean = [...before[name]].every(n => done[n] === 'success'), asks = /\b(?:always|cancelled|failure|success)\(\)/.test(cond ?? '');
    const scope = { github: { event_name: event }, cancelled: () => false, needs: Object.fromEntries(needs.map(n => [n, { result: done[n], outputs: { yes: '', ref: '', run_deploy: '', ...told[n]?.outputs } }])) };
    done[name] = (clean || asks) && (!cond || evaluate(cond, scope)) ? told[name]?.result ?? 'success' : 'skipped';
  }
  return done;
}
const all = r => ({ live: 'success', check: r, build: r, deploy: r, after: r });

test('lịch hằng ngày làm mới nến trên đúng bản đang đăng, nên nhánh chính có đang hỏng thì nến vẫn mới', () => {
  const on = { outputs: { yes: '1' } }, deployOn = { outputs: { run_deploy: 'true' } }, deployOff = { outputs: { run_deploy: 'false' } }, red = { result: 'failure' }, sha = 'a'.repeat(40);
  assert.deepEqual(play('push', { live: on, check: deployOn }), all('success'), 'đẩy sửa mã web lên nhánh chính: kiểm rồi đăng');
  assert.deepEqual(play('push', { live: on, check: deployOff }), { ...all('skipped'), check: 'success' }, 'đẩy chỉ sửa tài liệu/test không đụng web: chỉ kiểm, bỏ qua đăng trang thừa');
  assert.deepEqual(play('push', { live: on, check: red }), { ...all('skipped'), check: 'failure' }, 'mã hỏng thì không đăng');
  assert.deepEqual(play('push', { check: deployOn }), { ...all('skipped'), check: 'success' }, 'chưa bật Pages: chỉ kiểm');
  assert.deepEqual(play('schedule', { live: { outputs: { yes: '1', ref: sha } } }), { ...all('success'), check: 'skipped' }, 'tới lịch: mã đã qua kiểm rồi, chỉ nến là mới');
  assert.deepEqual(play('schedule', { live: on }), all('success'), 'tới lịch mà không biết bản nào đang đăng: kiểm nhánh chính rồi mới đăng');
  assert.deepEqual(play('schedule', { live: on, check: red }), { ...all('skipped'), check: 'failure' });
  assert.deepEqual(play('schedule', {}), all('skipped'), 'chưa bật Pages thì tới lịch cũng không làm gì');
  assert.deepEqual(play('schedule', { live: { outputs: { yes: '1', ref: sha } }, build: red }), { live: 'success', check: 'skipped', build: 'failure', deploy: 'skipped', after: 'skipped' }, 'nối nến hỏng thì trang giữ nguyên');
  for (const { name, body } of jobs) for (const [step] of body.matchAll(/uses: actions\/checkout@.*(?:\n {8}.*)*/g)) assert.match(step, /with: \{ ref: '\$\{\{ needs\.live\.outputs\.ref \|\| github\.sha \}\}', persist-credentials: false \}/, `${name}: phải lấy đúng bản đang đăng và tắt persist-credentials`);
});

test('nối nến hỏng: tới lịch thì lượt chạy phải đỏ để chủ trang nhận thư, còn vừa đổi mã thì vẫn đăng mã mới với kho đang có', () => {
  const rule = doc.match(/- name: Nối nến mới[^\n]*\n\s+continue-on-error: \$\{\{ (.+) \}\}/)?.[1]; assert.ok(rule, 'không thấy bước nối nến');
  assert.deepEqual(['schedule', 'push', 'workflow_dispatch'].map(event_name => evaluate(rule, { github: { event_name } })), [false, true, true]);
});

test('tới lịch thì tìm ra bản đang đăng: lần đăng gần nhất thành công, bỏ qua những lần đẩy bị chặn', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dang-trang-')), code = doc.match(/- id: p\n(?: {8}.*\n)*? {8}run: \|\n((?: {10}.*\n)+)/)?.[1].replaceAll(/^ {10}/gm, ''); assert.ok(code, 'không thấy lệnh tìm bản');
  try {
    writeFileSync(path.join(dir, 'gh'), `#!/bin/bash\n[ "$1" = api ] || exit 9\ncase "$2" in\n  */pages) exit "$NO_PAGES";;\n  *'/runs?branch=main&'*) echo "$RUNS" | tr ' ' '\\n';;\n  */runs/*/jobs) id="\${2%/jobs}"; v="SHA_\${id##*/}"; echo "\${!v}";;\n  *) exit 8;;\nesac\n`);
    chmodSync(path.join(dir, 'gh'), 0o755);
    const run = env => { const out = path.join(dir, 'out'); writeFileSync(out, ''); execFileSync('bash', ['-e', '-c', code], { env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'a/b', NO_PAGES: '0', RUNS: '', ...env } }); return readFileSync(out, 'utf8').trim().split('\n').filter(Boolean); };
    assert.deepEqual(run({ GITHUB_EVENT_NAME: 'schedule', RUNS: '31 30 29', SHA_30: 'b'.repeat(40), SHA_29: 'c'.repeat(40) }), ['yes=1', `ref=${'b'.repeat(40)}`], 'lần 31 bị chặn ở khâu kiểm, lần 30 đã đăng');
    assert.deepEqual(run({ GITHUB_EVENT_NAME: 'schedule', RUNS: '31 30' }), ['yes=1'], 'chưa lần nào đăng được');
    assert.deepEqual(run({ GITHUB_EVENT_NAME: 'push', RUNS: '31 30', SHA_30: 'b'.repeat(40) }), ['yes=1'], 'vừa đổi mã thì đăng chính bản vừa đổi');
    assert.deepEqual(run({ GITHUB_EVENT_NAME: 'schedule', NO_PAGES: '1' }), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

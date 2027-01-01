// Kiểm thử ngắt mạch Ping-Pong cơ học 3 pha (PreToolUse khóa cứng, PostToolUse xuất Escalation Card <= 15 dòng, Stop nhường dừng sạch).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateAntigravityEvent } from '../tools/hooks/antigravity-adapter.mjs';
import {
  isCircuitTripped,
  readCircuitState,
  recordEditOutcome,
  resetCircuit,
} from '../tools/hooks/circuit-breaker.mjs';
import { evaluateCursorEvent } from '../tools/hooks/cursor-adapter.mjs';
import { evaluatePreBash } from '../tools/hooks/pre-bash.mjs';
import { evaluatePreEdit } from '../tools/hooks/pre-edit.mjs';
import { evaluateStopGate } from '../tools/hooks/stop-gate.mjs';

test('circuit-breaker ngắt sau 3 lần lỗi trùng, phát hiện Ping-Pong A->B->A->B và tự reset khi xanh', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-cb-'));
  try {
    const r1 = recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/codec.js', ok: false, errors: ['TS2322: bad type'] });
    assert.equal(r1.tripped, false);
    const r2 = recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/codec.js', ok: false, errors: ['TS2322: bad type'] });
    assert.equal(r2.tripped, false);
    const r3 = recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/codec.js', ok: false, errors: ['TS2322: bad type'] });
    assert.equal(r3.tripped, true);
    assert.ok(r3.card.split('\n').length <= 15, 'Human Escalation Card phải <= 15 dòng');
    assert.ok(r3.card.includes('circuit-breaker.mjs --reset'));
    assert.equal(isCircuitTripped(tmp), true);

    // Mở khóa bằng resetCircuit()
    assert.equal(resetCircuit(tmp), true);
    assert.equal(isCircuitTripped(tmp), false);

    // Phát hiện mẫu Ping-Pong A -> B -> A -> B
    assert.equal(recordEditOutcome({ rootDir: tmp, rel: 'web/js/service/store.js', ok: false, errors: ['ERR_A'] }).tripped, false);
    assert.equal(recordEditOutcome({ rootDir: tmp, rel: 'web/js/service/store.js', ok: false, errors: ['ERR_B'] }).tripped, false);
    assert.equal(recordEditOutcome({ rootDir: tmp, rel: 'web/js/service/store.js', ok: false, errors: ['ERR_A'] }).tripped, false);
    const pp = recordEditOutcome({ rootDir: tmp, rel: 'web/js/service/store.js', ok: false, errors: ['ERR_B'] });
    assert.equal(pp.tripped, true);
    assert.ok(pp.reason.includes('Ping-Pong'));

    // Xanh tự reset khi cùng task hoặc reset chủ động
    resetCircuit(tmp);
    recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/scope.js', ok: false, errors: ['ERR_X'] });
    const green = recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/scope.js', ok: true });
    assert.equal(green.tripped, false);
    assert.equal(readCircuitState(tmp).history.length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Review Focus: khi mạch đã ngắt, PreToolUse khóa cứng còn Stop chủ động nhường (không kẹt đối kháng)', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-cb-stop-'));
  try {
    mkdirSync(path.join(tmp, 'web', 'js', 'core'), { recursive: true });
    const target = path.join(tmp, 'web', 'js', 'core', 'scope.js');
    writeFileSync(target, 'export const ok = 1;\n');

    for (let i = 0; i < 3; i++) {
      recordEditOutcome({ rootDir: tmp, rel: 'web/js/core/scope.js', ok: false, errors: ['TS2322: stuck'] });
    }
    assert.equal(isCircuitTripped(tmp), true);

    // PreToolUse (Claude Code + Antigravity) từ chối cứng Edit/Write bằng Human Escalation Card
    const claudeDeny = evaluatePreEdit(
      { tool_name: 'Write', tool_input: { file_path: target, content: 'export const ok = 2;\n' } },
      { rootDir: tmp },
    );
    assert.equal(claudeDeny?.hookSpecificOutput.permissionDecision, 'deny');
    assert.ok(claudeDeny?.hookSpecificOutput.permissionDecisionReason?.includes('NGẮT MẠCH'));

    const agyDeny = evaluateAntigravityEvent(
      'PreToolUse',
      { tool_name: 'write_to_file', tool_input: { TargetFile: target, CodeContent: 'export const ok = 2;\n' } },
      { rootDir: tmp },
    );
    assert.equal(agyDeny?.decision, 'deny');
    assert.match(evaluatePreBash({ tool_input: { command: 'sed -i "s/1/2/" web/js/core/scope.js' } }, { rootDir: tmp })?.hookSpecificOutput.permissionDecisionReason ?? '', /NGẮT MẠCH/);
    assert.match(evaluatePreBash({ tool_input: { command: 'echo x &> web/js/core/scope.js' } }, { rootDir: tmp })?.hookSpecificOutput.permissionDecisionReason ?? '', /NGẮT MẠCH/);
    assert.equal(evaluateCursorEvent('beforeShellExecution', { command: 'node -e "1"' }, { rootDir: tmp }).permission, 'deny');

    // Stop (Claude Code + Antigravity + Cursor) chủ động nhường dù check đang đỏ
    const failChecks = [{ label: 'oxlint', run: () => 'vẫn còn lỗi' }];
    assert.equal(evaluateStopGate({}, { rootDir: tmp, checks: failChecks }), null);
    assert.equal(evaluateAntigravityEvent('Stop', {}, { rootDir: tmp, checks: failChecks }), null);
    assert.deepEqual(evaluateCursorEvent('stop', {}, { rootDir: tmp, checks: failChecks }), {});
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

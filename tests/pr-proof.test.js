// Kiểm thử đơn vị cho PR Proof Pack 3 phút (tools/pr-proof.mjs) và Telemetry trung thực (tools/hooks/telemetry.mjs).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TASK_SPEC_REL } from '../tools/hooks/task-spec.mjs';
import {
  TELEMETRY_REL,
  appendTelemetryEvent,
  extractGateIds,
  readTelemetryEvents,
} from '../tools/hooks/telemetry.mjs';
import { buildPrProof, recordPrOutcome, summarizeMetrics } from '../tools/pr-proof.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('telemetry.mjs ghi nối JSONL an toàn, trích đúng mã cổng G1..G12 và bỏ qua dòng hỏng', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-tel-'));
  try {
    assert.deepEqual(extractGateIds(['Cổng 12 (package.json): cấm sửa', 'Cổng 7: khóa test']), ['G12', 'G7']);
    appendTelemetryEvent({ kind: 'hook_block', harness: 'claude', gates: ['G12'] }, tmp);
    appendTelemetryEvent({ kind: 'circuit_break', harness: 'antigravity', rel: 'web/js/core/codec.js' }, tmp);
    writeFileSync(path.join(tmp, TELEMETRY_REL), '{hỏng}\n', { flag: 'a' });
    const events = readTelemetryEvents(tmp);
    assert.equal(events.length, 2);
    assert.equal(events[0]?.['harness'], 'claude');
    assert.equal(events[1]?.['kind'], 'circuit_break');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildPrProof() xuất đầy đủ 5 mục PR Proof Pack 3 phút từ hạ tầng thật của minhno1', () => {
  const res = buildPrProof({ rootDir: ROOT, changedFiles: ['web/js/service/store.js'] });
  assert.ok(res.markdown.includes('## 1. Phạm vi & Hành vi'));
  assert.ok(res.markdown.includes('## 2. Bán kính ảnh hưởng, Thẻ `@scar` & ADR'));
  assert.ok(res.markdown.includes('## 3. Bánh cóc LOC (`tools/arch-baseline.json`)'));
  assert.ok(res.markdown.includes('## 4. Bảng 4 trụ cột `tests/moc.json` & Ảnh kho'));
  assert.ok(res.markdown.includes('68') && res.markdown.includes('105') && res.markdown.includes('155') && res.markdown.includes('35'));
  assert.ok(res.markdown.includes('<= 13'));
  assert.ok(res.markdown.includes('## 5. Kiểm định & Telemetry'));
});

test('summarizeMetrics() chỉ tính trung bình human_review_min trên bản ghi có số thật và recordPrOutcome(--clear-spec) dọn sạch task-spec', () => {
  const mEmpty = summarizeMetrics([
    { kind: 'hook_block', gates: ['G12', 'G7'] },
    { kind: 'hook_block', gates: ['G12'] },
    { kind: 'retry' },
    { kind: 'circuit_break' },
  ]);
  assert.equal(mEmpty.hookBlocksByGate['G12'], 2);
  assert.equal(mEmpty.hookBlocksByGate['G7'], 1);
  assert.equal(mEmpty.circuitBreaks, 1);
  assert.equal(mEmpty.avgHumanReviewMin, null, 'không được bịa số human_review_min khi chưa ghi');

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'minhno1-prrec-'));
  try {
    mkdirSync(path.join(tmp, '.cache', 'agent'), { recursive: true });
    writeFileSync(path.join(tmp, TASK_SPEC_REL), JSON.stringify({ task_id: 'pr-demo', scope_files: ['web/js/core/scope.js'] }));
    recordPrOutcome({ rootDir: tmp, pr: 42, reviewMin: 2.5, merged: true, clearSpec: true });
    assert.equal(existsSync(path.join(tmp, TASK_SPEC_REL)), false, '--clear-spec phải dọn sạch task-spec.json');
    const summary = summarizeMetrics(readTelemetryEvents(tmp));
    assert.equal(summary.avgHumanReviewMin, 2.5);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

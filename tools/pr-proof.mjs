// Sinh PR Proof Pack 3 phút và báo cáo chỉ số vận hành trung thực từ .cache/agent/telemetry.jsonl.
//   node tools/pr-proof.mjs [--base main]
//   node tools/pr-proof.mjs --metrics
//   node tools/pr-proof.mjs --record --pr <số> --review-min <phút> [--merged] [--clear-spec]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { listChangedFiles, selectAffectedTests } from './affected.mjs';
import { checkArchGuard } from './arch-guard.mjs';
import { analyzeImpact } from './arch-map.mjs';
import { clearTaskSpec, loadTaskSpec } from './hooks/task-spec.mjs';
import { appendTelemetryEvent, readTelemetryEvents } from './hooks/telemetry.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** Tổng hợp chỉ số vận hành thực tế từ mảng bản ghi telemetry (không bịa số).
 * @param {readonly Record<string, unknown>[]} events */
export function summarizeMetrics(events) {
  /** @type {Record<string, number>} */
  const hookBlocksByGate = {};
  let retries = 0;
  let circuitBreaks = 0;
  let prCount = 0;
  /** @type {number[]} */
  const reviewMins = [];

  for (const ev of events) {
    const kind = String(ev['kind'] ?? '');
    if (kind === 'hook_block') {
      const gates = Array.isArray(ev['gates']) ? ev['gates'] : [];
      for (const g of gates) {
        if (typeof g === 'string' && g) hookBlocksByGate[g] = (hookBlocksByGate[g] ?? 0) + 1;
      }
    } else if (kind === 'retry') {
      retries++;
    } else if (kind === 'circuit_break') {
      circuitBreaks++;
    } else if (kind === 'pr_summary') {
      prCount++;
      const rm = ev['human_review_min'];
      if (typeof rm === 'number' && Number.isFinite(rm) && rm >= 0) reviewMins.push(rm);
    }
  }

  const totalSessions = Math.max(prCount, events.length > 0 ? 1 : 0);
  const avgRetries = totalSessions > 0 ? Number((retries / totalSessions).toFixed(2)) : 0;
  const avgHumanReviewMin = reviewMins.length
    ? Number((reviewMins.reduce((a, b) => a + b, 0) / reviewMins.length).toFixed(2))
    : null;

  return {
    totalEvents: events.length,
    totalSessions,
    prCount,
    hookBlocksByGate,
    retries,
    avgRetries,
    circuitBreaks,
    avgHumanReviewMin,
  };
}

/** Ghi bản ghi tổng kết PR thực tế vào .cache/agent/telemetry.jsonl và tùy chọn dọn task-spec.json.
 * @param {{ rootDir?: string, pr?: number, reviewMin?: number, merged?: boolean, clearSpec?: boolean }} opts */
export function recordPrOutcome(opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const specRes = loadTaskSpec(rootDir);
  const task = specRes.ok && specRes.spec ? specRes.spec.task_id : '';
  appendTelemetryEvent(
    {
      kind: 'pr_summary',
      task,
      ...(opts.pr !== undefined ? { pr: opts.pr } : {}),
      ...(opts.reviewMin !== undefined ? { human_review_min: opts.reviewMin } : {}),
      merged: opts.merged === true,
    },
    rootDir,
  );
  if (opts.clearSpec) clearTaskSpec(rootDir);
}

/** Tạo báo cáo PR Proof Pack 3 phút bằng Markdown từ hạ tầng kiểm định sẵn có.
 * @param {{ rootDir?: string, baseRef?: string, changedFiles?: readonly string[] }} [opts] */
export function buildPrProof(opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const changed = opts.changedFiles ? [...opts.changedFiles] : listChangedFiles(opts.baseRef, rootDir);
  const specRes = loadTaskSpec(rootDir);
  const spec = specRes.ok ? specRes.spec : null;
  const arch = checkArchGuard(rootDir);
  const affected = selectAffectedTests(changed, rootDir);

  /** @type {Set<string>} */
  const scars = new Set();
  /** @type {Set<string>} */
  const adrs = new Set();
  /** @type {Set<string>} */
  const dependents = new Set();
  for (const rel of changed) {
    const imp = analyzeImpact(rel, rootDir);
    if (!imp.ok) continue;
    for (const s of imp.scars) scars.add(s);
    for (const a of imp.relatedAdrs) adrs.add(a);
    for (const d of imp.directDependents) dependents.add(d);
  }

  const mocPath = path.join(rootDir, 'tests', 'moc.json');
  const moc = existsSync(mocPath)
    ? /** @type {Record<string, Record<string, number>>} */ (JSON.parse(readFileSync(mocPath, 'utf8')))
    : {};
  const trang = moc['trang'] ?? {};
  const anhKho = moc['ảnh kho'] ?? {};
  const metrics = summarizeMetrics(readTelemetryEvents(rootDir));

  const scopeStatus = spec?.scope_files?.length
    ? (changed.every(f => spec.scope_files?.includes(f)) ? 'Khớp 100% `scope_files`' : 'Có tệp ngoài `scope_files`')
    : 'Không đặt `task-spec.json`';

  const markdown = [
    '# PR Proof Pack (3 phút)',
    '',
    '## 1. Phạm vi & Hành vi',
    `- Tác vụ: ${spec?.task_id ?? '(không khai báo)'} | Đối chiếu phạm vi: ${scopeStatus}`,
    `- Số tệp thay đổi (${changed.length}): ${changed.slice(0, 15).join(', ') || '(trống)'}${changed.length > 15 ? ' ...' : ''}`,
    '',
    '## 2. Bán kính ảnh hưởng, Thẻ `@scar` & ADR',
    `- Phụ thuộc trực tiếp (${dependents.size}): ${[...dependents].slice(0, 12).join(', ') || '(không có)'}`,
    `- Thẻ \`@scar\` liên quan: ${[...scars].sort().join(', ') || '(không có)'}`,
    `- ADR liên quan: ${[...adrs].sort().join(', ') || '(không có)'}`,
    '',
    '## 3. Bánh cóc LOC (`tools/arch-baseline.json`)',
    `- Trạng thái \`arch-guard\`: **${arch.ok ? 'ĐẠT (0 dòng phình mới)' : `HỎNG (${arch.violations.length} lỗi)`}** — tổng ${arch.checkedFiles} tệp, còn ${arch.baselineCount} tệp cũ trong baseline.`,
    '',
    '## 4. Bảng 4 trụ cột `tests/moc.json` & Ảnh kho',
    '| Trụ cột ngân sách | Trần hiện khóa |',
    '| --- | ---: |',
    `| Pha mở cổng bản đóng gói (Gzip) | ${trang['trần pha mở cổng bản đóng gói, đã nén (KB)'] ?? 68} KB |`,
    `| Pha vào màn chính bản đóng gói (Gzip) | ${trang['trần pha vào màn chính bản đóng gói, đã nén (KB)'] ?? 105} KB |`,
    `| Phân tích JS luồng chính (KB) | ${trang['trần phân tích JS luồng chính bản đóng gói (KB)'] ?? 155} KB |`,
    `| Mỗi gói tải lười (Gzip) | ${trang['trần mỗi gói tải lười bản đóng gói, đã nén (KB)'] ?? 35} KB |`,
    `| Ảnh được theo dõi trong kho | <= ${anhKho['trần số tệp ảnh được theo dõi'] ?? 13} tệp |`,
    '',
    '## 5. Kiểm định & Telemetry',
    `- Lệnh kiểm định ảnh hưởng: \`node tools/affected.mjs --agent\` (${affected.jsTests.length} tệp JS${affected.runPython ? ' + Python' : ''})`,
    `- Thống kê cục bộ (\`.cache/agent/telemetry.jsonl\`): ${metrics.totalEvents} sự kiện, ${metrics.retries} lượt thử lại, ${metrics.circuitBreaks} lần ngắt mạch, cổng chặn: ${JSON.stringify(metrics.hookBlocksByGate)}.`,
  ].join('\n');

  return {
    markdown,
    summary: { changedCount: changed.length, archOk: arch.ok, baselineCount: arch.baselineCount, metrics },
  };
}

if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  /** @param {string} flag */
  const valOf = flag => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : undefined;
  };
  if (args.includes('--metrics')) {
    const m = summarizeMetrics(readTelemetryEvents(ROOT));
    console.log(JSON.stringify(m, null, 2));
    process.exit(0);
  }
  if (args.includes('--record')) {
    if (args.includes('--clear-spec') && process.env['ALLOW_TASK_SPEC_EDIT'] !== '1') { console.error('Cổng 12: cần đặt ALLOW_TASK_SPEC_EDIT=1 để dùng --clear-spec.'); process.exit(1); }
    const prRaw = valOf('--pr');
    const revRaw = valOf('--review-min');
    recordPrOutcome({
      rootDir: ROOT,
      ...(prRaw !== undefined ? { pr: Number(prRaw) } : {}),
      ...(revRaw !== undefined ? { reviewMin: Number(revRaw) } : {}),
      merged: args.includes('--merged'),
      clearSpec: args.includes('--clear-spec'),
    });
    console.log('Đã ghi bản ghi PR vào .cache/agent/telemetry.jsonl.');
    process.exit(0);
  }
  const baseRef = valOf('--base');
  const out = buildPrProof({ rootDir: ROOT, ...(baseRef ? { baseRef } : {}) });
  console.log(out.markdown);
}

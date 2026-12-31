// Ngắt mạch Ping-Pong cơ học 3 pha dùng chung xuyên 4 Harness (PreToolUse khóa cứng, PostToolUse xuất Escalation Card, Stop nhường).
// Lưu trạng thái tại .cache/agent/circuit-state.json (nằm ngoài Git nhờ .gitignore).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadTaskSpec } from './task-spec.mjs';
import { appendTelemetryEvent } from './telemetry.mjs';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const CIRCUIT_STATE_REL = '.cache/agent/circuit-state.json';

/** @typedef {{ tripped: boolean, reason: string, card: string, history: string[], taskId: string }} CircuitState */

const EMPTY_STATE = /** @type {CircuitState} */ ({ tripped: false, reason: '', card: '', history: [], taskId: '' });

/** Tạo dấu vân tay gọn cho 1 lượt lỗi kiểm tra trên một tệp.
 * @param {string} rel @param {readonly string[]} errors @returns {string} */
export function fingerprintErrors(rel, errors) {
  const first = (errors[0] ?? 'unknown').split('\n')[0]?.trim().slice(0, 120) ?? 'unknown';
  const norm = first.replaceAll(/\b\d+\b/g, '#');
  return `${rel}::${norm}`;
}

/** Đọc trạng thái ngắt mạch hiện tại (trả trạng thái sạch nếu chưa có tệp).
 * @param {string} [rootDir] @returns {CircuitState} */
export function readCircuitState(rootDir = ROOT) {
  const abs = path.join(rootDir, CIRCUIT_STATE_REL);
  if (!existsSync(abs)) return { ...EMPTY_STATE, history: [] };
  try {
    const raw = /** @type {Record<string, unknown>} */ (JSON.parse(readFileSync(abs, 'utf8')));
    return {
      tripped: raw['tripped'] === true,
      reason: typeof raw['reason'] === 'string' ? raw['reason'] : '',
      card: typeof raw['card'] === 'string' ? raw['card'] : '',
      history: Array.isArray(raw['history']) ? raw['history'].filter(x => typeof x === 'string') : [],
      taskId: typeof raw['taskId'] === 'string' ? raw['taskId'] : '',
    };
  } catch {
    return { ...EMPTY_STATE, tripped: true, reason: 'Trạng thái ngắt mạch hỏng JSON (fail-closed).', card: buildEscalationCard(CIRCUIT_STATE_REL, 'Trạng thái ngắt mạch hỏng JSON (fail-closed).', []), history: [] };
  }
}

/** Kiểm tra nhanh mạch có đang bị ngắt không (< 2 ms).
 * @param {string} [rootDir] @returns {boolean} */
export function isCircuitTripped(rootDir = ROOT) {
  return readCircuitState(rootDir).tripped;
}

/** Ghi trạng thái ngắt mạch xuống .cache/agent/circuit-state.json.
 * @param {string} rootDir @param {CircuitState} state */
function writeCircuitState(rootDir, state) {
  const abs = path.join(rootDir, CIRCUIT_STATE_REL);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/** Xóa trạng thái ngắt mạch sau khi người dùng chốt hướng sửa.
 * @param {string} [rootDir] @returns {boolean} */
export function resetCircuit(rootDir = ROOT) {
  const abs = path.join(rootDir, CIRCUIT_STATE_REL);
  if (!existsSync(abs)) return false;
  rmSync(abs, { force: true });
  return true;
}

/** Tạo Human Escalation Card tiếng Việt tối đa 15 dòng.
 * @param {string} rel @param {string} reason @param {readonly string[]} recent @returns {string} */
function buildEscalationCard(rel, reason, recent) {
  const lastThree = recent.slice(-3).map((fp, i) => `  ${i + 1}. ${fp}`);
  return [
    '=== NGẮT MẠCH (HUMAN ESCALATION CARD) ===',
    `Tệp đang kẹt: ${rel}`,
    `Lý do dừng: ${reason}`,
    '3 dấu vân tay lỗi gần nhất:',
    ...lastThree,
    'Hành động: Dừng sửa tự động, xem lại nguyên nhân gốc cùng người dùng.',
    'Mở khóa sau khi chốt hướng: node tools/hooks/circuit-breaker.mjs --reset',
  ].join('\n');
}

/** Ghi nhận kết quả một lượt kiểm tra sau sửa tệp và kích hoạt ngắt mạch nếu lặp >= N lần hoặc Ping-Pong A->B->A->B.
 * @param {{ rootDir?: string, rel: string, ok: boolean, errors?: readonly string[], maxRetries?: number, taskId?: string }} opts
 * @returns {{ tripped: boolean, reason: string, card: string, count: number }} */
export function recordEditOutcome(opts) {
  const rootDir = opts.rootDir ?? ROOT;
  const specRes = loadTaskSpec(rootDir);
  const spec = specRes.ok ? specRes.spec : null;
  const maxRetries = opts.maxRetries ?? spec?.max_edit_retries ?? 3;
  const taskId = opts.taskId ?? spec?.task_id ?? '';

  let state = readCircuitState(rootDir);
  if (taskId && state.taskId && state.taskId !== taskId) {
    state = { ...EMPTY_STATE, history: [], taskId };
  }
  if (state.tripped) return { tripped: true, reason: state.reason, card: state.card, count: maxRetries };

  if (opts.ok) {
    const clean = { ...EMPTY_STATE, history: [], taskId };
    writeCircuitState(rootDir, clean);
    return { tripped: false, reason: '', card: '', count: 0 };
  }

  const fp = fingerprintErrors(opts.rel, opts.errors ?? []);
  const history = [...state.history, fp].slice(-8);

  // Đếm lặp liên tiếp cùng dấu vân tay
  let sameRun = 0;
  for (let i = history.length - 1; i >= 0 && history[i] === fp; i--) sameRun++;

  // Phát hiện Ping-Pong A -> B -> A -> B
  const n = history.length;
  const isPingPong = n >= 4
    && history[n - 1] === history[n - 3]
    && history[n - 2] === history[n - 4]
    && history[n - 1] !== history[n - 2];

  if (sameRun >= maxRetries || isPingPong) {
    const reason = isPingPong
      ? 'Phát hiện vòng lặp Ping-Pong (A → B → A → B) không hội tụ.'
      : `Cùng một lỗi lặp lại ${sameRun}/${maxRetries} lần liên tiếp.`;
    const card = buildEscalationCard(opts.rel, reason, history);
    writeCircuitState(rootDir, { tripped: true, reason, card, history, taskId });
    appendTelemetryEvent({ kind: 'circuit_break', rel: opts.rel, task: taskId, reason }, rootDir);
    return { tripped: true, reason, card, count: sameRun };
  }

  writeCircuitState(rootDir, { tripped: false, reason: '', card: '', history, taskId });
  appendTelemetryEvent({ kind: 'retry', rel: opts.rel, task: taskId, count: sameRun }, rootDir);
  return { tripped: false, reason: '', card: '', count: sameRun };
}

if (import.meta.filename === process.argv[1]) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--reset')) {
    if (process.env['ALLOW_TASK_SPEC_EDIT'] !== '1') { console.error('Cổng 12: cần đặt ALLOW_TASK_SPEC_EDIT=1 để mở khóa ngắt mạch.'); process.exit(1); }
    const removed = resetCircuit(ROOT);
    console.log(removed ? 'Đã mở khóa ngắt mạch (.cache/agent/circuit-state.json).' : 'Mạch đang mở (không có trạng thái ngắt).');
    process.exit(0);
  }
  const st = readCircuitState(ROOT);
  console.log(JSON.stringify(st, null, 2));
}

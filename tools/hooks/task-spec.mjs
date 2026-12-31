// Quản lý đặc tả bàn giao xuyên 4 Harness (.cache/agent/task-spec.json) theo nguyên tắc chỉ-siết không-nới.
// Cấm tuyệt đối dùng tệp này để mở khóa đặc quyền bảo mật (ALLOW_DEPENDENCY_EDIT, MINHNO1_SCALE_TARGET, ...).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const TASK_SPEC_REL = '.cache/agent/task-spec.json';

const FORBIDDEN_PRIVILEGE_KEYS = [
  'allow_dependency_edit',
  'allow_invariant_coedit',
  'allow_test_relax',
  'allow_task_spec_edit',
  'scale_target',
];

/** @typedef {{
 *   task_id: string,
 *   risk_tier?: string,
 *   scope_files?: string[],
 *   writable_tests?: string[],
 *   lock_existing_tests?: boolean,
 *   invariants?: string[],
 *   accept_cmd?: string,
 *   max_edit_retries?: number,
 * }} TaskSpec */

/** Chuẩn hóa mảng chuỗi đường dẫn tương đối.
 * @param {unknown} val @returns {string[] | null} */
function asStringList(val) {
  if (val === undefined) return [];
  if (!Array.isArray(val) || !val.every(v => typeof v === 'string')) return null;
  return val.map(s => path.posix.normalize(s.trim().replaceAll('\\', '/')).replace(/^\.\//, '')).filter(s => s && s !== '.');
}

/** Kiểm định lược đồ một đối tượng task-spec.json.
 * @param {unknown} raw @returns {{ ok: true, spec: TaskSpec } | { ok: false, errors: string[] }} */
function validateSpecObject(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['task-spec.json phải là đối tượng JSON hợp lệ.'] };
  }
  const rec = /** @type {Record<string, unknown>} */ (raw);
  /** @type {string[]} */
  const errors = [];
  for (const key of Object.keys(rec)) {
    if (new Set(FORBIDDEN_PRIVILEGE_KEYS).has(key.toLowerCase()) || /^(?:allow_|minhno1_)/i.test(key)) {
      errors.push(`Cổng 12 (task-spec.json): cấm khai báo khóa mở khóa đặc quyền "${key}" trong JSON; chỉ được đặt qua biến môi trường.`);
    }
  }
  const taskId = typeof rec['task_id'] === 'string' ? rec['task_id'].trim() : '';
  if (!taskId) errors.push('task-spec.json thiếu trường "task_id" dạng chuỗi không rỗng.');
  const scopeFiles = asStringList(rec['scope_files']);
  if (scopeFiles === null) errors.push('task-spec.json: "scope_files" phải là mảng chuỗi.');
  const writableTests = asStringList(rec['writable_tests']);
  if (writableTests === null) errors.push('task-spec.json: "writable_tests" phải là mảng chuỗi.');
  const invariants = asStringList(rec['invariants']);
  if (invariants === null) errors.push('task-spec.json: "invariants" phải là mảng chuỗi.');
  if (rec['lock_existing_tests'] !== undefined && typeof rec['lock_existing_tests'] !== 'boolean') {
    errors.push('task-spec.json: "lock_existing_tests" phải là boolean.');
  }
  if (rec['max_edit_retries'] !== undefined) {
    const retries = rec['max_edit_retries'];
    if (typeof retries !== 'number' || !Number.isInteger(retries) || retries < 1 || retries > 3) {
      errors.push('task-spec.json: "max_edit_retries" phải là số nguyên trong đoạn 1..3.');
    }
  }
  if (errors.length) return { ok: false, errors };
  /** @type {TaskSpec} */
  const spec = {
    task_id: taskId,
    scope_files: scopeFiles ?? [],
    writable_tests: writableTests ?? [],
    invariants: invariants ?? [],
    ...(typeof rec['risk_tier'] === 'string' ? { risk_tier: rec['risk_tier'] } : {}),
    ...(typeof rec['lock_existing_tests'] === 'boolean' ? { lock_existing_tests: rec['lock_existing_tests'] } : {}),
    ...(typeof rec['accept_cmd'] === 'string' ? { accept_cmd: rec['accept_cmd'] } : {}),
    ...(typeof rec['max_edit_retries'] === 'number' ? { max_edit_retries: rec['max_edit_retries'] } : {}),
  };
  return { ok: true, spec };
}

/** Đọc tệp .cache/agent/task-spec.json nếu có (fail-closed nếu tệp tồn tại nhưng JSON hỏng).
 * @param {string} [rootDir]
 * @returns {{ ok: true, spec: TaskSpec | null } | { ok: false, error: string }} */
export function loadTaskSpec(rootDir = ROOT) {
  const abs = path.join(rootDir, TASK_SPEC_REL);
  if (!existsSync(abs)) return { ok: true, spec: null };
  try {
    const parsed = JSON.parse(readFileSync(abs, 'utf8'));
    const checked = validateSpecObject(parsed);
    if (!checked.ok) return { ok: false, error: checked.errors.join(' ') };
    return { ok: true, spec: checked.spec };
  } catch (e) {
    return { ok: false, error: `Lỗi đọc ${TASK_SPEC_REL}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Kiểm tra thao tác ghi/sửa .cache/agent/task-spec.json: chống tự mở khóa hoặc nới lỏng hàng rào.
 * @param {string} nextContent @param {string | null} diskContent @param {{ allowEdit?: boolean }} [opts] @returns {string[]} */
export function checkTaskSpecEdit(nextContent, diskContent, opts = {}) {
  /** @type {unknown} */
  let parsedNext;
  try {
    parsedNext = JSON.parse(nextContent);
  } catch (e) {
    return [`${TASK_SPEC_REL}: JSON không hợp lệ (${e instanceof Error ? e.message : String(e)}).`];
  }
  const nextCheck = validateSpecObject(parsedNext);
  if (!nextCheck.ok) return nextCheck.errors;
  if (diskContent === null) return [];
  const allowEdit = opts.allowEdit ?? process.env['ALLOW_TASK_SPEC_EDIT'] === '1';
  if (allowEdit) return [];

  /** @type {unknown} */
  let parsedPrev;
  try {
    parsedPrev = JSON.parse(diskContent);
  } catch {
    return [`Cổng 10 (${TASK_SPEC_REL}): tệp hiện có bị hỏng JSON; cần đặt ALLOW_TASK_SPEC_EDIT=1 để ghi lại.`];
  }
  const prevCheck = validateSpecObject(parsedPrev);
  if (!prevCheck.ok) return [`Cổng 10 (${TASK_SPEC_REL}): tệp hiện có sai cấu trúc; cần đặt ALLOW_TASK_SPEC_EDIT=1 để ghi lại.`];
  const prev = prevCheck.spec;
  const next = nextCheck.spec;
  /** @type {string[]} */
  const errors = [];
  if (next.task_id !== prev.task_id) errors.push(`Cổng 10 (${TASK_SPEC_REL}): cấm đổi task_id khi chưa đặt ALLOW_TASK_SPEC_EDIT=1.`);
  if (prev.lock_existing_tests === true && next.lock_existing_tests !== true) {
    errors.push(`Cổng 7 (${TASK_SPEC_REL}): cấm tắt lock_existing_tests khi chưa đặt ALLOW_TASK_SPEC_EDIT=1.`);
  }
  const prevScope = new Set(prev.scope_files);
  if (prevScope.size > 0) {
    const nextScope = next.scope_files ?? [];
    if (nextScope.length === 0 || nextScope.some(f => !prevScope.has(f))) {
      errors.push(`Cổng 10 (${TASK_SPEC_REL}): cấm mở rộng hoặc xóa trống scope_files khi chưa đặt ALLOW_TASK_SPEC_EDIT=1.`);
    }
  }
  const prevWritable = new Set(prev.writable_tests);
  if ((next.writable_tests ?? []).some(f => !prevWritable.has(f))) {
    errors.push(`Cổng 7 (${TASK_SPEC_REL}): cấm thêm tệp mới vào writable_tests khi chưa đặt ALLOW_TASK_SPEC_EDIT=1.`);
  }
  if ((next.max_edit_retries ?? 3) > (prev.max_edit_retries ?? 3)) {
    errors.push(`Cổng 10 (${TASK_SPEC_REL}): cấm tăng max_edit_retries khi chưa đặt ALLOW_TASK_SPEC_EDIT=1.`);
  }
  return errors;
}

/** Xóa sạch .cache/agent/task-spec.json sau khi hoàn tất tác vụ.
 * @param {string} [rootDir] @returns {boolean} */
export function clearTaskSpec(rootDir = ROOT) {
  const abs = path.join(rootDir, TASK_SPEC_REL);
  if (!existsSync(abs)) return false;
  rmSync(abs, { force: true });
  return true;
}

if (import.meta.filename === process.argv[1]) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--clear')) {
    if (process.env['ALLOW_TASK_SPEC_EDIT'] !== '1') { console.error('Cổng 12: cần đặt ALLOW_TASK_SPEC_EDIT=1 để xóa task-spec.json.'); process.exit(1); }
    const removed = clearTaskSpec(ROOT);
    console.log(removed ? `Đã xóa ${TASK_SPEC_REL}.` : `Không có ${TASK_SPEC_REL} để xóa.`);
    process.exit(0);
  }
  const res = loadTaskSpec(ROOT);
  if (!res.ok) {
    console.error(res.error);
    process.exit(1);
  }
  console.log(res.spec ? JSON.stringify(res.spec, null, 2) : `Chưa có ${TASK_SPEC_REL}.`);
}

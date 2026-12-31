// Chính sách Cổng 12 (khóa manifest dependency) và Cổng 7 mở rộng (Immutable Test Lock).
// Tách khỏi tools/hooks/gates.mjs để giữ mỗi tệp công cụ dưới trần 400 dòng.
import path from 'node:path';

/** Danh sách 8 tệp manifest dependency bị khóa bởi Cổng 12 khi thiếu ALLOW_DEPENDENCY_EDIT=1. */
export const DEPENDENCY_MANIFEST_FILES = Object.freeze(new Set([
  'package.json',
  'package-lock.json',
  'tools/requirements.txt',
  'tools/requirements-fonts.txt',
  'tools/kernel/rust/Cargo.toml',
  'tools/kernel/rust/Cargo.lock',
  'tools/vendor.json',
  'tools/assets.json',
]));

const IMMUTABLE_TEST_RE = /^tests\/(?:.+\.(?:[cm]?js|py)|(?:conformance|fixtures)\/.+\.json|moc\.json)$/;
const HARD_INVARIANT_TEST_RE = /^tests\/(?:oracle\.js|moc\.json|conformance\/.+\.json|(?:rules|toolchain|gate-canaries|contracts)\.test\.js)$/;

/** Chuẩn hóa đường dẫn tương đối POSIX.
 * @param {string} rel @returns {string} */
function normRel(rel) {
  const n = path.posix.normalize(rel.replaceAll('\\', '/')).replace(/^\.\//, ''); return n === '.' ? '' : n;
}

/** Cổng 12: chặn sửa mọi tệp manifest dependency khi chưa đặt ALLOW_DEPENDENCY_EDIT=1.
 * @param {string} rel @param {{ allowDependencyEdit?: boolean }} [opts] @returns {string[]} */
export function checkDependencyManifestLock(rel, opts = {}) {
  const norm = normRel(rel);
  if (!DEPENDENCY_MANIFEST_FILES.has(norm)) return [];
  const allowed = opts.allowDependencyEdit ?? process.env['ALLOW_DEPENDENCY_EDIT'] === '1';
  if (allowed) return [];
  return [
    `Cổng 12 (${norm}): cấm sửa tệp manifest dependency khi chưa bật ALLOW_DEPENDENCY_EDIT=1.`,
  ];
}

/** Cổng 7 mở rộng (Immutable Test Lock): khóa mọi tệp kiểm thử đã tồn tại khi bật khóa test.
 * @param {string} rel
 * @param {string | null} diskContent
 * @param {{ lockTests?: boolean, writableTests?: readonly string[], allowInvariantCoedit?: boolean }} [opts]
 * @returns {string[]} */
export function checkImmutableTestLock(rel, diskContent, opts = {}) {
  const norm = normRel(rel);
  if (!IMMUTABLE_TEST_RE.test(norm)) return [];
  if (diskContent === null) return [];

  const allowCoedit = opts.allowInvariantCoedit ?? process.env['ALLOW_INVARIANT_COEDIT'] === '1';
  if (HARD_INVARIANT_TEST_RE.test(norm) && !allowCoedit) {
    const locked = opts.lockTests ?? process.env['MINHNO1_LOCK_TESTS'] === '1';
    if (locked) {
      return [
        `Cổng 7 (${norm}): tệp chuẩn bất biến luôn bị khóa khi bật Immutable Test Lock nếu thiếu ALLOW_INVARIANT_COEDIT=1.`,
      ];
    }
  }

  const lockTests = opts.lockTests ?? process.env['MINHNO1_LOCK_TESTS'] === '1';
  if (!lockTests) return [];

  const writable = new Set((opts.writableTests ?? []).map(normRel));
  if (writable.has(norm) && !HARD_INVARIANT_TEST_RE.test(norm)) return [];
  if (writable.has(norm) && allowCoedit) return [];

  return [
    `Cổng 7 (${norm}): Immutable Test Lock đang bật — cấm sửa tệp kiểm thử hiện có ngoài writable_tests.`,
  ];
}

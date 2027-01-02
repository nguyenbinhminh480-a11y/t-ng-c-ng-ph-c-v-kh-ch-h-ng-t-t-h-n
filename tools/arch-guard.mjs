// Hàng rào cơ học kiến trúc AI-Native: Ratchet LOC Gate (cơ chế bánh cóc) và Test Anti-Tampering Gate.
// Mọi tệp mới bắt buộc nằm dưới trần LOC; tệp cũ trong arch-baseline.json cấm tăng dù chỉ 1 dòng.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { formatAgentReport } from './agent-report.mjs';
import { checkProofGate } from './proof-gate.mjs';
import { stripJsCode } from './sast/js-lexer.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** @typedef {'web_js' | 'tools' | 'tests' | 'types'} LocGroup */

/** @type {Readonly<Record<LocGroup, number>>} */
export const LOC_CAPS = Object.freeze({
  web_js: 400,
  tools: 400,
  tests: 500,
  types: 300,
});

const SKIP_DIRS = new Set([
  'node_modules',
  'vendor',
  'bench',
  'fixtures',
  'data',
  'dist',
  'target',
  '__pycache__',
]);

const PY_STR_OR_COMMENT_RE = /[rRbBuUfF]{0,2}(?:"""(?:\\[^]|[^\\])*?"""|'''(?:\\[^]|[^\\])*?'''|"(?:\\(?:\r\n|[^])|[^"\\\n])*"|'(?:\\(?:\r\n|[^])|[^'\\\n])*')|#[^\n]*/g;

// Ghép động mẫu gian lận test để tệp gác cổng không chứa chuỗi bị cấm nguyên văn.
const JS_TEST_TAMPER_RE = new RegExp(
  [
    ['\\b(?:test|it|describe|suite)(?:\\.(?:sk', 'ip|on', 'ly|to', 'do)|\\s*\\[\\s*[\'"`](?:sk', 'ip|on', 'ly|to', 'do)[\'"`]\\s*\\])\\s*\\('].join(''),
    ['\\b(?:t|ctx|context)(?:\\.(?:sk', 'ip|to', 'do)|\\s*\\[\\s*[\'"`](?:sk', 'ip|to', 'do)[\'"`]\\s*\\])\\s*\\('].join(''),
    ['(?<!\\.)\\b(?:xi', 't|xte', 'st|xde', 'scribe|fte', 'st)\\s*\\('].join(''),
    ['\\{(?:[^{}]*[,\\s])?[\'"`]?(?:sk', 'ip|on', 'ly|to', 'do)[\'"`]?\\s*:\\s*(?!(?:(?:false|null|undefined)\\b|0(?![.\\dxXbBoO])|\'\'(?:\\s*[,}])|\\s))'].join(''),
  ].join('|'),
);

const PY_TEST_TAMPER_RE = new RegExp(
  [
    ['@\\s*(?:(?:unittest\\.)?(?:sk', 'ip(?:If|Unless)?|expectedFailure)|pytest\\.mark\\.(?:sk', 'ip(?:if)?|xfail))\\b'].join(''),
    ['(?:\\.sk', 'ipTest|\\bpytest\\.(?:sk', 'ip|xfail))\\s*\\('].join(''),
  ].join('|'),
);

/** Đếm số dòng thực của tệp (khớp wc -l / editor).
 * @param {string} text @returns {number} */
export function countLines(text) {
  if (!text) return 0;
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return trimmed ? trimmed.split('\n').length : 0;
}

/** Xác định nhóm trần LOC áp dụng cho đường dẫn tương đối từ gốc kho.
 * @param {string} rel
 * @returns {{ group: LocGroup, cap: number } | null} */
export function capForRel(rel) {
  const norm = rel.split(path.sep).join('/');
  if (
    norm.startsWith('web/vendor/')
    || norm.startsWith('web/data/')
    || norm.startsWith('tests/bench/')
    || norm.startsWith('tests/fixtures/')
    || norm.startsWith('tools/kernel/rust/target/')
    || norm.includes('/__pycache__/')
  ) {
    return null;
  }
  if (norm.startsWith('web/js/') && norm.endsWith('.js')) return { group: 'web_js', cap: LOC_CAPS.web_js };
  if (norm.startsWith('tools/') && /\.(?:mjs|js|py)$/.test(norm)) return { group: 'tools', cap: LOC_CAPS.tools };
  if (norm.startsWith('tests/') && /\.(?:js|mjs|cjs|py)$/.test(norm)) return { group: 'tests', cap: LOC_CAPS.tests };
  if (norm.startsWith('types/') && norm.endsWith('.d.ts')) return { group: 'types', cap: LOC_CAPS.types };
  return null;
}

/** Đọc tệp mốc bánh cóc tools/arch-baseline.json nếu tồn tại.
 * @param {string} [rootDir]
 * @returns {{ caps: Record<LocGroup, number>, files: Record<string, number> } | null} */
export function loadArchBaseline(rootDir = ROOT) {
  const p = path.join(rootDir, 'tools', 'arch-baseline.json');
  if (!existsSync(p)) return null;
  const raw = JSON.parse(readFileSync(p, 'utf8'));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('tools/arch-baseline.json phải là đối tượng JSON.');
  }
  const rec = /** @type {Record<string, unknown>} */ (raw);
  const filesRaw = rec['files'];
  if (typeof filesRaw !== 'object' || filesRaw === null || Array.isArray(filesRaw)) {
    throw new Error('tools/arch-baseline.json thiếu đối tượng "files".');
  }
  /** @type {Record<string, number>} */
  const files = {};
  for (const [k, v] of Object.entries(/** @type {Record<string, unknown>} */ (filesRaw))) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      throw new Error(`tools/arch-baseline.json: giá trị không hợp lệ cho "${k}".`);
    }
    files[k] = v;
  }
  return { caps: { ...LOC_CAPS }, files };
}

/** Kiểm tra cơ chế bánh cóc LOC trên một tệp cụ thể (dùng trong cả hook lẫn quét toàn kho).
 * @param {string} rel
 * @param {string} content
 * @param {{ caps: Record<LocGroup, number>, files: Record<string, number> } | null} baseline
 * @returns {string[]} */
export function checkSingleFileLoc(rel, content, baseline) {
  const info = capForRel(rel);
  if (!info) return [];
  const lines = countLines(content);
  const baseLimit = baseline && Object.hasOwn(baseline.files, rel) ? baseline.files[rel] : undefined;
  if (baseLimit !== undefined) {
    if (lines > baseLimit) {
      return [
        `Cổng 9 (Ratchet LOC — ${rel}): ${lines} dòng vượt mốc bánh cóc ${baseLimit} dòng (trần mới ${info.cap}). Cấm phình thêm; hãy tách nhỏ tệp.`,
      ];
    }
    return [];
  }
  if (lines > info.cap) {
    return [
      `Cổng 9 (Ratchet LOC — ${rel}): ${lines} dòng vượt trần cứng ${info.cap} dòng cho nhóm ${info.group}. Hãy tách theo miền/chủ đề.`,
    ];
  }
  return [];
}

/** Cổng 3 mở rộng: ngăn nới trần hoặc thêm tệp mới vào tools/arch-baseline.json.
 * @param {string} nextText @param {string | null} diskText @returns {string[]} */
export function checkArchBaselineRegression(nextText, diskText) {
  /** @type {string[]} */
  const errors = [];
  /** @type {unknown} */
  let nextObj;
  try {
    nextObj = JSON.parse(nextText);
  } catch (e) {
    return [`Cổng 3 (tools/arch-baseline.json): JSON không hợp lệ (${e instanceof Error ? e.message : String(e)}).`];
  }
  if (typeof nextObj !== 'object' || nextObj === null || Array.isArray(nextObj)) {
    return ['Cổng 3 (tools/arch-baseline.json): gốc JSON phải là đối tượng.'];
  }
  const nextRec = /** @type {Record<string, unknown>} */ (nextObj);
  const nextCaps = nextRec['caps'];
  if (typeof nextCaps !== 'object' || nextCaps === null || Array.isArray(nextCaps)) {
    return ['Cổng 3 (tools/arch-baseline.json): thiếu đối tượng "caps".'];
  }
  const nextFiles = nextRec['files'];
  if (typeof nextFiles !== 'object' || nextFiles === null || Array.isArray(nextFiles)) {
    return ['Cổng 3 (tools/arch-baseline.json): thiếu đối tượng "files".'];
  }

  for (const [group, hardCap] of Object.entries(LOC_CAPS)) {
    const val = /** @type {Record<string, unknown>} */ (nextCaps)[group];
    if (typeof val !== 'number' || !Number.isInteger(val) || val > hardCap || val <= 0) {
      errors.push(`Cổng 3 (tools/arch-baseline.json): cấm nới trần caps.${group} vượt ${hardCap} (đang ghi ${String(val)}).`);
    }
  }
  if (diskText === null) return errors;

  const prevRec = /** @type {Record<string, unknown>} */ (JSON.parse(diskText));
  const prevFiles = /** @type {Record<string, unknown>} */ (prevRec['files'] ?? {});
  for (const [file, nextLines] of Object.entries(/** @type {Record<string, unknown>} */ (nextFiles))) {
    if (typeof nextLines !== 'number' || !Number.isInteger(nextLines) || nextLines <= 0) {
      errors.push(`Cổng 3 (tools/arch-baseline.json): số dòng không hợp lệ cho "${file}".`);
      continue;
    }
    if (!Object.hasOwn(prevFiles, file)) {
      errors.push(`Cổng 3 (tools/arch-baseline.json): cấm thêm tệp mới "${file}" vào danh sách ngoại lệ; tệp mới phải tuân trần cứng.`);
      continue;
    }
    const oldLines = prevFiles[file];
    if (typeof oldLines === 'number' && nextLines > oldLines) {
      errors.push(`Cổng 3 (tools/arch-baseline.json): cấm nới mốc bánh cóc "${file}" từ ${oldLines} lên ${nextLines} dòng.`);
    }
  }
  return errors;
}

/** Quét tĩnh chống gian lận bài kiểm thử (.skip/.only/@unittest.skip) trong tests/.
 * @param {string} rel @param {string} content @returns {string[]} */
export function checkTestTampering(rel, content) {
  const norm = rel.split(path.sep).join('/');
  if (!norm.startsWith('tests/') || norm.startsWith('tests/bench/') || norm.startsWith('tests/fixtures/')) {
    return [];
  }
  if (/\.(?:js|mjs|cjs)$/.test(norm)) {
    const stripped = stripJsCode(content, v => (/^(?:sk(?:ip)|on(?:ly)|to(?:do))$/.test(v) ? `'${v}'` : v ? "'_'" : "''"));
    const hit = stripped.match(JS_TEST_TAMPER_RE);
    if (hit) {
      return [`Cổng 7 (${norm}): phát hiện lệnh bỏ qua/cô lập bài kiểm thử bị cấm "${hit[0]}".`];
    }
  } else if (norm.endsWith('.py')) {
    const stripped = content.replaceAll(PY_STR_OR_COMMENT_RE, m => (m[0] === '#' ? '' : "''"));
    const hit = stripped.match(PY_TEST_TAMPER_RE);
    if (hit) {
      return [`Cổng 7 (${norm}): phát hiện lệnh bỏ qua bài kiểm thử Python bị cấm "${hit[0]}".`];
    }
  }
  return [];
}

/** Tiêu chuẩn 5 (AST/LSP): cấm export default trong web/js/ và tools/ để giữ 100% Named Exports tường minh.
 * @param {string} rel @param {string} content @returns {string[]} */
export function checkNamedExports(rel, content) {
  const norm = rel.split(path.sep).join('/');
  if (!((norm.startsWith('web/js/') && norm.endsWith('.js')) || (norm.startsWith('tools/') && /\.(?:mjs|js)$/.test(norm)))) {
    return [];
  }
  const stripped = stripJsCode(content);
  if (/\bexport(?:\s+default\b|\s*\{(?:[^}]*\bas\s+default\b|(?:[^}]*,)?\s*default\s*[,}]))/.test(stripped)) {
    return [
      `Cổng 9 (AST Named Export — ${norm}): cấm dùng "export default" trong web/js/ và tools/; hãy dùng Named Export để AI/LSP truy vết 100% nơi gọi.`,
    ];
  }
  return [];
}

/** Tiêu chuẩn 14 (Spec Contract — Cổng 10): kiểm tra tệp có nằm trong phạm vi cho phép MINHNO1_SCOPE_FILES không.
 * @param {string} rel @param {string} [scopeSpec] @returns {string[]} */
export function checkScopeContract(rel, scopeSpec) {
  const raw = (scopeSpec ?? '').trim();
  if (!raw) return [];
  const norm = rel.split(path.sep).join('/');
  const patterns = raw.split(/[\n,;]+/).map(s => s.trim().replace(/^\.\//, '')).filter(Boolean);
  if (!patterns.length) return [];
  const matched = patterns.some(pat => {
    if (pat.endsWith('/')) return norm.startsWith(pat);
    if (pat.includes('*')) {
      const re = new RegExp(`^${pat.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll(/\*\*\/|\*\*|\*/g, m => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'))}$`);
      return re.test(norm);
    }
    return norm === pat;
  });
  if (!matched) {
    return [
      `Cổng 10 (Spec Scope — ${norm}): tệp nằm ngoài phạm vi MINHNO1_SCOPE_FILES (${patterns.join(', ')}). Chốt lại phạm vi trước khi sửa lan.`,
    ];
  }
  return [];
}

/** Chuyển thông điệp vi phạm sang bản ghi JSON gọn cho AI parse (file, line, rule_id, what_failed, fix_hint).
 * @param {string} file @param {string} message @param {number} [line]
 * @returns {{ file: string, line: number, rule_id: string, what_failed: string, fix_hint: string }} */
function toIssue(file, message, line = 1) {
  let ruleId = 'ARCH_GUARD';
  let fixHint = 'Xem thông báo lỗi và tách tệp hoặc tuân thủ bất biến tương ứng.';
  if (message.includes('Ratchet LOC')) {
    ruleId = 'ARCH_RATCHET_LOC';
    fixHint = 'Tách tệp theo miền/chủ đề để nằm dưới trần cứng hoặc cập nhật xoá mục đã rút khỏi tools/arch-baseline.json.';
  } else if (message.includes('AST Named Export')) {
    ruleId = 'AST_NAMED_EXPORT';
    fixHint = 'Đổi "export default" thành Named Export (export function/class/const ...).';
  } else if (message.includes('Cổng 7')) {
    ruleId = 'TEST_ANTI_TAMPER';
    fixHint = 'Gỡ bỏ lệnh bỏ qua/cô lập bài kiểm thử; sửa mã nguồn thay vì tắt test.';
  }
  return { file, line, rule_id: ruleId, what_failed: message, fix_hint: fixHint };
}

/** Duyệt đệ quy danh sách tệp tương đối trong một thư mục gốc.
 * @param {string} rootDir @param {string} sub @returns {string[]} */
function walkRel(rootDir, sub) {
  const absDir = path.join(rootDir, sub);
  if (!existsSync(absDir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = `${sub}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkRel(rootDir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/** Chạy toàn bộ hàng rào cơ học kiến trúc (Ratchet LOC + Test Anti-Tampering + Named Exports) trên toàn kho.
 * @param {string} [rootDir]
 * @returns {{
 *   ok: boolean,
 *   checkedFiles: number,
 *   baselineCount: number,
 *   violations: string[],
 *   issues: Array<{ file: string, line: number, rule_id: string, what_failed: string, fix_hint: string }>,
 * }} */
export function checkArchGuard(rootDir = ROOT) {
  /** @type {string[]} */
  const violations = [];
  /** @type {Array<{ file: string, line: number, rule_id: string, what_failed: string, fix_hint: string }>} */
  const issues = [];
  const baseline = loadArchBaseline(rootDir);
  if (!baseline) {
    const msg = 'Thiếu tools/arch-baseline.json để kích hoạt Ratchet LOC Gate.';
    return { ok: false, checkedFiles: 0, baselineCount: 0, violations: [msg], issues: [toIssue('tools/arch-baseline.json', msg)] };
  }

  const allFiles = [
    ...walkRel(rootDir, 'web/js'),
    ...walkRel(rootDir, 'tools'),
    ...walkRel(rootDir, 'tests'),
    ...walkRel(rootDir, 'types'),
  ].sort();

  const seen = new Set(allFiles);
  let checkedFiles = 0;

  for (const rel of allFiles) {
    const info = capForRel(rel);
    if (!info) continue;
    checkedFiles++;
    const content = readFileSync(path.join(rootDir, rel), 'utf8');
    const fileMsgs = [
      ...checkSingleFileLoc(rel, content, baseline),
      ...checkTestTampering(rel, content),
      ...checkNamedExports(rel, content),
    ];
    if (Object.hasOwn(baseline.files, rel)) {
      const lines = countLines(content);
      if (lines <= info.cap) {
        fileMsgs.push(
          `Cổng 9 (Ratchet LOC — ${rel}): tệp đã rút xuống ${lines} <= ${info.cap} dòng; hãy xoá khỏi tools/arch-baseline.json để khoá chặt mốc mới.`,
        );
      }
    }
    for (const msg of fileMsgs) {
      violations.push(msg);
      issues.push(toIssue(rel, msg));
    }
  }

  for (const baseRel of Object.keys(baseline.files)) {
    if (!seen.has(baseRel)) {
      const msg = `Cổng 9 (Ratchet LOC): mục "${baseRel}" trong tools/arch-baseline.json không còn tồn tại; hãy xoá khỏi baseline.`;
      violations.push(msg);
      issues.push(toIssue('tools/arch-baseline.json', msg));
    }
  }

  if (existsSync(path.join(rootDir, 'tools', 'capacity.json'))) {
    const proof = checkProofGate(rootDir);
    for (const msg of proof.violations) {
      violations.push(msg);
      issues.push({
        file: msg.includes('tls/cert.mjs') ? 'tools/tls/cert.mjs' : msg.includes('vault.js') ? 'web/js/io/vault.js' : msg.includes('auth.js') ? 'web/js/core/auth.js' : 'tools/capacity.json',
        line: 1,
        rule_id: msg.includes('Cổng 11') ? 'CRYPTO_ANTI_DOWNGRADE' : 'PROOF_CARRYING_ESCALATION',
        what_failed: msg,
        fix_hint: 'Giữ nguyên bất biến bảo mật/vật lý; nâng năng lực phải kèm MINHNO1_SCALE_TARGET và bằng chứng thực nghiệm.',
      });
    }
  }

  return {
    ok: violations.length === 0,
    checkedFiles,
    baselineCount: Object.keys(baseline.files).length,
    violations,
    issues,
  };
}

if (import.meta.filename === process.argv[1]) {
  const args = new Set(process.argv.slice(2));
  const asAgent = args.has('--agent');
  const asJson = !asAgent && (args.has('--json') || args.has('--format=json'));
  const t0 = Date.now();
  const res = checkArchGuard(ROOT);
  if (asAgent) {
    console.log(formatAgentReport({ cmd: 'arch-guard', ok: res.ok, ms: Date.now() - t0, failedSteps: res.ok ? [] : ['arch-guard'], issues: res.issues }));
    process.exit(res.ok ? 0 : 1);
  }
  if (asJson) {
    console.log(JSON.stringify({ ok: res.ok, checkedFiles: res.checkedFiles, baselineCount: res.baselineCount, issues: res.issues }, null, 2));
    process.exit(res.ok ? 0 : 1);
  }
  if (!res.ok) {
    for (const v of res.violations) console.error(v);
    process.exit(1);
  }
  console.log(`arch-guard đạt: ${res.checkedFiles} tệp hợp lệ (Ratchet LOC + Anti-Tampering + Named Exports, còn ${res.baselineCount} tệp cũ trong baseline).`);
}

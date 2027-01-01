// Lõi cổng kiểm duyệt dùng chung cho Claude Code, Cursor, Antigravity và Git pre-commit (< 200 ms, đồng bộ).
// Canh 12 cổng bất biến (Ratchet LOC, Named Exports, Anti-Tampering, Scope Guard, Proof Escalation, Crypto, Manifest Lock).
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import {
  checkArchBaselineRegression,
  checkNamedExports,
  checkScopeContract,
  checkSingleFileLoc,
  checkTestTampering,
  loadArchBaseline,
} from '../arch-guard.mjs';
import { checkCapacityEscalation, checkCryptoAntiDowngrade } from '../proof-gate.mjs';
import { checkImagePathPolicy } from './image-guard.mjs';
import { checkDependencyManifestLock, checkImmutableTestLock } from './policy-gates.mjs';
import { TASK_SPEC_REL, checkTaskSpecEdit, loadTaskSpec } from './task-spec.mjs';
import { scanAiTextSafety } from '../sast/ai-safety.mjs';

export const ROOT = path.resolve(import.meta.dirname, '../..');

export const CRITICAL_SCAR_FILES = new Set([
  'web/js/core/codec.js', 'web/js/core/kernel.js', 'web/js/core/score.js', 'web/js/core/match.js',
  'web/js/core/reader.js', 'web/js/core/auth.js', 'web/js/service/store.js', 'web/js/service/live.js',
  'web/js/service/pool.js', 'web/js/io/prefs.js', 'web/sw.js', 'tools/build-web.mjs', 'tests/auth-vault.test.js',
]);

export const INVARIANT_GUARD_FILES = new Set([
  'tests/rules.test.js', 'tests/toolchain.test.js', 'tests/oracle.js', 'tests/contracts.test.js',
  'tools/arch-guard.mjs', 'tools/arch-baseline.json', 'tools/capacity.json', 'tools/proof-gate.mjs',
]);

const AUTH_TEST_RE = /^tests\/auth(?:-[\w-]+)?\.test\.js$/;
const GUARDED_ASSERT_TESTS = new Set([
  'tests/tls.test.js', 'tests/contracts.test.js', 'tests/rules.test.js', 'tests/toolchain.test.js',
  'tests/hooks.test.js', 'tests/arch-guard.test.js', 'tests/gate-canaries.test.js', 'tests/scale-proof.test.js',
  'tests/conformance.test.js',
]);

export const ROOT_ALLOWLIST = new Set([
  '.agent', '.agents', '.claude', '.codex', '.cursor', '.env.example', '.git', '.github', '.githooks', '.gitignore', '.oxlintrc.json',
  'AGENTS.md', 'ARCHITECTURE.md', 'CLAUDE.md', 'GEMINI.md', 'README.md', 'dist', 'docs', 'node_modules',
  'package-lock.json', 'package.json', 'ruff.toml', 'tests', 'tools',
  'tsconfig.base.json', 'tsconfig.core.json', 'tsconfig.io.json', 'tsconfig.json', 'tsconfig.service.json', 'tsconfig.tools.json', 'tsconfig.worker.json',
  'types', 'web',
]);

const GENERATED_FILES = new Set(['CLAUDE.md', 'GEMINI.md', '.agent/workflows/kiem-dinh.md']);
const AI_TEXT_FILE_RE = /^(?:(?:AGENTS|CLAUDE|GEMINI|README|ARCHITECTURE)\.md|(?:web\/js\/(?:core|io|service|ui)|tools|tests)\/AGENTS\.md|(?:\.claude|\.cursor|\.codex|\.agent|\.agents|docs\/bai-hoc)\/.+)$/;
const CONTROL_PLANE_RE = /^(?:\.claude\/settings(?:\.local)?\.json|\.cursor\/hooks\.json|\.agents\/hooks\.json|\.codex\/config\.toml|\.githooks\/|tools\/(?:hooks|sast)\/|tools\/(?:sast|arch-guard|proof-gate|ci-plan|stamp|check|typecheck|sync-agents|serve|serve-http|assets|build-web|tls|after|make-auth|install-browser)\.mjs$|tools\/(?:fetch|verify|vendor)\.py$|tools\/kernel\/(?:gate\/|(?:(?:rust-)?build\.mjs|rust_agent_gate\.py|justfile|rust\/(?:rust-toolchain\.toml|build\.rs))$)|tools\/tls\/(?:cert|probe)\.mjs$|tools\/build-web\/(?:safety|budget)\.mjs$|\.oxlintrc\.json$|ruff\.toml$|tsconfig(?:\.[a-z]+)?\.json$|\.github\/workflows\/)/;

// Ghép động mẫu từ khoá cấm để bản thân tệp canh không chứa chuỗi đường tắt nguyên văn.
const BYPASS_ALL_RE = new RegExp(
  [
    ['@ts', '-(?:ignore|expect-error|nocheck)\\b'].join(''),
    ['(?:eslint|oxlint)', '-disable(?:-[a-z-]+)?\\b'].join(''),
    ['\\bas\\s+', 'any\\b'].join(''),
    ['#\\s*', '(?:no', 'qa|type:\\s*ig', 'nore|no', 'sec)\\b|\\bcppcheck-', 'suppress\\b'].join(''),
    ['\\bNO', 'LINT(?:NEXTLINE|BEGIN|END)?\\b'].join(''),
  ].join('|'),
);

const RUST_BYPASS_RE = new RegExp(
  [
    ['#\\s*!?\\s*\\[\\s*(?:cfg_attr\\s*\\([^\\]]*,\\s*)?(?:[\\w:]+::)?(?:(?:al', 'low|ex', 'pect)\\s*\\(|al', 'low_internal_unsafe\\b)'].join(''),
    ['\\.(?:un', 'wrap|ex', 'pect)(?:_unchecked)?\\s*\\('].join(''),
    ['\\b(?:(?:pa', 'nic|to', 'do|unim', 'plemented|unreach', 'able|asm|global_asm|naked_asm)!\\s*[({\\[]|unreach', 'able_unchecked\\s*\\()'].join(''),
  ].join('|'),
);

const WEB_SINK_RE = new RegExp(
  [
    ['\\.inner', 'HTML\\b'].join(''),
    ['\\.outer', 'HTML\\b'].join(''),
    ['\\.insertAdjacent', 'HTML\\b'].join(''),
    ['\\.(?:set|parse)', 'HTMLUnsafe\\b|\\bsrc', 'doc\\b'].join(''),
    '\\beval\\s*\\(|\\bnew\\s+Function\\s*\\(|\\bdocument\\.write(?:ln)?\\s*\\(|\\.createContextualFragment\\s*\\(',
    '\\b(?:DOMParser|XMLHttpRequest|WebSocket(?:Stream)?|WebTransport|RTCPeerConnection|RTCDataChannel|SharedWorker|EventSource|fetchLater|XSLTProcessor)\\b|\\.(?:parseFromString|sendBeacon)\\s*\\(|\\bdocument\\.open\\s*\\(',
  ].join('|'),
);

const TOOLS_SINK_RE = new RegExp(['\\bexec', 'Sync\\b|\\bexec\\s*\\(|\\bshell', '\\s*:\\s*(?:true|[\'"`])'].join(''));

/** @param {string} p @param {number} [n] @returns {string} */
function real(p, n = 0) { try { return realpathSync(p); } catch { const d = path.dirname(p); return n < 8 && lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ? real(path.resolve(d, readlinkSync(p)), n + 1) : (d === p ? p : path.join(real(d, n + 1), path.basename(p))); } }
/** Chuẩn hoá đường dẫn tương đối từ gốc kho mã.
 * @param {string} filePath @param {string} [rootDir] */
export function toRelPath(filePath, rootDir = ROOT) {
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(rootDir, filePath);
  return path.relative(real(rootDir), real(abs)).split(path.sep).join('/');
}

/** Kiểm tra tệp có thuộc nhóm tệp quy tắc sinh tự động từ AGENTS.md không.
 * @param {string} rel */
export function isGeneratedRuleFile(rel) {
  if (GENERATED_FILES.has(rel)) return true;
  if (rel.startsWith('.claude/rules/') && rel.endsWith('.md')) return true;
  if (rel.startsWith('.cursor/rules/') && rel.endsWith('.mdc')) return true;
  if (rel.startsWith('.agent/rules/') && rel.endsWith('.md')) return true;
  return false;
}

/** Trích xuất các dòng thẻ @scar/@reflex ở 20 dòng đầu tệp để bơm ngữ cảnh trước khi sửa.
 * @param {string} rel @param {string} text */
export function extractScarContext(rel, text) {
  if (!CRITICAL_SCAR_FILES.has(rel)) return '';
  const head = text.split('\n').slice(0, 20);
  const cards = head.filter(l => /\/\/\s*@(?:scar|reflex)\b/.test(l));
  if (!cards.length) return '';
  return `CẢNH BÁO THẺ SẸO (${rel}):\n${cards.join('\n')}`;
}

/** Mô phỏng thao tác Write / Edit / MultiEdit ngay trong RAM để kiểm cổng trước khi chạm đĩa.
 * @param {string | null} original
 * @param {string} toolName
 * @param {Record<string, unknown>} toolInput
 * @returns {{ ok: true, content: string } | { ok: false, reason: string }} */
export function applyEditPatch(original, toolName, toolInput) {
  if (toolName === 'Write' || toolName === 'CreateFile') {
    const content = toolInput['content'];
    if (typeof content !== 'string') return { ok: false, reason: 'Thiếu trường content dạng chuỗi cho thao tác Write.' };
    return { ok: true, content };
  }

  if (toolName === 'Edit' || toolName === 'StrReplace') {
    if (original === null) return { ok: false, reason: 'Không thể áp dụng Edit lên tệp chưa tồn tại.' };
    const oldStr = toolInput['old_string'];
    const newStr = toolInput['new_string'];
    if (typeof oldStr !== 'string' || typeof newStr !== 'string') {
      return { ok: false, reason: 'Thiếu old_string hoặc new_string cho thao tác Edit.' };
    }
    if (!original.includes(oldStr)) {
      return { ok: false, reason: 'Không tìm thấy đoạn old_string trong tệp gốc để mô phỏng vá.' };
    }
    const replaceAll = toolInput['replace_all'] === true;
    const content = replaceAll ? original.replaceAll(oldStr, () => newStr) : original.replace(oldStr, () => newStr);
    return { ok: true, content };
  }

  if (toolName === 'MultiEdit') {
    if (original === null) return { ok: false, reason: 'Không thể áp dụng MultiEdit lên tệp chưa tồn tại.' };
    const edits = toolInput['edits'];
    if (!Array.isArray(edits) || !edits.length) {
      return { ok: false, reason: 'Thiếu danh sách edits hợp lệ cho MultiEdit.' };
    }
    let cur = original;
    for (const item of edits) {
      if (typeof item !== 'object' || item === null) return { ok: false, reason: 'Phần tử edit trong MultiEdit không hợp lệ.' };
      const rec = /** @type {Record<string, unknown>} */ (item);
      const oldStr = rec['old_string'];
      const newStr = rec['new_string'];
      if (typeof oldStr !== 'string' || typeof newStr !== 'string' || !cur.includes(oldStr)) {
        return { ok: false, reason: 'Không khớp old_string trong MultiEdit.' };
      }
      cur = rec['replace_all'] === true ? cur.replaceAll(oldStr, () => newStr) : cur.replace(oldStr, () => newStr);
    }
    return { ok: true, content: cur };
  }

  return { ok: false, reason: `Không hỗ trợ mô phỏng công cụ ${toolName}.` };
}

/** Cổng 3: kiểm tra chặt từng khoá của tests/moc.json không được nới trần hay hạ độ chính xác.
 * @param {string} nextText @param {string | null} diskText @returns {string[]} */
function checkMocRegression(nextText, diskText) {
  /** @type {string[]} */
  const errors = [];
  /** @type {unknown} */
  let nextObj;
  try {
    nextObj = JSON.parse(nextText);
  } catch (e) {
    return [`Cổng 3 (tests/moc.json): JSON không hợp lệ (${e instanceof Error ? e.message : String(e)}).`];
  }
  if (typeof nextObj !== 'object' || nextObj === null || Array.isArray(nextObj)) {
    return ['Cổng 3 (tests/moc.json): gốc JSON phải là đối tượng.'];
  }
  if (diskText === null) return errors;

  const prevObj = /** @type {Record<string, unknown>} */ (JSON.parse(diskText));
  const nextRec = /** @type {Record<string, unknown>} */ (nextObj);

  for (const [group, prevGroup] of Object.entries(prevObj)) {
    const nextGroup = nextRec[group];
    if (typeof prevGroup !== 'object' || prevGroup === null) continue;
    if (typeof nextGroup !== 'object' || nextGroup === null || Array.isArray(nextGroup)) {
      errors.push(`Cổng 3 (tests/moc.json): không được xoá nhóm mốc "${group}".`);
      continue;
    }
    const pMap = /** @type {Record<string, unknown>} */ (prevGroup);
    const nMap = /** @type {Record<string, unknown>} */ (nextGroup);
    for (const [metric, oldVal] of Object.entries(pMap)) {
      if (typeof oldVal !== 'number') continue;
      const newVal = nMap[metric];
      if (typeof newVal !== 'number' || !Number.isFinite(newVal)) {
        errors.push(`Cổng 3 (tests/moc.json): thiếu hoặc sai số ở "${group}.${metric}".`);
        continue;
      }
      const lowerIsBetter = metric.toLowerCase().includes('trần');
      if (lowerIsBetter && newVal > oldVal) {
        errors.push(`Cổng 3 (tests/moc.json): cấm nới trần "${group}.${metric}" từ ${oldVal} lên ${newVal}.`);
      } else if (!lowerIsBetter && newVal < oldVal) {
        errors.push(`Cổng 3 (tests/moc.json): cấm hạ ngưỡng "${group}.${metric}" từ ${oldVal} xuống ${newVal}.`);
      }
    }
  }
  return errors;
}

/** Cổng 5: kiểm an toàn web/sw.js (header giải nén khi dùng new Headers & bảo vệ tra cứu MANIFEST).
 * @param {string} content @returns {string[]} */
function checkServiceWorker(content) {
  /** @type {string[]} */
  const errors = [];
  if (/\bnew\s+Headers\s*\(/.test(content)) {
    const requiredDeletes = ['content-encoding', 'content-length', 'transfer-encoding'];
    for (const hdr of requiredDeletes) {
      const re = new RegExp(`\\.delete\\s*\\(\\s*['"\`]${hdr}['"\`]\\s*\\)`, 'i');
      if (!re.test(content)) {
        errors.push(`Cổng 5 (web/sw.js): dùng new Headers(...) bắt buộc phải xoá header "${hdr}".`);
      }
    }
  }
  const stripped = content.replaceAll(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[^]|[^\\`])*`|\/\*[^]*?\*\/|\/\/.*$/gm, m => (m[0] === '/' ? '' : m));
  const lines = stripped.split('\n');
  for (const line of lines) {
    if (!/\bMANIFEST\s*\[/.test(line)) continue;
    const safeLine = !/\bMANIFEST\s*\[/.test(line.replaceAll(/!\s*Object\.hasOwn\b|\bObject\.hasOwn\s*\(\s*MANIFEST\s*,\s*([A-Za-z_$]\w*)\s*\)\s*(?:\?|&&)\s*MANIFEST\s*\[\s*\1\s*\]/g, ''));
    if (!safeLine) {
      errors.push('Cổng 5 (web/sw.js): truy cập MANIFEST[...] trực tiếp phải bọc qua Object.hasOwn(MANIFEST, ...) / lookupManifest().');
      break;
    }
  }
  return errors;
}

/** Cổng 7: kiểm tính toàn vẹn bài kiểm bảo mật & chống gian lận (.skip/.only/giảm assert).
 * @param {string} rel @param {string} content @param {string | null} diskContent @param {boolean} allowRelax @returns {string[]} */
function checkTestIntegrity(rel, content, diskContent, allowRelax) {
  const errors = [...checkTestTampering(rel, content)];
  const JS_COMMENT_STR_RE = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[^]|[^\\`])*`|\/\*[^]*?\*\/|\/\/.*$/gm;
  if (AUTH_TEST_RE.test(rel)) {
    const stripped = content.replaceAll(JS_COMMENT_STR_RE, m => (m[0] === '/' ? '' : m));
    // Cấm gọi .includes() lên biến ciphertext/packed/sealed/enc/raw (SCAR-AUTH-01)
    if (/\b(?:raw|cipher|ciphertext|ct|blob|sealed|packed|encrypted|vaultRaw|storedVal|rawCipher)\w*\??\.includes\s*\(/i.test(stripped)) {
      errors.push(`Cổng 7 (${rel}): cấm dùng .includes() trên bản mã AES-GCM (SCAR-AUTH-01); hãy giải mã vòng tròn.`);
    }
  }
  if (!allowRelax && diskContent !== null && (AUTH_TEST_RE.test(rel) || GUARDED_ASSERT_TESTS.has(rel))) {
    const prevAsserts = (diskContent.replaceAll(JS_COMMENT_STR_RE, '').match(/\bassert\.[A-Za-z_]\w*\s*\(/g) ?? []).length;
    const nextAsserts = (content.replaceAll(JS_COMMENT_STR_RE, '').match(/\bassert\.[A-Za-z_]\w*\s*\(/g) ?? []).length;
    if (nextAsserts < prevAsserts) {
      errors.push(`Cổng 7 (${rel}): cấm xoá/làm yếu assert.* (${prevAsserts} -> ${nextAsserts}).`);
    }
  }
  return errors;
}

/** Chạy toàn bộ 12 cổng bất biến trên một thao tác sửa tệp.
 * @param {{
 *   filePath: string,
 *   content: string,
 *   rootDir?: string,
 *   diskContent?: string | null,
 *   stagedFiles?: readonly string[],
 *   allowInvariantCoedit?: boolean,
 *   allowGeneratedSync?: boolean,
 *   allowTestRelax?: boolean,
 *   allowDependencyEdit?: boolean,
 *   allowTaskSpecEdit?: boolean,
 *   lockTests?: boolean,
 *   skipLocCheck?: boolean,
 *   scopeFiles?: string,
 *   scaleTarget?: string,
 * }} opts
 * @returns {{ ok: boolean, rel: string, violations: string[], scarContext: string }} */
export function checkFileEdit(opts) {
  const rootDir = opts.rootDir ?? ROOT;
  const rel = toRelPath(opts.filePath, rootDir);
  const abs = path.join(rootDir, rel);
  const diskContent = opts.diskContent !== undefined
    ? opts.diskContent
    : (existsSync(abs) ? readFileSync(abs, 'utf8') : null);
  const { content } = opts;
  /** @type {string[]} */
  const violations = [];

  if (rel === TASK_SPEC_REL) {
    const specErrs = checkTaskSpecEdit(content, diskContent, opts.allowTaskSpecEdit !== undefined ? { allowEdit: opts.allowTaskSpecEdit } : {});
    return { ok: specErrs.length === 0, rel, violations: specErrs, scarContext: '' };
  }

  // Cổng 2: chặn tệp gốc ngoài danh sách trắng và tên gói ẩn trong package-lock.json
  const top = rel.split('/')[0] ?? '';
  if (!top || top === '..' || !ROOT_ALLOWLIST.has(top)) {
    violations.push(`Cổng 2: tệp/thư mục gốc "${top || rel}" nằm ngoài danh sách trắng.`);
  }
  if (rel === 'package-lock.json' && /"name"\s*:\s*"\.[^"]*"/.test(content)) {
    violations.push('Cổng 2 (package-lock.json): phát hiện trường "name" bắt đầu bằng dấu chấm (rò thư mục scratch).');
  }

  // Cổng 1: cấm đường tắt & sink nguy hiểm
  const inCodeTree = /^(?:web|tools|types|tests)\//.test(rel);
  const isCodeFile = /\.(?:[cm]?js|ts|py|c|h|rs)$/.test(rel);
  if (inCodeTree && isCodeFile) {
    const bypass = content.match(BYPASS_ALL_RE);
    if (bypass) violations.push(`Cổng 1 (${rel}): chứa đường tắt né kiểm tra bị cấm "${bypass[0]}".`);
    if (rel.endsWith('.rs')) {
      const testIdx = content.search(/^#\[\s*cfg\s*\(\s*test\s*\)\s*\]/m);
      const prodRust = testIdx === -1 ? content : (() => { let out = '', i = 0; while (i < content.length) { const m = content.slice(i).match(/^#\[\s*cfg\s*\(\s*test\s*\)\s*\]/m); if (!m || m.index === undefined) { out += content.slice(i); break; } out += content.slice(i, i + m.index); i += m.index + m[0].length; let d = 0, open = false; while (i < content.length) { const c = content[i], nx = content[i + 1]; if (c === '/' && nx === '/') { while (i < content.length && content[i] !== '\n') i++; continue; } if (c === '/' && nx === '*') { i += 2; for (let bd = 1; i < content.length && bd > 0;) { if (content[i] === '/' && content[i + 1] === '*') { bd++; i += 2; } else if (content[i] === '*' && content[i + 1] === '/') { bd--; i += 2; } else i++; } continue; } if (c === '"') { i++; while (i < content.length && content[i] !== '"') i += content[i] === '\\' ? 2 : 1; i++; continue; } if (c === "'" && nx === '\\' && content[i + 3] === "'") { i += 4; continue; } if (c === "'" && content[i + 2] === "'") { i += 3; continue; } i++; if (c === '{') { d++; open = true; } else if (c === '}') { if (open && --d === 0) break; } else if (c === ';' && !open) break; } } return out; })();
      const rustHit = prodRust.match(RUST_BYPASS_RE);
      if (rustHit) violations.push(`Cổng 1 (${rel}): chứa đường tắt hoặc lời gọi hoảng loạn Rust bị cấm "${rustHit[0]}".`);
    }
    if (rel.startsWith('web/')) {
      const sink = content.match(WEB_SINK_RE);
      if (sink) violations.push(`Cổng 1 (${rel}): chứa sink nguy hiểm bị cấm "${sink[0]}".`);
    }
    if (rel.startsWith('tools/') && /\.(?:[cm]?js)$/.test(rel)) {
      const stripped = content.replaceAll(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[^]|[^\\`])*`|\/\*[^]*?\*\/|\/\/.*$/gm, m => (m[0] === '/' ? '' : m));
      const sink = stripped.match(TOOLS_SINK_RE);
      if (sink) violations.push(`Cổng 1 (${rel}): cấm gọi shell không an toàn trong tools/ ("${sink[0]}"), chỉ dùng execFile/execFileSync.`);
    }
  }
  if (AI_TEXT_FILE_RE.test(rel)) violations.push(...scanAiTextSafety(rel, content).map(v => `Cổng 1 (AI Safety): ${v}`));

  // Cổng 3: chốt tests/moc.json, tools/arch-baseline.json và tools/capacity.json (Proof-Carrying Escalation)
  if (rel === 'tests/moc.json') violations.push(...checkMocRegression(content, diskContent));
  if (rel === 'tools/arch-baseline.json') violations.push(...checkArchBaselineRegression(content, diskContent));
  if (rel === 'tools/capacity.json') violations.push(...checkCapacityEscalation(content, diskContent, opts.scaleTarget !== undefined ? { rootDir, scaleTarget: opts.scaleTarget } : { rootDir }));

  // Cổng 4: chặn sửa đồng thời mã sản xuất và tệp canh bất biến nếu chưa xác nhận
  const allowCoedit = opts.allowInvariantCoedit ?? process.env['ALLOW_INVARIANT_COEDIT'] === '1';
  if (!allowCoedit && CONTROL_PLANE_RE.test(rel)) violations.push(`Cổng 4 (${rel}): cấm AI tự sửa hạ tầng móc kiểm soát/sandbox khi chưa đặt ALLOW_INVARIANT_COEDIT=1.`);
  if (!allowCoedit && opts.stagedFiles && opts.stagedFiles.length > 0) {
    const allTouched = new Set([...opts.stagedFiles.map(f => toRelPath(f, rootDir)), rel]);
    let hasProd = false;
    let hasGuard = false;
    for (const f of allTouched) {
      if ((f.startsWith('web/') || f.startsWith('tools/')) && !INVARIANT_GUARD_FILES.has(f)) hasProd = true;
      if (INVARIANT_GUARD_FILES.has(f)) hasGuard = true;
    }
    if (hasProd && hasGuard) {
      violations.push('Cổng 4: cấm sửa đồng thời mã sản xuất (web/, tools/) và tệp canh bất biến khi chưa đặt ALLOW_INVARIANT_COEDIT=1.');
    }
  }

  // Cổng 5 & Cổng 6: kiểm an toàn web/sw.js, LICENSE font, unicode-range và tệp sinh tự động
  if (rel === 'web/sw.js') violations.push(...checkServiceWorker(content));
  if (rel === 'web/vendor/fonts/LICENSE') violations.push('Cổng 6: cấm sửa tay web/vendor/fonts/LICENSE.');
  if (rel === 'web/style.css' && /@font-face\b/.test(content)) {
    const blocks = content.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    for (const block of blocks) {
      if (!/unicode-range\s*:/.test(block)) {
        violations.push('Cổng 6 (web/style.css): cấm bỏ thuộc tính unicode-range trong @font-face.');
        break;
      }
    }
  }
  if (!opts.allowGeneratedSync && isGeneratedRuleFile(rel)) {
    violations.push(`Cổng 6 (${rel}): tệp sinh tự động từ AGENTS.md — hãy sửa AGENTS.md rồi chạy node tools/sync-agents.mjs.`);
  }

  const taskSpecRes = loadTaskSpec(rootDir);
  if (!taskSpecRes.ok) violations.push(taskSpecRes.error);
  const taskSpec = taskSpecRes.ok ? taskSpecRes.spec : null;

  // Cổng 7: chống gian lận bài kiểm thử (.skip/.only), bảo vệ assert và Immutable Test Lock
  if (rel.startsWith('tests/')) {
    const allowRelax = opts.allowTestRelax ?? process.env['ALLOW_TEST_RELAX'] === '1';
    violations.push(...checkTestIntegrity(rel, content, diskContent, allowRelax));
    const lockTests = opts.lockTests ?? (process.env['MINHNO1_LOCK_TESTS'] === '1' || taskSpec?.lock_existing_tests === true);
    violations.push(...checkImmutableTestLock(rel, diskContent, {
      lockTests,
      allowInvariantCoedit: allowCoedit,
      ...(taskSpec?.writable_tests ? { writableTests: taskSpec.writable_tests } : {}),
    }));
  }

  // Cổng 8, 9, 10, 11, 12
  const imgPolicy = checkImagePathPolicy(rel);
  if (!imgPolicy.ok) violations.push(...imgPolicy.violations);
  if (inCodeTree) {
    violations.push(...checkNamedExports(rel, content));
    if (!opts.skipLocCheck) {
      const baseline = loadArchBaseline(rootDir);
      if (baseline) violations.push(...checkSingleFileLoc(rel, content, baseline));
    }
  }
  const scopeSpec = opts.scopeFiles ?? process.env['MINHNO1_SCOPE_FILES'] ?? (taskSpec?.scope_files?.length ? taskSpec.scope_files.join(',') : undefined);
  if (scopeSpec) violations.push(...checkScopeContract(rel, scopeSpec));
  violations.push(
    ...checkCryptoAntiDowngrade(rel, content, rootDir),
    ...checkDependencyManifestLock(rel, opts.allowDependencyEdit !== undefined ? { allowDependencyEdit: opts.allowDependencyEdit } : {}),
  );

  const scarContext = extractScarContext(rel, diskContent ?? content);
  return { ok: violations.length === 0, rel, violations, scarContext };
}

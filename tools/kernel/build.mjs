// Dịch scan.c sang WebAssembly rồi ghi vào web/js/core/kernel-code.js. Chỉ cần chạy khi sửa scan.c; trang không có bước dựng nào.
//     node tools/kernel/build.mjs            dịch và ghi. Cần clang 18 và lld: apt install clang-18 lld-18
//     node tools/kernel/build.mjs --check    dịch lại rồi so từng byte với bản đang có, để biết mã máy trong repo đúng là từ mã nguồn này
//     node tools/kernel/build.mjs --audit    kiểm định SAST mã nguồn C bằng lexer C thực (không cần clang), chặn pragma né cảnh báo, macro nối token ## và hàm C không an toàn
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

export const SOURCE = path.join(import.meta.dirname, 'scan.c');
export const TO = path.resolve(import.meta.dirname, '../../web/js/core/kernel-code.js');
const CLANG = process.env['CLANG'] ?? 'clang-18';
export const FLAGS = /** @type {const} */ ([
  '--target=wasm32',
  '-std=gnu17',
  '-O2',
  '-msimd128',
  '-nostdlib',
  '-ffreestanding',
  '-fno-math-errno',
  '-Wall',
  '-Wextra',
  '-Werror',
  '-Wundef',
  '-Wstrict-prototypes',
  '-Wimplicit-fallthrough',
  '-Wformat=2',
  '-Wwrite-strings',
  '-Wl,--no-entry',
  '-Wl,--strip-all',
  '-Wl,-z,stack-size=16384',
]);

const FORBIDDEN_C_FUNCS = new Set([
  'gets',
  'strcpy',
  'strcat',
  'sprintf',
  'vsprintf',
  'scanf',
  'sscanf',
  'malloc',
  'calloc',
  'realloc',
  'free',
  'alloca',
  'system',
  'popen',
  'execl',
  'execlp',
  'execle',
  'execv',
  'execvp',
  'execve',
  '__asm__',
  'asm', '__asm', '_Pragma', '__builtin_alloca', '__builtin_alloca_with_align',
]);

const FORBIDDEN_C_COMMENT_BYPASS = new RegExp(['\\b(?:NO', 'LINT(?:NEXTLINE|BEGIN|END)?|cppcheck-suppress)\\b'].join(''));
const FORBIDDEN_C_PRAGMA_RE = /^#\s*pragma\s+(?:clang|GCC)\s+(?:diagnostic\s+(?:ignored|warning|remark)|optimize|target|system_header)\b/;

/** @typedef {{ type: 'id' | 'str' | 'char' | 'comment' | 'pp' | 'punct', value: string }} CToken */

/** Bộ tách từ vựng C11/C23 thực:
 * - Pha 2 dịch C: nối dòng `\\\r?\n` trước khi tách token.
 * - Phân biệt chuẩn chuỗi `"..."` (escape `\"`, `\\`), hằng ký tự `'...'`, chú thích `//` & `/* ... * /`, và chỉ thị tiền xử lý `#...`.
 * @param {string} src @returns {CToken[]} */
export function lexC(src) {
  // Nối dòng theo C translation phase 2
  const joined = src.replaceAll(/\\\r?\n/g, '');
  /** @type {CToken[]} */
  const tokens = [];
  let i = 0;
  const len = joined.length;
  let lineStart = true;

  while (i < len) {
    const c = joined[i] ?? '';
    if (c === '\n' || c === '\r') {
      lineStart = true;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v') {
      i++;
      continue;
    }
    // Chú thích //
    if (c === '/' && joined[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && joined[i] !== '\n') i++;
      tokens.push({ type: 'comment', value: joined.slice(start, i) });
      continue;
    }
    // Chú thích /* ... */
    if (c === '/' && joined[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(joined[i] === '*' && joined[i + 1] === '/')) i++;
      i = Math.min(len, i + 2);
      tokens.push({ type: 'comment', value: joined.slice(start, i) });
      continue;
    }
    // Chỉ thị tiền xử lý ở đầu dòng (#pragma, #define, ...)
    if ((c === '#' || (c === '%' && joined[i + 1] === ':')) && lineStart) {
      const start = i;
      let raw = '#'; i += c === '#' ? 1 : 2;
      while (i < len && joined[i] !== '\n') {
        if (joined[i] === '"' || joined[i] === "'") {
          const q = joined[i];
          raw += joined[i++];
          while (i < len && joined[i] !== '\n') {
            if (joined[i] === '\\' && i + 1 < len) { raw += joined.slice(i, i + 2); i += 2; continue; }
            const ch = joined[i++];
            raw += ch;
            if (ch === q) break;
          }
          continue;
        }
        if (joined[i] === '/' && joined[i + 1] === '/') {
          const cStart = i;
          while (i < len && joined[i] !== '\n') i++;
          tokens.push({ type: 'comment', value: joined.slice(cStart, i) });
          break;
        }
        if (joined[i] === '/' && joined[i + 1] === '*') {
          const cStart = i;
          i += 2;
          while (i < len && !(joined[i] === '*' && joined[i + 1] === '/')) i++;
          i = Math.min(len, i + 2);
          tokens.push({ type: 'comment', value: joined.slice(cStart, i) });
          raw += ' ';
          continue;
        }
        raw += joined[i++];
      }
      tokens.push({ type: 'pp', value: raw.trim() || joined.slice(start, i).trim() });
      lineStart = false;
      continue;
    }
    lineStart = false;
    // Chuỗi ký tự "..." (tôn trọng \" và \\)
    if (c === '"') {
      const start = i;
      i++;
      while (i < len && joined[i] !== '"') {
        if (joined[i] === '\\' && i + 1 < len) i += 2;
        else i++;
      }
      if (i < len) i++;
      tokens.push({ type: 'str', value: joined.slice(start, i) });
      continue;
    }
    // Hằng ký tự '...'
    if (c === "'") {
      const start = i;
      i++;
      while (i < len && joined[i] !== "'") {
        if (joined[i] === '\\' && i + 1 < len) i += 2;
        else i++;
      }
      if (i < len) i++;
      tokens.push({ type: 'char', value: joined.slice(start, i) });
      continue;
    }
    // Định danh
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      i++;
      while (i < len && /\w/.test(joined[i] ?? '')) i++;
      tokens.push({ type: 'id', value: joined.slice(start, i) });
      continue;
    }
    // Toán tử nối token ## (nếu xuất hiện ngoài chỉ thị)
    if (c === '#' && joined[i + 1] === '#') {
      tokens.push({ type: 'punct', value: '##' });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: c });
    i++;
  }
  return tokens;
}

/** Kiểm định SAST mã nguồn C của nhân WASM freestanding bằng lexer C thực:
 * - Chặn chỉ thị né cảnh báo (#pragma clang/GCC diagnostic ignored, chú thích tắt clang-tidy/cppcheck).
 * - Chặn macro nối token `##` hoặc `#define` đánh tráo hàm C bị cấm.
 * - Chặn lời gọi hàm C không an toàn (không báo giả khi nằm trong chuỗi `"malloc("` hay chú thích, không mất mã sau `"//"`).
 * @param {string} src */
export function auditKernelSource(src) {
  const tokens = lexC(src);
  /** @type {Set<string>} */
  const forbiddenAliases = new Set(FORBIDDEN_C_FUNCS);
  /** @type {CToken[]} */
  const codeTokens = [];
  const isBannedCId = (/** @type {CToken} */ t, /** @type {CToken | undefined} */ next) => forbiddenAliases.has(t.value) || /^wasm_[a-z0-9]+_relaxed_|^__builtin_wasm_relaxed_|^(?:__)?optnone(?:__)?$/.test(t.value) || (/^(?:__)?(?:target|optimize)(?:__)?$/.test(t.value) && next?.value === '(');

  for (const tok of tokens) {
    if (tok.type === 'comment') {
      const bypass = tok.value.match(FORBIDDEN_C_COMMENT_BYPASS);
      if (bypass) {
        throw new Error(`scan.c chứa chỉ thị né kiểm tra C bị cấm: ${bypass[0]}`);
      }
      continue;
    }
    if (tok.type === 'pp') {
      if (FORBIDDEN_C_PRAGMA_RE.test(tok.value)) {
        throw new Error(`scan.c chứa chỉ thị né kiểm tra C bị cấm: ${tok.value}`);
      }
      if (/^#\s*(?:include(?:_next)?|import|embed)\b/.test(tok.value) && !/^#\s*include\s*<wasm_simd128\.h>\s*$/.test(tok.value)) throw new Error(`scan.c chứa chỉ thị #include/#import/#embed ngoài danh sách trắng: ${tok.value}`);
      if (/^#\s*define\b/.test(tok.value)) {
        const defBody = tok.value.replace(/^#\s*define\s+/, '');
        const nameMatch = defBody.match(/^([A-Za-z_]\w*)(?:\([^)]*\))?\s*(.*)$/);
        const macroName = nameMatch?.[1] ?? '';
        const rhs = nameMatch?.[2] ?? '';
        // Chặn toán tử nối token ## trong #define (thủ thuật ghép tên hàm cấm như mal##loc)
        if (rhs.includes('##') || rhs.includes('%:%:')) {
          const pasted = rhs.replaceAll(/\s*(?:##|%:%:)\s*/g, '');
          for (const bad of FORBIDDEN_C_FUNCS) {
            if (pasted.includes(bad)) {
              throw new Error(`scan.c dùng toán tử tiền xử lý ## để ghép hàm C bị cấm (${bad}): ${tok.value}`);
            }
          }
          throw new Error(`scan.c cấm dùng toán tử nối token ## trong #define nhân freestanding: ${tok.value}`);
        }
        // Chặn #define đánh tráo sang hàm bị cấm (vd: #define ALLOC malloc)
        const rhsTokens = lexC(rhs);
        for (let j = 0; j < rhsTokens.length; j++) {
          const rt = rhsTokens[j]; if (rt?.type === 'id' && isBannedCId(rt, rhsTokens[j + 1])) {
            if (macroName) forbiddenAliases.add(macroName);
            throw new Error(`scan.c dùng #define đánh tráo hàm C không an toàn (${rt.value}): ${tok.value}`);
          }
        }
      }
      continue;
    }
    codeTokens.push(tok);
  }

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    if (!tok) continue;
    if (tok.type === 'punct' && tok.value === '##') {
      throw new Error('scan.c chứa toán tử nối token ## bị cấm');
    }
    if (tok.type === 'id' && isBannedCId(tok, codeTokens[i + 1])) {
      const next = codeTokens[i + 1];
      if (next?.value !== ':' && codeTokens[i - 1]?.value !== '.' && !(codeTokens[i - 2]?.value === '-' && codeTokens[i - 1]?.value === '>')) {
        throw new Error(`scan.c chứa lời gọi C không an toàn bị cấm trong nhân freestanding: ${tok.value}(`);
      }
    }
  }
}

/** Cùng một mã máy mà mỗi bản zlib nén ra một dãy byte khác, nên giải nén rồi mới so.
 * @param {string} s */
const bare = s => s.replace(/(?<=CODE = ')[^']+/, c => inflateSync(Buffer.from(c, 'base64')).toString('hex'));

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(import.meta.filename);
  } catch {
    return path.resolve(entry) === import.meta.filename;
  }
}

/** Trả về thư mục scratch ngoài kho (ưu tiên MINHNO1_SCRATCH, mặc định $HOME/.cache/minhno1-scratch; cấm /tmp).
 * @param {{ env?: NodeJS.ProcessEnv, homeDir?: string }} [opts] @returns {string} */
export function resolveScratchRoot(opts = {}) {
  const env = opts.env ?? process.env;
  const custom = env['MINHNO1_SCRATCH']?.trim();
  const base = custom || path.join(opts.homeDir ?? homedir(), '.cache', 'minhno1-scratch');
  const resolved = path.resolve(base);
  if (resolved === '/tmp' || resolved.startsWith('/tmp/') || resolved === '/var/tmp' || resolved.startsWith('/var/tmp/')) {
    throw new Error(`Cấm dùng /tmp làm thư mục scratch (${resolved})`);
  }
  return resolved;
}

function main() {
  const sourceBuf = readFileSync(SOURCE);
  auditKernelSource(sourceBuf.toString('utf8'));
  if (process.argv.includes('--audit')) {
    console.log(`SAST C đạt: ${path.relative(process.cwd(), SOURCE)} (${FLAGS.length} cờ biên dịch nghiêm ngặt)`);
    return;
  }

  const scratchRoot = resolveScratchRoot();
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(path.join(scratchRoot, 'nhan-'));
  const out = path.join(dir, 'scan.wasm');
  /** @type {Buffer} */
  let code;
  try {
    execFileSync(CLANG, [...FLAGS, '-o', out, SOURCE], { stdio: 'inherit' });
    code = readFileSync(out);
  } catch (e) {
    console.error(`Không dịch được bằng ${CLANG}: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const text = `// Mã máy WebAssembly dịch từ tools/kernel/scan.c rồi nén (deflate). Đừng sửa tay: chạy node tools/kernel/build.mjs.
export const SOURCE = '${createHash('sha256').update(sourceBuf).digest('hex')}'; // mã băm của scan.c lúc dịch
export const CODE = '${deflateSync(code, { level: 9 }).toString('base64')}';
`;
  if (process.argv.includes('--check')) {
    const same = bare(readFileSync(TO, 'utf8')) === bare(text);
    console.log(same ? 'Mã máy trong repo đúng là từ scan.c' : 'KHÁC: mã máy trong repo không phải từ scan.c này. Chạy node tools/kernel/build.mjs');
    process.exitCode = same ? 0 : 1;
  } else {
    writeFileSync(TO, text);
    console.log(`${path.relative(process.cwd(), TO)}: ${code.length} byte mã máy, tệp ${text.length} byte`);
  }
}

if (isDirectRun()) {
  main();
}

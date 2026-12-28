// Dịch scan.c sang WebAssembly rồi ghi vào web/js/core/kernel-code.js. Chỉ cần chạy khi sửa scan.c; trang không có bước dựng nào.
//     node tools/kernel/build.mjs            dịch và ghi. Cần clang 18 và lld: apt install clang-18 lld-18
//     node tools/kernel/build.mjs --check    dịch lại rồi so từng byte với bản đang có, để biết mã máy trong repo đúng là từ mã nguồn này
//     node tools/kernel/build.mjs --audit    kiểm định SAST mã nguồn C (không cần clang), chặn pragma né cảnh báo và hàm C không an toàn
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

const FORBIDDEN_C_BYPASS = /#\s*pragma\s+(?:clang|GCC)\s+diagnostic\s+ignored\b|\b(?:NOLINT(?:NEXTLINE|BEGIN|END)?|cppcheck-suppress)\b/;
const FORBIDDEN_C_SINK = /\b(?:gets|strcpy|strcat|sprintf|vsprintf|scanf|sscanf|malloc|calloc|realloc|free|alloca|system|popen|execl|execlp|execle|execv|execvp|execve|__asm__|asm)\s*\(/;

/** Kiểm định SAST mã nguồn C của nhân WASM freestanding trước khi dịch: cấm né cảnh báo và cấm hàm C không an toàn.
 * @param {string} src */
export function auditKernelSource(src) {
  const bypass = src.match(FORBIDDEN_C_BYPASS);
  if (bypass) {
    throw new Error(`scan.c chứa chỉ thị né kiểm tra C bị cấm: ${bypass[0]}`);
  }
  const stripped = src.replaceAll(/\/\*[^]*?\*\/|\/\/.*$/gm, '');
  const sink = stripped.match(FORBIDDEN_C_SINK);
  if (sink) {
    throw new Error(`scan.c chứa lời gọi C không an toàn bị cấm trong nhân freestanding: ${sink[0]}`);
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

function main() {
  const sourceBuf = readFileSync(SOURCE);
  auditKernelSource(sourceBuf.toString('utf8'));
  if (process.argv.includes('--audit')) {
    console.log(`SAST C đạt: ${path.relative(process.cwd(), SOURCE)} (${FLAGS.length} cờ biên dịch nghiêm ngặt)`);
    return;
  }

  const dir = mkdtempSync(path.join(tmpdir(), 'nhan-'));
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

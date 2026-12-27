// Dịch scan.c sang WebAssembly rồi ghi vào web/js/core/kernel-code.js. Chỉ cần chạy khi sửa scan.c; trang không có bước dựng nào.
//     node tools/kernel/build.mjs            dịch và ghi. Cần clang 18 và lld: apt install clang-18 lld-18
//     node tools/kernel/build.mjs --check    dịch lại rồi so từng byte với bản đang có, để biết mã máy trong repo đúng là từ mã nguồn này
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const SOURCE = path.join(import.meta.dirname, 'scan.c'), TO = path.resolve(import.meta.dirname, '../../web/js/core/kernel-code.js'), CLANG = process.env['CLANG'] ?? 'clang-18';
const FLAGS = ['--target=wasm32', '-O2', '-msimd128', '-nostdlib', '-ffreestanding', '-fno-math-errno', '-Wall', '-Wextra', '-Werror', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,-z,stack-size=16384'];

const dir = mkdtempSync(path.join(tmpdir(), 'nhan-')), out = path.join(dir, 'scan.wasm');
try { execFileSync(CLANG, [...FLAGS, '-o', out, SOURCE], { stdio: 'inherit' }); } catch (e) { console.error(`Không dịch được bằng ${CLANG}: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); }
const code = readFileSync(out);
rmSync(dir, { recursive: true });
const text = `// Mã máy WebAssembly dịch từ tools/kernel/scan.c rồi nén (deflate). Đừng sửa tay: chạy node tools/kernel/build.mjs.
export const SOURCE = '${createHash('sha256').update(readFileSync(SOURCE)).digest('hex')}'; // mã băm của scan.c lúc dịch
export const CODE = '${deflateSync(code, { level: 9 }).toString('base64')}';
`;
/** Cùng một mã máy mà mỗi bản zlib nén ra một dãy byte khác, nên giải nén rồi mới so. @param {string} s */
const bare = s => s.replace(/(?<=CODE = ')[^']+/, c => inflateSync(Buffer.from(c, 'base64')).toString('hex'));
if (process.argv.includes('--check')) {
  const same = bare(readFileSync(TO, 'utf8')) === bare(text);
  console.log(same ? 'Mã máy trong repo đúng là từ scan.c' : 'KHÁC: mã máy trong repo không phải từ scan.c này. Chạy node tools/kernel/build.mjs');
  process.exitCode = same ? 0 : 1;
} else { writeFileSync(TO, text); console.log(`${path.relative(process.cwd(), TO)}: ${code.length} byte mã máy, tệp ${text.length} byte`); }

// Đóng dấu bản sắp đăng. Chạy một lần, ngay trước khi đăng, trên bản sao của web/:     node tools/stamp.mjs web
//   1. Ghi chính sách kết nối vào index.html: trang chỉ được gọi chính nó và Binance. Nhờ vậy lời hứa "ảnh không gửi đi đâu" do trình
//      duyệt giữ, không chỉ do mã tự giác. GitHub Pages không cho đặt header nên phải ghi vào trang.
//   2. Ghi số hiệu bản vào index.html; danh sách mọi tệp kèm mã băm, và chính sách ở trên, vào sw.js. Có số hiệu thì trang mới bật service worker.
// Đừng ghi sẵn những thứ này vào web/ trong repo: claude.ai chèn thêm mã của nó vào trang và không có service worker, nên chính sách sẽ
// chặn mất trang.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CSP = [
  "default-src 'none'", "connect-src 'self' https://data-api.binance.vision", "style-src 'self'", "font-src 'self'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'",
  "script-src 'self' 'wasm-unsafe-eval'", // worker theo cùng chính sách, và nhân tìm nhanh là WebAssembly. eval của JavaScript vẫn bị cấm
  "worker-src 'self' blob:", "img-src 'self' data: blob:", // blob: chỉ là thứ do chính trang tạo ra, xem js/io/trust.js và lúc xem khổ ảnh trong js/ui/photo.js
  "require-trusted-types-for 'script'", 'trusted-types minhno1', // không chỗ nào được ghép chuỗi thành HTML hay thành địa chỉ mã, kể cả thư viện biểu đồ
].join('; ');
/** @param {string} text @param {string} spot @param {string} more */
const put = (text, spot, more) => { if (text.split(spot).length !== 2) throw new Error(`phải có đúng một chỗ ghi ${spot}`); return text.replace(spot, () => more); };
/** @param {string} html */
export const lock = html => put(html, '<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);

/** @param {Buffer | string} data */
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 16);
/** Mọi tệp làm nên trang, không kể kho nến (kho có danh mục riêng), source map và chính service worker.
 * @param {string} dir @returns {Promise<string[]>} */
export async function shell(dir) {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).filter(f => !/^data\/|^sw\.js$|LICENSE$|\.map$|(^|\/)AGENTS\.md$/.test(f)).sort();
}
export const SW_ANCHOR_START = '/*! @inject:manifest:start */';
export const SW_ANCHOR_END = '/*! @inject:manifest:end */';

/** Thay thế khối neo manifest trong sw.js với kiểm tra chặt đúng 1 cặp điểm neo.
 * @param {string} swSource @param {string} innerStatement @returns {string} */
export function replaceSwManifest(swSource, innerStatement) {
  const startParts = swSource.split(SW_ANCHOR_START);
  const endParts = swSource.split(SW_ANCHOR_END);
  if (startParts.length !== 2 || endParts.length !== 2) {
    throw new Error(`sw.js phải có đúng một cặp điểm neo "${SW_ANCHOR_START}" ... "${SW_ANCHOR_END}"`);
  }
  const startIdx = swSource.indexOf(SW_ANCHOR_START);
  const endIdx = swSource.indexOf(SW_ANCHOR_END);
  if (endIdx <= startIdx) {
    throw new Error('Điểm neo @inject:manifest:end trong sw.js đứng trước @inject:manifest:start');
  }
  const before = swSource.slice(0, startIdx);
  const after = swSource.slice(endIdx + SW_ANCHOR_END.length);
  return `${before}${SW_ANCHOR_START}\n${innerStatement}\n${SW_ANCHOR_END}${after}`;
}

/** -> số hiệu của bản, tính từ nội dung: không tệp nào đổi thì số hiệu không đổi, dù đăng lại bao nhiêu lần để thêm nến.
 * @param {string} dir @returns {Promise<string>} */
export async function stamp(dir) {
  /** @param {string} f */
  const at = f => path.join(dir, f);
  const files = await shell(dir);
  /** @type {Record<string, string>} */
  const list = {};
  for (const f of files) list[f] = hash(await readFile(at(f)));
  const version = hash(JSON.stringify([CSP, list, await readFile(at('sw.js'), 'utf8')])).slice(0, 8);
  const html = put(lock(await readFile(at('index.html'), 'utf8')), '<html lang="vi">', `<html lang="vi" data-version="${version}">`);
  await writeFile(at('index.html'), html); list['index.html'] = hash(html);
  const nextSw = replaceSwManifest(
    await readFile(at('sw.js'), 'utf8'),
    `const FILES = ${JSON.stringify(list)}, CSP = ${JSON.stringify(CSP)};`,
  );
  await writeFile(at('sw.js'), nextSw);
  return version;
}

if (import.meta.filename === process.argv[1]) console.log(`Bản ${await stamp(process.argv[2] ?? 'web')}`);

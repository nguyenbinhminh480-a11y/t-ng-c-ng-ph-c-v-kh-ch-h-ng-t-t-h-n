// Đóng dấu bản sắp đăng. Chạy một lần, ngay trước khi đăng, trên bản sao của web/:     node tools/stamp.mjs web
//   1. Ghi chính sách kết nối vào index.html: trang chỉ được gọi chính nó và Binance. Nhờ vậy lời hứa "ảnh không gửi đi đâu" do trình
//      duyệt giữ, không chỉ do mã tự giác. GitHub Pages không cho đặt header nên phải ghi vào trang.
//   2. Ghi số hiệu bản vào index.html, và danh sách mọi tệp kèm mã băm vào sw.js. Có số hiệu thì trang mới bật service worker.
// Đừng ghi sẵn những thứ này vào web/ trong repo: claude.ai chèn thêm mã của nó vào trang và không có service worker, nên chính sách sẽ
// chặn mất trang. Trình duyệt không áp thẻ meta vào worker; phần đó do bài thử trình duyệt canh, vì nó bắt lỗi mọi lời gọi ra ngoài.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CSP = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "manifest-src 'self'", "img-src 'self' data:", "font-src 'self'",
  "style-src 'self' 'sha256-3pRED1tOXas1FXFoPb9TGCjmYe9XQsmO9OV23khV2nY='", // mã băm: kiểu chữ của logo TradingView mà Lightweight Charts tự thêm vào
  "connect-src 'self' https://data-api.binance.vision", "base-uri 'none'", "form-action 'none'",
].join('; ');
const put = (text, spot, more) => { if (text.split(spot).length !== 2) throw new Error(`phải có đúng một chỗ ghi ${spot}`); return text.replace(spot, () => more); };
export const lock = html => put(html, '<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 16);
// Mọi tệp làm nên trang, không kể kho nến (kho có danh mục riêng) và chính service worker.
export async function shell(dir) {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).filter(f => !/^data\/|^sw\.js$|LICENSE$/.test(f)).sort();
}
// -> số hiệu của bản, tính từ nội dung: không tệp nào đổi thì số hiệu không đổi, dù đăng lại bao nhiêu lần để thêm nến.
export async function stamp(dir) {
  const at = f => path.join(dir, f), files = await shell(dir), list = {};
  for (const f of files) list[f] = hash(await readFile(at(f)));
  const version = hash(JSON.stringify([CSP, list, await readFile(at('sw.js'), 'utf8')])).slice(0, 8);
  const html = put(lock(await readFile(at('index.html'), 'utf8')), '<html lang="vi">', `<html lang="vi" data-version="${version}">`);
  await writeFile(at('index.html'), html); list['index.html'] = hash(html);
  await writeFile(at('sw.js'), put(await readFile(at('sw.js'), 'utf8'), 'const FILES = {};', `const FILES = ${JSON.stringify(list)};`));
  return version;
}

if (import.meta.filename === process.argv[1]) console.log(`Bản ${await stamp(process.argv[2] ?? 'web')}`);

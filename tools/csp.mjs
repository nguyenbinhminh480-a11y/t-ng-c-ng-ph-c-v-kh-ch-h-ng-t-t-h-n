// Chính sách kết nối của trang: chỉ được gọi chính nó và Binance. Nhờ vậy lời hứa "ảnh không gửi đi đâu" do trình duyệt giữ,
// không chỉ do mã tự giác. Bài thử trình duyệt chạy dưới đúng chính sách này. GitHub Pages không cho đặt header, nên lúc đăng
// chính sách được ghi vào trang:     node tools/csp.mjs web/index.html
// Đừng ghi sẵn vào index.html trong repo: claude.ai chèn thêm mã của nó vào tệp này và chính sách sẽ chặn mất.
// Trình duyệt không áp thẻ meta vào worker; phần đó do bài thử trình duyệt canh, vì nó bắt lỗi mọi lời gọi ra ngoài.
import { readFile, writeFile } from 'node:fs/promises';

export const CSP = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "img-src 'self' data: blob:", "font-src 'self'", "manifest-src 'self'",
  "style-src 'self' 'sha256-3pRED1tOXas1FXFoPb9TGCjmYe9XQsmO9OV23khV2nY='", // mã băm: kiểu chữ của logo TradingView mà Lightweight Charts tự thêm vào
  "connect-src 'self' https://data-api.binance.vision", "base-uri 'none'", "form-action 'none'",
].join('; ');

export function lock(html) {
  const out = html.replace('<meta charset="utf-8">', m => `${m}\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  if (out === html) throw new Error('không thấy <meta charset="utf-8"> để đặt chính sách ngay sau nó');
  return out;
}

if (import.meta.filename === process.argv[1]) for (const f of process.argv.slice(2)) await writeFile(f, lock(await readFile(f, 'utf8')));

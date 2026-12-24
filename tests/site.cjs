// Trang đã đóng dấu như lúc đăng thật, và một máy chủ cư xử như GitHub Pages: dùng chung cho mọi bài chạy trên trình duyệt thật.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const WEB = path.resolve(__dirname, '../web'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'soi-nen-'));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
// Một bản đã đóng dấu như lúc đăng thật. change(thư mục): sửa gì trước khi đóng dấu. -> thư mục
async function publish(change) {
  const { stamp } = await import('../tools/stamp.mjs'), dir = fs.mkdtempSync(path.join(TMP, 'ban-')), data = path.join(WEB, 'data');
  fs.cpSync(WEB, dir, { recursive: true, filter: f => f !== data }); fs.mkdirSync(`${dir}/data`);
  for (const f of fs.readdirSync(data)) fs.symlinkSync(path.join(data, f), `${dir}/data/${f}`);
  change?.(dir); await stamp(dir);
  return dir;
}
// Máy chủ như GitHub Pages: trang nằm trong một thư mục con, tệp nào cũng cho trình duyệt nhớ tạm 10 phút. Đổi dir là vừa đăng bản khác, close() là mất mạng.
class Host {
  static all = []; // kịch bản hỏng giữa chừng thì không tự đóng máy chủ của nó, và máy chủ còn mở thì tiến trình không bao giờ thoát
  constructor(dir) {
    this.dir = dir; Host.all.push(this);
    this.srv = http.createServer((q, r) => {
      const [, name] = decodeURIComponent(q.url.split('?')[0]).match(/^\/soi-nen\/(.*)$/) ?? [], f = path.join(this.dir, name || 'index.html');
      const shy = name === 'sample.webp'; // tệp duy nhất trình duyệt không được nhớ tạm, để bài kiểm chọn được lúc nó tới máy chủ
      if (shy && this.stuck === true) { this.stuck = r; return; } // đúng một lần: nhận lời gọi rồi im luôn, như mạng nghẽn
      fs.readFile(f, (e, b) => { r.statusCode = e || name === undefined ? 404 : 200; r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.setHeader('cache-control', shy ? 'no-store' : 'max-age=600'); r.end(r.statusCode === 200 ? b : ''); });
    });
  }
  async open() { await new Promise(ok => { this.srv.listen(this.port ?? 0, ok); }); this.port = this.srv.address().port; this.url = `http://127.0.0.1:${this.port}/soi-nen/`; return this; }
  close() { this.srv.close(); this.srv.closeAllConnections(); }
}
const close = () => { for (const h of Host.all) h.close(); };
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true })); // cả khi hỏng giữa chừng
module.exports = { WEB, Host, publish, close };

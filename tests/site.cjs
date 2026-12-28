// Trang đã đóng dấu như lúc đăng thật, và một máy chủ cư xử như GitHub Pages: dùng chung cho mọi bài chạy trên trình duyệt thật.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const WEB = path.resolve(__dirname, '../web'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'soi-nen-'));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
// Trang đứng sau màn đăng nhập, mà repo này ai cũng đọc được nên bài thử không được biết mật khẩu thật. Bản đem thử nhận một tài khoản riêng: nó khác bản đăng thật đúng một dòng, mã kiểm trong js/core/auth.js.
const WHO = { user: 'nguoi-thu', pass: 'chỉ để chạy thử' };
function guest(code) {
  const of = name => code.match(new RegExp(`export const ${name} = '?(\\w+)'?;`))[1], salt = of('AUTH_SALT_HEX');
  const key = crypto.pbkdf2Sync(WHO.pass, `minhno1:auth:v1:${salt}:${WHO.user}`, Number(of('AUTH_ITERATIONS').replaceAll('_', '')), 32, 'sha256');
  return code.replace(of('AUTH_VERIFIER_HEX'), Buffer.from(crypto.hkdfSync('sha256', key, 'minhno1:verify:v1', salt, 32)).toString('hex'));
}
// Chạy trong trang, mỗi lần trang mở ra: đợi màn đăng nhập dựng xong rồi điền và gửi, như trình duyệt đã nhớ sẵn mật khẩu.
function enter({ user, pass }) {
  const form = document.getElementById('auth-form'); if (window !== top) return;
  if (!form?.onsubmit) { setTimeout(enter, 15, { user, pass }); return; }
  document.getElementById('auth-user').value = user; document.getElementById('auth-pass').value = pass; form.requestSubmit();
}
// Một bản đã đóng dấu như lúc đăng thật. change(thư mục): sửa gì trước khi đóng dấu. -> thư mục
async function publish(change) {
  const { stamp } = await import('../tools/stamp.mjs'), dir = fs.mkdtempSync(path.join(TMP, 'ban-')), data = path.join(WEB, 'data');
  fs.cpSync(WEB, dir, { recursive: true, filter: f => f !== data }); fs.mkdirSync(`${dir}/data`);
  for (const f of fs.readdirSync(data)) fs.symlinkSync(path.join(data, f), `${dir}/data/${f}`);
  const auth = `${dir}/js/core/auth.js`; fs.writeFileSync(auth, guest(fs.readFileSync(auth, 'utf8')));
  change?.(dir); await stamp(dir);
  return dir;
}
// Một bản đóng gói sản xuất esbuild (dist/) đã đóng dấu như pages.yml triển khai lên GitHub Pages.
async function publishDist(change) {
  const [{ buildWeb }, { stamp }] = await Promise.all([import('../tools/build-web.mjs'), import('../tools/stamp.mjs')]);
  const dir = fs.mkdtempSync(path.join(TMP, 'dist-')), data = path.join(WEB, 'data');
  await buildWeb({ outDir: dir, stampOutput: false, includeData: false });
  const authSrc = fs.readFileSync(path.join(WEB, 'js/core/auth.js'), 'utf8');
  const prodHex = authSrc.match(/export const AUTH_VERIFIER_HEX = '([0-9a-f]{64})';/)?.[1];
  const testHex = guest(authSrc).match(/export const AUTH_VERIFIER_HEX = '([0-9a-f]{64})';/)?.[1];
  if (!prodHex || !testHex || prodHex === testHex) throw new Error('Không tính được mã kiểm khách cho bản đóng gói dist/');
  let replaced = 0;
  for (const entry of fs.readdirSync(path.join(dir, 'js'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const full = path.join(entry.parentPath, entry.name);
    const src = fs.readFileSync(full, 'utf8');
    if (src.includes(prodHex)) {
      fs.writeFileSync(full, src.replaceAll(prodHex, testHex));
      replaced += src.split(prodHex).length - 1;
    }
  }
  if (replaced !== 1) throw new Error(`Kỳ vọng đúng 1 mã kiểm xác thực trong dist/js/, nhưng thấy ${replaced}`);
  fs.mkdirSync(`${dir}/data`);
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
/** Chạy ngay trong trang, đáp án nằm ở window.ran: lượt tìm gần nhất chạy bằng gì. Nhân WebAssembly mà hỏng thì trang lặng lẽ dùng JavaScript, vẫn ra đúng nhưng lâu gấp đôi: nhìn màn hình không biết được, sổ ghi của trang thì biết. */
const ran = () => { window.ran = ''; import(new URL('js/service/journal.js', document.baseURI).href).then(({ notes }) => { window.ran = notes().find(x => x.text.startsWith('Tìm ')).more.fast ? 'WebAssembly' : 'JavaScript'; }, e => { window.ran = String(e); }); };
/** Cũng chạy trong trang, đáp án nằm ở window.told: cả sổ ghi, dòng mới nhất đứng đầu. Màn hình chỉ có câu viết cho người dùng; hỏng vì gì, ở dòng mã nào thì nằm trong sổ. */
const told = () => { window.told = ''; import(new URL('js/service/journal.js', document.baseURI).href).then(({ notes }) => { window.told = notes().map(x => x.text + (x.times > 1 ? ` (${x.times} lần)` : '')).join('\n') || 'sổ trống'; }, e => { window.told = String(e); }); };
module.exports = { WEB, WHO, Host, publish, publishDist, guest, enter, ran, told, close };

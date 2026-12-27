// Một lượt tìm theo nến trực tiếp trong cả kho (mọi đồng, mọi khung) mất bao lâu, đo trong trình duyệt thật. Dữ liệu đã tải sẵn, không gọi Binance.
//     node tests/bench/speed.cjs [số nến của mẫu...]          mặc định 1 5 20 60 300, mỗi cỡ ba lượt lấy lượt giữa, khoảng nửa phút
//     WEB=/bản/khác/web node tests/bench/speed.cjs            đo bản khác để so trước và sau
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { WHO, enter, guest } = require('../site.cjs');
const WEB = process.env.WEB || path.resolve(__dirname, '../../web'), AUTH = path.join(WEB, 'js/core/auth.js'), sizes = process.argv.slice(2).length ? process.argv.slice(2) : ['1', '5', '20', '60', '300'];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(WEB, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { r.statusCode = e ? 404 : 200; r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.end(f === AUTH && b ? guest(String(b)) : b); }); });
srv.listen(0, async () => {
  const br = await chromium.launch(), p = await br.newPage({ locale: 'vi-VN', viewport: { width: 1360, height: 860 } }), url = `http://127.0.0.1:${srv.address().port}/`;
  p.setDefaultTimeout(30000);
  await p.route(u => !String(u).startsWith(url), r => r.abort()); if (fs.existsSync(AUTH)) await p.addInitScript(enter, WHO); // bản cũ chưa có màn đăng nhập
  await p.goto(url); await p.waitForSelector('#find:enabled', { state: 'attached' });
  const setup = async () => { if (await p.isHidden('#scope-pop')) await p.click('#scope-btn'); }; // bấm Tìm là khung cấu hình đóng lại
  await setup(); await p.uncheck('#lv-auto'); await p.click('#tf-sets button:nth-child(4)');
  // Trang tự ghi mỗi lượt tìm mất bao lâu vào sổ của nó. -> { text: 'Tìm n nến trong ... nến', ms, laps }
  const go = async n => {
    await setup(); await p.fill('#lv-len', n); await p.press('#lv-len', 'Tab'); await p.waitForTimeout(100); await p.click('#find');
    return p.evaluate(async n => {
      const { notes } = await import(new URL('js/service/journal.js', document.baseURI).href), mine = () => notes().find(x => x.text.startsWith(`Tìm ${n} nến`) && !x.told);
      while (!mine()) await new Promise(ok => { setTimeout(ok, 20); });
      const x = mine(); x.told = true; return { text: x.text, ms: x.ms, laps: x.laps };
    }, n);
  };
  await go(sizes[0]); // lượt đầu còn tải tệp
  for (const n of sizes) {
    const runs = []; for (let k = 0; k < 3; k++) runs.push(await go(n));
    const { text, ms, laps } = runs.sort((a, b) => a.ms - b.ms)[1], sec = v => (v / 1000).toFixed(2).replace('.', ',');
    console.log(`${sec(ms)} giây  ${text}, ${os.availableParallelism()} nhân  (${laps.map(([part, t]) => `${part} ${sec(t)}`).join(', ')})`);
  }
  await br.close(); srv.close();
});

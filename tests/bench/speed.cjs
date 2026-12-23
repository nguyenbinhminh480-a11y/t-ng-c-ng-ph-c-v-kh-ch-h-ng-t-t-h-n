// Một lượt tìm trong cả kho (mọi đồng, mọi khung) mất bao lâu, đo trong trình duyệt thật. Dữ liệu đã tải sẵn, không gọi Binance.
//     node tests/bench/speed.cjs [số nến của mẫu...]          mặc định 20 60 150 300, khoảng nửa phút
//     WEB=/bản/khác/web node tests/bench/speed.cjs            đo bản khác để so trước và sau
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const WEB = process.env.WEB || path.resolve(__dirname, '../../web'), sizes = process.argv.slice(2).length ? process.argv.slice(2) : ['20', '60', '150', '300'];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(WEB, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { r.statusCode = e ? 404 : 200; r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.end(b); }); });
srv.listen(0, async () => {
  const br = await chromium.launch(), p = await br.newPage({ locale: 'vi-VN', viewport: { width: 1360, height: 860 } }), url = `http://127.0.0.1:${srv.address().port}/`;
  p.setDefaultTimeout(110000);
  await p.route(u => !String(u).startsWith(url), r => r.abort());
  await p.goto(url); await p.waitForSelector('#hits li');
  await p.click('#src-live'); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); await p.uncheck('#lv-auto'); await p.click('#tf-sets button:nth-child(4)');
  const go = async n => {
    await p.fill('#lv-len', n); await p.waitForTimeout(100); await p.click('#find'); await p.waitForSelector('#find', { state: 'visible' }); await p.waitForSelector('#hits li');
    return (await p.textContent('#sum-text')).match(/([\d.,]+ triệu|[\d.]+) nến[^(]*\(([\d,]+) giây/) ?? [];
  };
  await go(sizes[0]); // lượt đầu còn tải tệp
  for (const n of sizes) { const [, total, took] = await go(n); console.log(`mẫu ${n.padStart(3)} nến: ${took} giây  (${total} nến, ${os.availableParallelism()} nhân)`); }
  await br.close(); srv.close();
});

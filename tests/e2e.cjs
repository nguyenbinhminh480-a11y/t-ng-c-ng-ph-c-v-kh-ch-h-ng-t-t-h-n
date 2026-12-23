// Thử toàn bộ thao tác trong trình duyệt thật, khổ máy tính và điện thoại.   node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên]
const { chromium, devices } = require('playwright'), assert = require('assert/strict'), http = require('http'), fs = require('fs'), path = require('path');
const WEB = path.resolve(__dirname, '../web'), FX = path.resolve(__dirname, 'fixtures'), OUT = process.argv[2];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  const f = path.join(WEB, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, b) => { r.statusCode = e ? 404 : 200; r.setHeader('content-type', mime[path.extname(f)] || 'application/octet-stream'); r.end(b); });
});
// Chặn Binance để kiểm thử không phụ thuộc mạng.
const offline = p => p.route('https://data-api.binance.vision/**', r => r.abort());

async function open(br, name, opt) {
  const ctx = await br.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', ...opt }), p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await offline(p);
  await p.goto(`http://127.0.0.1:${srv.address().port}/`);
  await p.waitForSelector('#hits li');
  p.snap = s => OUT && p.screenshot({ path: `${OUT}/${name}-${s}.png` });
  p.done = async () => { assert.deepEqual(p.errors, []); await ctx.close(); };
  p.name = name;
  return p;
}
const upload = async (p, f) => { await p.setInputFiles('#file', path.join(FX, f)); await p.waitForFunction(() => document.getElementById('shot-wait').hidden); };
const noSideScroll = async p => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'trang bị tràn ngang');
const text = (p, s) => p.textContent(s);

const only = process.argv[3];
const tests = {
  async 'máy tính: tìm trong cả 15 khung ra đúng đoạn'(br) {
    const p = await open(br, 'pc', { viewport: { width: 1360, height: 860 } });
    assert.match(await text(p, '#status'), /chưa lấy được nến mới hơn/);
    for (const f of ['59', '44']) {
      const fx = JSON.parse(fs.readFileSync(path.join(FX, `${f}.json`)));
      await upload(p, `${f}.png`);
      await p.click('#tf-sets button:nth-child(3)');
      const t = Date.now();
      await p.click('#find'); await p.waitForSelector('#progress', { state: 'visible' }); await p.waitForSelector('#find', { state: 'visible', timeout: 90000 });
      const m = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json'))).tf, tf = fx.block.split('-')[0], at = m[tf].start + (fx.index + (+fx.block.split('-')[1]) * 262144) * m[tf].step;
      const got = await p.evaluate(() => [...document.querySelectorAll('#hits li')].slice(0, 1).map(li => li.querySelector('.where').innerText + '|' + li.querySelector('.score').innerText)[0]);
      const want = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
      console.log(`   ảnh ${f}: ${Date.now() - t} ms, hạng 1 = ${got.replace(/\n/g, ' ')} | thật: ${tf} ${want}`);
      assert.ok(got.includes(want));
    }
    await p.snap('ketqua'); await noSideScroll(p); await p.done();
  },
  async 'máy tính: sửa nến, đổi màu, chọn đoạn mẫu'(br) {
    const p = await open(br, 'sua', { viewport: { width: 1360, height: 860 } });
    await upload(p, '13.png');
    assert.match(await text(p, '#read-count'), /1[456] nến/);
    const n = +(await text(p, '#read-count')).match(/\d+/)[0]; await p.locator('#shot').scrollIntoViewIfNeeded(); const box = await p.locator('#shot').boundingBox();
    await p.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await p.waitForSelector('#editor', { state: 'visible' });
    await p.snap('nen');
    await p.click('#ed-add'); assert.match(await text(p, '#read-count'), new RegExp(`${n + 1} nến`));
    await p.click('#ed-del'); await p.click('#ed-del'); assert.match(await text(p, '#read-count'), new RegExp(`${n - 1} nến`));
    for (let i = 0; i < 3; i++) await p.click('#ed-undo');
    assert.match(await text(p, '#read-count'), new RegExp(`${n} nến`)); assert.ok(await p.isDisabled('#ed-undo'));
    const L = await p.locator('#loupe').boundingBox();
    await p.mouse.move(L.x + L.width * 0.8, L.y + 60); await p.mouse.down(); await p.mouse.move(L.x + L.width * 0.8, L.y + 20, { steps: 4 }); await p.mouse.up();
    assert.ok(await p.isEnabled('#ed-undo'));
    await p.click('#ed-done'); assert.ok(await p.isHidden('#editor'));
    const c0 = await p.evaluate(() => document.getElementById('sw-up').style.background);
    await p.click('#swap'); await p.waitForFunction(c => document.getElementById('sw-up').style.background !== c, c0);
    await p.click('#lasts button:last-child'); assert.match(await text(p, '#span-text'), /10 nến, từ nến/);
    await p.fill('#from', '1'); assert.match(await text(p, '#span-text'), /cả/);
    await p.click('#crop'); await p.waitForTimeout(100); const s = await p.locator('#shot').boundingBox();
    await p.mouse.move(s.x + 4, s.y + 4); await p.mouse.down(); await p.mouse.move(s.x + s.width * 0.6, s.y + s.height * 0.8, { steps: 5 }); await p.mouse.up();
    await p.waitForSelector('#whole', { state: 'visible' }); await p.waitForFunction(() => document.getElementById('shot-wait').hidden);
    const less = +(await text(p, '#read-count')).match(/\d+/)[0]; assert.ok(less < n && less >= 5, `còn ${less} nến`);
    await p.snap('khoanh'); await p.done();
  },
  async 'máy tính: tệp sai, ảnh trống, dán ảnh'(br) {
    const p = await open(br, 'loi', { viewport: { width: 1000, height: 800 } });
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('không phải ảnh') });
    await p.waitForSelector('#error', { state: 'visible' }); assert.match(await text(p, '#error'), /Không mở được tệp/);
    const blank = Buffer.from(await p.evaluate(async () => { const c = new OffscreenCanvas(400, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
    await p.setInputFiles('#file', { name: 'b.png', mimeType: 'image/png', buffer: blank });
    await p.waitForFunction(() => /Không thấy hai màu/.test(document.getElementById('error').textContent)); assert.ok(await p.isDisabled('#find') || await p.isHidden('#find'));
    await p.evaluate(async () => { const b = await (await fetch('sample.png')).blob(), d = new DataTransfer(); d.items.add(new File([b], 'x.png', { type: 'image/png' })); dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); });
    await p.waitForFunction(() => /64 nến/.test(document.getElementById('read-count').textContent)); assert.ok(await p.isHidden('#error'));
    await p.click('#tf-chips [data-tf="5m"]'); for (const t of await p.$$('#tf-chips [aria-pressed=true]')) await t.evaluate(b => b.dataset.tf).then(k => p.click(`#tf-chips [data-tf="${k}"]`));
    await p.click('#find'); assert.match(await text(p, '#error'), /ít nhất một khung/);
    await p.done();
  },
  async 'máy tính: đổi ảnh thì kết quả của ảnh cũ biến mất, kể cả khi đang tìm'(br) {
    const p = await open(br, 'doianh', { viewport: { width: 1360, height: 860 } });
    await upload(p, '44.png');
    assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#sum-title'), /Chưa có kết quả/);
    await p.click('#tf-sets button:nth-child(3)'); await p.click('#find');
    await upload(p, '59.png');
    await p.waitForSelector('#find', { state: 'visible' }); await p.waitForTimeout(1500);
    assert.equal(await p.locator('#hits li').count(), 0); assert.ok(await p.isHidden('#error')); assert.ok(await p.isEnabled('#find'));
    await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li');
    assert.match(await text(p, '#hits li .where'), /03\/07\/2016/);
    await p.done();
  },
  async 'máy tính: bấm Dừng khi Binance không trả lời thì dừng ngay'(br) {
    const p = await open(br, 'dung', { viewport: { width: 1360, height: 860 } });
    await p.unroute('https://data-api.binance.vision/**'); await p.route('https://data-api.binance.vision/**', () => {}); // treo
    await p.click('#find'); await p.waitForSelector('#stop', { state: 'visible' });
    await p.click('#stop'); await p.waitForSelector('#find', { state: 'visible', timeout: 1500 });
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'điện thoại: kho nến, đổi khung, tới ngày, kéo về trước'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'dt', iphone);
    await noSideScroll(p); await p.snap('doichieu');
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2');
    await p.tap('#ar-tfs [data-tf="4h"]'); await p.fill('#ar-date', '2017-12-17'); await p.tap('#ar-go button');
    await p.waitForFunction(() => /17\/12\/2017/.test(document.getElementById('candle').textContent));
    assert.match(await text(p, '#candle'), /Binance BTC\/USDT/); await p.waitForTimeout(300); await p.snap('kho'); await noSideScroll(p);
    await p.tap('#ar-tfs [data-tf="1m"]'); await p.waitForFunction(() => /Khung 1 phút/.test(document.getElementById('ar-info').textContent));
    await p.fill('#ar-date', '2012-03-01'); await p.tap('#ar-go button'); await p.waitForFunction(() => /01\/03\/2012/.test(document.getElementById('candle').textContent));
    assert.match(await text(p, '#candle'), /Bitstamp/);
    await p.done();
  },
  async 'điện thoại: chạm để sửa, giao diện tối, đổi số nến xem tiếp'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'toi', { ...iphone, colorScheme: 'dark' });
    await p.locator('#shot').scrollIntoViewIfNeeded();
    const b = await p.locator('#shot').boundingBox(); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForSelector('#editor', { state: 'visible' }); await p.snap('sua'); await noSideScroll(p);
    await p.selectOption('#ahead', '20'); await p.waitForFunction(() => /20 nến sau đó/.test(document.getElementById('sum-text').textContent));
    await p.locator('#hits').scrollIntoViewIfNeeded(); await p.waitForTimeout(200); await p.snap('ketqua');
    await p.done();
  },
};
srv.listen(0, async () => {
  const br = await chromium.launch(); let bad = 0;
  await Promise.all(Object.entries(tests).filter(([n]) => !only || n.includes(only)).map(async ([name, f]) => { try { await f(br); console.log('ok', name); } catch (e) { bad++; console.log('HỎNG', name, '\n', e.stack.split('\n').slice(0, 6).join('\n')); } }));
  await br.close(); srv.close(); process.exitCode = bad ? 1 : 0;
});

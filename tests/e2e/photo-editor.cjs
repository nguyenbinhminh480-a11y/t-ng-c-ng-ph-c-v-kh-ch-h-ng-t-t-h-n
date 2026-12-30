// Kịch bản E2E màn ảnh, sửa nến, bàn phím, khoanh vùng và lỗi tải/worker.
const { devices, assert, fs, path, ran, FX, MAN, API, cut, open, upload, openScan, openStudio, aiFind, aiDone, ready, noSideScroll, png, openPop, text, says } = require('./harness.cjs');

module.exports = {
  async 'máy tính: tìm trong cả 15 khung ra đúng đoạn'(br) {
    const p = await open(br, 'pc', { viewport: { width: 1360, height: 860 } });
    await p.waitForFunction(() => /chưa lấy được nến mới hơn/.test(document.getElementById('status').textContent));
    for (const f of ['59', '44']) {
      const fx = JSON.parse(fs.readFileSync(path.join(FX, `${f}.json`)));
      await upload(p, `${f}.png`);
      await openPop(p, '#ai-scope-btn', '#scope-pop');
      await p.click('#tf-sets button:nth-child(4)');
      const t = Date.now(), had = p.bins.length;
      await aiFind(p); await p.waitForSelector('#scan-ai-prog', { state: 'visible' }); await aiDone(p);
      const asked = p.bins.slice(had); assert.ok(asked.every(f => f.includes('/1m-')) && new Set(asked).size === asked.length, `khung lớn phải gộp từ nến 1 phút, mỗi tệp chỉ tải một lần: ${asked}`);
      const m = MAN.BTC.tf, tf = fx.block.split('-')[0], at = m[tf].start + (fx.index + (+fx.block.split('-')[1]) * 262144) * m[tf].step;
      const got = await p.evaluate(() => [...document.querySelectorAll('#hits li')].slice(0, 1).map(li => li.querySelector('.where').innerText + '|' + li.querySelector('.score').innerText)[0]);
      const want = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
      console.log(`   ảnh ${f}: ${Date.now() - t} ms, hạng 1 = ${got.replaceAll('\n', ' ')} | thật: ${tf} ${want}`);
      assert.ok(got.includes(want));
    }
    assert.equal(await p.locator('#hits li').count(), 20); await p.evaluate(ran); await p.waitForFunction(() => window.ran); assert.equal(await p.evaluate(() => window.ran), 'WebAssembly');
    await p.snap('ketqua'); await noSideScroll(p); await p.done();
  },
  async 'máy tính: sửa nến, đổi màu, chọn đoạn mẫu'(br) {
    const p = await open(br, 'sua', { viewport: { width: 1360, height: 860 } });
    await upload(p, '13.png');
    await openStudio(p);
    assert.match(await text(p, '#read-count'), /1[456] nến/);
    const n = +(await text(p, '#read-count')).match(/\d+/)[0]; await p.locator('#shot').scrollIntoViewIfNeeded(); const box = await p.locator('#shot').boundingBox();
    await p.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await p.waitForSelector('#editor', { state: 'visible' });
    await p.snap('nen');
    // Nến đoán thì nói bằng chữ và có nút tìm tới, không chỉ khác màu viền. Ảnh này có đúng một nến đoán: nến 1, đầu râu bị đường ngắm che. Thêm hai nến nữa.
    const name = () => text(p, '#ed-name'), at = +(await name()).match(/\d+/)[0], guesses = async k => assert.match(await text(p, '#read-note'), new RegExp(`^${k} nến cam là đoán`));
    await guesses(1); await p.click('#ed-add'); await p.click('#ed-next'); await p.click('#ed-add'); await guesses(3); await p.click('#ed-next'); assert.equal(await name(), `Nến ${at + 4}/${n + 2}`);
    for (const k of [1, at + 1, at + 3, 1]) { await p.click('#unsure'); assert.equal(await name(), `Nến ${k}/${n + 2} · đoán`); } await p.snap('doan'); await p.click('#ed-undo'); await p.click('#ed-undo'); await guesses(1); assert.equal(await name(), `Nến ${at}/${n}`);
    await p.click('#unsure'); await p.click('#ed-del'); assert.ok(await p.isHidden('#unsure'), 'không còn nến đoán thì nút tìm nến đoán phải ẩn'); await p.click('#ed-undo'); await guesses(1);
    await p.click('#ed-add'); assert.match(await text(p, '#read-count'), new RegExp(`${n + 1} nến`));
    await p.click('#ed-del'); await p.click('#ed-del'); assert.match(await text(p, '#read-count'), new RegExp(`${n - 1} nến`));
    for (let i = 0; i < 3; i++) await p.click('#ed-undo');
    assert.match(await text(p, '#read-count'), new RegExp(`${n} nến`)); assert.ok(await p.isDisabled('#ed-undo'));
    const L = await p.locator('#loupe').boundingBox();
    await p.mouse.move(L.x + L.width * 0.8, L.y + 60); await p.mouse.down(); await p.mouse.move(L.x + L.width * 0.8, L.y + 20, { steps: 4 }); await p.mouse.up();
    assert.ok(await p.isEnabled('#ed-undo'));
    await p.click('#ed-done'); assert.ok(await p.isHidden('#editor'));
    await p.locator('#shot').scrollIntoViewIfNeeded(); const again = await p.locator('#shot').boundingBox(); await p.mouse.click(again.x + again.width * 0.4, again.y + again.height * 0.5); await p.waitForSelector('#editor', { state: 'visible' });
    const c0 = await p.evaluate(() => document.getElementById('sw-up').style.background);
    await openPop(p, '#tune-btn', '#tune-pop');
    await p.click('#swap'); await p.waitForFunction(c => document.getElementById('sw-up').style.background !== c, c0);
    assert.ok(await p.isHidden('#editor'), 'đọc lại ảnh thì nến đang sửa không còn nữa, khung sửa phải đóng');
    await openPop(p, '#ai-scope-btn', '#scope-pop'); const pressed = () => p.$$eval('#lasts [aria-pressed=true]', l => l.map(b => b.textContent).join());
    assert.equal(await pressed(), 'Cả ảnh'); await p.click('#lasts button:last-child'); assert.match(await text(p, '#span-text'), /10 nến, từ nến/); assert.equal(await pressed(), '10 cuối');
    await p.fill('#from', '1'); assert.match(await text(p, '#span-text'), /cả/); assert.equal(await pressed(), 'Cả ảnh');
    await p.keyboard.press('Escape');
    await p.click('#crop'); await p.waitForTimeout(100); const s = await p.locator('#shot').boundingBox();
    await p.mouse.move(s.x + 4, s.y + 4); await p.mouse.down(); await p.mouse.move(s.x + s.width * 0.6, s.y + s.height * 0.8, { steps: 5 }); await p.mouse.up();
    await p.waitForSelector('#whole', { state: 'visible' }); await p.waitForFunction(() => document.getElementById('shot-wait').hidden);
    const less = +(await text(p, '#read-count')).match(/\d+/)[0]; assert.ok(less < n && less >= 5, `còn ${less} nến`);
    await p.snap('khoanh');
    // Bấm Esc giữa lúc đang kéo thì thôi khoanh; chuột phải không phải là chạm. Vùng cũ giữ nguyên.
    await p.locator('#shot').scrollIntoViewIfNeeded(); const q = await p.locator('#shot').boundingBox(); await p.click('#crop'); await p.focus('#shot'); await p.mouse.move(q.x + 10, q.y + 10); await p.mouse.down(); await p.mouse.move(q.x + 90, q.y + 90, { steps: 3 }); await p.keyboard.press('Escape'); await p.mouse.move(q.x + 60, q.y + 60); await p.mouse.up();
    await p.mouse.click(q.x + q.width * 0.3, q.y + q.height * 0.4, { button: 'right' });
    assert.equal(await p.getAttribute('#crop', 'aria-pressed'), 'false'); assert.ok(await p.isHidden('#editor')); assert.equal(+(await text(p, '#read-count')).match(/\d+/)[0], less); await p.done();
  },
  async 'máy tính: chỉ dùng bàn phím vẫn sửa nến, khoanh vùng, chỉ màu và xem từng nến được'(br) {
    const p = await open(br, 'banphim', { viewport: { width: 1360, height: 860 } }), key = async (k, times = 1) => { while (times--) await p.keyboard.press(k); }, count = async () => +(await text(p, '#read-count')).match(/\d+/)[0];
    const ready = () => p.waitForFunction(() => document.getElementById('shot-wait').hidden), here = sel => p.evaluate(s => document.activeElement.matches(s), sel);
    // Kiểm chứng .num-wrap:focus-within luôn hiển thị viền tiêu điểm rõ ở cả chế độ thường lẫn forced-colors:active.
    await openPop(p, '#scope-btn', '#scope-pop');
    await p.focus('#lv-len');
    const normalOutline = await p.$eval('#lv-len', el => {
      const s = getComputedStyle(el.closest('.num-wrap'));
      return { style: s.outlineStyle, width: Number.parseFloat(s.outlineWidth) };
    });
    assert.equal(normalOutline.style, 'solid', '.num-wrap:focus-within phải hiện viền tiêu điểm solid ở chế độ thường');
    assert.ok(normalOutline.width >= 2, `.num-wrap:focus-within phải rộng >= 2px, đo được ${normalOutline.width}`);
    await p.emulateMedia({ forcedColors: 'active' });
    try {
      const forcedOutline = await p.$eval('#lv-len', el => {
        const s = getComputedStyle(el.closest('.num-wrap'));
        return { style: s.outlineStyle, width: Number.parseFloat(s.outlineWidth) };
      });
      assert.equal(forcedOutline.style, 'solid', '.num-wrap:focus-within phải giữ viền tiêu điểm solid ở forced-colors:active');
      assert.ok(forcedOutline.width >= 2, `.num-wrap:focus-within ở forced-colors:active phải rộng >= 2px, đo được ${forcedOutline.width}`);
    } finally {
      await p.emulateMedia({ forcedColors: 'none' });
      await key('Escape');
    }
    // Tiêu điểm nút Tìm -> Dừng -> Tìm trên màn trực tiếp.
    await p.waitForSelector('#find:enabled', { state: 'attached' });
    await p.evaluate(() => { window.trail = []; addEventListener('focusin', e => trail.push(e.target.id)); });
    await p.focus('#find'); await key('Enter'); await p.waitForSelector('#find', { state: 'hidden' }); await p.waitForSelector('#find', { state: 'visible' }); assert.deepEqual(await p.evaluate(() => trail), ['find', 'stop', 'find']);
    await openScan(p);
    // Luôn thấy mình đang đứng ở đâu, và bấm xong vẫn đứng ở đó.
    await p.focus('#scan-ai-attach'); await key('Tab'); await key('Shift+Tab'); assert.equal(await p.$eval('#scan-ai-attach', b => getComputedStyle(b).outlineStyle), 'solid', 'viền phải ở nút gửi ảnh trong khung chat');
    await openPop(p, '#ai-scope-btn', '#scope-pop');
    for (const b of ['#lasts [data-last="10"]', '#as-chips [data-asset="SOL"]', '#tf-chips [data-tf="1m"]', '#tf-sets [data-set="0"]']) { await p.focus(b); await key('Space'); assert.ok(await here(b), `bấm xong mất chỗ đứng ở ${b}`); }
    await key('Escape'); assert.ok(await here('#ai-scope-btn'), 'Esc đóng bảng nổi phải trả tiêu điểm về nút mở');
    await upload(p, '13.png'); await openStudio(p); const n = await count(), fx = JSON.parse(fs.readFileSync(path.join(FX, '13.json')));
    await p.focus('#shot'); await key('ArrowRight'); assert.equal(await text(p, '#ed-name'), `Nến 1/${n} · đoán`);
    await key('ArrowRight', 2); assert.equal(await text(p, '#ed-name'), `Nến 3/${n}`); await key('End'); assert.equal(await text(p, '#ed-name'), `Nến ${n}/${n}`);
    await key('Enter'); assert.equal(await p.evaluate(() => document.activeElement.id), 'loupe', 'Enter đưa tới khung chỉnh');
    assert.ok(await p.isDisabled('#ed-undo')); await key('ArrowUp', 3); assert.match(await text(p, '#say'), /Cao/); assert.ok(await p.isEnabled('#ed-undo'));
    await key('ArrowRight', 3); assert.match(await text(p, '#say'), /Thấp/); await key('ArrowDown', 2); await p.snap('chinh');
    await p.click('#ed-undo'); await p.click('#ed-undo'); assert.ok(await p.isDisabled('#ed-undo'), 'mỗi mức giá là một lần hoàn tác, không phải mỗi lần bấm');
    await p.focus('#loupe'); await key('Escape'); assert.ok(await p.isHidden('#editor')); assert.equal(await p.evaluate(() => document.activeElement.id), 'shot');
    // Chỉ màu: đưa con trỏ chữ thập tới thân một nến tăng rồi một nến giảm, như ngón tay chạm.
    const png = fs.readFileSync(path.join(FX, '13.png')), [W, H] = [png.readUInt32BE(16), png.readUInt32BE(20)], unit = Math.max(1, Math.round(W / 400));
    let at = [Math.round(W / 2), Math.round(H / 2)];
    const go = async to => { for (const [d, keys] of [[to[0] - at[0], ['ArrowLeft', 'ArrowRight']], [to[1] - at[1], ['ArrowUp', 'ArrowDown']]]) { const steps = Math.round(Math.abs(d) / unit); await key(`Shift+${keys[+(d > 0)]}`, Math.floor(steps / 10)); await key(keys[+(d > 0)], steps % 10); } at = at.map((v, i) => v + unit * Math.round((to[i] - v) / unit)); };
    const body = up => { const [x, o, , , c] = fx.truth.filter(t => up ? t[4] > t[1] : t[4] < t[1]).sort((a, b) => Math.abs(b[4] - b[1]) - Math.abs(a[4] - a[1]))[0]; return [x, -(o + c) / 2]; };
    await openPop(p, '#tune-btn', '#tune-pop');
    await p.focus('#pick'); await key('Enter'); assert.match(await text(p, '#hint'), /mũi tên/); await go(body(true)); await p.snap('chimau'); await key('Enter'); assert.match(await text(p, '#hint'), /GIẢM/); await go(body(false)); await key('Enter');
    await ready(); assert.ok(await p.isHidden('#error'), await text(p, '#error')); assert.ok(Math.abs(await count() - n) <= 2);
    // Khoanh vùng: Enter ở hai góc. Esc thì bỏ, giữ vùng cũ.
    at = [Math.round(W / 2), Math.round(H / 2)];
    await p.focus('#crop'); await key('Enter'); await go([4, 4]); await key('Enter'); await go([W * 0.6, H * 0.8]); await p.snap('khoanh'); await key('Enter'); await ready();
    await p.waitForSelector('#whole', { state: 'visible' }); const less = await count(); assert.ok(less < n && less >= 5, `còn ${less} nến`);
    await p.focus('#crop'); await key('Enter'); await key('Enter'); await key('Shift+ArrowRight', 3); await key('Escape'); assert.equal(await p.getAttribute('#crop', 'aria-pressed'), 'false'); assert.equal(await count(), less);
    await p.done();
  },
  async 'điện thoại: khoanh vùng xong rồi cuộn trang trên ảnh thì vùng khoanh vẫn còn'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'cuon', iphone), count = async () => +(await text(p, '#read-count')).match(/\d+/)[0], ready = () => p.waitForFunction(() => document.getElementById('shot-wait').hidden);
    await upload(p, '13.png'); await openStudio(p); const n = await count(); await p.tap('#crop'); await p.locator('#shot').scrollIntoViewIfNeeded(); const b = await p.locator('#shot').boundingBox();
    const cdp = await p.context().newCDPSession(p), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: b.x + b.width * x, y: b.y + b.height * y }] });
    await touch('touchStart', 0.02, 0.05); for (let k = 1; k <= 6; k++) await touch('touchMove', 0.02 + 0.1 * k, 0.05 + 0.12 * k); await touch('touchEnd'); await p.waitForSelector('#whole', { state: 'visible' }); await ready();
    const less = await count(); assert.ok(less < n, `${less} trên ${n} nến`);
    const swipe = async () => { await touch('touchStart', 0.5, 0.8); for (let k = 1; k <= 6; k++) await touch('touchMove', 0.5, 0.8 - 0.1 * k); await touch('touchEnd'); }; // vuốt để cuộn: trình duyệt cắt ngang thao tác trên ảnh
    await swipe();
    await openPop(p, '#tune-btn', '#tune-pop'); await p.tap('#swap'); await p.waitForTimeout(200); await ready(); assert.equal(await count(), less, 'đọc lại vẫn trong vùng đã khoanh');
    // Không cần kéo: chạm hai góc đối diện cũng khoanh được. Vuốt qua ảnh lúc đang chỉ màu thì không bị tính là chỉ.
    const at = async (x, y) => { await p.locator('#shot').scrollIntoViewIfNeeded(); const b = await p.locator('#shot').boundingBox(); await p.touchscreen.tap(b.x + b.width * x, b.y + b.height * y); };
    await p.tap('#whole'); await ready(); assert.equal(await count(), n); await p.tap('#crop'); await at(0.02, 0.05); assert.match(await text(p, '#hint'), /góc đối diện/); await at(0.62, 0.77); await p.waitForSelector('#whole', { state: 'visible' }); await ready(); assert.equal(await count(), less);
    await openPop(p, '#tune-btn', '#tune-pop'); await p.tap('#pick'); await swipe(); assert.match(await text(p, '#hint'), /TĂNG/); await openPop(p, '#tune-btn', '#tune-pop'); await p.tap('#pick');
    await p.done();
  },
  async 'máy tính: worker không nạp được thì trang tự làm, vẫn bấm được, dừng được, và lần sau thử worker lại'(br) {
    const p = await open(br, 'khongworker', {}, null, p => p.route('**/js/worker.js', r => r.abort()));
    const list = () => p.$$eval('#hits .where', a => a.map(e => e.textContent).join('|')), find = async set => { await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click(`#tf-sets [data-set="${set}"]`); await aiFind(p); };
    await p.waitForFunction(() => document.getElementById('scope-summary')?.textContent.trim().length > 0);
    await openScan(p); await p.waitForTimeout(100); assert.equal(p.workers().length, 0);
    await find(3); await says(p, '#scan-ai-prog-text', /Đã so [1-9]/); const t = Date.now(); await p.click('#scan-ai-stop'); await aiDone(p); assert.ok(Date.now() - t < 2000, `bấm Dừng mà ${Date.now() - t} ms sau mới dừng`);
    await find(0); await aiDone(p); const slow = await list(); assert.equal(slow.split('|').length, 20);
    await p.unroute('**/js/worker.js'); await find(0); await aiDone(p); assert.equal(await list(), slow); assert.ok(p.workers().length, 'mạng ổn lại thì phải dùng worker');
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: tệp sai, ảnh trống, dán ảnh'(br) {
    const p = await open(br, 'loi', { viewport: { width: 1000, height: 800 } });
    await openScan(p);
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('không phải ảnh') });
    await p.waitForSelector('#error', { state: 'visible' }); assert.match(await text(p, '#error'), /Không mở được tệp/);
    // Tệp 25 KB mà mở hẳn ra thì tốn 800 MB: phải từ chối trước khi mở, và ảnh đang có vẫn còn nguyên.
    await p.setInputFiles('#file', { name: 'to.png', mimeType: 'image/png', buffer: png({ width: 16320, height: 12240 }) }); await says(p, '#error', /quá lớn, 16\.320×12\.240 điểm/); assert.match(await text(p, '#read-count'), /^64 nến$/); assert.ok(await p.isEnabled('#find'));
    const blank = Buffer.from(await p.evaluate(async () => { const c = new OffscreenCanvas(400, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
    await p.setInputFiles('#file', { name: 'b.png', mimeType: 'image/png', buffer: blank });
    await p.waitForFunction(() => /Không thấy hai màu/.test(document.getElementById('error').textContent)); assert.ok(await p.isDisabled('#find') || await p.isHidden('#find'));
    await p.evaluate(async () => { const b = await (await fetch('sample.webp')).blob(), d = new DataTransfer(); d.items.add(new File([b], 'x.webp', { type: 'image/webp' })); dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); });
    await p.waitForFunction(() => /64 nến/.test(document.getElementById('read-count').textContent)); assert.ok(await p.isHidden('#error'));
    await openPop(p, '#ai-scope-btn', '#scope-pop');
    for (const k of await p.$$eval('#as-chips [aria-pressed=true]', l => l.map(b => b.dataset.asset))) await p.click(`#as-chips [data-asset="${k}"]`);
    assert.match(await text(p, '#tf-text'), /chưa chọn/); await aiFind(p); assert.match(await text(p, '#error'), /ít nhất một đồng/);
    await p.done();
  },
  async 'điện thoại: chart thu nhỏ hết cỡ, nến chỉ còn là vạch: nói rõ giá mở, đóng là đoán, mà vẫn tìm ra đúng đoạn'(br) {
    const { drawChart } = await import('../draw-chart.js'), { px, at } = await cut('BTC', '4h', '2021-09-03T00:00Z', 95), low = Math.min(...px), k = 600 / (Math.max(...px) - low), v = px.map(x => Math.round((x - low) * k));
    const { img } = drawChart(Array.from({ length: 95 }, (_, i) => ({ o: v[4 * i], h: v[4 * i + 1], l: v[4 * i + 2], c: v[4 * i + 3] })), { pitch: 9, body: 3, pen: 3 });
    const { defaultBrowserType, ...iphone } = devices['iPhone 14 Pro Max'], p = await open(br, 'vach', { ...iphone, colorScheme: 'dark' }); await openScan(p, { sample: false });
    await p.setInputFiles('#file', { name: 'vach.png', mimeType: 'image/png', buffer: png(img) }); await openStudio(p); await says(p, '#read-note', /^Giá mở, đóng là đoán: phóng to chart rồi chụp lại$/); assert.equal(await text(p, '#read-count'), '95 nến');
    assert.ok(await p.isHidden('#unsure'), 'cả ảnh là đoán thì không có nút đi tìm từng nến đoán'); assert.ok((await p.locator('#readout').boundingBox()).height < 24, 'lời nhắn phải nằm gọn trong một dòng'); await p.snap('doc');
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li');
    const day = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(MAN.BTC.tf['4h'].start + at * MAN.BTC.tf['4h'].step), first = await text(p, '#hits li .where');
    assert.ok(first.startsWith(`BTC 4 giờ${day}`), `hạng 1 là ${first}, đúng phải là BTC 4 giờ, ${day}`); await noSideScroll(p); await p.done();
  },
  async 'máy tính: chọn ảnh lúc phần đọc ảnh còn đang tải thì đọc đúng ảnh đó, ảnh mẫu không đè lên'(br) {
    await Promise.all([[1200, 0], [0, 1200]].map(async ([code, demo]) => { // mã về trễ hơn ảnh mẫu, rồi ngược lại
      const slow = (p, u, ms) => p.route(u, async r => { await new Promise(ok => { setTimeout(ok, ms); }); await r.continue().catch(() => {}); });
      const p = await open(br, 'anhsom', { viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' }, null, async p => { await slow(p, '**/js/ui/photo.js', code); await slow(p, '**/sample.webp', demo); });
      await ready(p); await p.click('#src-photo'); await p.setInputFiles('#file', path.join(FX, '59.png')); if (code) assert.ok(await p.isVisible('#shot-wait'), 'mã đọc ảnh còn đang tải mà màn hình im lìm'); await says(p, '#scan-ai-status', /^\d+ nến$/); await p.waitForTimeout(1500);
      assert.doesNotMatch(await text(p, '#read-note'), /Ảnh mẫu/); await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li'); assert.match(await text(p, '#hits li .where'), /03\/07\/2016/); await p.done();
    }));
  },
  async 'máy tính: đổi ảnh thì kết quả của ảnh cũ biến mất, kể cả khi đang tìm'(br) {
    const p = await open(br, 'doianh', { viewport: { width: 1360, height: 860 } });
    await upload(p, '44.png');
    assert.equal(await p.locator('#hits li').count(), 0);
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(4)'); await aiFind(p);
    await upload(p, '59.png');
    await aiDone(p); await p.waitForTimeout(1500);
    assert.equal(await p.locator('#hits li').count(), 0); assert.ok(await p.isHidden('#error')); assert.ok(await p.isEnabled('#find'));
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li');
    assert.match(await text(p, '#hits li .where'), /03\/07\/2016/);
    await p.done();
  },
  async 'máy tính: sang nến trực tiếp lúc ảnh đang đọc dở rồi quay lại thì vẫn đủ nến, đủ đoạn mẫu'(br) {
    // Worker đọc ảnh trả lời chậm nửa giây, để chắc chắn đã rời màn ảnh trước khi đọc xong.
    const p = await open(br, 'docdo', { viewport: { width: 1360, height: 860 } }, null, p => p.addInitScript(() => { const { postMessage } = Worker.prototype; Worker.prototype.postMessage = function (m, ...x) { if (m.op === 'read') setTimeout(() => postMessage.call(this, m, ...x), 500); else postMessage.call(this, m, ...x); }; }));
    await p.waitForFunction(() => document.getElementById('scope-summary')?.textContent.trim().length > 0);
    await p.setInputFiles('#file', path.join(FX, '59.png')); await p.waitForSelector('#shot-wait', { state: 'visible' });
    await p.click('#src-live'); await p.waitForFunction(() => document.getElementById('shot-wait').hidden);
    assert.ok(await p.isHidden('#error')); assert.match(await text(p, '#scope-summary'), /^40 nến/, 'đang ở nến trực tiếp thì ô cấu hình nói về nến trực tiếp');
    await p.click('#src-photo'); await openStudio(p); await says(p, '#read-count', /^\d+ nến$/); const n = Number.parseInt(await text(p, '#read-count'), 10);
    assert.ok(await p.isVisible('#tune-btn')); assert.match(await text(p, '#scope-summary'), new RegExp(`^${n} nến`)); assert.ok(await p.isEnabled('#find')); await p.done();
  },
  async 'máy tính: đổi số nến xem tiếp đúng lúc kết quả mới đang tải thì vẫn ra kết quả mới'(br) {
    // Trang đọc lại nến của 20 đoạn từ bộ nhớ trên máy: cho việc đó chậm lại để kịp đổi số giữa chừng. Worker có bộ nhớ riêng nên không bị chậm.
    const p = await open(br, 'doixem', { viewport: { width: 1360, height: 860 } }, null, p => p.addInitScript(() => {
      const { match } = Cache.prototype;
      Cache.prototype.match = async function (...x) { await new Promise(ok => setTimeout(ok, window.lag ?? 0)); return match.apply(this, x); };
      if (typeof FileSystemFileHandle !== 'undefined' && FileSystemFileHandle.prototype.getFile) {
        const { getFile } = FileSystemFileHandle.prototype;
        FileSystemFileHandle.prototype.getFile = async function (...x) { await new Promise(ok => setTimeout(ok, window.lag ?? 0)); return getFile.apply(this, x); };
      }
    }));
    await openScan(p); await openPop(p, '#ai-scope-btn', '#scope-pop'); const where = () => p.$$eval('#hits .where b', l => l.map(b => b.textContent));
    const only = async tf => { await p.click('#tf-sets button:nth-child(1)'); for (const t of await p.$$eval('#tf-chips [aria-pressed=true]', l => l.map(b => b.dataset.tf))) if (t !== tf) await p.click(`#tf-chips [data-tf="${t}"]`); await aiFind(p); };
    await only('1d'); await p.waitForSelector('#hits li'); assert.ok((await where()).every(t => /1 ngày/.test(t)));
    await p.evaluate(() => { window.lag = 1500; }); await openPop(p, '#ai-scope-btn', '#scope-pop'); await only('12h');
    await p.waitForFunction(() => /Đã so 100%|Đã so (\S+)\/\1 nến/.test(document.getElementById('scan-ai-prog-text')?.textContent ?? '')); // quét xong, đang tải nến của các đoạn
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? ''));
    assert.ok((await where()).every(t => /12 giờ/.test(t)), 'không được quay về kết quả của lượt tìm trước'); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: chưa mở được kho nến thì không cho bấm Tìm, và nói đúng lý do'(br) {
    let gate; const wait = new Promise(ok => { gate = ok; }), p = await open(br, 'chuamo', {}, null, p => p.route('**/manifest.json*', async r => { await wait; await r.abort(); }));
    assert.ok(await p.isDisabled('#find'), 'danh mục còn đang tải'); gate(); await says(p, '#error', /mạng yếu/); assert.ok(await p.isDisabled('#find')); assert.match(await text(p, '#status'), /Không mở được/);
    await upload(p, '59.png'); await says(p, '#scan-ai-status', /^\d+ nến$/); assert.ok(await p.isDisabled('#find'), 'đọc được ảnh nhưng chưa có gì để so'); await p.done();
  },
  async 'máy tính: bấm Dừng khi Binance không trả lời thì dừng ngay'(br) {
    const p = await open(br, 'dung', { viewport: { width: 1360, height: 860 } });
    await openScan(p);
    await p.unroute(API); await p.route(API, () => {}); // treo
    await aiFind(p); await p.waitForSelector('#scan-ai-stop', { state: 'visible' });
    await p.click('#scan-ai-stop'); await p.waitForSelector('#scan-ai-prog', { state: 'hidden', timeout: 1500 });
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: thiếu một tệp mã hay không tải được nến thì nói rõ ở màn đang xem'(br) {
    // Một tệp cần cho màn đăng nhập, và một tệp chỉ tải sau khi đăng nhập xong.
    for (const [f, box] of [['ui/popover', '#auth-err'], ['ui/finder', '#error']]) {
      const lost = await open(br, 'thieuma', {}, null, p => p.route(`**/js/${f}.js`, r => r.abort()));
      await says(lost, box, /tải lại trang/); assert.ok(await lost.isDisabled('#find'), 'mã chưa chạy thì nút Tìm không được trông như bấm được'); await lost.context().close();
    }
    const p = await open(br, 'thieunen', { viewport: { width: 1200, height: 800 } });
    await p.route('**/*.bin?*', r => r.abort());
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find');
    await says(p, '#error', /mạng yếu/);
    await p.unroute('**/*.bin?*'); await p.click('#find'); await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error'), 'tìm được rồi thì lỗi cũ phải biến mất');
    await p.done();
    // Phần ảnh chỉ tải khi mở màn ảnh, nên lúc đó mới biết là thiếu: nói ra ngay, và nến trực tiếp vẫn dùng được.
    const half = await open(br, 'thieuanh', { serviceWorkers: 'block' }, null, p => p.route('**/js/ui/photo.js', r => r.abort()));
    await ready(half); await half.click('#src-photo'); await says(half, '#error', /^Chưa tải được phần đọc ảnh.*tải lại trang/); await half.click('#src-live'); assert.ok(await half.isHidden('#error')); assert.ok(await half.isEnabled('#find'));
    assert.deepEqual(half.errors, []); await half.context().close();
    const left = await open(br, 'thieuanhtre', { serviceWorkers: 'block' }, null, p => p.route('**/js/ui/photo.js', async r => { await new Promise(ok => { setTimeout(ok, 600); }); await r.abort(); }));
    await ready(left); await left.click('#src-photo'); await left.click('#src-live'); await left.waitForTimeout(1000); assert.ok(await left.isHidden('#error'), 'đã quay lại nến trực tiếp thì lỗi của màn ảnh không được hiện ở đây');
    await left.click('#src-photo'); await says(left, '#error', /^Chưa tải được phần đọc ảnh/); assert.ok(await left.isHidden('#shot-wait')); await left.context().close();
  },
};

// Kịch bản E2E đăng nhập, nến trực tiếp, mất mạng, CSP/worker, PWA/SW và tương tác thiết bị.
const { devices, assert, fs, path, WEB, WHO, Host, publish, ENGINE, state, MAN, M, cut, market, open, openScan, openStudio, aiFind, ready, prints, fingers, settle, noSideScroll, LEAKS, act, covered, legible, paints, inks, fair, openPop, pickAsset, pickTf, text, says, version, held, shelf, listed, edit, BARE } = require('./harness.cjs');

module.exports = {
  async 'hai khổ màn hình: phải đăng nhập mới vào được, sai thì nói ngay, khoá lại thì không còn gì trên màn hình'(br) {
    const { defaultBrowserType, ...phone } = devices['iPhone 13'];
    await Promise.all([['pc', { viewport: { width: 1360, height: 860 } }], ['dt', phone]].map(async ([who, opt]) => {
      const site = await market(), p = await open(br, `cong-${who}`, { ...opt, stranger: true }, site), type = async pass => { await p.fill('#auth-user', WHO.user); await p.fill('#auth-pass', pass); await p.press('#auth-pass', 'Enter'); };
      const out = async () => { assert.ok(await p.isHidden('#view-match')); assert.equal(await p.locator('#hits li').count(), 0); assert.equal(await p.$eval('#lv-chart', c => c.width * c.height), 0, 'khoá rồi mà chart còn nằm lại trong trang'); assert.equal(await p.inputValue('#auth-pass'), ''); };
      const live = async () => { await says(p, '#lv-state', /^Trực tiếp$/); await p.waitForFunction(() => { const c = document.getElementById('lv-chart'); return c.width > 300 && new Set(new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer)).size > 3; }); };
      await p.waitForFunction(() => document.activeElement?.id === 'auth-user'); assert.ok(await p.isHidden('#view-match')); await noSideScroll(p); await fair(p, 'màn đăng nhập'); await p.snap('cho');
      await p.evaluate(async () => { const { offer } = await import('./js/ui/fresh.js'); offer(async () => {}); });
      await p.waitForSelector('#fresh .main', { state: 'visible' }); await fair(p, 'màn đăng nhập có bản mới');
      assert.deepEqual(await p.evaluate(() => { const b = s => document.querySelector(s).getBoundingClientRect(), f = b('#fresh'), sub = b('#auth-submit'); return [f.left >= 0 && f.right <= innerWidth, !(sub.left < f.right && sub.right > f.left && sub.top < f.bottom && sub.bottom > f.top)]; }), [true, true], 'thông báo bản mới ở màn đăng nhập không được tràn ngang hay đè nút Đăng nhập');
      await p.click('#fresh .quiet'); assert.equal(await p.locator('#fresh > *').count(), 0);
      if (who === 'dt') assert.deepEqual(await p.$$eval('input:not([type=file],[type=range],[type=checkbox],[tabindex="-1"]),select', all => all.filter(b => Number.parseFloat(getComputedStyle(b).fontSize) < 16).map(b => b.id)), [], 'chữ trong ô nhập nhỏ hơn 16 thì iPhone tự phóng to cả trang');
      await type(`${WHO.pass}!`); await says(p, '#auth-err', /^Sai tên tài khoản hoặc mật khẩu/); assert.ok(await p.isHidden('#view-match')); await fair(p, 'đăng nhập sai');
      await p.clock.fastForward(20000); await p.waitForTimeout(200); assert.deepEqual([site.calls.map(q => new URL(q).pathname.split('/').pop()).sort(), p.bins], [['klines', 'time'], []], 'chưa đăng nhập thì chỉ lấy sẵn một lượt nến mới, không hỏi sàn mãi, không tải tệp nến');
      await type(WHO.pass); await live(); assert.ok(await p.isHidden('#auth-gate')); await pickTf(p, '#lv-tf-btn', '#lv-tf-pop', '#lv-tf-grid', '15m'); await p.click('#find'); await p.waitForSelector('#hits li');
      await p.waitForFunction(() => Object.entries(localStorage).some(([k]) => /^nen\.[^_]/.test(k)) && Object.entries(localStorage).every(([k, v]) => !/^nen\.[^_]/.test(k) || v.startsWith('v1:')), null, { timeout: 3000 });
      await openPop(p, '#sec-btn', '#sec-pop'); assert.equal(await text(p, '#sec-user'), WHO.user); await fair(p, 'bảng bảo mật'); await p.snap('bang'); await p.click('#sec-lock'); await says(p, '#auth-msg', /đăng xuất/); await out();
      await type(WHO.pass); await live(); assert.equal(await text(p, '#lv-tf-btn .pop-v'), '15m', 'mở lại thì vẫn đúng khung đang xem');
      await p.clock.fastForward(31 * M); await says(p, '#auth-msg', /tự khoá sau 30 phút/); await out(); await p.reload(); await p.waitForSelector('#auth-gate', { state: 'visible' }); assert.ok(await p.isHidden('#view-match')); await p.done();
    }));
  },
  async 'điện thoại: đăng nhập xong mà lượt hỏi giá tải trước còn chưa về thì chờ cùng lượt đó: không hỏi lại, không tải thừa tệp nến'(br) {
    const { defaultBrowserType, ...phone } = devices['iPhone 13'], site = Object.assign(await market(), { lag: 900 }), p = await open(br, 'dangdo', phone, site, p => p.addInitScript(() => { localStorage.setItem('nen.auto', 'false'); }));
    await says(p, '#lv-state', /^Trực tiếp$/); assert.deepEqual([site.calls.map(q => new URL(q).pathname.split('/').pop()), p.bins], [['time', 'klines'], []]); await p.done();
  },
  async 'máy tính: kho có bản mới trong lúc trang đang mở thì tự đọc lại, không ghi lệch ngày'(br) {
    // Danh mục của bản trước: mỗi dãy ngắn hơn 100 nến (dãy quá ngắn thì bớt ít hơn) và kết thúc sớm hơn đúng chừng ấy, tệp cuối có mã băm khác.
    const { timeOf } = await import('../../web/js/core/frame.js');
    const old = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json')));
    old.built = 1;
    for (const a of Object.values(old.assets)) {
      for (const t of Object.values(a.tf)) {
        t.count -= Math.min(100, t.count - 1 - t.binanceFrom);
        t.end = timeOf(t, t.count);
        t.idle = Math.min(t.idle, t.count);
        if (t.blocks.length) {
          t.blocks.length = Math.ceil(t.count / old.block);
          t.blocks.at(-1).hash = '0'.repeat(16);
        }
      }
    }
    let times = 0;
    const p = await open(br, 'banmoi', { viewport: { width: 1200, height: 800 } }, null, p => p.route('**/manifest.json', r => times++ ? r.continue() : r.fulfill({ json: old })));
    await openScan(p); await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await aiFind(p);
    await p.waitForSelector('#hits li'); assert.equal(times, 2); assert.ok(await p.isHidden('#error'));
    assert.match(await text(p, '#hits li .where'), /BTC 4 giờ27\/10\/2024/); // đoạn trong ảnh mẫu
    await p.done();
    const stuck = await open(br, 'dangcapnhat', {}, null, p => p.route('**/manifest.json', r => r.fulfill({ json: old })));
    await openScan(stuck); await openPop(stuck, '#ai-scope-btn', '#scope-pop'); await stuck.click('#tf-sets button:nth-child(1)'); await aiFind(stuck);
    await says(stuck, '#error', /đang được cập nhật/); await stuck.done();
  },
  async 'máy tính: mẫu nến trực tiếp tìm ra đoạn cũ giống hệt, nến đóng thì tự tìm lại'(br) {
    // 151 nến ETH 5 phút gần nhất (kể cả nến đang chạy) có hình y hệt BTC 5 phút đúng giờ này ngày 14/04/2021: cùng khung, cùng giờ, cùng cả những nến đứng trước mẫu,
    // nên mọi tín hiệu bối cảnh cũng khớp, trừ ba cái phụ thuộc mức giá: hôm trước, phiên trước và số tròn. Giá nhân đôi chứ không chia nhỏ: chia thì phải làm tròn,
    // và ở 3 trong 288 lúc của một ngày, làm tròn đủ làm một tín hiệu khác lệch theo.
    const site = await market(), last = site.slot('ETH', '5m', site.now()), old = await cut('BTC', '5m', new Date(Date.UTC(2021, 3, 14) + site.open('ETH', '5m', last) % (1440 * M) - 150 * 5 * M).toISOString(), 151);
    site.paint['ETH/5m'] = { from: last - 150, px: old.px.map(v => v * 2) };
    const p = await open(br, 'tructiep', { viewport: { width: 1360, height: 860 } }, site), at = k => new Date(MAN.BTC.tf['5m'].start + (old.at + 110 + k) * 5 * M + 7 * 60 * M).toISOString();
    const top = k => new RegExp(`BTC 5 phút${at(k).slice(8, 10)}/${at(k).slice(5, 7)}/2021 ${at(k).slice(11, 16)}`), hit = () => p.textContent('#hits li:first-child .where');
    const perfect = async () => { // hình trùng khít, nên điểm chỉ bị bớt đúng phần của những tín hiệu lệch
      const [score, fits, miss] = await p.$eval('#hits li:first-child', li => [Number.parseFloat(li.querySelector('.score').textContent.replace(',', '.')), li.querySelector('.fit').parentElement.textContent, li.querySelector('.miss')?.textContent ?? '']), ok = +fits.match(/tín hiệu (\d+)\/13/)[1];
      assert.match(fits, /khớp dáng 40\/40/); assert.ok(miss.replace(/^lệch: /, '').split(', ').every(x => ['', 'hôm trước', 'phiên trước', 'số tròn'].includes(x)), miss); assert.ok(Math.abs(score - 100 * (1 - (13 - ok) / 26)) < 0.2, `${score}% khi khớp ${ok}/13`);
    };
    await pickAsset(p, '#lv-asset-btn', '#lv-asset-pop', '#lv-assets', 'ETH');
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && /USDT/.test(document.getElementById('lv-price').textContent));
    assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#lv-left'), /^01:\d\d$/);
    await openPop(p, '#scope-btn', '#scope-pop'); assert.equal(await p.inputValue('#lv-len'), '40');
    await p.click('#tf-sets button:nth-child(1)'); await p.click('#tf-chips [data-tf="5m"]'); for (const a of ['ETH', 'BNB', 'SOL', 'LINK']) await p.click(`#as-chips [data-asset="${a}"]`);
    assert.match(await text(p, '#find'), /^Tìm \d+,\d MB$/); await p.click('#find'); await p.waitForSelector('#hits li');
    await p.waitForSelector('#find', { state: 'visible' }); assert.equal(await text(p, '#find'), 'Tìm'); // đã có sẵn trên máy
    assert.match(await hit(), top(0)); await perfect();
    const firstHit = await hit(), bins = p.bins.length, calls = site.calls.length, was = site.now(); await p.snap('truoc');
    const { px } = site.paint['ETH/5m'], [high, low, close] = px.slice(-3), end = px.length - 1; px[end] = high - close > close - low ? high : low; // nến đóng lại với giá chưa chốt
    await site.forward(p, 102000);
    await p.waitForFunction(t => document.querySelector('#hits li:first-child .where')?.textContent !== t, firstHit);
    const rough = await p.textContent('#hits'); px[end] = close; // một lát sau sàn mới sửa, thì phải tìm lại theo giá đã sửa
    await p.waitForFunction(t => document.getElementById('hits').textContent !== t, rough);
    assert.match(await hit(), top(1)); await perfect();
    assert.equal(p.bins.length, bins, 'tự tìm lại không được tải lại dữ liệu nến');
    const asked = (a, z) => site.calls.slice(a, z).map(u => new URL(u).searchParams).filter(q => q.get('symbol') === 'BTCUSDT').map(q => q.get('interval')), grown = [...new Set(asked(0, calls))].filter(tf => site.slot('BTC', tf, site.now()) > site.slot('BTC', tf, was));
    assert.deepEqual(asked(calls).sort(), [...grown, ...grown].sort(), 'cả hai lượt chỉ được hỏi lại sàn những khung vừa đóng nến');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.uncheck('#lv-auto'); const still = await hit(); await site.forward(p, 5 * M); await p.waitForTimeout(1500);
    assert.equal(await hit(), still, 'đã tắt tự tìm thì giữ nguyên kết quả');
    await p.fill('#lv-len', '60'); await p.locator('#lv-len').blur(); assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#scope-summary'), /^60 nến/);
    await p.reload(); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); // nhớ lựa chọn lần trước
    assert.match(await text(p, '#lv-asset-btn'), /ETH/); assert.equal(await p.inputValue('#lv-len'), '60');
    await noSideScroll(p); await p.done();
  },
  async 'máy tính: mất kết nối rồi có lại; mở trang khi không gọi được Binance'(br) {
    const site = await market(), p = await open(br, 'matmang', { viewport: { width: 1200, height: 800 } }, site), state = t => p.waitForFunction(t => document.getElementById('lv-state').textContent.startsWith(t), t);
    await state('Trực tiếp');
    site.down = true; await state('Mất kết nối'); const price = await text(p, '#lv-price'); assert.match(price, /USDT/);
    site.down = false; await state('Trực tiếp');
    site.down = true; await p.reload(); await state('Không gọi được Binance');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li', { timeout: 20000 });
    await p.snap('kho'); await p.done();
  },
  async 'máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài, không chèn được HTML, không chạy được tệp khác'(br) {
    const heard = [], spy = require('http').createServer((q, r) => { heard.push(q.url); r.setHeader('access-control-allow-origin', '*'); r.end(); }).on('upgrade', (q, s) => { heard.push(q.url); s.destroy(); }); Host.all.push({ close: () => { spy.close(); spy.closeAllConnections(); } });
    await new Promise(ok => { spy.listen(0, '127.0.0.1', ok); }); const to = `http://127.0.0.1:${spy.address().port}/`;
    const p = await open(br, 'tancong', {}); await openScan(p); const free = await p.context().newPage(); await free.goto(`${to}trang`); await free.evaluate(() => { new Worker(URL.createObjectURL(new Blob(['']))); }); await free.waitForTimeout(100);
    const sealed = async (who, where) => { for (const [way, f] of Object.entries(LEAKS[who])) { heard.length = 0; await act(where, f, `${to}${way}`); await p.waitForTimeout(120); assert.deepEqual(heard, [], `${who} ${way}: gửi được ra ngoài`); } };
    for (const who of ['page', 'worker']) for (const [way, f] of Object.entries(LEAKS[who])) { heard.length = 0; await act(who === 'page' ? free : free.workers()[0], f, `${to}${way}`); await free.waitForTimeout(120); assert.ok(heard.some(u => u.startsWith(`/${way}`)), `${who} ${way}: ở trang không có chính sách thì phải gửi được, không thì bài này không thử được gì`); }
    await sealed('page', p); assert.match(p.workers()[0].url(), /^blob:/); await sealed('worker', p.workers()[0]);
    await held(p); await p.reload(); await openScan(p); assert.match(p.workers()[0].url(), /js\/worker\.js$/, 'có bản giữ trên máy thì worker mở thẳng từ tệp'); await sealed('worker', p.workers()[0]);
    const doors = [() => { document.createElement('div').innerHTML = '<b>x</b>'; }, () => { document.body.insertAdjacentHTML('beforeend', '<b>x</b>'); }, () => Reflect.get(window, 'eval')('1'), () => new Function('return 1')(), () => new Worker('js/guard.js'), () => navigator.serviceWorker.register('js/guard.js'), () => { document.createElement('script').src = 'js/guard.js'; }, () => trustedTypes.createPolicy('minhno1', {}), () => trustedTypes.createPolicy('khác', {})];
    for (const f of doors) assert.match(await act(p, f), /^chặn/, String(f));
    p.errors.length = 0; await p.done();
  },
  async 'máy tính: worker chết giữa chừng thì trang giao lại việc, vẫn ra đủ kết quả'(br) {
    const site = await market(), p = await open(br, 'worker', {}, site), gate = {}; gate.open = new Promise(ok => { gate.go = ok; });
    await says(p, '#lv-price', /USDT/); await p.route('**/*.bin?*', async r => { await gate.open; await r.continue(); });
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(2)'); await p.click('#find'); await p.waitForSelector('#progress', { state: 'visible' }); await p.waitForTimeout(500); assert.ok(p.workers().length > 0);
    for (const w of p.workers()) await w.evaluate(() => self.close()).catch(() => {}); // như khi điện thoại hết bộ nhớ: worker biến mất, không báo gì
    gate.go();
    for (let k = 0; k < 6; k++) { await p.clock.fastForward(5100); await p.waitForTimeout(50); }
    await p.waitForSelector('#find', { state: 'visible', timeout: 20000 }); assert.equal(await p.locator('#hits li').count(), 20); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'điện thoại: cài được ra màn hình chính; mất mạng vẫn mở được trang, đọc được ảnh và tìm được'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await new Host(state.home.dir).open(), p = await open(br, 'caidat', phone, BARE, null, site), hits = () => p.$$eval('#hits .where', l => l.map(e => e.textContent)); // đoạn ngoài màn hình thì trình duyệt chưa dựng, nên innerText của nó rỗng
    await ready(p); await p.tap('#find'); await p.waitForSelector('#hits li'); const before = await hits(); assert.equal(before.length, 20); await held(p);
    const cdp = await p.context().newCDPSession(p), { installabilityErrors: bad } = await cdp.send('Page.getInstallabilityErrors'), { errors } = await cdp.send('Page.getAppManifest');
    assert.deepEqual([...bad.map(b => b.errorId).filter(id => id !== 'in-incognito'), ...errors.map(e => e.message)], []);
    site.close(); await p.reload(); await p.waitForSelector('#hits li'); assert.deepEqual(await hits(), before, 'mất mạng vẫn tự ra đúng những đoạn đó');
    await p.waitForFunction(() => /chưa lấy được nến mới hơn/.test(document.getElementById('status').textContent)); assert.ok(await p.isHidden('#error')); await p.snap('matmang');
    await openScan(p); assert.match(await text(p, '#read-count'), /^64 nến/); await aiFind(p); await p.waitForSelector('#hits li'); assert.equal(await p.locator('#hits li').count(), 20); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: có bản mới thì báo, bấm là mọi tab cùng đổi trọn gói, không còn tệp cũ'(br) {
    const a = await publish(edit('sw.js', 'sw.onfetch = e => {', "sw.onfetch = e => { new BroadcastChannel('dem').postMessage(e.request.url);")), b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open();
    const p = await open(br, 'doiban', {}, BARE, p => p.addInitScript(() => { globalThis.woke = []; new BroadcastChannel('dem').onmessage = e => woke.push(e.data); }), site), one = await held(p); // woke: những lời gọi đã đánh thức service worker
    await p.reload(); await ready(p); assert.deepEqual(await shelf(p), listed(a)); assert.equal(await p.locator('#fresh .main').count(), 0);
    const q = await p.context().newPage(); await q.goto(site.url); await ready(q);
    site.dir = b; await p.reload(); await p.waitForSelector('#fresh .main'); assert.equal(await version(p), one, 'chưa bấm thì vẫn là bản cũ'); assert.deepEqual(await p.evaluate(async () => (await (await fetch('js/ui/results.js')).text()).includes('bản sau')), false);
    await p.waitForFunction(() => woke.some(u => u.includes('sample.webp')) || (fetch('sample.webp'), false)); const woke = await p.evaluate(() => woke);
    assert.ok(woke.filter(u => u.includes('/js/')).length > 30, 'mã của trang phải lấy từ bản giữ trên máy');
    if (ENGINE === 'chromium') assert.deepEqual(woke.filter(u => /\/data\/|binance\.vision/.test(u)), [], 'kho nến và sàn phải đi thẳng, không đánh thức service worker'); // Firefox và Safari chưa biết đi thẳng
    await p.click('#fresh .main'); for (const t of [p, q]) { await t.waitForFunction(v => document.documentElement.dataset.version !== v, one); await ready(t); }
    assert.equal(await version(p), await version(q)); assert.deepEqual(await shelf(p), listed(b)); assert.equal(await p.locator('#fresh .main').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: mỗi đoạn ghi rõ khớp dáng mấy nến, vạch dưới đáy hình đúng bằng số nến khác dáng'(br) {
    const p = await open(br, 'dang', { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 }); await openScan(p); await aiFind(p); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20);
    // Đếm vạch ở hàng điểm ảnh sát đáy, trong phần của đoạn giống.
    const cards = await p.$$eval('#hits li', all => all.map(li => {
      const c = li.querySelector('canvas'), row = c.getContext('2d').getImageData(0, c.height - 3, c.width, 1).data, on = Array.from({ length: Math.floor(c.width / 2) - 4 }, (_, x) => row[4 * x + 3] > 128);
      return { fit: li.querySelector('.fit').textContent.match(/khớp dáng (\d+)\/(\d+)/).slice(1).map(Number), ticks: on.filter((v, x) => v && !on[x - 1]).length, say: c.getAttribute('aria-label') };
    }));
    for (const { fit: [ok, n], ticks, say } of cards) { assert.equal(n, 64); assert.equal(ticks, n - ok); assert.ok(say.includes(`khớp dáng ${ok}/64 nến`) && /khác dáng ở nến \d/.test(say) === ok < n, say); }
    assert.equal(cards[0].ticks, 0, 'ảnh mẫu cắt từ kho nên đoạn đầu phải khớp hết'); assert.ok(cards.some(c => c.ticks), 'phải có đoạn để thử vạch'); await p.snap('ketqua');
    await p.click('#src-live'); await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#lv-len', '1'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20); assert.doesNotMatch(await p.textContent('#hits'), /khớp dáng/, 'một nến thì điểm số đã nói đủ'); await p.done();
  },
  async 'máy bảng có bàn phím: đang chỉnh vạch bằng phím mà chạm vào nút thì trúng nút, hàng nút không nhảy đi giữa chừng'(br) {
    const p = await open(br, 'maybang', { viewport: { width: 600, height: 900 }, isMobile: true, hasTouch: true }); await openScan(p); await openStudio(p); await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await p.waitForSelector('#editor', { state: 'visible' });
    const say = () => p.locator('#say').isVisible(); await p.evaluate(() => { document.activeElement.blur(); }); assert.equal(await say(), false, 'chạm bằng tay thì không cần lời dẫn về phím');
    await p.focus('#loupe'); await p.keyboard.press('ArrowUp'); assert.equal(await say(), true); assert.equal(await p.locator('#ed-undo').isEnabled(), true);
    await p.locator('#ed-undo').scrollIntoViewIfNeeded(); const b = await p.locator('#ed-undo').boundingBox(); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await p.waitForFunction(() => document.getElementById('ed-undo').disabled, null, { timeout: 2000 });
    assert.deepEqual(await p.locator('#ed-undo').boundingBox(), b, 'hàng nút không được nhảy'); await p.done();
  },
  async 'điện thoại: tìm, đổi số nến xem tiếp, mẫu dài: luồng chính không tự mở tệp nến nào, và mỗi hình kết quả chỉ vẽ một lần'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], p = await open(br, 'luongchinh', phone, await market(), p => p.addInitScript(() => {
      window.opened = window.paints = 0;
      window.Int32Array = new Proxy(Int32Array, { construct(t, a) { if (a[0] > 1e5) window.opened++; return Reflect.construct(t, a); } }); // mở một khối là phải xin chỗ cho cả triệu số
      const old = CanvasRenderingContext2D.prototype.setTransform; CanvasRenderingContext2D.prototype.setTransform = function (...a) { if (this.canvas.closest('#hits')) window.paints++; return old.apply(this, a); };
    }));
    await ready(p); const then = () => p.textContent('#hits .then'), after = (k, was) => p.waitForFunction(([k, was]) => document.querySelectorAll('#hits li').length === 20 && !document.getElementById('find').hidden && document.querySelector('#hits .then').textContent !== was && document.querySelector('#hits .then').textContent.includes(`sau ${k} nến`), [k, was], { timeout: 60000 });
    const took = async () => { await p.waitForTimeout(300); return p.evaluate(() => { const v = [window.opened, window.paints]; window.opened = window.paints = 0; return v; }); };
    await took(); await p.tap('#find'); await after(40, ''); assert.deepEqual(await took(), [0, 20], 'tìm 40 nến');
    // Để yên thì mỗi nhịp hỏi sàn chỉ được đổi giá, hình nến đang chạy và đồng hồ. Ghi lại một thuộc tính y như cũ cũng làm trình duyệt tính lại cả trang.
    const again = await p.evaluate(ms => new Promise(ok => {
      const same = new Set(), eye = new MutationObserver(l => { for (const { target: x, attributeName: a, oldValue: was } of l) if (x.getAttribute(a) === was) same.add(`${x.id || x.className}[${a}]`); });
      eye.observe(document, { subtree: true, attributes: true, attributeOldValue: true }); setTimeout(() => { eye.disconnect(); ok([...same]); }, ms);
    }), 4300); assert.deepEqual(again, [], 'ghi lại thứ không đổi'); assert.deepEqual(await took(), [0, 0], 'để yên thì không vẽ lại kết quả');
    await openPop(p, '#scope-btn', '#scope-pop'); let was = await then(); await p.fill('#ahead', '7'); await after(7, was); assert.deepEqual(await took(), [0, 20], 'xem tiếp ít hơn'); was = await then(); await p.fill('#ahead', '90'); await after(90, was); assert.deepEqual((await took())[0], 0, 'xem tiếp nhiều hơn');
    await p.setViewportSize({ width: phone.viewport.height, height: phone.viewport.width }); await p.waitForFunction(() => [...document.querySelectorAll('#hits canvas')].every(c => Math.abs(c.width - c.clientWidth * devicePixelRatio) < 1)); assert.deepEqual(await took(), [0, 20], 'xoay ngang máy'); await p.setViewportSize(phone.viewport); await took();
    await p.fill('#lv-len', '700'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.getElementById('scope-summary').textContent.startsWith('700→90 nến') && !document.getElementById('find').disabled); await took();
    await p.tap('#find'); await after(90, ''); assert.equal((await took())[0], 0, 'mẫu 700 nến, dài hơn phần chồng của hai khối');
    await settle(p, () => p.evaluate(() => scrollY)); const swipe = await fingers(p), { y } = await p.locator('#hits canvas').first().boundingBox(); await swipe([[90, y + 60], [330, y + 70]]); await settle(p, () => prints(p, '#hits canvas')); assert.ok((await took())[1] > 20, 'vuốt mà hình không đi');
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { scrollTo(0, y); await new Promise(ok => { setTimeout(ok, 50); }); } }); assert.deepEqual(await took(), [0, 0], 'vuốt xong thì cả 20 hình đã đúng chỗ, cuộn tới không vẽ lại'); await p.done();
  },
  async 'điện thoại: mẫu dài thì vuốt ngang để xem như TradingView: mọi hình cùng đi, vuốt dọc vẫn cuộn trang, và chạm liền sau cú vuốt vẫn ăn'(br) {
    const p = await open(br, 'vuot', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, await market(), p => p.addInitScript(() => { localStorage.setItem('nen.live', JSON.stringify({ asset: 'BTC', tf: '1h', len: 300 })); localStorage.setItem('nen.tfs', '["1h","1d"]'); window.cancels = 0; addEventListener('pointercancel', () => { window.cancels++; }, true); }));
    await ready(p); await says(p, '#lv-state', /Trực tiếp/); const swipe = await fingers(p), hours = () => prints(p, '#lv-chart', 22, 36), now = p.locator('#lv-now'), b = await p.locator('#lv-chart').boundingBox(), y = b.y + 90, home = await settle(p, hours); assert.ok(await now.isHidden());
    await p.evaluate(() => { document.getElementById('lv-chart').style.willChange = 'transform'; }); // iPhone vẽ canvas bằng GPU thành một lớp riêng, đè lên phần tử thường cùng khung: dựng lại đúng cảnh đó
    await swipe([[90, y], [330, y]]); await now.tap(); assert.ok(await now.isHidden(), 'chạm ngay sau cú vuốt mà không ăn'); assert.deepEqual(await settle(p, hours), home, 'nút này đưa về nến mới nhất'); await swipe([[90, y], [330, y]]); assert.notDeepEqual(await settle(p, hours), home, 'vuốt mà hình không đi'); assert.ok(await now.isVisible()); await p.snap('truc-tiep');
    await p.tap('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20, null, { timeout: 60000 }); await p.waitForSelector('#swipe', { state: 'visible' }); const all = () => prints(p, '#hits canvas'), top = () => p.evaluate(() => scrollY), at = async k => { const b = await p.locator('#hits canvas').nth(k).boundingBox(); return [b.x, b.y, b.height]; };
    const first = await settle(p, all), scrolled = await top(), [x, y1, tall] = await at(0), mid = y1 + 60; await swipe([[90, mid], [330, mid + 30]]); const older = await settle(p, all); assert.ok(older.every((v, k) => v !== first[k]), 'mọi hình phải cùng đi'); assert.equal(await top(), scrolled, 'vuốt ngang mà trang cuộn'); await p.snap('ket-qua');
    await swipe([[200, 700], [215, 300]]); await settle(p, top); assert.ok(await top() > scrolled + 200, 'vuốt dọc trên hình phải cuộn trang'); assert.deepEqual(await all(), older, 'vuốt dọc mà hình bị dời'); await p.evaluate(y => scrollTo(0, y), scrolled);
    const tap = (dx, dy) => p.touchscreen.tap(x + dx, y1 + dy), twice = async () => { await tap(120, 50); await tap(120, 50); return settle(p, all); }; await tap(3, tall - 8); const start = await settle(p, all); assert.ok(start.every((v, k) => v !== older[k]), 'chạm đầu dải thu nhỏ'); assert.deepEqual(await twice(), first, 'đang xem chỗ khác mà chạm hai lần thì về như ban đầu');
    const whole = await twice(); await p.snap('tron-doan'); assert.ok(whole.every((v, k) => v !== first[k]), 'chạm hai lần nữa thì xem trọn đoạn'); assert.deepEqual(await twice(), first);
    await p.evaluate(() => { window.cancels = 0; }); await swipe([[190, mid - 5], [100, mid - 45]], [[215, mid + 5], [310, mid + 40]]); assert.notDeepEqual(await settle(p, all), first, 'chụm hai ngón phải phóng'); await p.snap('phong-to'); assert.deepEqual(await p.evaluate(() => [window.cancels, visualViewport.scale]), [0, 1], 'chụm trên hình mà trình duyệt giành lấy để cuộn hay phóng cả trang'); assert.equal(await top(), scrolled);
    await p.setViewportSize({ width: 874, height: 402 }); await p.evaluate(() => scrollTo(0, 0)); const foot = await p.locator('#find').boundingBox(); assert.ok(foot.y + foot.height <= 402, `xoay ngang thì chart phải nằm gọn trong màn hình, mà nút Tìm ở tận ${foot.y}`);
    await noSideScroll(p); await p.done();
  },
  async 'máy tính: dời và phóng chart bằng chuột và bằng phím; đang xem quá khứ thì nến mới tới cũng không kéo đi, vuốt hết nến thì tự lấy thêm từ kho'(br) {
    const site = await market(), p = await open(br, 'keochart', { viewport: { width: 1360, height: 860 } }, site, p => p.addInitScript(() => { localStorage.setItem('nen.live', JSON.stringify({ asset: 'BTC', tf: '5m', len: 300 })); localStorage.setItem('nen.auto', 'false'); })); await ready(p); await says(p, '#lv-state', /Trực tiếp/);
    const hours = () => prints(p, '#lv-chart', 22, 36), strip = () => prints(p, '#lv-chart', 0, 22), now = p.locator('#lv-now'), b = await p.locator('#lv-chart').boundingBox(), home = await settle(p, hours); await p.mouse.move(b.x + 200, b.y + 200); await p.mouse.down(); await p.mouse.move(b.x + 420, b.y + 230, { steps: 6 }); await p.waitForTimeout(120); await p.mouse.up();
    const past = await settle(p, hours); assert.notDeepEqual(past, home); assert.ok(await now.isVisible()); await site.forward(p, 2 * M); await p.waitForFunction(() => document.getElementById('lv-left').textContent.startsWith('04:')); assert.deepEqual(await settle(p, hours), past, 'có nến mới mà chỗ đang xem bị kéo đi');
    await p.keyboard.press('End'); await now.waitFor({ state: 'hidden' }); const fresh = await settle(p, hours); assert.notDeepEqual(fresh, home, 'về nến mới nhất thì phải thấy nến vừa đóng'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowRight'); assert.deepEqual(await settle(p, hours), fresh); await p.keyboard.press('+'); assert.notDeepEqual(await settle(p, hours), fresh); await p.keyboard.press('-'); assert.deepEqual(await settle(p, hours), fresh);
    const short = await strip(); await Promise.all([p.waitForRequest(/btc\/5m-/), p.keyboard.press('Home')]); assert.notDeepEqual(await settle(p, strip), short, 'phải lấy thêm nến cũ từ kho'); await now.click(); assert.deepEqual(await settle(p, hours), fresh, 'thêm nến cũ rồi về nến mới nhất vẫn đúng chỗ');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.keyboard.press('Escape'); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20, null, { timeout: 60000 }); const all = () => prints(p, '#hits canvas'), first = await settle(p, all), list = await p.locator('#hits canvas').first().boundingBox(), top = () => p.$eval('#hits', e => e.scrollTop);
    await p.mouse.move(list.x + 200, list.y + 60); await p.mouse.wheel(0, 120); await p.waitForFunction(() => document.getElementById('hits').scrollTop > 60); assert.deepEqual(await settle(p, all), first, 'lăn dọc là cuộn danh sách'); const seen = await p.locator('#hits canvas').nth(1).boundingBox(), down = await top(); await p.mouse.move(seen.x + 200, seen.y + 60); await p.mouse.wheel(90, 0); const side = await settle(p, all); assert.ok(side.every((v, k) => v !== first[k])); assert.equal(await top(), down);
    await p.keyboard.down('Control'); await p.mouse.wheel(0, -100); await p.keyboard.up('Control'); const near = await settle(p, all); assert.ok(near.every((v, k) => v !== side[k]), 'giữ Ctrl mà lăn thì phóng'); assert.equal(await p.evaluate(() => visualViewport.scale), 1); await p.focus('#hits'); await p.keyboard.press('ArrowLeft'); assert.ok((await settle(p, all)).every((v, k) => v !== near[k]), 'mũi tên trái dời mọi hình'); await p.done();
  },
  async 'màn hình hẹp nhất: giá không còn mới thì nói rõ là giá của lúc nào: sàn nghỉ, mất mạng, hay chỉ có nến trong kho'(br) {
    const site = await market(), p = await open(br, 'giacu', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }, site), vn = ms => new Date(ms + 7 * 60 * M).toISOString(), at = (ms, today) => `${vn(ms).slice(0, 10) === vn(today).slice(0, 10) ? '' : `${vn(ms).slice(8, 10)}/${vn(ms).slice(5, 7)} `}${vn(ms).slice(11, 16)}`;
    const left = re => p.waitForFunction(r => new RegExp(r).test(document.getElementById('lv-left').textContent), re), whole = async () => { assert.ok(await p.$eval('.lv-quote', b => [...b.children].every(x => x.scrollWidth <= x.clientWidth)), 'chữ bị cắt'); assert.equal(await text(p, '#lv-move'), '', 'mức đổi của một giá cũ'); };
    await left('^0\\d:\\d\\d$'); assert.match(await text(p, '#lv-move'), /%$/); const stop = site.now(), closed = site.open('BTC', '5m', site.slot('BTC', '5m', stop) + 1);
    site.halt = stop; await site.forward(p, 45 * M); await left(`^sàn nghỉ từ ${at(closed, site.now())}$`); await whole(); await p.snap('nghi'); site.halt = Infinity; await site.forward(p, 61000); await left('^0\\d:\\d\\d$'); assert.match(await text(p, '#lv-move'), /%$/);
    site.down = true; const lost = site.now(); await site.forward(p, 3 * M); await p.waitForFunction(() => document.getElementById('lv-left').textContent.startsWith('giá lúc')); await whole(); const said = await text(p, '#lv-left'); assert.ok([0, 1].some(k => said === `giá lúc ${at(lost - k * 5000, site.now())}`), said);
    await p.reload(); const { start, step, count } = MAN.BTC.tf['5m'], end = start + count * step; await left(`^giá lúc ${at(end, site.now())}$`); await whole(); await p.snap('kho'); await p.done();
  },
  async 'điện thoại: tự tìm lại không bao giờ tự tải một kho nến lớn mà chưa hỏi, bật tiết kiệm dữ liệu thì không tự tải gì'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await market(), p = await open(br, 'tietkiem', phone, site, p => p.addInitScript(() => { window.thrift = false; Object.defineProperty(NetworkInformation.prototype, 'saveData', { get: () => window.thrift }); }));
    await ready(p); await openPop(p, '#scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20); await p.waitForSelector('#find', { state: 'visible' });
    const passes = async () => { const was = p.bins.length; await site.forward(p, 5 * M); await p.waitForTimeout(2500); await p.waitForSelector('#find', { state: 'visible' }); return p.bins.length - was; }, size = async () => Number.parseFloat((await p.textContent('#find')).replaceAll(/[^\d,]/g, '').replace(',', '.')) || 0;
    await openPop(p, '#scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(4)'); assert.ok(await size() > 20); assert.equal(await passes(), 0, 'nút còn ghi mấy chục MB mà trang đã tự tải'); assert.ok(await p.isHidden('#lv-auto-badge'));
    await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#tf-chips [data-tf="30m"]');
    for (const a of ['BTC', 'ETH', 'BNB', 'LINK']) await p.tap(`#as-chips [data-asset="${a}"]`);
    const few = await size(); assert.ok(few > 0 && few < 5, `${few} MB`);
    await p.evaluate(() => { window.thrift = true; }); assert.equal(await passes(), 0, 'đang tiết kiệm dữ liệu'); await p.evaluate(() => { window.thrift = false; }); assert.ok(await passes() > 0); assert.equal(await size(), 0); assert.ok(await p.isVisible('#lv-auto-badge')); await p.done();
  },
  async 'hai khổ màn hình: đi bằng phím Tab thì chỗ đang đứng không bao giờ bị che, kể cả khi đang hiện thông báo có bản mới'(br) {
    await Promise.all([{ viewport: { width: 1280, height: 720 } }, { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }].map(async opt => {
      const p = await open(br, `tab${opt.viewport.width}`, opt, await market()), at = async where => assert.deepEqual(await covered(p), [], `${opt.viewport.width}: ${where}`);
      await ready(p); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20); await at('nến trực tiếp và kết quả');
      await p.evaluate(async () => { const { offer } = await import('./js/ui/fresh.js'); offer(async () => {}); }); await at('đang báo có bản mới'); await p.click('#fresh .quiet');
      await openScan(p); await at('ảnh'); await openStudio(p); await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await p.waitForSelector('#editor', { state: 'visible' }); await at('sửa nến');
      await p.done();
    }));
  },
  async 'máy tính: chế độ tương phản cao của Windows: hình vẫn ra hình, nhìn ra nút đang chọn và chấm báo tình trạng'(br) {
    for (const colorScheme of ['light', 'dark']) {
      const p = await open(br, `tuongphan-${colorScheme}`, { viewport: { width: 1280, height: 860 }, forcedColors: 'active', colorScheme }, await market()); await ready(p); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20);
      const candles = await inks(p, 'up', 'down'), hues = async (sel, where) => { const all = await paints(p, sel); assert.ok(candles.every(c => all.includes(c)), `${where}: tìm ${candles.join(' và ')}, chỉ thấy ${all.slice(0, 5).join(' | ')}`); };
      const base = async sel => (await legible(p, sel)).base, differ = async (a, b) => { const [x, y] = [await base(a), await base(b)]; assert.ok(Math.max(x, y) / Math.min(x, y) >= 3, `nền của ${a} trông như ${b}`); };
      // Đường của mẫu là nét trắng trong hình trong suốt: nền phía sau mà cũng trắng thì đường biến mất.
      const back = await p.$eval('#hits canvas', c => getComputedStyle(c).backgroundColor.match(/[\d.]+/g).map(Number)); assert.ok(back.length < 4 || back[3] > 0, 'hình kết quả không có nền riêng'); assert.ok(Math.max(...back.slice(0, 3)) < 60, `nền hình là ${back}`);
      const dot = await p.$eval('#lv-state', d => getComputedStyle(d).backgroundColor); assert.equal(dot.match(/\d+/g).slice(0, 3).join(), (await inks(p, 'up'))[0], 'chấm báo đang trực tiếp phải còn màu');
      await hues('#hits canvas', 'kết quả'); await hues('#lv-chart', 'nến trực tiếp'); await p.click('#scope-btn'); await p.waitForSelector('#scope-pop.is-open'); await differ('#tf-chips [aria-pressed=true]', '#tf-chips [aria-pressed=false]'); await differ('#tf-sets [aria-pressed=true]', '#tf-sets [aria-pressed=false]');
      for (const b of ['#tf-chips [aria-pressed=true]', '#tf-chips [aria-pressed=false]', '#tf-sets [aria-pressed=true]', '#find', '#lv-asset-btn', '#scope-btn']) assert.ok((await legible(p, b)).ok, `không đọc được chữ ở ${b}`);
      await p.snap('phamvi'); await p.keyboard.press('Escape'); await openScan(p); await openStudio(p); const swatch = await p.$$eval('#sw-up, #sw-down', l => l.map(e => getComputedStyle(e).backgroundColor)); assert.equal(new Set(swatch).size, 2, `hai ô màu nến đọc được trông như nhau: ${swatch}`);
      await p.click('#crop'); await differ('#crop', '#tune-btn'); await p.snap('anh'); await p.done();
    }
  },
  // CLS của Core Web Vitals. Tệp nào cũng tới chậm để thấy đủ các bước nửa chừng, thứ mà ở máy chủ ngay cạnh thì gộp lại trong một khung hình.
};

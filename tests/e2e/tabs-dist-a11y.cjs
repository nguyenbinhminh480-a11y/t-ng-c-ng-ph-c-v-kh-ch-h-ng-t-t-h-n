// Kịch bản E2E đa tab, bộ nhớ đệm, 13 tín hiệu, soak, bản đóng gói dist/, ARIA Snapshot và WCAG AA.
const { devices, assert, fs, path, WHO, Host, publish, publishDist, ENGINE, state, MAN, M, offline, market, told, open, upload, openScan, openStudio, aiFind, aiDone, ready, noSideScroll, fair, inView, openPop, pickAsset, pickTf, text, says, version, held, tried, shelf, listed, edit, BARE } = require('./harness.cjs');

const tests = {
  async 'hai khổ màn hình: mạng chậm, mở trang, tìm, sang màn ảnh rồi quay lại mà trang không nhảy; danh mục kho chỉ xin một lần'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'];
    const early = fs.readFileSync(path.join(state.home.dir, 'index.html'), 'utf8').match(/data-next="([^"]*)"/)[1].split(' ').map(f => `js/${f}.js`);
    await Promise.all([['điện thoại', phone], ['máy tính', { viewport: { width: 1360, height: 860 } }]].map(async ([who, opt]) => {
      const asked = []; let late;
      const site = await market(), p = await open(br, 'nhay', { ...opt, serviceWorkers: 'block' }, site, async p => {
        p.on('request', q => asked.push(q.url().slice(state.home.url.length))); p.on('requestfinished', q => { if (q.url().endsWith('js/main.js')) late ??= early.filter(f => !asked.includes(f)); }); // main.js về tới nơi thì mọi tệp nó cần phải được xin cả rồi
        await p.route(u => u.origin === new URL(state.home.url).origin, async r => { await new Promise(ok => { setTimeout(ok, /sample|manifest|js.ui/.test(r.request().url()) ? 250 : 60); }); await r.continue().catch(() => {}); });
        await p.addInitScript(() => { window.jumps = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.jumps.push([+e.value.toFixed(4), e.sources.map(s => s.node?.id || s.node?.className || s.node?.nodeName).join(' ')]); }).observe({ type: 'layout-shift', buffered: true }); });
      });
      const still = async where => { await p.waitForTimeout(400); const all = await p.evaluate(() => window.jumps.splice(0)), sum = all.reduce((s, x) => s + x[0], 0); assert.ok(sum <= 0.01, `${who}, ${where}: trang nhảy ${sum.toFixed(3)}, ở ${JSON.stringify(all)}`); };
      await ready(p); await p.waitForFunction(() => document.getElementById('lv-state').dataset.state === 'live'); assert.deepEqual(late, [], `${who}: mã phải được xin một lượt, không chờ từng bậc import`); await still('mở trang');
      await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20, null, { timeout: 60000 }); await p.waitForSelector('#progress', { state: 'hidden' }); await still('tìm xong');
      const was = await p.textContent('#hits'); await p.evaluate(() => { document.documentElement.style.overflowAnchor = 'none'; document.getElementById('hits').scrollIntoView(); }); // Safari không tự giữ chỗ đang đọc như Chrome
      await p.waitForTimeout(600); await p.evaluate(() => window.jumps.splice(0)); await site.forward(p, 5 * M); await p.waitForFunction(was => document.getElementById('hits').textContent !== was, was, { timeout: 60000 }); await p.waitForSelector('#progress', { state: 'hidden' }); await still('có nến mới, trang tự tìm lại trong lúc đang đọc kết quả');
      await openScan(p, { sample: false }); await still('màn ảnh'); await p.click('#src-live'); await still('quay lại nến trực tiếp');
      assert.equal(asked.filter(u => u.endsWith('manifest.json')).length, 1, 'danh mục kho xin hai lần'); await p.done();
    }));
  },
  async 'mọi cỡ màn: thông báo có bản mới không che nút nào, và cuộn tới cuối thì đoạn cuối cùng vẫn đọc được trọn'(br) {
    const site = await new Host(state.home.dir).open(), p = await open(br, 'cobanmoi', {}, BARE, null, site); await held(p); await ready(p); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20); await p.waitForSelector('#progress', { state: 'hidden' });
    await p.evaluate(async () => { const { offer } = await import('./js/ui/fresh.js'); offer(async () => {}); }); await p.waitForSelector('#fresh .main');
    for (const [width, height] of [[1920, 1000], [1280, 800], [961, 700], [960, 700], [393, 660], [320, 568], [800, 380]]) {
      await p.setViewportSize({ width, height }); await p.evaluate(() => new Promise(ok => { scrollTo(0, 0); requestAnimationFrame(() => requestAnimationFrame(ok)); }));
      const wide = width > 960, hit = await p.evaluate(async wide => { // hai khung có đè lên nhau không
        const box = s => document.querySelector(s).getBoundingClientRect(), f = box('#fresh'), over = r => r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top, bad = wide ? ['#find', '#scope-btn', '#src-photo'].filter(s => over(box(s))) : [];
        const list = document.getElementById('hits'); for (let was = -1; was !== list.scrollHeight;) { was = list.scrollHeight; list.scrollTop = 1e6; scrollTo(0, 1e6); await new Promise(ok => { requestAnimationFrame(() => requestAnimationFrame(ok)); }); } // đoạn nào tới gần màn hình mới được dựng, nên danh sách còn dài thêm một chút lúc đang cuộn
        if (over(box('#hits li:last-child .then'))) bad.push('đoạn cuối cùng'); if (f.left < 0 || f.right > innerWidth) bad.push('tràn ngang'); return bad;
      }, wide);
      assert.deepEqual(hit, [], `màn ${width}×${height}`);
    }
    await p.click('#fresh .quiet'); assert.equal(await p.locator('#fresh > *').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: bản cũ còn dở việc nên trình duyệt chưa cho bản mới lên thay: vẫn đổi được sau vài giây, ở mọi tab'(br) {
    const a = state.home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open(), p = await open(br, 'conban', {}, BARE, null, site), one = await held(p);
    await p.reload(); await ready(p); const q = await p.context().newPage(); await q.goto(site.url); await ready(q);
    site.dir = b; await p.reload(); await p.waitForSelector('#fresh .main');
    site.stuck = true; await p.evaluate(async () => { const c = await caches.open('trang'); for (const r of await c.keys()) if (r.url.includes('sample.webp')) await c.delete(r); fetch('sample.webp').catch(() => {}); }); while (site.stuck === true) await p.waitForTimeout(20); // bản cũ đang chờ một tệp mãi không về
    await p.click('#fresh .main'); await says(p, '#fresh', /Đang đổi sang bản mới/);
    for (const t of [p, q]) await t.waitForFunction(v => document.documentElement.dataset.version !== v, one);
    site.stuck.destroy(); for (const t of [p, q]) { await t.waitForFunction(() => navigator.serviceWorker.controller); await ready(t); } // có service worker cầm lái: mọi tệp lấy từ một bản đã so mã băm
    assert.equal(await version(p), await version(q)); assert.deepEqual(await shelf(p), listed(b)); site.close(); await p.done();
  },
  async 'máy tính: bản mới tải xong từ lần trước thì lần mở sau tự đổi; mới đăng được nửa chừng thì vẫn dùng bản cũ nguyên vẹn'(br) {
    const a = state.home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), half = await publish(), site = await new Host(a).open(), p = await open(br, 'nuachung', {}, BARE, null, site), one = await held(p);
    fs.copyFileSync(`${b}/sw.js`, `${half}/sw.js`); fs.copyFileSync(`${b}/index.html`, `${half}/index.html`); // results.js trên máy chủ vẫn là tệp cũ
    site.dir = half; await p.reload(); await ready(p); assert.equal(await tried(p), 'redundant'); assert.equal(await version(p), one); assert.equal(await p.locator('#fresh .main').count(), 0);
    site.dir = b; assert.equal(await tried(p), 'installed'); await p.reload(); await p.waitForFunction(v => document.documentElement.dataset.version !== v, one); await ready(p);
    assert.deepEqual(await shelf(p), listed(b)); assert.equal(await p.locator('#fresh .main').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: bản mới hỏng ngay lúc mở thì tải lại là lấy thẳng từ máy chủ; kho đổi cách ghi thì tự sang bản đọc được'(br) {
    const a = state.home.dir, dead = await publish(edit('js/main.js', 'window.started?.();', 'throw new Error("hỏng");')), site = await new Host(a).open(), p = await open(br, 'banhong', {}, BARE, null, site); await held(p);
    await p.addInitScript(() => { const { unregister } = ServiceWorkerRegistration.prototype; ServiceWorkerRegistration.prototype.unregister = async function () { await new Promise(ok => { setTimeout(ok, 500); }); return unregister.call(this); }; }); // máy bận thì bỏ một bản cũng mất thời gian
    site.dir = dead; await p.reload(); await p.click('#fresh .main'); await says(p, '#error', /Hãy tải lại trang/); p.errors.length = 0;
    site.dir = a; await p.click('#error button'); await ready(p); const one = await held(p); // nút trong trang phải bỏ xong bản hỏng rồi mới tải lại
    const next = await publish(dir => {
      edit('js/core/catalog.js', 'const FORMAT = 2;', 'const FORMAT = 3;')(dir); const f = `${dir}/data/manifest.json`, man = JSON.parse(fs.readFileSync(f)); fs.rmSync(f); fs.writeFileSync(f, JSON.stringify({ ...man, format: 3, built: man.built + 1 }));
    });
    await p.reload(); await ready(p); assert.equal(await version(p), one);
    site.dir = next; await p.reload(); await p.waitForFunction(v => document.documentElement.dataset.version !== v, one); await ready(p); assert.ok(await p.isHidden('#error')); site.close(); await p.done();
  },
  async 'máy tính: hai tab cùng xem nến trực tiếp chỉ hỏi sàn như một tab'(br) {
    const site = await market(), p = await open(br, 'haitab', {}, site), live = t => says(t, '#lv-state', /^Trực tiếp$/), polls = async page => { const from = site.calls.length; for (let k = 0; k < 20; k++) { await site.forward(page, 1000); await page.waitForTimeout(60); } return site.calls.length - from; };
    await live(p); await p.waitForTimeout(500); const alone = await polls(p), q = await p.context().newPage(); await site.attach(q); await q.goto(p.url()); await live(q); await q.waitForTimeout(500);
    const price = await text(q, '#lv-price'), both = await polls(p); console.log(`   hỏi sàn trong 20 giây: một tab ${alone} lần, hai tab ${both} lần`);
    assert.ok(alone >= 9 && both <= 1.25 * alone, `một tab ${alone} lần, hai tab ${both} lần`); await q.waitForFunction(t => document.getElementById('lv-price').textContent !== t, price); // tab nào cũng thấy giá chạy
    await p.close(); await live(q); assert.ok(await polls(q) >= 0.7 * alone, 'tab kia đóng thì tab này tự hỏi'); await q.context().close();
  },
  async 'máy tính: hai tab cùng tìm thì mỗi tệp nến chỉ tải một lần, tab kia tải hay xoá gì tab này cũng biết'(br) {
    const p = await open(br, 'haitabtim', {}), q = await p.context().newPage(), bins = [], idle = t => t.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    await offline(q); await q.goto(p.url()); await says(q, '#lv-price', /USDT/); await openScan(q); // tab q ở màn ảnh, không có nhịp hỏi sàn nào vẽ lại giúp nó
    for (const [t, scopeBtn] of [[p, '#scope-btn'], [q, '#ai-scope-btn']]) { t.on('request', r => { if (/\.bin\?/.test(r.url())) bins.push(r.url()); }); await openPop(t, scopeBtn, '#scope-pop'); await t.click('#tf-sets button:nth-child(1)'); }
    await Promise.all([p.click('#find'), aiFind(q)]); await Promise.all([p.waitForSelector('#hits li').then(() => idle(p)), q.waitForSelector('#hits li').then(() => aiDone(q))]);
    assert.equal(new Set(bins).size, Object.values(MAN).reduce((s, a) => s + a.tf['1h'].blocks.length, 0), 'nến 1 giờ dùng chung cho mọi khung lớn và phiên 8 giờ'); assert.equal(bins.length, new Set(bins).size, 'không tệp nào bị tải hai lần');
    await openPop(q, '#ai-scope-btn', '#scope-pop'); await q.click('#tf-sets button:nth-child(3)'); await says(q, '#tf-text', /tải/);
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(3)'); await p.click('#find'); await p.waitForFunction(() => document.getElementById('find').hidden); await idle(p);
    await says(q, '#tf-text', /có sẵn/); assert.equal(await text(q, '#find'), 'Tìm'); await p.done();
  },
  async 'máy tính: máy hết chỗ thì nói rõ là lần nào cũng phải tải, tìm vẫn đúng'(br) {
    const full = () => {
      Cache.prototype.put = () => Promise.reject(new DOMException('đầy', 'QuotaExceededError'));
      if (typeof FileSystemDirectoryHandle !== 'undefined' && FileSystemDirectoryHandle.prototype.getFileHandle) {
        const { getFileHandle } = FileSystemDirectoryHandle.prototype;
        FileSystemDirectoryHandle.prototype.getFileHandle = function (name, opts) {
          if (opts?.create) return Promise.reject(new DOMException('đầy', 'QuotaExceededError'));
          return getFileHandle.call(this, name, opts);
        };
      }
    };
    const p = await open(br, 'hetcho', {}, null, async p => { // worker có Cache riêng nên phải chặn cả ở đó
      await p.addInitScript(full); await p.route('**/js/worker.js', async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: `(${full})();\n${await res.text()}` }); });
    });
    await openScan(p); await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li'); assert.equal(await p.locator('#hits li').count(), 20);
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await says(p, '#tf-text', /tải \d+,\d MB mỗi lần vì máy hết chỗ/); await noSideScroll(p); await p.snap('hetcho'); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: chỉ xin trình duyệt giữ nến lâu dài khi chính người dùng bấm tải'(br) {
    const p = await open(br, 'giulau', {}, await market(), p => p.addInitScript(() => { window.asked = 0; const { persist } = StorageManager.prototype; StorageManager.prototype.persist = function () { window.asked++; return persist.call(this); }; })), asked = () => p.evaluate(() => window.asked);
    await says(p, '#lv-state', /Trực tiếp/); assert.equal(await asked(), 0, 'vừa mở trang mà đã xin thì người dùng chưa hiểu để làm gì');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li'); assert.equal(await asked(), 1);
    await p.click('#find'); await p.waitForSelector('#find', { state: 'visible' }); assert.equal(await asked(), 1, 'mỗi lần mở trang chỉ xin một lần'); await p.done();
  },
  async 'điện thoại: đoạn giống khớp cả tín hiệu bối cảnh, ghi rõ khớp mấy và lệch cái nào, không lấy được nến 8 giờ thì nói ra'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], site = await market(), p = await open(br, 'tinhieu', iphone, site), idle = () => p.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    const list = () => p.$$eval('#signs li', all => all.map(li => [li.firstChild.textContent.trim(), li.lastChild.textContent])), hits = () => p.$$eval('#hits li', all => all.map(li => [li.querySelector('.score').textContent, li.querySelector('.where b').textContent, [...li.querySelectorAll('.fit')].at(-1).textContent, li.querySelector('.miss')?.textContent ?? '']));
    await says(p, '#lv-state', /Trực tiếp/); await openPop(p, '#scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await p.fill('#lv-len', '1'); await p.keyboard.press('Enter'); await p.keyboard.press('Escape');
    assert.ok(await p.isHidden('#signs')); await p.tap('#find'); await p.waitForSelector('#hits li'); await idle();
    assert.equal(await text(p, '#signs summary'), '13 tín hiệu của mẫu'); assert.equal(await p.isVisible('#signs li'), false, 'bấm mới mở ra, để danh sách nằm ngay bên dưới'); await fair(p, 'dòng tín hiệu đang gập');
    await p.tap('#signs summary'); await p.waitForSelector('#signs li', { state: 'visible' }); assert.deepEqual(await list(), await told(site, 'BTC', '5m')); await noSideScroll(p); await fair(p, 'dòng tín hiệu đang mở'); await p.snap('mo');
    const all = (await hits()).map(([score, name, fit, miss]) => { const [, ok, of] = fit.match(/^tín hiệu (\d+)\/(\d+)$/), off = miss ? miss.match(/^lệch: (.+)$/)[1].split(', ') : []; return { score: Number.parseFloat(score.replace(',', '.')), name, ok: +ok, of: +of, off }; });
    assert.equal(all.length, 20); for (const { name, ok, of, off } of all) { assert.equal(of, 13); assert.equal(off.length, 13 - ok - (off.includes('nến khung lớn') ? 1 : 0), name); }
    assert.ok(all.every((x, k) => !k || x.score <= all[k - 1].score));
    // Nến mới đóng thì cả tín hiệu lẫn danh sách cùng đổi, chỗ đang mở vẫn mở và không đẩy danh sách đi.
    const top = () => p.$eval('#hits', x => x.offsetTop), was = [await top(), JSON.stringify(await list())]; await site.forward(p, 102000); await p.waitForFunction(t => JSON.stringify([...document.querySelectorAll('#signs li')].map(li => [li.firstChild.textContent.trim(), li.lastChild.textContent])) !== t, was[1]); await idle();
    assert.deepEqual(await list(), await told(site, 'BTC', '5m')); assert.equal(await top(), was[0], 'danh sách không được nhảy');
    // Sàn không cho nến 8 giờ mà kho thì đã cũ: thôi xét hôm trước và phiên trước, và nói ra.
    await p.route(/interval=8h/, r => r.abort()); await site.forward(p, 9 * 60 * M); await says(p, '#signs summary', /^11 tín hiệu của mẫu\. Chưa lấy được nến 8 giờ nên không so hôm trước và phiên trước\.$/); await idle();
    assert.deepEqual((await list()).map(([k]) => k).filter(k => /trước/.test(k)), []); assert.match((await hits())[0][2], /^tín hiệu \d+\/11$/); await noSideScroll(p); await p.snap('thieu');
    await openScan(p); assert.ok(await p.isHidden('#signs')); await aiFind(p); await p.waitForSelector('#hits li'); await aiDone(p); assert.ok(await p.isHidden('#signs')); assert.doesNotMatch(await text(p, '#hits'), /tín hiệu|lệch/, 'ảnh không biết giờ và giá nên không có tín hiệu'); await p.done();
  },
  async 'điện thoại: cả ngày làm đi làm lại mọi việc mà trang không phình ra: phần tử, trình nghe, bộ nhớ đứng yên'(br) {
    if (ENGINE !== 'chromium') return; // chỉ Chromium đếm được
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await market(), p = await open(br, 'phinh', phone, site), cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable');
    const look = async () => { // dọn rác rồi mới đếm; lấy số nhỏ nhất của ba lần, vì vài thứ chỉ sống một nhịp
      const all = []; for (let k = 0; k < 3; k++) { await p.waitForTimeout(120); await cdp.send('HeapProfiler.collectGarbage'); const { metrics } = await cdp.send('Performance.getMetrics'); all.push(['Nodes', 'JSEventListeners', 'JSHeapUsedSize'].map(n => metrics.find(m => m.name === n).value)); }
      return all[0].map((_, i) => Math.min(...all.map(a => a[i])));
    };
    const small = async () => { await openPop(p, '#scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await p.keyboard.press('Escape'); };
    const round = async wipe => {
      await p.tap('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20 && !document.getElementById('find').hidden); for (let k = 0; k < 2; k++) await site.forward(p, 5 * M); // nến đóng thì trang tự tìm lại
      await openScan(p, { sample: false }); await upload(p, '1.png'); await p.tap('#src-live'); await p.waitForSelector('#by-live', { state: 'visible' });
      await openPop(p, '#sec-btn', '#sec-pop'); if (wipe) { await p.click('#sec-wipe'); await p.click('#sec-wipe-yes'); } else await p.click('#sec-lock');
      await p.waitForSelector('#auth-form', { state: 'visible' }); await p.fill('#auth-user', WHO.user); await p.fill('#auth-pass', WHO.pass); await p.press('#auth-pass', 'Enter'); await says(p, '#lv-state', /^Trực tiếp$/); await ready(p); if (wipe) await small();
    };
    await small(); await round(true); await round(false);
    const [a, b, c] = await look(), more = 4; for (let k = 0; k < more; k++) await round(k % 2 === 0); const [x, y, z] = await look(); console.log(`   sau ${more} vòng: phần tử ${a} → ${x}, trình nghe ${b} → ${y}, bộ nhớ ${(c / 1e6).toFixed(2)} → ${(z / 1e6).toFixed(2)} MB`);
    assert.ok(y - b < 3, `mỗi vòng để sót trình nghe: ${b} → ${y}`); assert.ok(x - a < 5 * more, `mỗi vòng để sót phần tử: ${a} → ${x}`); assert.ok(z - c < 0.2e6 * more, `mỗi vòng để sót bộ nhớ: ${c} → ${z} byte`); await p.done(); // mỗi lần gõ mật khẩu, Chrome giữ một phần tử để hoàn tác
  },
  async 'điện thoại: chọn nến trực tiếp, tìm, giao diện tối'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], site = await market(), p = await open(br, 'dttructiep', { ...iphone, colorScheme: 'dark' }, site);
    await pickAsset(p, '#lv-asset-btn', '#lv-asset-pop', '#lv-assets', 'LINK'); await pickTf(p, '#lv-tf-btn', '#lv-tf-pop', '#lv-tf-grid', '15m');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#lv-len', '60'); await p.locator('#lv-len').blur();
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && !document.getElementById('find').disabled);
    await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForSelector('#hits li'); assert.match(await text(p, '#scope-summary'), /^60 nến/);
    const gaps = await p.$$eval('#hits li', all => all.map(li => { const [a, b] = [...li.querySelectorAll('.fit')].map(x => x.getBoundingClientRect()); return Math.abs(a.top - b.top) < 4 ? b.left - a.right : Infinity; })); assert.ok(Math.min(...gaps) >= 6, `"khớp dáng" và "tín hiệu" chỉ cách nhau ${Math.min(...gaps)} điểm`);
    await p.waitForTimeout(700); await p.snap('ketqua'); await noSideScroll(p); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200); await p.snap('chon');
    await pickTf(p, '#lv-tf-btn', '#lv-tf-pop', '#lv-tf-grid', '1w'); await p.reload(); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); assert.ok(await inView(p, '#lv-tf-btn'), 'thấy được khung đã nhớ'); assert.match(await text(p, '#lv-tf-btn'), /1w/);
    await p.done();
  },
  async 'điện thoại: chạm để sửa, giao diện tối, đổi số nến xem tiếp'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'toi', { ...iphone, colorScheme: 'dark' });
    await openScan(p);
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li');
    await openStudio(p);
    await p.locator('#shot').scrollIntoViewIfNeeded();
    const b = await p.locator('#shot').boundingBox(); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForSelector('#editor', { state: 'visible' }); await p.snap('sua'); await noSideScroll(p);
    await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.locator('#ahead').blur(); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? ''));
    await p.locator('#hits').scrollIntoViewIfNeeded(); await p.waitForTimeout(200); await p.snap('ketqua');
    await p.done();
  },
  async 'máy tính: nhập tay không giới hạn mẫu (1→1 và 500→600) và xóa trống xem tiếp'(br) {
    const site = await market(), p = await open(br, 'nhaptay', { viewport: { width: 1360, height: 860 } }, site);
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && /USDT/.test(document.getElementById('lv-price').textContent));
    await openPop(p, '#scope-btn', '#scope-pop');
    await p.click('#tf-sets button:nth-child(1)');
    // Ca biên nhỏ nhất: 1 nến mẫu, 1 nến xem tiếp.
    await p.fill('#lv-len', '1'); await p.locator('#lv-len').blur();
    await p.fill('#ahead', '1'); await p.locator('#ahead').blur();
    assert.match(await text(p, '#scope-summary'), /^1→1 nến/);
    await p.click('#find'); await p.waitForSelector('#hits li');
    assert.equal(await p.locator('#hits li').count(), 20);
    assert.match(await text(p, '#hits li .then'), /sau 1 nến/);
    // Ca biên lớn hơn 320 nến: tự mở rộng lịch sử từ kho (500 mẫu, 600 xem tiếp).
    await openPop(p, '#scope-btn', '#scope-pop');
    await p.fill('#lv-len', '500'); await p.locator('#lv-len').blur();
    await p.fill('#ahead', '600'); await p.locator('#ahead').blur();
    await p.waitForFunction(() => document.getElementById('scope-summary').textContent.startsWith('500→600 nến'));
    await p.click('#find'); await p.waitForSelector('#hits li', { timeout: 30000 });
    assert.equal(await p.locator('#hits li').count(), 20);
    assert.match(await text(p, '#hits li .then'), /sau 600 nến/);
    // Đổi nhanh #ahead rồi xóa trống: hủy lượt cũ sạch sẽ, quay về bằng mẫu (500 nến).
    await openPop(p, '#scope-btn', '#scope-pop');
    await p.fill('#ahead', '12'); await p.fill('#ahead', '250'); await p.fill('#ahead', ''); await p.locator('#ahead').blur();
    await p.waitForFunction(() => /sau 500 nến/.test(document.querySelector('#hits li .then')?.textContent ?? ''));
    assert.match(await text(p, '#scope-summary'), /^500 nến/);
    await noSideScroll(p); await p.done();
  },
  async 'máy tính: bản đóng gói sản xuất dist/ đăng nhập, nến trực tiếp, tìm kiếm và tải lười màn ảnh'(br) {
    const distHost = await new Host(await publishDist()).open();
    try {
      const site = await market(), p = await open(br, 'distprod', { viewport: { width: 1360, height: 860 } }, site, undefined, distHost);
      const meta = await p.evaluate(() => ({
        version: document.documentElement.dataset.version ?? '',
        photo: document.querySelector('script[data-photo]')?.getAttribute('data-photo') ?? '',
      }));
      assert.match(meta.version, /^[0-9a-f]{8}$/, 'dist/index.html phải có số hiệu bản đã đóng dấu');
      assert.match(meta.photo, /^\.\/chunks\/photo-sample-[\w-]+\.js$/, 'dist/index.html phải gắn đúng chunk tải lười data-photo');
      await p.waitForFunction(() => document.getElementById('lv-state')?.textContent === 'Trực tiếp' && /USDT/.test(document.getElementById('lv-price')?.textContent ?? ''));
      await openPop(p, '#scope-btn', '#scope-pop');
      await p.click('#tf-sets button:nth-child(1)');
      await p.click('#find');
      await p.waitForSelector('#hits li');
      assert.equal(await p.locator('#hits li').count(), 20);
      assert.ok(await p.isVisible('#signs'));
      await openScan(p, { sample: false });
      assert.ok(await p.isVisible('.ai-empty'), 'mở AI phải sạch kiểu ChatGPT, không tự nạp ảnh mẫu');
      assert.ok(await p.isHidden('.act-bar'), 'chế độ AI phải ẩn thanh tìm thừa dưới đáy');
      await upload(p, '59.png');
      assert.match(await text(p, '#scan-ai-status'), /\d+ nến/);
      await aiFind(p);
      await p.waitForSelector('#hits li');
      assert.equal(await p.locator('#hits li').count(), 20);
      await noSideScroll(p);
      await p.done();
    } finally {
      distHost.close();
    }
  },
  async 'máy tính: kiểm định cấu trúc giao diện bằng Playwright ARIA Snapshot không phát sinh ảnh'(br) {
    const p = await open(br, 'aria', { viewport: { width: 1360, height: 860 } }, await market());
    await says(p, '#lv-state', /Trực tiếp/);
    const liveAria = await p.locator('#view-match').ariaSnapshot();
    for (const pat of [
      /heading "minhno1"/,
      /region "Mẫu để so"/,
      /status "Trực tiếp"/,
      /button "Quét ảnh chart"/,
      /application "Biểu đồ BTC 5 phút/,
      /button "Bảo mật và tài khoản"/,
      /button "Tìm /,
      /region "Kết quả"/,
      /list "Các đoạn giống nhất"/,
    ]) {
      assert.match(liveAria, pat, `ARIA Snapshot màn trực tiếp thiếu cấu trúc ${pat}:\n${liveAria}`);
    }
    await openScan(p, { sample: false });
    const emptyAiAria = await p.locator('#by-photo').ariaSnapshot();
    for (const pat of [
      /button "Quay lại biểu đồ trực tiếp"/,
      /button "Phạm vi đối chiếu"/,
      /button "Cuộc trò chuyện mới"/,
      /region "Không gian phân tích AI"/,
      /button "Gửi ảnh"/,
      /textbox "Hỏi AI"/,
      /button "Gửi"/,
    ]) {
      assert.match(emptyAiAria, pat, `ARIA Snapshot màn AI ChatGPT thiếu cấu trúc ${pat}:\n${emptyAiAria}`);
    }
    assert.ok(await p.isHidden('#photo-studio'), 'ngăn chỉnh ảnh & khoanh phải ẩn mặc định');
    assert.ok(await p.isHidden('.act-bar'), 'thanh tìm thừa phía dưới phải ẩn khi đang ở khung chat AI');
    await openScan(p);
    await openStudio(p);
    const photoAria = await p.locator('#by-photo').ariaSnapshot();
    for (const pat of [
      /button "Khoanh"/,
      /application "Ảnh chart và các nến đọc được/,
      /region "Không gian phân tích AI"/,
    ]) {
      assert.match(photoAria, pat, `ARIA Snapshot màn chỉnh ảnh thiếu cấu trúc ${pat}:\n${photoAria}`);
    }
    await p.done();
  },
};
for (const [name, opt] of Object.entries({ 'máy tính': { viewport: { width: 1360, height: 860 } }, 'điện thoại': (({ defaultBrowserType, ...x }) => x)(devices['iPhone 13']) })) for (const [look, colorScheme] of [['sáng', 'light'], ['tối', 'dark']])
  tests[`${name}: mọi màn đạt chuẩn tiếp cận, giao diện ${look}`] = async br => {
    const p = await open(br, `axe-${colorScheme}`, { ...opt, colorScheme }, await market());
    await says(p, '#lv-state', /Trực tiếp/);
    await openPop(p, '#lv-tf-btn', '#lv-tf-pop'); await fair(p, 'nến trực tiếp + bảng nổi khung'); await p.keyboard.press('Escape');
    await openPop(p, '#scope-btn', '#scope-pop'); await fair(p, 'bảng nổi cấu hình gộp'); await p.keyboard.press('Escape');
    await openScan(p, { sample: false }); await fair(p, 'AI ChatGPT trống');
    await openScan(p); await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await aiFind(p); await p.waitForSelector('#hits li');
    await openStudio(p); await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await openPop(p, '#ai-scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.keyboard.press('Escape'); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? '')); await fair(p, 'ảnh, sửa nến, kết quả');
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await says(p, '#error', /Không mở được/); await fair(p, 'báo lỗi');
    await p.done();
  };
for (const prefs of [{ tfs: '1h' }, { tfs: { a: 1 }, assets: 'BTC' }, { tfs: ['constructor', 7], assets: ['toString', null] }, { mode: 'live', live: { tf: '7m', asset: 'DOGE' } }, { mode: 'live', live: { len: 'abc' } }, { mode: 'live', live: { len: 9999, feedOf: 1, stores: 2 } }, { mode: ['live'], auto: 'có', live: 5 }])
  tests[`máy tính: cài đặt lưu trong máy bị hỏng vẫn dùng được: ${JSON.stringify(prefs)}`] = async br => {
    const p = await open(br, 'hong', {}, await market(), p => p.addInitScript(x => { for (const [k, v] of Object.entries(x)) localStorage.setItem(`nen.${k}`, JSON.stringify(v)); }, prefs));
    await says(p, '#lv-price', /USDT/); await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find');
    await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error')); await p.done();
  };

module.exports = tests;

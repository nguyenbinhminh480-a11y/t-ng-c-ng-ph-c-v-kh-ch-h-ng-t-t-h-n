// Thử toàn bộ thao tác trong trình duyệt thật, khổ máy tính và điện thoại.   node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên] [chromium | firefox | webkit]
const { devices, ...engines } = require('playwright'), assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { WEB, Host, publish, close } = require('./site.cjs');
const FX = path.resolve(__dirname, 'fixtures'), OUT = process.argv[2], ENGINE = process.argv[4] || 'chromium';
let home; // máy chủ chung của các kịch bản: trang đã đóng dấu như lúc đăng thật
const MAN = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json'))).assets, API = 'https://data-api.binance.vision/**', M = 60000;
// Không bài nào gọi Binance thật: hoặc chặn hẳn, hoặc trả lời bằng sàn giả. Lời gọi nào lọt qua cũng chỉ tới một cổng không ai nghe.
const NOWHERE = { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' };
const offline = p => p.route(API, r => r.abort());
// n nến của kho, từ nến chứa thời điểm iso. -> { at, px }
async function cut(asset, tf, iso, n) {
  const { decode } = await import('../web/js/core/codec.js'), m = MAN[asset].tf[tf], at = Math.floor((Date.parse(iso) - m.start) / m.step), b = m.blocks[Math.floor(at / 262144)], o = at % 262144;
  const { px } = decode(fs.readFileSync(path.join(WEB, 'data', b.file)), b.hash);
  return { at, px: [...px.subarray(4 * o, 4 * (o + n))].map(v => v / 10 ** MAN[asset].digits) };
}
// Sàn giả: giờ sàn dừng ở 100 giây trước khi nến 5 phút (và 15 phút) đóng, còn đồng hồ máy người xem chạy nhanh 7 phút.
async function market() {
  const { FakeBinance } = await import('./fake-binance.js'), t0 = Date.now(), end = Math.ceil(Math.max(...Object.values(MAN).map(a => a.tf['1m'].end)) / (15 * M)) * 15 * M + 15 * M - 100000;
  const x = new FakeBinance({ assets: MAN }, () => end + x.skip + Date.now() - t0);
  Object.assign(x, { skip: 0, down: false, clock: end + 7 * M });
  x.attach = async p => { await p.clock.install({ time: x.clock }); await x.serve(p); };
  x.serve = async p => {
    await p.route(API, r => { if (x.down) return r.abort(); const { status, body } = x.reply(new URL(r.request().url())); return r.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } }); });
  };
  x.forward = async (p, ms) => { x.skip += ms; await p.clock.fastForward(ms); }; // cả sàn lẫn máy người xem cùng nhảy tới
  return x;
}

// first(p): việc cần làm trước khi trang mở, ví dụ chặn một tệp. host: máy chủ riêng, khi kịch bản cần đổi bản hay cắt mạng.
async function open(br, name, opt, site, first, host = home, at = '') {
  if (ENGINE === 'firefox') { opt = { ...opt }; delete opt.isMobile; } // Firefox của Playwright không có kiểu điện thoại, chỉ có khổ màn hình và ngón tay
  const ctx = await br.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', proxy: NOWHERE, ...opt }), p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  p.on('console', m => { if (/Content.Security.Policy|Trusted ?(?:Type|Script|HTML)/i.test(m.text())) p.errors.push(m.text()); }); // trang bị chính luật của nó chặn
  // Lời hứa về riêng tư: trang, kể cả worker, chỉ đọc tệp của chính nó và hỏi giá ở Binance, không gửi gì đi.
  ctx.on('request', q => { const u = new URL(q.url()); if (q.method() !== 'GET' || !(u.origin === new URL(host.url).origin || u.hostname === 'data-api.binance.vision' || /^(data|blob):$/.test(u.protocol))) p.errors.push(`gọi ra ngoài: ${q.method()} ${u.href.slice(0, 120)}`); });
  p.bins = []; p.on('request', q => { const [, f] = q.url().match(/data\/(.*\.bin)\?/) ?? []; if (f) p.bins.push(f); }); // những tệp nến đã hỏi tới
  await (site ? site.attach(p) : offline(p));
  await first?.(p);
  await p.goto(host.url + at);
  if (!first) await p.waitForFunction(() => document.getElementById('scope-summary')?.textContent.trim().length > 0);
  p.snap = s => OUT && p.screenshot({ path: `${OUT}/${name}-${s}.png` });
  p.done = async () => { assert.deepEqual(p.errors, []); await ctx.close(); };
  p.name = name;
  return p;
}
const upload = async (p, f) => { await p.setInputFiles('#file', path.join(FX, f)); await p.waitForSelector('#by-photo', { state: 'visible' }); await p.waitForFunction(() => document.getElementById('shot-wait').hidden); };
const openScan = async p => {
  if (await p.locator('#by-photo').isHidden()) await p.click('#src-photo');
  await p.waitForSelector('#by-photo', { state: 'visible' });
  await p.waitForFunction(() => document.getElementById('shot-wait').hidden && /nến/.test(document.getElementById('read-count').textContent));
};
const ready = p => p.waitForSelector('#find:enabled', { state: 'attached' }); // trang đã mở xong và tìm được
const noSideScroll = async p => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'trang bị tràn ngang');
// Ảnh PNG một màu w×h: tệp bé tí mà mở ra thì khổng lồ.
const plain = (w, h) => {
  const u32 = (...a) => { const b = Buffer.alloc(4 * a.length); a.forEach((v, i) => b.writeUInt32BE(v, 4 * i)); return b; }, chunk = (kind, data) => { const b = Buffer.concat([Buffer.from(kind), data]); return Buffer.concat([u32(data.length), b, u32(zlib.crc32(b))]); };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.concat([u32(w, h), Buffer.from([1, 0, 0, 0, 0])])), chunk('IDAT', zlib.deflateSync(Buffer.alloc((Math.ceil(w / 8) + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
};
// Mọi cách mà mã lạ có thể dùng để gửi một thứ tới địa chỉ khác, trong trang và trong worker.
const LEAKS = {
  page: {
    fetch: u => fetch(u), beacon: u => navigator.sendBeacon(u, 'x'), socket: u => new WebSocket(u.replace('http', 'ws')), stream: u => new EventSource(u), xhr: u => { const x = new XMLHttpRequest(); x.open('POST', u); x.send('x'); },
    img: u => { new Image().src = u; }, css: u => { document.body.style.backgroundImage = `url(${u})`; }, module: u => import(u), script: u => { document.body.append(Object.assign(document.createElement('script'), { src: u })); },
    frame: u => { document.body.append(Object.assign(document.createElement('iframe'), { src: u })); }, style: u => { document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: u })); },
    form: u => { const f = Object.assign(document.createElement('form'), { action: u, method: 'post', target: 'ra' }); document.body.append(f); f.submit(); },
    worker: u => { new Worker(URL.createObjectURL(new Blob([`fetch('${u}')`], { type: 'text/javascript' }))); },
  },
  worker: { fetch: u => fetch(u), socket: u => new WebSocket(u.replace('http', 'ws')), stream: u => new EventSource(u), xhr: u => { const x = new XMLHttpRequest(); x.open('POST', u); x.send('x'); } },
};
// Chạy như mã của chính trang chứ không phải lệnh từ bộ thử: lệnh từ bộ thử được miễn vài điều cấm.
const act = (where, f, arg) => where.evaluate(`new Promise(ok => setTimeout(() => { let r; try { r = (${f})(${JSON.stringify(arg)}); } catch (e) { ok('chặn: ' + e.name); return; } Promise.resolve(r).then(() => ok('được'), e => ok('chặn: ' + e.name)); setTimeout(ok, 1500, 'được'); }))`);
// Mọi thứ đang hiện trên màn hình đạt WCAG 2.2 mức AA theo axe-core.
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const fair = async (p, where) => {
  await p.evaluate(AXE);
  const bad = await p.evaluate(async () => (await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target}`)));
  assert.deepEqual(bad, [], where);
};
const inView = (p, sel) => p.$eval(sel, b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1; });
const openPop = async (p, btn, panel) => { if (!await p.locator(panel).isVisible()) await p.click(btn); await p.waitForSelector(`${panel}.is-open`, { state: 'visible' }); };
const pickAsset = async (p, btn, pop, list, asset) => { await openPop(p, btn, pop); await p.click(`${list} [data-asset="${asset}"]`); };
const pickTf = async (p, btn, pop, grid, tf) => { await openPop(p, btn, pop); await p.click(`${grid} [data-tf="${tf}"]`); };
const text = (p, s) => p.textContent(s), says = (p, sel, re) => p.waitForFunction(([s, r]) => { const b = document.querySelector(s); return b.checkVisibility() && new RegExp(r).test(b.textContent); }, [sel, re.source]);

// Trang đã giữ trọn bản đang chạy trên máy. -> số hiệu bản
const version = p => p.evaluate(() => document.documentElement.dataset.version), held = async p => { await p.evaluate(async () => { await navigator.serviceWorker.ready; }); return version(p); };
// Lần thử nhận bản mới gần nhất ra sao: 'installed' là đã có đủ mọi tệp, 'redundant' là bỏ.
const tried = p => p.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration(), w = reg.waiting ?? reg.installing ?? await new Promise(ok => { reg.onupdatefound = () => ok(reg.installing); reg.update(); });
  while (w.state === 'installing') await new Promise(ok => { w.addEventListener('statechange', ok, { once: true }); });
  return w.state;
});
// Những tệp của trang đang giữ trên máy, theo đúng nội dung thật -> { tệp: mã băm }
const shelf = p => p.evaluate(async () => {
  const out = {}, c = await caches.open('trang');
  for (const r of await c.keys()) { const sum = await crypto.subtle.digest('SHA-256', await (await c.match(r)).arrayBuffer()), f = new URL(r.url).pathname.replace('/soi-nen/', ''); if (out[f]) throw new Error(`giữ hai bản của ${f}`); out[f] = Array.from(new Uint8Array(sum, 0, 8), b => b.toString(16).padStart(2, '0')).join(''); }
  return out;
});
const listed = dir => JSON.parse(fs.readFileSync(`${dir}/sw.js`, 'utf8').match(/const FILES = (\{.*?\}), CSP/)[1]), edit = (f, from, to) => dir => { const text = fs.readFileSync(`${dir}/${f}`, 'utf8'); assert.ok(text.includes(from), f); fs.writeFileSync(`${dir}/${f}`, text.replace(from, to)); };
const BARE = { attach() {} }; // không chặn gì bằng route(): chặn kiểu đó làm trình duyệt thôi nhớ tạm, mà đây chính là thứ cần thử

const only = process.argv[3];
const tests = {
  async 'máy tính: tìm trong cả 15 khung ra đúng đoạn'(br) {
    const p = await open(br, 'pc', { viewport: { width: 1360, height: 860 } });
    await p.waitForFunction(() => /chưa lấy được nến mới hơn/.test(document.getElementById('status').textContent));
    for (const f of ['59', '44']) {
      const fx = JSON.parse(fs.readFileSync(path.join(FX, `${f}.json`)));
      await upload(p, `${f}.png`);
      await openPop(p, '#scope-btn', '#scope-pop');
      await p.click('#tf-sets button:nth-child(4)');
      const t = Date.now(), had = p.bins.length;
      await p.click('#find'); await p.waitForSelector('#progress', { state: 'visible' }); await p.waitForSelector('#find', { state: 'visible', timeout: 90000 });
      const asked = p.bins.slice(had); assert.ok(asked.every(f => f.includes('/1m-')) && new Set(asked).size === asked.length, `khung lớn phải gộp từ nến 1 phút, mỗi tệp chỉ tải một lần: ${asked}`);
      const m = MAN.BTC.tf, tf = fx.block.split('-')[0], at = m[tf].start + (fx.index + (+fx.block.split('-')[1]) * 262144) * m[tf].step;
      const got = await p.evaluate(() => [...document.querySelectorAll('#hits li')].slice(0, 1).map(li => li.querySelector('.where').innerText + '|' + li.querySelector('.score').innerText)[0]);
      const want = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
      console.log(`   ảnh ${f}: ${Date.now() - t} ms, hạng 1 = ${got.replace(/\n/g, ' ')} | thật: ${tf} ${want}`);
      assert.ok(got.includes(want));
    }
    assert.equal(await p.locator('#hits li').count(), 20);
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
    // Nến đoán thì nói bằng chữ và có nút tìm tới, không chỉ khác màu viền. Thêm hai nến, vì ảnh này nến nào cũng đọc rõ.
    assert.ok(await p.isHidden('#unsure')); const name = () => text(p, '#ed-name'), at = +(await name()).match(/\d+/)[0]; await p.click('#ed-add'); await p.click('#ed-next'); await p.click('#ed-add'); assert.match(await text(p, '#read-note'), /^2 nến cam là đoán/); await p.click('#ed-next'); assert.equal(await name(), `Nến ${at + 4}/${n + 2}`);
    for (const k of [at + 1, at + 3, at + 1]) { await p.click('#unsure'); assert.equal(await name(), `Nến ${k}/${n + 2} · đoán`); } await p.snap('doan'); await p.click('#ed-undo'); await p.click('#ed-undo'); assert.ok(await p.isHidden('#unsure')); assert.equal(await name(), `Nến ${at}/${n}`);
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
    await openPop(p, '#scope-btn', '#scope-pop'); const pressed = () => p.$$eval('#lasts [aria-pressed=true]', l => l.map(b => b.textContent).join());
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
    await openScan(p);
    // Luôn thấy mình đang đứng ở đâu, và bấm xong vẫn đứng ở đó.
    await p.focus('#file'); await key('Tab'); await key('Shift+Tab'); assert.equal(await p.$eval('label[for=file]', b => getComputedStyle(b).outlineStyle), 'solid', 'viền phải ở nút Chọn ảnh');
    await openPop(p, '#scope-btn', '#scope-pop');
    for (const b of ['#lasts [data-last="10"]', '#as-chips [data-asset="SOL"]', '#tf-chips [data-tf="1m"]', '#tf-sets [data-set="0"]']) { await p.focus(b); await key('Space'); assert.ok(await here(b), `bấm xong mất chỗ đứng ở ${b}`); }
    await key('Escape'); assert.ok(await here('#scope-btn'), 'Esc đóng bảng nổi phải trả tiêu điểm về nút mở');
    await p.evaluate(() => { window.trail = []; addEventListener('focusin', e => trail.push(e.target.id)); });
    await p.focus('#find'); await key('Enter'); await p.waitForSelector('#find', { state: 'hidden' }); await p.waitForSelector('#find', { state: 'visible' }); assert.deepEqual(await p.evaluate(() => trail), ['find', 'stop', 'find']);
    await upload(p, '13.png'); const n = await count(), fx = JSON.parse(fs.readFileSync(path.join(FX, '13.json')));
    await p.focus('#shot'); await key('ArrowRight'); assert.equal(await text(p, '#ed-name'), `Nến 1/${n}`);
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
    await upload(p, '13.png'); const n = await count(); await p.tap('#crop'); await p.locator('#shot').scrollIntoViewIfNeeded(); const b = await p.locator('#shot').boundingBox();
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
    const list = () => p.$$eval('#hits .where', a => a.map(e => e.innerText).join('|')), find = async set => { await openPop(p, '#scope-btn', '#scope-pop'); await p.click(`#tf-sets [data-set="${set}"]`); await p.click('#find'); }, done = () => p.waitForSelector('#find', { state: 'visible', timeout: 60000 });
    await p.waitForFunction(() => document.getElementById('scope-summary')?.textContent.trim().length > 0);
    await openScan(p); await p.waitForTimeout(100); assert.equal(p.workers().length, 0); // đọc nến trong ảnh mẫu và tìm đều chạy ngay trên trang
    await find(3); await says(p, '#bar-text', /Đã so [1-9]/); const t = Date.now(); await p.click('#stop'); await done(); assert.ok(Date.now() - t < 2000, `bấm Dừng mà ${Date.now() - t} ms sau mới dừng`);
    await find(0); await done(); const slow = await list(); assert.equal(slow.split('|').length, 20);
    await p.unroute('**/js/worker.js'); await find(0); await done(); assert.equal(await list(), slow); assert.ok(p.workers().length, 'mạng ổn lại thì phải dùng worker');
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: tệp sai, ảnh trống, dán ảnh'(br) {
    const p = await open(br, 'loi', { viewport: { width: 1000, height: 800 } });
    await openScan(p);
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('không phải ảnh') });
    await p.waitForSelector('#error', { state: 'visible' }); assert.match(await text(p, '#error'), /Không mở được tệp/);
    // Tệp 25 KB mà mở hẳn ra thì tốn 800 MB: phải từ chối trước khi mở, và ảnh đang có vẫn còn nguyên.
    await p.setInputFiles('#file', { name: 'to.png', mimeType: 'image/png', buffer: plain(16320, 12240) }); await says(p, '#error', /quá lớn, 16\.320×12\.240 điểm/); assert.match(await text(p, '#read-count'), /^64 nến$/); assert.ok(await p.isEnabled('#find'));
    const blank = Buffer.from(await p.evaluate(async () => { const c = new OffscreenCanvas(400, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
    await p.setInputFiles('#file', { name: 'b.png', mimeType: 'image/png', buffer: blank });
    await p.waitForFunction(() => /Không thấy hai màu/.test(document.getElementById('error').textContent)); assert.ok(await p.isDisabled('#find') || await p.isHidden('#find'));
    await p.evaluate(async () => { const b = await (await fetch('sample.webp')).blob(), d = new DataTransfer(); d.items.add(new File([b], 'x.webp', { type: 'image/webp' })); dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); });
    await p.waitForFunction(() => /64 nến/.test(document.getElementById('read-count').textContent)); assert.ok(await p.isHidden('#error'));
    await openPop(p, '#scope-btn', '#scope-pop');
    for (const k of await p.$$eval('#as-chips [aria-pressed=true]', l => l.map(b => b.dataset.asset))) await p.click(`#as-chips [data-asset="${k}"]`);
    assert.match(await text(p, '#tf-text'), /chưa chọn/); await p.click('#find'); assert.match(await text(p, '#error'), /ít nhất một đồng/);
    await p.done();
  },
  async 'máy tính: đổi ảnh thì kết quả của ảnh cũ biến mất, kể cả khi đang tìm'(br) {
    const p = await open(br, 'doianh', { viewport: { width: 1360, height: 860 } });
    await upload(p, '44.png');
    assert.equal(await p.locator('#hits li').count(), 0);
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(4)'); await p.click('#find');
    await upload(p, '59.png');
    await p.waitForSelector('#find', { state: 'visible' }); await p.waitForTimeout(1500);
    assert.equal(await p.locator('#hits li').count(), 0); assert.ok(await p.isHidden('#error')); assert.ok(await p.isEnabled('#find'));
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li');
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
    await p.click('#src-photo'); await says(p, '#read-count', /^\d+ nến$/); const n = parseInt(await text(p, '#read-count'), 10);
    assert.ok(await p.isVisible('#tune-btn')); assert.match(await text(p, '#scope-summary'), new RegExp(`^${n} nến`)); assert.ok(await p.isEnabled('#find')); await p.done();
  },
  async 'máy tính: đổi số nến xem tiếp đúng lúc kết quả mới đang tải thì vẫn ra kết quả mới'(br) {
    // Trang đọc lại nến của 20 đoạn từ bộ nhớ trên máy: cho việc đó chậm lại để kịp đổi số giữa chừng. Worker có bộ nhớ riêng nên không bị chậm.
    const p = await open(br, 'doixem', { viewport: { width: 1360, height: 860 } }, null, p => p.addInitScript(() => { const { match } = Cache.prototype; Cache.prototype.match = async function (...x) { await new Promise(ok => setTimeout(ok, window.lag ?? 0)); return match.apply(this, x); }; }));
    await openScan(p); await openPop(p, '#scope-btn', '#scope-pop'); const where = () => p.$$eval('#hits .where b', l => l.map(b => b.textContent));
    const only = async tf => { await p.click('#tf-sets button:nth-child(1)'); for (const t of await p.$$eval('#tf-chips [aria-pressed=true]', l => l.map(b => b.dataset.tf))) if (t !== tf) await p.click(`#tf-chips [data-tf="${t}"]`); await p.click('#find'); };
    await only('1d'); await p.waitForSelector('#hits li'); assert.ok((await where()).every(t => /1 ngày/.test(t)));
    await p.evaluate(() => { window.lag = 1500; }); await openPop(p, '#scope-btn', '#scope-pop'); await only('12h');
    await p.waitForFunction(() => { const [, a, b] = document.getElementById('bar-text').textContent.match(/^Đã so (\S+)\/(\S+) nến$/) ?? []; return a && a === b; }); // quét xong, đang tải nến của các đoạn
    await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? ''));
    assert.ok((await where()).every(t => /12 giờ/.test(t)), 'không được quay về kết quả của lượt tìm trước'); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: chưa mở được kho nến thì không cho bấm Tìm, và nói đúng lý do'(br) {
    let gate; const wait = new Promise(ok => { gate = ok; }), p = await open(br, 'chuamo', {}, null, p => p.route('**/manifest.json*', async r => { await wait; await r.abort(); }));
    assert.ok(await p.isDisabled('#find'), 'danh mục còn đang tải'); gate(); await says(p, '#error', /mạng yếu/); assert.ok(await p.isDisabled('#find')); assert.match(await text(p, '#status'), /Không mở được/);
    await upload(p, '59.png'); await says(p, '#read-count', /^\d+ nến$/); assert.ok(await p.isDisabled('#find'), 'đọc được ảnh nhưng chưa có gì để so'); await p.done();
  },
  async 'máy tính: bấm Dừng khi Binance không trả lời thì dừng ngay'(br) {
    const p = await open(br, 'dung', { viewport: { width: 1360, height: 860 } });
    await openScan(p);
    await p.unroute(API); await p.route(API, () => {}); // treo
    await p.click('#find'); await p.waitForSelector('#stop', { state: 'visible' });
    await p.click('#stop'); await p.waitForSelector('#find', { state: 'visible', timeout: 1500 });
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: thiếu một tệp mã hay không tải được nến thì nói rõ ở màn đang xem'(br) {
    const lost = await open(br, 'thieuma', {}, null, p => p.route('**/js/ui/popover.js', r => r.abort()));
    await says(lost, '#error', /tải lại trang/); await lost.context().close();
    const p = await open(br, 'thieunen', { viewport: { width: 1200, height: 800 } });
    await p.route('**/*.bin?*', r => r.abort());
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find');
    await says(p, '#error', /mạng yếu/);
    await p.unroute('**/*.bin?*'); await p.click('#find'); await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error'), 'tìm được rồi thì lỗi cũ phải biến mất');
    await p.done();
  },
  async 'máy tính: kho có bản mới trong lúc trang đang mở thì tự đọc lại, không ghi lệch ngày'(br) {
    // Danh mục của bản trước: mỗi dãy ngắn hơn 100 nến (dãy quá ngắn thì bớt ít hơn), tệp cuối có mã băm khác.
    const old = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json')));
    old.built = 1; for (const a of Object.values(old.assets)) for (const t of Object.values(a.tf)) { t.count -= Math.min(100, t.count - 1 - t.binanceFrom); t.blocks.at(-1).hash = '0'.repeat(16); }
    let times = 0;
    const p = await open(br, 'banmoi', { viewport: { width: 1200, height: 800 } }, null, p => p.route('**/manifest.json', r => times++ ? r.continue() : r.fulfill({ json: old })));
    await openScan(p); await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find');
    await p.waitForSelector('#hits li'); assert.equal(times, 2); assert.ok(await p.isHidden('#error'));
    assert.match(await text(p, '#hits li .where'), /BTC 4 giờ27\/10\/2024/); // đoạn trong ảnh mẫu
    await p.done();
    const stuck = await open(br, 'dangcapnhat', {}, null, p => p.route('**/manifest.json', r => r.fulfill({ json: old })));
    await openScan(stuck); await openPop(stuck, '#scope-btn', '#scope-pop'); await stuck.click('#tf-sets button:nth-child(1)'); await stuck.click('#find');
    await says(stuck, '#error', /đang được cập nhật/); await stuck.done();
  },
  async 'máy tính: mẫu nến trực tiếp tìm ra đoạn cũ giống hệt, nến đóng thì tự tìm lại'(br) {
    // 41 nến ETH 5 phút gần nhất (kể cả nến đang chạy) có hình y hệt BTC 4 giờ từ 14/04/2021.
    const site = await market(), old = await cut('BTC', '4h', '2021-04-14', 41), last = site.slot('ETH', '5m', site.now());
    site.paint['ETH/5m'] = { from: last - 40, px: old.px.map(v => v / 40) };
    const p = await open(br, 'tructiep', { viewport: { width: 1360, height: 860 } }, site), at = k => new Date(MAN.BTC.tf['4h'].start + (old.at + k) * 240 * M + 7 * 60 * M).toISOString();
    const top = k => new RegExp(`BTC 4 giờ${at(k).slice(8, 10)}/${at(k).slice(5, 7)}/2021 ${at(k).slice(11, 16)}`), hit = () => p.textContent('#hits li:first-child .where');
    await pickAsset(p, '#lv-asset-btn', '#lv-asset-pop', '#lv-assets', 'ETH');
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && /USDT/.test(document.getElementById('lv-price').textContent));
    assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#lv-left'), /^01:\d\d$/);
    await openPop(p, '#scope-btn', '#scope-pop'); assert.equal(await p.inputValue('#lv-len'), '40');
    await p.click('#tf-sets button:nth-child(1)'); assert.match(await text(p, '#find'), /^Tìm \d+,\d MB$/); await p.click('#find'); await p.waitForSelector('#hits li');
    await p.waitForSelector('#find', { state: 'visible' }); assert.equal(await text(p, '#find'), 'Tìm'); // đã có sẵn trên máy
    assert.match(await hit(), top(0)); assert.match(await text(p, '#hits li:first-child .score'), /^(99,9|100,0)%$/);
    const firstHit = await hit(), bins = p.bins.length; await p.snap('truoc');
    await site.forward(p, 102000);
    await p.waitForFunction(t => document.querySelector('#hits li:first-child .where')?.textContent !== t, firstHit);
    assert.match(await hit(), top(1)); assert.match(await text(p, '#hits li:first-child .score'), /^(99,9|100,0)%$/);
    assert.equal(p.bins.length, bins, 'tự tìm lại không được tải lại dữ liệu nến');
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
    const doors = [() => { document.createElement('div').innerHTML = '<b>x</b>'; }, () => { document.body.insertAdjacentHTML('beforeend', '<b>x</b>'); }, () => Reflect.get(window, 'eval')('1'), () => new Function('return 1')(), () => new Worker('js/guard.js'), () => navigator.serviceWorker.register('js/guard.js'), () => { document.createElement('script').src = 'js/guard.js'; }, () => trustedTypes.createPolicy('soi-nen', {}), () => trustedTypes.createPolicy('khác', {})];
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
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await new Host(home.dir).open(), p = await open(br, 'caidat', phone, BARE, null, site), hits = () => p.$$eval('#hits .where', l => l.map(e => e.innerText));
    await ready(p); await p.tap('#find'); await p.waitForSelector('#hits li'); const before = await hits(); assert.equal(before.length, 20); await held(p);
    const cdp = await p.context().newCDPSession(p), { installabilityErrors: bad } = await cdp.send('Page.getInstallabilityErrors'), { errors } = await cdp.send('Page.getAppManifest');
    assert.deepEqual([...bad.map(b => b.errorId).filter(id => id !== 'in-incognito'), ...errors.map(e => e.message)], []);
    site.close(); await p.reload(); await p.waitForSelector('#hits li'); assert.deepEqual(await hits(), before, 'mất mạng vẫn tự ra đúng những đoạn đó');
    await p.waitForFunction(() => /chưa lấy được nến mới hơn/.test(document.getElementById('status').textContent)); assert.ok(await p.isHidden('#error')); await p.snap('matmang');
    await openScan(p); assert.match(await text(p, '#read-count'), /^64 nến/); await ready(p); await p.tap('#find'); await p.waitForSelector('#hits li'); assert.equal(await p.locator('#hits li').count(), 20); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: có bản mới thì báo, bấm là mọi tab cùng đổi trọn gói, không còn tệp cũ'(br) {
    const a = await publish(edit('sw.js', 'self.onfetch = e => {', "self.onfetch = e => { new BroadcastChannel('dem').postMessage(e.request.url);")), b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open();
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
  async 'máy tính: bản cũ còn dở việc nên trình duyệt chưa cho bản mới lên thay: vẫn đổi được sau vài giây, ở mọi tab'(br) {
    const a = home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open(), p = await open(br, 'conban', {}, BARE, null, site), one = await held(p);
    await p.reload(); await ready(p); const q = await p.context().newPage(); await q.goto(site.url); await ready(q);
    site.dir = b; await p.reload(); await p.waitForSelector('#fresh .main');
    site.stuck = true; await p.evaluate(async () => { const c = await caches.open('trang'); for (const r of await c.keys()) if (r.url.includes('sample.webp')) await c.delete(r); fetch('sample.webp').catch(() => {}); }); while (site.stuck === true) await p.waitForTimeout(20); // bản cũ đang chờ một tệp mãi không về
    await p.click('#fresh .main'); await says(p, '#fresh', /Đang đổi sang bản mới/);
    for (const t of [p, q]) await t.waitForFunction(v => document.documentElement.dataset.version !== v, one);
    site.stuck.destroy(); for (const t of [p, q]) { await t.waitForFunction(() => navigator.serviceWorker.controller); await ready(t); } // có service worker cầm lái: mọi tệp lấy từ một bản đã so mã băm
    assert.equal(await version(p), await version(q)); assert.deepEqual(await shelf(p), listed(b)); site.close(); await p.done();
  },
  async 'máy tính: bản mới tải xong từ lần trước thì lần mở sau tự đổi; mới đăng được nửa chừng thì vẫn dùng bản cũ nguyên vẹn'(br) {
    const a = home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), half = await publish(), site = await new Host(a).open(), p = await open(br, 'nuachung', {}, BARE, null, site), one = await held(p);
    fs.copyFileSync(`${b}/sw.js`, `${half}/sw.js`); fs.copyFileSync(`${b}/index.html`, `${half}/index.html`); // results.js trên máy chủ vẫn là tệp cũ
    site.dir = half; await p.reload(); await ready(p); assert.equal(await tried(p), 'redundant'); assert.equal(await version(p), one); assert.equal(await p.locator('#fresh .main').count(), 0);
    site.dir = b; assert.equal(await tried(p), 'installed'); await p.reload(); await p.waitForFunction(v => document.documentElement.dataset.version !== v, one); await ready(p);
    assert.deepEqual(await shelf(p), listed(b)); assert.equal(await p.locator('#fresh .main').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: bản mới hỏng ngay lúc mở thì tải lại là lấy thẳng từ máy chủ; kho đổi cách ghi thì tự sang bản đọc được'(br) {
    const a = home.dir, dead = await publish(edit('js/main.js', 'window.started();', 'throw new Error("hỏng");')), site = await new Host(a).open(), p = await open(br, 'banhong', {}, BARE, null, site); await held(p);
    await p.addInitScript(() => { const { unregister } = ServiceWorkerRegistration.prototype; ServiceWorkerRegistration.prototype.unregister = async function () { await new Promise(ok => { setTimeout(ok, 500); }); return unregister.call(this); }; }); // máy bận thì bỏ một bản cũng mất thời gian
    site.dir = dead; await p.reload(); await p.click('#fresh .main'); await says(p, '#error', /Hãy tải lại trang/); p.errors.length = 0;
    site.dir = a; await p.click('#error button'); await ready(p); const one = await held(p); // nút trong trang phải bỏ xong bản hỏng rồi mới tải lại
    const next = await publish(dir => {
      edit('js/core/catalog.js', 'const FORMAT = 1;', 'const FORMAT = 2;')(dir); const f = `${dir}/data/manifest.json`, man = JSON.parse(fs.readFileSync(f)); fs.rmSync(f); fs.writeFileSync(f, JSON.stringify({ ...man, format: 2, built: man.built + 1 }));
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
    const p = await open(br, 'haitabtim', {}), q = await p.context().newPage(), bins = [], tabs = [p, q], idle = t => t.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    await offline(q); await q.goto(p.url()); await says(q, '#lv-price', /USDT/); await openScan(q); // tab q ở màn ảnh, không có nhịp hỏi sàn nào vẽ lại giúp nó
    for (const t of tabs) { t.on('request', r => { if (/\.bin\?/.test(r.url())) bins.push(r.url()); }); await openPop(t, '#scope-btn', '#scope-pop'); await t.click('#tf-sets button:nth-child(2)'); }
    await Promise.all(tabs.map(t => t.click('#find'))); await Promise.all(tabs.map(async t => { await t.waitForSelector('#hits li'); await idle(t); }));
    assert.equal(new Set(bins).size, Object.values(MAN).reduce((s, a) => s + a.tf['15m'].blocks.length, 0)); assert.equal(bins.length, new Set(bins).size, 'không tệp nào bị tải hai lần');
    await openPop(q, '#scope-btn', '#scope-pop'); await q.click('#tf-sets button:nth-child(3)'); await says(q, '#find', /MB/);
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(3)'); await p.click('#find'); await p.waitForFunction(() => document.getElementById('find').hidden); await idle(p);
    await says(q, '#tf-text', /có sẵn/); assert.equal(await text(q, '#find'), 'Tìm'); await p.done();
  },
  async 'máy tính: máy hết chỗ thì nói rõ là lần nào cũng phải tải, tìm vẫn đúng'(br) {
    const full = () => { Cache.prototype.put = () => Promise.reject(new DOMException('đầy', 'QuotaExceededError')); };
    const p = await open(br, 'hetcho', {}, null, async p => { // worker có Cache riêng nên phải chặn cả ở đó
      await p.addInitScript(full); await p.route('**/js/worker.js', async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: `(${full})();\n${await res.text()}` }); });
    });
    await openScan(p); await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li'); assert.equal(await p.locator('#hits li').count(), 20);
    await openPop(p, '#scope-btn', '#scope-pop'); await says(p, '#tf-text', /tải \d+,\d MB mỗi lần vì máy hết chỗ/); await noSideScroll(p); await p.snap('hetcho'); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: chỉ xin trình duyệt giữ nến lâu dài khi chính người dùng bấm tải'(br) {
    const p = await open(br, 'giulau', {}, await market(), p => p.addInitScript(() => { window.asked = 0; const { persist } = StorageManager.prototype; StorageManager.prototype.persist = function () { window.asked++; return persist.call(this); }; })), asked = () => p.evaluate(() => window.asked);
    await says(p, '#lv-state', /Trực tiếp/); assert.equal(await asked(), 0, 'vừa mở trang mà đã xin thì người dùng chưa hiểu để làm gì');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li'); assert.equal(await asked(), 1);
    await p.click('#find'); await p.waitForSelector('#find', { state: 'visible' }); assert.equal(await asked(), 1, 'mỗi lần mở trang chỉ xin một lần'); await p.done();
  },
  async 'điện thoại: chọn nến trực tiếp, tìm, giao diện tối'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], site = await market(), p = await open(br, 'dttructiep', { ...iphone, colorScheme: 'dark' }, site);
    await pickAsset(p, '#lv-asset-btn', '#lv-asset-pop', '#lv-assets', 'LINK'); await pickTf(p, '#lv-tf-btn', '#lv-tf-pop', '#lv-tf-grid', '15m');
    await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#lv-len', '60'); await p.locator('#lv-len').blur();
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && !document.getElementById('find').disabled);
    await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForSelector('#hits li'); assert.match(await text(p, '#scope-summary'), /^60 nến/);
    await p.waitForTimeout(700); await p.snap('ketqua'); await noSideScroll(p); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200); await p.snap('chon');
    await pickTf(p, '#lv-tf-btn', '#lv-tf-pop', '#lv-tf-grid', '1w'); await p.reload(); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); assert.ok(await inView(p, '#lv-tf-btn'), 'thấy được khung đã nhớ'); assert.match(await text(p, '#lv-tf-btn'), /1w/);
    await p.done();
  },
  async 'điện thoại: chạm để sửa, giao diện tối, đổi số nến xem tiếp'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'toi', { ...iphone, colorScheme: 'dark' });
    await openScan(p);
    await openPop(p, '#scope-btn', '#scope-pop'); await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForSelector('#hits li');
    await p.locator('#shot').scrollIntoViewIfNeeded();
    const b = await p.locator('#shot').boundingBox(); await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForSelector('#editor', { state: 'visible' }); await p.snap('sua'); await noSideScroll(p);
    await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.locator('#ahead').blur(); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? ''));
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
};
for (const [name, opt] of Object.entries({ 'máy tính': { viewport: { width: 1360, height: 860 } }, 'điện thoại': (({ defaultBrowserType, ...x }) => x)(devices['iPhone 13']) })) for (const [look, colorScheme] of [['sáng', 'light'], ['tối', 'dark']])
  tests[`${name}: mọi màn đạt chuẩn tiếp cận, giao diện ${look}`] = async br => {
    const p = await open(br, `axe-${colorScheme}`, { ...opt, colorScheme }, await market());
    await says(p, '#lv-state', /Trực tiếp/);
    await openPop(p, '#lv-tf-btn', '#lv-tf-pop'); await fair(p, 'nến trực tiếp + bảng nổi khung'); await p.keyboard.press('Escape');
    await openPop(p, '#scope-btn', '#scope-pop'); await fair(p, 'bảng nổi cấu hình gộp'); await p.keyboard.press('Escape');
    await openScan(p); await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li');
    await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await openPop(p, '#scope-btn', '#scope-pop'); await p.fill('#ahead', '20'); await p.keyboard.press('Escape'); await p.waitForFunction(() => /sau 20 nến/.test(document.querySelector('#hits li .then')?.textContent ?? '')); await fair(p, 'ảnh, sửa nến, kết quả');
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await says(p, '#error', /Không mở được/); await fair(p, 'báo lỗi');
    await p.done();
  };
for (const prefs of [{ tfs: '1h' }, { tfs: { a: 1 }, assets: 'BTC' }, { tfs: ['constructor', 7], assets: ['toString', null] }, { mode: 'live', live: { tf: '7m', asset: 'DOGE' } }, { mode: 'live', live: { len: 'abc' } }, { mode: 'live', live: { len: 9999, feedOf: 1, stores: 2 } }, { mode: ['live'], auto: 'có', live: 5 }])
  tests[`máy tính: cài đặt lưu trong máy bị hỏng vẫn dùng được: ${JSON.stringify(prefs)}`] = async br => {
    const p = await open(br, 'hong', {}, await market(), p => p.addInitScript(x => { for (const [k, v] of Object.entries(x)) localStorage.setItem(`nen.${k}`, JSON.stringify(v)); }, prefs));
    await says(p, '#lv-price', /USDT/); await openPop(p, '#scope-btn', '#scope-pop'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find');
    await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error')); await p.done();
  };

// Mỗi nhân một kịch bản một lúc: mở hết cùng lúc thì trang nào cũng chậm và bài thử hỏng oan.
(async () => {
  home = await new Host(await publish()).open();
  const br = await engines[ENGINE].launch(), queue = Object.entries(tests).filter(([n]) => !only || n.includes(only)), total = queue.length; let bad = 0;
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism()) }, async () => {
    for (let next; (next = queue.shift());) {
      const [name, f] = next, t = Date.now(), took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
      try { await f(br); console.log(`ok ${took()} ${name}`); } catch (e) { bad++; console.log(`HỎNG ${took()} ${name}\n${e.stack.split('\n').slice(0, 6).join('\n')}`); }
    }
  }));
  await br.close(); close(); process.exitCode = bad || !total ? 1 : 0;
  console.log(total ? `${total - bad} kịch bản đạt, ${bad} hỏng` : `không có kịch bản nào tên có "${only}"`);
})();

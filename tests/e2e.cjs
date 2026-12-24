// Thử toàn bộ thao tác trong trình duyệt thật, khổ máy tính và điện thoại.   node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên]
const { chromium, devices } = require('playwright'), assert = require('assert/strict'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const WEB = path.resolve(__dirname, '../web'), FX = path.resolve(__dirname, 'fixtures'), OUT = process.argv[2];
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'soi-nen-'));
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
let home; // máy chủ chung của các kịch bản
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
  const ctx = await br.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', proxy: NOWHERE, ...opt }), p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  p.on('console', m => { if (/Content.Security.Policy/i.test(m.text())) p.errors.push(m.text()); });
  // Lời hứa về riêng tư: trang, kể cả worker, chỉ đọc tệp của chính nó và hỏi giá ở Binance, không gửi gì đi.
  ctx.on('request', q => { const u = new URL(q.url()); if (q.method() !== 'GET' || !(u.origin === new URL(host.url).origin || u.hostname === 'data-api.binance.vision' || /^(data|blob):$/.test(u.protocol))) p.errors.push(`gọi ra ngoài: ${q.method()} ${u.href.slice(0, 120)}`); });
  p.bins = []; p.on('request', q => { const [, f] = q.url().match(/data\/(.*\.bin)\?/) ?? []; if (f) p.bins.push(f); }); // những tệp nến đã hỏi tới
  await (site ? site.attach(p) : offline(p));
  await first?.(p);
  await p.goto(host.url + at);
  if (!first) await p.waitForSelector('#hits li');
  p.snap = s => OUT && p.screenshot({ path: `${OUT}/${name}-${s}.png` });
  p.done = async () => { assert.deepEqual(p.errors, []); await ctx.close(); };
  p.name = name;
  return p;
}
const upload = async (p, f) => { await p.setInputFiles('#file', path.join(FX, f)); await p.waitForFunction(() => document.getElementById('shot-wait').hidden); };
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
  await p.evaluate(AXE); await p.$eval('.act', b => { b.style.position = 'static'; }); // thanh nút dính đáy che một phần hàng nút bên dưới, tuỳ đang cuộn tới đâu
  const bad = await p.evaluate(async () => (await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target}`)));
  await p.$eval('.act', b => { b.style.position = ''; }); assert.deepEqual(bad, [], where);
};
// Đi hết màn hình bằng phím Tab. -> những chỗ mà cái đang được chọn bị che, dù chỉ một góc (WCAG 2.4.11 và 2.4.12; axe không kiểm được)
const covered = async p => {
  const bad = [], seen = new Set(); await p.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
  for (let k = 0; k < 160; k++) {
    await p.keyboard.press('Tab');
    const v = await p.evaluate(async () => {
      await new Promise(ok => { requestAnimationFrame(ok); }); let e = document.activeElement; if (e === document.body) return null;
      const name = e.id || `${e.closest('[id]').id} ${e.textContent.slice(0, 16)}`; if (e.matches('.file')) e = e.nextElementSibling;
      const r = e.getBoundingClientRect(), y = Math.min(r.height, 60); // khối cao hơn cả màn hình thì chỉ cần thấy phần đầu
      return { name, ok: [[0.1, 0.15], [0.9, 0.15], [0.5, 0.5], [0.1, 0.85], [0.9, 0.85]].every(([a, b]) => { const t = document.elementFromPoint(r.left + a * r.width, r.top + b * y); return t && (e.contains(t) || t.contains(e)) && !(t.closest('.act') && !e.closest('.act')); }) };
    });
    if (!v) break; if (!v.ok && !seen.has(v.name)) bad.push(v.name); seen.add(v.name);
  }
  assert.ok(seen.size > 4, 'phím Tab không đi được đâu cả'); return bad;
};
// Chữ trong một nút có nhìn ra được trên ảnh chụp không. Nền là màu chiếm nhiều chỗ nhất; đi ngang một hàng điểm ảnh, chữ thật thì đổi qua đổi lại
// giữa nền và màu tương phản với nền nhiều lần, chữ bị khối trơn che thì chỉ hai lần. -> { ok, base: độ sáng của nền }
const legible = async (p, sel) => p.locator(sel).first().evaluate(async (el, url) => {
  const b = Object.assign(new Image(), { src: url }); await b.decode(); const w = b.width - 8, h = b.height - 8, g = new OffscreenCanvas(w, h).getContext('2d'); g.drawImage(b, -4, -4); const d = g.getImageData(0, 0, w, h).data, n = new Map();
  const light = [], one = v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  for (let i = 0; i < d.length; i += 4) { const x = 0.2126 * one(d[i]) + 0.7152 * one(d[i + 1]) + 0.0722 * one(d[i + 2]) + 0.05; light.push(x); n.set(x, (n.get(x) ?? 0) + 1); }
  const [[base]] = [...n].sort((a, b) => b[1] - a[1]), marked = x => Math.max(x, base) / Math.min(x, base) >= 4.5;
  let most = 0; for (let y = 0; y < h; y++) { let k = 0; for (let x = 1; x < w; x++) k += marked(light[y * w + x]) !== marked(light[y * w + x - 1]); most = Math.max(most, k); }
  return { ok: most >= el.innerText.trim().length, base };
}, `data:image/png;base64,${(await p.locator(sel).first().screenshot()).toString('base64')}`);
// Những màu chiếm hơn least điểm ảnh của một hình, và màu của vài tên trong bảng giá trị chung như người xem thấy. -> ['r,g,b']
const paints = (p, sel, least = 40) => p.$eval(sel, (c, least) => { const g = new OffscreenCanvas(c.width, c.height).getContext('2d'); g.drawImage(c, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, n = new Map(); for (let i = 0; i < d.length; i += 4) { const k = `${d[i]},${d[i + 1]},${d[i + 2]}`; if (d[i + 3] > 250) n.set(k, (n.get(k) ?? 0) + 1); } return [...n].filter(([, v]) => v > least).map(([k]) => k); }, least);
const inks = (p, ...names) => p.evaluate(names => { const i = document.body.appendChild(document.createElement('i')); i.style.forcedColorAdjust = 'none'; const out = names.map(n => { i.style.color = `var(--${n})`; return getComputedStyle(i).color.match(/\d+/g).join(); }); i.remove(); return out; }, names);
const inView = (p, sel) => p.$eval(sel, b => { const r = b.getBoundingClientRect(), box = b.parentElement.getBoundingClientRect(); return r.width > 0 && b.getAttribute('aria-pressed') === 'true' && r.left >= box.left - 1 && r.right <= Math.min(box.right, innerWidth) + 1; });
const text = (p, s) => p.textContent(s), says = (p, sel, re) => p.waitForFunction(([s, r]) => { const b = document.querySelector(s); return b?.checkVisibility() && new RegExp(r).test(b.textContent); }, [sel, re.source]);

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
const listed = dir => JSON.parse(fs.readFileSync(`${dir}/sw.js`, 'utf8').match(/const FILES = (\{.*\});/)[1]), edit = (f, from, to) => dir => { const text = fs.readFileSync(`${dir}/${f}`, 'utf8'); assert.ok(text.includes(from), f); fs.writeFileSync(`${dir}/${f}`, text.replace(from, to)); };
const BARE = { attach() {} }; // không chặn gì bằng route(): chặn kiểu đó làm trình duyệt thôi nhớ tạm, mà đây chính là thứ cần thử

const only = process.argv[3];
const tests = {
  async 'máy tính: tìm trong cả 15 khung ra đúng đoạn'(br) {
    const p = await open(br, 'pc', { viewport: { width: 1360, height: 860 } });
    assert.match(await text(p, '#status'), /chưa lấy được nến mới hơn/);
    for (const f of ['59', '44']) {
      const fx = JSON.parse(fs.readFileSync(path.join(FX, `${f}.json`)));
      await upload(p, `${f}.png`);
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
    const said = await text(p, '#caveat'), up = +((await text(p, '#sum-bar .u').catch(() => '0')).match(/\d+/)[0]), [, a, b, k] = said.match(/hơn 9 trên 10 lần có (\d+) đến (\d+) đoạn tăng\. Ở đây có (\d+)/).map(Number);
    assert.ok(a >= 3 && a < b && b <= 18, said); assert.equal(k, up); assert.match(said, up >= a && up <= b ? /chưa nói lên điều gì/ : /hiếm gặp/); assert.match(said, /không phải dự báo/);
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
    // Nến chưa chắc thì nói bằng chữ và có nút tìm tới, không chỉ khác màu viền. Thêm hai nến, vì ảnh này nến nào cũng đọc rõ.
    assert.ok(await p.isHidden('#unsure')); const name = () => text(p, '#ed-name'), at = +(await name()).match(/\d+/)[0]; await p.click('#ed-add'); await p.click('#ed-next'); await p.click('#ed-add'); assert.match(await text(p, '#read-note'), /^2 nến .*nhìn chưa rõ/); await p.click('#ed-next'); assert.match(await text(p, '#ed-shape'), /^Dáng/);
    for (const k of [at + 1, at + 3, at + 1]) { await p.click('#unsure'); assert.equal(await name(), `Nến ${k}/${n + 2}`); assert.match(await text(p, '#ed-shape'), /^Nhìn chưa rõ, .*Dáng/); } await p.click('#ed-undo'); await p.click('#ed-undo'); assert.ok(await p.isHidden('#unsure'));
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
    await p.click('#swap'); await p.waitForFunction(c => document.getElementById('sw-up').style.background !== c, c0);
    assert.ok(await p.isHidden('#editor'), 'đọc lại ảnh thì nến đang sửa không còn nữa, khung sửa phải đóng');
    await p.click('#lasts button:last-child'); assert.match(await text(p, '#span-text'), /10 nến, từ nến/);
    await p.fill('#from', '1'); assert.match(await text(p, '#span-text'), /cả/);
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
    // Luôn thấy mình đang đứng ở đâu, và bấm xong vẫn đứng ở đó.
    await p.focus('#file'); await key('Tab'); await key('Shift+Tab'); assert.equal(await p.$eval('label[for=file]', b => getComputedStyle(b).outlineStyle), 'solid', 'viền phải ở nút Chọn ảnh chart');
    for (const b of ['#as-chips [data-asset="SOL"]', '#tf-chips [data-tf="1m"]', '#tf-sets [data-set="0"]', '#lasts [data-last="10"]']) { await p.focus(b); await key('Space'); assert.ok(await here(b), `bấm xong mất chỗ đứng ở ${b}`); }
    await p.evaluate(() => { window.trail = []; addEventListener('focusin', e => trail.push(e.target.id)); });
    await p.focus('#find'); await key('Enter'); await p.waitForSelector('#find', { state: 'hidden' }); await p.waitForSelector('#find', { state: 'visible' }); assert.deepEqual(await p.evaluate(() => trail), ['find', 'stop', 'find']);
    await upload(p, '13.png'); const n = await count(), fx = JSON.parse(fs.readFileSync(path.join(FX, '13.json')));
    await p.focus('#shot'); await key('ArrowRight'); assert.equal(await text(p, '#ed-name'), `Nến 1/${n}`);
    await key('ArrowRight', 2); assert.equal(await text(p, '#ed-name'), `Nến 3/${n}`); await key('End'); assert.equal(await text(p, '#ed-name'), `Nến ${n}/${n}`);
    await key('Enter'); assert.equal(await p.evaluate(() => document.activeElement.id), 'loupe', 'Enter đưa tới khung chỉnh');
    // Ép thân về 0 thì thành doji, kéo đóng lên thật cao thì thành nến lớn: khung sửa gọi tên ngay để soát với ảnh.
    await key('ArrowRight'); await key('Shift+ArrowDown', 30); assert.match(await text(p, '#ed-shape'), /doji/); await key('Shift+ArrowUp', 30); assert.match(await text(p, '#ed-shape'), /thân rất lớn/); await p.click('#ed-undo'); await p.focus('#loupe'); await key('ArrowLeft');
    assert.ok(await p.isDisabled('#ed-undo')); await key('ArrowUp', 3); assert.match(await text(p, '#say'), /Cao/); assert.ok(await p.isEnabled('#ed-undo'));
    await key('ArrowRight', 3); assert.match(await text(p, '#say'), /Thấp/); await key('ArrowDown', 2); await p.snap('chinh');
    await p.click('#ed-undo'); await p.click('#ed-undo'); assert.ok(await p.isDisabled('#ed-undo'), 'mỗi mức giá là một lần hoàn tác, không phải mỗi lần bấm');
    await p.focus('#loupe'); await key('Escape'); assert.ok(await p.isHidden('#editor')); assert.equal(await p.evaluate(() => document.activeElement.id), 'shot');
    // Chỉ màu: đưa con trỏ chữ thập tới thân một nến tăng rồi một nến giảm, như ngón tay chạm.
    const png = fs.readFileSync(path.join(FX, '13.png')), [W, H] = [png.readUInt32BE(16), png.readUInt32BE(20)], unit = Math.max(1, Math.round(W / 400));
    let at = [Math.round(W / 2), Math.round(H / 2)];
    const go = async to => { for (const [d, keys] of [[to[0] - at[0], ['ArrowLeft', 'ArrowRight']], [to[1] - at[1], ['ArrowUp', 'ArrowDown']]]) { const steps = Math.round(Math.abs(d) / unit); await key(`Shift+${keys[+(d > 0)]}`, Math.floor(steps / 10)); await key(keys[+(d > 0)], steps % 10); } at = at.map((v, i) => v + unit * Math.round((to[i] - v) / unit)); };
    const body = up => { const [x, o, , , c] = fx.truth.filter(t => up ? t[4] > t[1] : t[4] < t[1]).sort((a, b) => Math.abs(b[4] - b[1]) - Math.abs(a[4] - a[1]))[0]; return [x, -(o + c) / 2]; };
    await p.focus('#pick'); await key('Enter'); assert.match(await text(p, '#hint'), /mũi tên/); await go(body(true)); await p.snap('chimau'); await key('Enter'); assert.match(await text(p, '#hint'), /GIẢM/); await go(body(false)); await key('Enter');
    await ready(); assert.ok(await p.isHidden('#error'), await text(p, '#error')); assert.ok(Math.abs(await count() - n) <= 2);
    // Khoanh vùng: Enter ở hai góc. Esc thì bỏ, giữ vùng cũ.
    at = [Math.round(W / 2), Math.round(H / 2)];
    await p.focus('#crop'); await key('Enter'); await go([4, 4]); await key('Enter'); await go([W * 0.6, H * 0.8]); await p.snap('khoanh'); await key('Enter'); await ready();
    await p.waitForSelector('#whole', { state: 'visible' }); const less = await count(); assert.ok(less < n && less >= 5, `còn ${less} nến`);
    await p.focus('#crop'); await key('Enter'); await key('Enter'); await key('Shift+ArrowRight', 3); await key('Escape'); assert.equal(await p.getAttribute('#crop', 'aria-pressed'), 'false'); assert.equal(await count(), less);
    // Kho nến: mũi tên đi từng nến, Shift đi 10 nến.
    await p.focus('#tab-archive'); await key('Enter'); await p.waitForSelector('#candle h2'); await p.fill('#ar-date', '2021-05-20'); await p.click('#ar-go button'); await says(p, '#candle', /20\/05\/2021/); await p.mouse.move(0, 0);
    await p.focus('#chart'); await key('ArrowLeft'); await says(p, '#candle', /^19\/05\/2021/); await key('Shift+ArrowLeft'); await says(p, '#candle', /^09\/05\/2021/); await key('ArrowRight', 3); await says(p, '#candle', /^12\/05\/2021/); await p.snap('kho');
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
    await p.tap('#swap'); await p.waitForTimeout(200); await ready(); assert.equal(await count(), less, 'đọc lại vẫn trong vùng đã khoanh');
    // Không cần kéo: chạm hai góc đối diện cũng khoanh được. Vuốt qua ảnh lúc đang chỉ màu thì không bị tính là chỉ.
    const at = async (x, y) => { await p.locator('#shot').scrollIntoViewIfNeeded(); const b = await p.locator('#shot').boundingBox(); await p.touchscreen.tap(b.x + b.width * x, b.y + b.height * y); };
    await p.tap('#whole'); await ready(); assert.equal(await count(), n); await p.tap('#crop'); await at(0.02, 0.05); assert.match(await text(p, '#hint'), /góc đối diện/); await at(0.62, 0.77); await p.waitForSelector('#whole', { state: 'visible' }); await ready(); assert.equal(await count(), less);
    await p.tap('#pick'); await swipe(); assert.match(await text(p, '#hint'), /TĂNG/); await p.tap('#pick');
    await p.done();
  },
  async 'máy tính: worker không nạp được thì trang tự làm, vẫn bấm được, dừng được, và lần sau thử worker lại'(br) {
    const p = await open(br, 'khongworker', {}, null, p => p.addInitScript(() => { const W = Worker; window.Worker = function (url, o) { return new W(window.alive ? url : '/khong-co.js', o); }; }));
    const list = () => p.$$eval('#hits .where', a => a.map(e => e.innerText).join('|')), find = async set => { await p.click(`#tf-sets [data-set="${set}"]`); await p.click('#find'); }, done = () => p.waitForSelector('#find', { state: 'visible', timeout: 60000 });
    await p.waitForSelector('#hits li'); assert.equal(p.workers().length, 0); // đọc nến trong ảnh mẫu và tìm đều chạy ngay trên trang
    await find(3); await says(p, '#bar-text', /Đã so [1-9]/); const t = Date.now(); await p.click('#stop'); await done(); assert.ok(Date.now() - t < 2000, `bấm Dừng mà ${Date.now() - t} ms sau mới dừng`);
    await find(0); await done(); const slow = await list(); assert.equal(slow.split('|').length, 20);
    await p.evaluate(() => { window.alive = true; }); await find(0); await done(); assert.equal(await list(), slow); assert.ok(p.workers().length, 'mạng ổn lại thì phải dùng worker');
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: tệp sai, ảnh trống, dán ảnh'(br) {
    const p = await open(br, 'loi', { viewport: { width: 1000, height: 800 } });
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('không phải ảnh') });
    await p.waitForSelector('#error', { state: 'visible' }); assert.match(await text(p, '#error'), /Không mở được tệp/);
    await p.setInputFiles('#file', { name: 'to.png', mimeType: 'image/png', buffer: plain(16320, 12240) }); await says(p, '#error', /quá lớn, 16\.320×12\.240 điểm/); assert.ok(await p.isVisible('#hits li'), 'ảnh bị từ chối thì ảnh và kết quả đang có vẫn còn'); // mở hẳn ra thì tốn 800 MB
    const blank = Buffer.from(await p.evaluate(async () => { const c = new OffscreenCanvas(400, 300), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
    await p.setInputFiles('#file', { name: 'b.png', mimeType: 'image/png', buffer: blank });
    await p.waitForFunction(() => /Không thấy hai màu/.test(document.getElementById('error').textContent)); assert.ok(await p.isDisabled('#find') || await p.isHidden('#find'));
    await p.evaluate(async () => { const b = await (await fetch('sample.webp')).blob(), d = new DataTransfer(); d.items.add(new File([b], 'x.png', { type: 'image/png' })); dispatchEvent(new ClipboardEvent('paste', { clipboardData: d })); });
    await p.waitForFunction(() => /64 nến/.test(document.getElementById('read-count').textContent)); assert.ok(await p.isHidden('#error'));
    for (const k of await p.$$eval('#as-chips [aria-pressed=true]', l => l.map(b => b.dataset.asset))) await p.click(`#as-chips [data-asset="${k}"]`);
    assert.match(await text(p, '#tf-text'), /chưa chọn/); await p.click('#find'); assert.match(await text(p, '#error'), /ít nhất một đồng/);
    await p.done();
  },
  // Xem docs/bao-mat.md. Mã lạ có thể vào trang vì mình viết sai, hay vì thư viện biểu đồ bị cài thêm.
  async 'máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài, không chèn được HTML, không chạy được tệp khác'(br) {
    const heard = [], spy = http.createServer((q, r) => { heard.push(q.url); r.setHeader('access-control-allow-origin', '*'); r.end(); }).on('upgrade', (q, s) => { heard.push(q.url); s.destroy(); }); Host.all.push({ close: () => { spy.close(); spy.closeAllConnections(); } });
    await new Promise(ok => { spy.listen(0, '127.0.0.1', ok); }); const to = `http://127.0.0.1:${spy.address().port}/`;
    const p = await open(br, 'tancong', {}), free = await p.context().newPage(); await free.goto(`${to}trang`); await free.evaluate(() => { new Worker(URL.createObjectURL(new Blob(['']))); }); await free.waitForTimeout(100);
    for (const [who, list] of Object.entries(LEAKS)) for (const [way, f] of Object.entries(list)) {
      heard.length = 0; await act(who === 'page' ? free : free.workers()[0], f, `${to}${way}`); await free.waitForTimeout(120); assert.ok(heard.some(u => u.startsWith(`/${way}`)), `${who} ${way}: ở trang không có chính sách thì phải gửi được, không thì bài này không thử được gì`);
      heard.length = 0; await act(who === 'page' ? p : p.workers()[0], f, `${to}${way}`); await p.waitForTimeout(120); assert.deepEqual(heard, [], `${who} ${way}: gửi được ra ngoài`);
    }
    const doors = [() => { document.createElement('div').innerHTML = '<b>x</b>'; }, () => { document.body.insertAdjacentHTML('beforeend', '<b>x</b>'); }, () => Reflect.get(window, 'eval')('1'), () => new Function('return 1')(), () => new Worker('js/guard.js'), () => navigator.serviceWorker.register('js/guard.js'), () => { document.createElement('script').src = 'js/guard.js'; }, () => trustedTypes.createPolicy('soi-nen', {}), () => trustedTypes.createPolicy('khác', {})];
    for (const f of doors) assert.match(await act(p, f), /^chặn/, String(f));
    p.errors.length = 0; await p.done();
  },
  async 'máy tính: đổi ảnh thì kết quả của ảnh cũ biến mất, kể cả khi đang tìm'(br) {
    const p = await open(br, 'doianh', { viewport: { width: 1360, height: 860 } });
    await upload(p, '44.png');
    assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#sum-title'), /Chưa có kết quả/);
    await p.click('#tf-sets button:nth-child(4)'); await p.click('#find');
    await upload(p, '59.png');
    await p.waitForSelector('#find', { state: 'visible' }); await p.waitForTimeout(1500);
    assert.equal(await p.locator('#hits li').count(), 0); assert.ok(await p.isHidden('#error')); assert.ok(await p.isEnabled('#find'));
    await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li');
    assert.match(await text(p, '#hits li .where'), /03\/07\/2016/);
    await p.done();
  },
  async 'máy tính: bấm Dừng khi Binance không trả lời thì dừng ngay'(br) {
    const p = await open(br, 'dung', { viewport: { width: 1360, height: 860 } });
    await p.unroute(API); await p.route(API, () => {}); // treo
    await p.click('#find'); await p.waitForSelector('#stop', { state: 'visible' });
    await p.click('#stop'); await p.waitForSelector('#find', { state: 'visible', timeout: 1500 });
    assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: thiếu một tệp mã hay không tải được nến thì nói rõ ở màn đang xem'(br) {
    const lost = await open(br, 'thieuma', {}, null, p => p.route('**/ui/radar.js', r => r.abort()));
    await says(lost, '#error', /tải lại trang/); await lost.unroute('**/ui/radar.js'); await lost.click('#error button'); await lost.waitForSelector('#hits li'); await lost.context().close(); // ứng dụng đã cài không có nút tải lại của trình duyệt
    const p = await open(br, 'thieunen', { viewport: { width: 1200, height: 800 } });
    await p.route('**/*.bin?*', r => r.abort());
    await p.click('#tab-archive'); await p.waitForSelector('#candle h2'); await p.click('#ar-assets [data-asset="ETH"]');
    await says(p, '#ar-error', /mạng yếu/); assert.equal(await text(p, '#candle'), '', 'không để nến BTC dưới tên ETH'); await p.snap('kho');
    await p.unroute('**/*.bin?*'); await p.click('#ar-last'); await says(p, '#candle', /ETH 1 ngày/); assert.ok(await p.isHidden('#ar-error'), 'xem được rồi thì lỗi cũ phải biến mất');
    await p.done();
  },
  async 'máy tính: kho có bản mới trong lúc trang đang mở thì tự đọc lại, không ghi lệch ngày'(br) {
    // Danh mục của bản trước: mỗi dãy ngắn hơn 100 nến, tệp cuối có mã băm khác.
    const old = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json')));
    old.built = 1; for (const a of Object.values(old.assets)) for (const t of Object.values(a.tf)) { t.count -= Math.min(100, t.count - 1); t.binanceFrom = Math.min(t.binanceFrom, t.count); t.blocks.at(-1).hash = '0'.repeat(16); }
    let times = 0;
    const p = await open(br, 'banmoi', { viewport: { width: 1200, height: 800 } }, null, p => p.route('**/manifest.json', r => times++ ? r.continue() : r.fulfill({ json: old })));
    await p.waitForSelector('#hits li'); assert.equal(times, 2); assert.ok(await p.isHidden('#error'));
    assert.match(await text(p, '#hits li .where'), /BTC 4 giờ27\/10\/2024/); // đoạn trong ảnh mẫu
    await p.done();
    const stuck = await open(br, 'dangcapnhat', {}, null, p => p.route('**/manifest.json', r => r.fulfill({ json: old })));
    await says(stuck, '#error', /đang được cập nhật/); await stuck.done();
  },
  async 'điện thoại: kho nến, đổi khung, tới ngày, kéo về trước'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'dt', iphone);
    await noSideScroll(p); await p.snap('doichieu');
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2');
    await p.tap('#ar-tfs [data-tf="4h"]'); await p.fill('#ar-date', '2017-12-17'); await p.tap('#ar-go button');
    await p.waitForFunction(() => /17\/12\/2017/.test(document.getElementById('candle').textContent));
    assert.match(await text(p, '#candle'), /Binance BTC\/USDT/); await p.waitForTimeout(300); await p.snap('kho'); await noSideScroll(p);
    await p.tap('#ar-tfs [data-tf="1m"]'); await p.waitForFunction(() => /khung 1 phút/.test(document.getElementById('ar-info').textContent));
    await p.fill('#ar-date', '2012-03-01'); await p.tap('#ar-go button'); await p.waitForFunction(() => /01\/03\/2012/.test(document.getElementById('candle').textContent));
    assert.match(await text(p, '#candle'), /Bitstamp/);
    await p.done();
  },
  async 'máy tính: mẫu nến trực tiếp tìm ra đoạn cũ giống hệt, nến đóng thì tự tìm lại'(br) {
    // 41 nến ETH 5 phút gần nhất (kể cả nến đang chạy) có hình y hệt BTC 4 giờ từ 14/04/2021.
    const site = await market(), old = await cut('BTC', '4h', '2021-04-14', 41), last = site.slot('ETH', '5m', site.now());
    site.paint['ETH/5m'] = { from: last - 40, px: old.px.map(v => v / 40) };
    const p = await open(br, 'tructiep', { viewport: { width: 1360, height: 860 } }, site), at = k => new Date(MAN.BTC.tf['4h'].start + (old.at + k) * 240 * M + 7 * 60 * M).toISOString();
    const top = k => new RegExp(`BTC 4 giờ${at(k).slice(8, 10)}/${at(k).slice(5, 7)}/2021 ${at(k).slice(11, 16)}`), hit = () => p.textContent('#hits li:first-child .where');
    await p.click('#src-live'); await p.click('#lv-assets [data-asset="ETH"]');
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && /USDT/.test(document.getElementById('lv-price').textContent));
    assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#lv-left'), /đóng nến sau 01:\d\d/); assert.match(await text(p, '#lv-len-text'), /40 nến đã đóng/);
    await p.click('#tf-sets button:nth-child(1)'); assert.match(await text(p, '#find'), /^Tìm đoạn giống tải \d+,\d MB$/); await p.click('#find'); await p.waitForSelector('#hits li');
    await p.waitForSelector('#find', { state: 'visible' }); assert.equal(await text(p, '#find'), 'Tìm đoạn giống'); // đã có sẵn trên máy
    assert.match(await hit(), top(0)); assert.match(await text(p, '#hits li:first-child .score'), /^(99,9|100,0)%$/);
    const from = await text(p, '#sum-from'), bins = p.bins.length; assert.match(from, /40 nến ETH 5 phút/); await p.snap('truoc');
    await site.forward(p, 102000);
    await p.waitForFunction(t => document.getElementById('sum-from').textContent !== t, from);
    assert.match(await hit(), top(1)); assert.match(await text(p, '#hits li:first-child .score'), /^(99,9|100,0)%$/);
    assert.equal(p.bins.length, bins, 'tự tìm lại không được tải lại dữ liệu nến');
    await p.uncheck('#lv-auto'); const still = await text(p, '#sum-from'); await site.forward(p, 5 * M); await p.waitForTimeout(1500);
    assert.equal(await text(p, '#sum-from'), still, 'đã tắt tự tìm thì giữ nguyên kết quả');
    await p.fill('#lv-len', '60'); assert.equal(await p.locator('#hits li').count(), 0); assert.match(await text(p, '#lv-len-text'), /60 nến/);
    await p.reload(); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); // nhớ lựa chọn lần trước
    assert.equal(await p.getAttribute('#lv-assets [data-asset="ETH"]', 'aria-pressed'), 'true'); assert.equal(await p.inputValue('#lv-len'), '60');
    await noSideScroll(p); await p.done();
  },
  async 'máy tính: ảnh giống nến SOL 15 phút đang chạy thì bảng chỉ đúng ô, bấm vào mở đúng đoạn'(br) {
    const site = await market(), old = await cut('BTC', '4h', '2024-10-27', 64), last = site.slot('SOL', '15m', site.now()); // đoạn trong ảnh mẫu
    site.paint['SOL/15m'] = { from: last - 63, px: old.px.map(v => v / 1000) };
    const p = await open(br, 'bang', { viewport: { width: 1360, height: 860 } }, site), cell = '#radar-grid [data-key="SOL/15m"]';
    await p.waitForSelector(`${cell}.hot`); assert.match(await text(p, cell), /9\d%/); assert.match(await text(p, '#radar-note'), /SOL 15 phút đang giống mẫu nhất/);
    assert.equal(await p.locator('#radar-grid button').count(), 4 * Object.keys(MAN).length); await p.snap('bang');
    await p.focus(cell); await p.keyboard.press('Enter'); await p.waitForSelector('#candle h2'); // dùng bàn phím: chuột nằm trên biểu đồ thì trang tả nến dưới chuột
    await p.waitForFunction(() => /SOL 15 phút/.test(document.getElementById('candle').textContent));
    const d = new Date(site.open('SOL', '15m', last - 63) + 7 * 60 * M).toISOString();
    assert.ok((await text(p, '#candle h2')).startsWith(`${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`), await text(p, '#candle h2'));
    await p.waitForTimeout(400); await p.snap('kho'); await p.done();
  },
  async 'máy tính: mất kết nối rồi có lại; mở trang khi không gọi được Binance'(br) {
    const site = await market(), p = await open(br, 'matmang', { viewport: { width: 1200, height: 800 } }, site), state = t => p.waitForFunction(t => document.getElementById('lv-state').textContent.startsWith(t), t);
    await p.click('#src-live'); await state('Trực tiếp');
    site.down = true; await state('Mất kết nối'); const price = await text(p, '#lv-price'); assert.match(price, /USDT/);
    site.down = false; await state('Trực tiếp');
    site.down = true; await p.reload(); await state('Không gọi được Binance');
    assert.match(await text(p, '#radar-note'), /không gọi được Binance/); assert.ok(await p.isHidden('#radar-grid'));
    await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li', { timeout: 20000 });
    await p.snap('kho'); await p.done();
  },
  async 'máy tính: hai tab cùng xem nến trực tiếp chỉ hỏi sàn như một tab'(br) {
    const site = await market(), p = await open(br, 'haitab', {}, site), polls = async page => { const from = site.calls.length; for (let k = 0; k < 20; k++) { await site.forward(page, 1000); await page.waitForTimeout(60); } return site.calls.length - from; };
    await p.click('#src-live'); await says(p, '#lv-state', /^Trực tiếp$/); await p.waitForTimeout(500);
    const alone = await polls(p), q = await p.context().newPage(); await site.serve(q); await q.goto(p.url());
    await says(q, '#lv-state', /^Trực tiếp$/); await q.waitForTimeout(500); // tab mới nhớ lựa chọn nên cũng đang xem nến trực tiếp
    const both = await polls(p), price = await text(q, '#lv-price');
    assert.ok(alone >= 30 && both <= 1.25 * alone, `một tab ${alone} lần, hai tab ${both} lần trong 20 giây`);
    console.log(`   hỏi sàn trong 20 giây: một tab ${alone} lần, hai tab ${both} lần`);
    await q.waitForFunction(t => document.getElementById('lv-price').textContent !== t, price); // tab nào cũng thấy giá chạy
    await p.close(); await says(q, '#lv-state', /^Trực tiếp$/); assert.ok(await polls(q) >= 0.7 * alone, 'tab kia đóng thì tab này tự hỏi');
    await q.context().close();
  },
  async 'máy tính: hai tab cùng tìm thì mỗi tệp nến chỉ tải một lần, tab nào cũng biết là đã có sẵn'(br) {
    const p = await open(br, 'haitabtim', {}), q = await p.context().newPage(), bins = []; await offline(q); await q.goto(p.url()); await q.waitForSelector('#hits li');
    for (const t of [p, q]) { await t.waitForSelector('#find', { state: 'visible' }); t.on('request', r => { if (/\.bin\?/.test(r.url())) bins.push(r.url()); }); await t.click('#tf-sets button:nth-child(2)'); }
    await Promise.all([p, q].map(t => t.click('#find'))); for (const t of [p, q]) await t.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    assert.equal(new Set(bins).size, Object.values(MAN).reduce((s, a) => s + a.tf['15m'].blocks.length, 0)); assert.equal(bins.length, new Set(bins).size, 'không tệp nào bị tải hai lần');
    await p.click('#tf-sets button:nth-child(3)'); await p.click('#find'); await p.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    await q.click('#tf-sets button:nth-child(3)'); await says(q, '#tf-text', /đã có sẵn trên máy/); await p.done();
  },
  async 'máy tính: máy hết chỗ thì không nhận là đã có sẵn, tìm vẫn đúng'(br) {
    const p = await open(br, 'hetcho', { serviceWorkers: 'block' }, null, p => p.addInitScript(() => { Cache.prototype.put = () => Promise.reject(new DOMException('đầy', 'QuotaExceededError')); }));
    await p.waitForSelector('#hits li'); await p.waitForSelector('#find', { state: 'visible' });
    // Worker có Cache riêng nên phải chặn cả ở đó.
    await p.route('**/js/worker.js', async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: `Cache.prototype.put = () => Promise.reject(new DOMException('đầy', 'QuotaExceededError'));\n${await res.text()}` }); });
    await p.reload(); await p.waitForSelector('#hits li'); await p.waitForSelector('#find', { state: 'visible' });
    await p.click('#tf-sets button:nth-child(2)'); await p.click('#find'); await p.waitForSelector('#find', { state: 'visible', timeout: 20000 });
    await says(p, '#tf-text', /phải tải \d+,\d MB mỗi lần tìm vì máy hết chỗ giữ/); assert.equal(await p.locator('#hits li').count(), 20); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: sàn bảo trì thì nói rõ từ lúc nào, mở lại trang lúc mất mạng vẫn còn nến đã nối'(br) {
    const site = await market(), p = await open(br, 'baotri', {}, site), day = ms => new Date(ms + 7 * 60 * M).toISOString();
    await p.click('#tab-archive'); await p.click('#ar-tfs [data-tf="1m"]'); await p.waitForFunction(() => /đang chạy.*BTC 1 phút/.test(document.getElementById('candle').textContent));
    const last = await text(p, '#candle h2'); // nến phút đang chạy, mới hơn tệp nến
    site.halt = site.now(); await site.forward(p, 45 * M); await p.waitForFunction(() => !/đang chạy/.test(document.getElementById('candle').textContent)); await p.waitForTimeout(300);
    await p.click('#tab-match'); await p.click('#src-live'); const at = day(site.open('BTC', '5m', site.slot('BTC', '5m', site.halt) + 1));
    await says(p, '#lv-state', new RegExp(`Sàn chưa ra nến mới từ ${at.slice(11, 16)} ${at.slice(8, 10)}/${at.slice(5, 7)}/${at.slice(0, 4)}`)); assert.equal(await text(p, '#lv-left'), ''); await p.snap('ngung');
    site.down = true; await p.reload(); await p.click('#tab-archive'); await p.click('#ar-tfs [data-tf="1m"]'); await p.waitForFunction(() => /BTC 1 phút/.test(document.getElementById('candle').textContent));
    await p.click('#ar-last'); await p.waitForFunction(t => document.getElementById('candle').textContent.startsWith(t), last.slice(0, 16)); await p.done();
  },
  async 'máy tính: worker chết giữa chừng thì trang giao lại việc, vẫn ra đủ kết quả'(br) {
    const site = await market(), p = await open(br, 'worker', {}, site), gate = {}; gate.open = new Promise(ok => { gate.go = ok; });
    await p.waitForSelector('#hits li'); await p.waitForSelector('#find', { state: 'visible' });
    await p.route('**/*.bin?*', async r => { await gate.open; await r.continue(); });
    await p.click('#tf-sets button:nth-child(2)'); await p.click('#find'); await p.waitForSelector('#progress', { state: 'visible' }); await p.waitForTimeout(500);
    for (const w of p.workers()) await w.evaluate(() => self.close()).catch(() => {}); // như khi điện thoại hết bộ nhớ: worker biến mất, không báo gì
    gate.go();
    for (let k = 0; k < 6; k++) { await p.clock.fastForward(5100); await p.waitForTimeout(50); }
    await p.waitForSelector('#find', { state: 'visible', timeout: 20000 }); assert.equal(await p.locator('#hits li').count(), 20); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'điện thoại: kho nến nhiều đồng, nến cuối chạy theo sàn, đổi đồng vẫn ở đúng ngày'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], site = await market(), p = await open(br, 'dongkhac', iphone, site), has = t => p.waitForFunction(t => document.getElementById('candle').textContent.includes(t), t);
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2'); assert.ok(await inView(p, '#ar-tfs [data-tf="1d"]'), 'thấy được khung đang xem');
    await p.tap('#ar-assets [data-asset="LINK"]'); await p.tap('#ar-tfs [data-tf="1m"]'); await has('LINK 1 phút'); await has('đang chạy');
    const before = await text(p, '#candle'); await p.waitForFunction(t => document.getElementById('candle').textContent !== t, before);
    await site.forward(p, 61500); await p.waitForFunction(t => !document.getElementById('candle').textContent.startsWith(t), before.slice(0, 16)); await has('đang chạy'); await p.snap('cuoi');
    await p.fill('#ar-date', '2021-05-10'); await p.tap('#ar-tfs [data-tf="1d"]'); await has('LINK 1 ngày'); await p.tap('#ar-go button'); await has('10/05/2021'); await has('53,00');
    await p.tap('#ar-assets [data-asset="ETH"]'); await has('ETH 1 ngày'); assert.match(await text(p, '#candle'), /2021/); assert.match(await text(p, '#ar-info'), /Nến Binance ETH\/USDT từ ngày niêm yết/);
    await p.fill('#ar-date', '2017-08-20'); await p.tap('#ar-go button'); await has('20/08/2017'); await noSideScroll(p); await p.done();
  },
  async 'điện thoại: cài được ra màn hình chính; mất mạng vẫn mở được trang, tìm được và xem được kho nến'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await new Host(home.dir).open(), p = await open(br, 'caidat', phone, BARE, null, site);
    await held(p); await p.waitForSelector('#find', { state: 'visible' });
    const cdp = await p.context().newCDPSession(p), { installabilityErrors: bad } = await cdp.send('Page.getInstallabilityErrors'), { errors } = await cdp.send('Page.getAppManifest');
    assert.deepEqual([...bad.map(b => b.errorId).filter(id => id !== 'in-incognito'), ...errors.map(e => e.message)], []);
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2'); const last = await text(p, '#candle h2'); await p.tap('#tab-match');
    site.close(); await p.reload(); await p.waitForSelector('#hits li'); assert.equal(await p.locator('#hits li').count(), 20);
    await says(p, '#status', /nến của 5 đồng.*chưa lấy được nến mới hơn/); assert.ok(await p.isHidden('#error')); await p.snap('matmang');
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2'); assert.equal(await text(p, '#candle h2'), last); assert.ok(await p.isHidden('#ar-error')); await p.done();
  },
  async 'máy tính: có bản mới thì báo, bấm là mọi tab cùng đổi trọn gói, không còn tệp cũ'(br) {
    const a = home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open(), p = await open(br, 'doiban', {}, BARE, null, site), one = await held(p);
    await p.reload(); await p.waitForSelector('#hits li'); assert.deepEqual(await shelf(p), listed(a)); assert.equal(await p.locator('#status button').count(), 0);
    const q = await p.context().newPage(); await q.goto(site.url); await q.waitForSelector('#hits li');
    site.dir = b; await p.reload(); await p.waitForSelector('#status button'); assert.equal(await version(p), one, 'chưa bấm thì vẫn là bản cũ'); assert.deepEqual(await p.evaluate(async () => (await (await fetch('js/ui/results.js')).text()).includes('bản sau')), false);
    const via = await p.evaluate(() => Object.fromEntries(['/js/', '/data/'].map(d => [d, performance.getEntriesByType('resource').filter(r => r.name.includes(d)).map(r => r.workerMatchedRouterSource)])));
    assert.ok(via['/js/'].length && via['/js/'].every(v => v === '')); assert.ok(via['/data/'].length && via['/data/'].every(v => v === 'network'), 'kho nến và sàn phải đi thẳng, không đánh thức service worker');
    await p.click('#status button'); for (const t of [p, q]) { await t.waitForFunction(v => document.documentElement.dataset.version !== v, one); await t.waitForSelector('#hits li'); }
    assert.equal(await version(p), await version(q)); assert.deepEqual(await shelf(p), listed(b)); assert.equal(await p.locator('#status button').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: bản cũ còn dở việc nên trình duyệt chưa cho bản mới lên thay: vẫn đổi được sau vài giây, ở mọi tab'(br) {
    const a = home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), site = await new Host(a).open(), p = await open(br, 'conban', {}, BARE, null, site), one = await held(p);
    await p.reload(); await p.waitForSelector('#hits li'); const q = await p.context().newPage(); await q.goto(site.url); await q.waitForSelector('#hits li');
    site.dir = b; await p.reload(); await p.waitForSelector('#status button');
    site.stuck = true; await p.evaluate(async () => { const c = await caches.open('trang'); for (const r of await c.keys()) if (r.url.includes('sample.webp')) await c.delete(r); fetch('sample.webp').catch(() => {}); }); while (site.stuck === true) await p.waitForTimeout(20); // bản cũ đang chờ một tệp mãi không về
    await p.click('#status button'); await says(p, '#status', /Đang đổi sang bản mới/);
    for (const t of [p, q]) await t.waitForFunction(v => document.documentElement.dataset.version !== v, one);
    site.stuck.destroy(); for (const t of [p, q]) { await t.waitForFunction(() => navigator.serviceWorker.controller); await t.waitForSelector('#hits li'); } // có service worker cầm lái: mọi tệp lấy từ một bản đã so mã băm
    assert.equal(await version(p), await version(q)); assert.deepEqual(await shelf(p), listed(b)); site.close(); await p.done();
  },
  async 'máy tính: bản mới tải xong từ lần trước thì lần mở sau tự đổi; mới đăng được nửa chừng thì vẫn dùng bản cũ nguyên vẹn'(br) {
    const a = home.dir, b = await publish(edit('js/ui/results.js', 'export', '/* bản sau */ export')), half = await publish(), site = await new Host(a).open(), p = await open(br, 'nuachung', {}, BARE, null, site), one = await held(p);
    fs.copyFileSync(`${b}/sw.js`, `${half}/sw.js`); fs.copyFileSync(`${b}/index.html`, `${half}/index.html`); // results.js trên máy chủ vẫn là tệp cũ
    site.dir = half; await p.reload(); await p.waitForSelector('#hits li'); assert.equal(await tried(p), 'redundant'); assert.equal(await version(p), one); assert.equal(await p.locator('#status button').count(), 0);
    site.dir = b; assert.equal(await tried(p), 'installed'); await p.reload(); await p.waitForFunction(v => document.documentElement.dataset.version !== v, one); await p.waitForSelector('#hits li');
    assert.deepEqual(await shelf(p), listed(b)); assert.equal(await p.locator('#status button').count(), 0); site.close(); await p.done();
  },
  async 'máy tính: bản mới hỏng ngay lúc mở thì tải lại là lấy thẳng từ máy chủ; kho đổi cách ghi thì tự sang bản đọc được'(br) {
    const a = home.dir, dead = await publish(edit('js/main.js', 'window.started();', 'throw new Error("hỏng");')), site = await new Host(a).open(), p = await open(br, 'banhong', {}, BARE, null, site); await held(p);
    await p.addInitScript(() => { const { unregister } = ServiceWorkerRegistration.prototype; ServiceWorkerRegistration.prototype.unregister = async function () { await new Promise(ok => { setTimeout(ok, 500); }); return unregister.call(this); }; }); // máy bận thì bỏ một bản cũng mất thời gian
    site.dir = dead; await p.reload(); await p.click('#status button'); await says(p, '#error', /Hãy tải lại trang/); p.errors.length = 0;
    site.dir = a; await p.click('#error button'); await p.waitForSelector('#hits li'); const one = await held(p); // nút trong trang phải bỏ xong bản hỏng rồi mới tải lại
    const next = await publish(dir => {
      edit('js/core/catalog.js', 'const FORMAT = 1;', 'const FORMAT = 2;')(dir); const f = `${dir}/data/manifest.json`, man = JSON.parse(fs.readFileSync(f)); fs.rmSync(f); fs.writeFileSync(f, JSON.stringify({ ...man, format: 2, built: man.built + 1 }));
    });
    await p.reload(); await p.waitForSelector('#hits li'); assert.equal(await version(p), one);
    site.dir = next; await p.reload(); await p.waitForFunction(v => document.documentElement.dataset.version !== v, one); await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error')); site.close(); await p.done();
  },
  async 'điện thoại: lưu mẫu từ ảnh và từ nến trực tiếp, mở lại trang vẫn tìm được bằng mẫu đó; đổi tên, xoá, hoàn tác'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], p = await open(br, 'mauluu', iphone, await market()), names = () => p.$$eval('#sv-list b', l => l.map(b => b.textContent)), top = () => text(p, '#hits li:first-child .where');
    const first = await top(); await p.tap('#save'); await says(p, '#saved', /^Đã lưu “Ảnh chart lúc .*”/); await p.tap('#save'); await says(p, '#saved', /đã lưu từ trước/);
    await p.tap('#src-live'); assert.ok(await p.isHidden('#saved'), 'đổi mẫu thì câu "đã lưu" của mẫu trước phải đi'); await says(p, '#lv-state', /Trực tiếp/); await p.tap('#lv-assets [data-asset="ETH"]'); await says(p, '#lv-price', /USDT/); await p.waitForSelector('#save:enabled'); await p.tap('#save'); await says(p, '#saved', /^Đã lưu “ETH 5 phút đến /);
    await p.tap('#saved button'); await p.waitForSelector('#sv-list li'); const all = await names(); assert.equal(all.length, 2); assert.match(all[0], /^ETH 5 phút/); assert.match(all[1], /^Ảnh chart/); assert.equal(await p.getAttribute('#sv-list li:first-child .pick', 'aria-pressed'), 'true', 'mẫu vừa lưu được chọn sẵn'); await noSideScroll(p); await p.snap('ds');
    await p.reload(); await p.waitForSelector('#sv-list li'); assert.deepEqual(await names(), all, 'mở lại trang thì mẫu vẫn còn, và trang vẫn ở mục Đã lưu');
    await p.focus('#sv-list li:nth-child(2) .pick'); await p.keyboard.press('Enter'); assert.ok(await p.evaluate(() => document.activeElement.matches('#sv-list li:nth-child(2) .pick[aria-pressed=true]')), 'chọn bằng bàn phím xong vẫn đứng ở mẫu đó'); await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForSelector('#hits li', { timeout: 60000 }); assert.equal(await top(), first, 'cùng mẫu thì phải ra cùng đoạn'); assert.match(await text(p, '#sum-from'), /Mẫu đã lưu: Ảnh chart/);
    await p.tap('#sv-list li:nth-child(2) [data-key^="name/"]'); assert.ok(await p.evaluate(() => document.activeElement.matches('#sv-list input'))); await p.fill('#sv-list input', '<b>Đáy</b> 2024'); await p.keyboard.press('Enter'); await says(p, '#sv-list li:nth-child(2) .pick b', /^<b>Đáy<\/b> 2024$/);
    assert.ok(await p.evaluate(() => document.activeElement.matches('#sv-list li:nth-child(2) .pick')), 'đổi tên xong vẫn đứng ở mẫu đó'); assert.ok(await p.isVisible('#hits li'), 'đổi tên không làm mất kết quả');
    await p.tap('#sv-list li:nth-child(2) [data-key^="drop/"]'); await says(p, '#sv-note', /Đã xoá “<b>Đáy<\/b> 2024”/); assert.equal((await names()).length, 1); assert.equal(await p.locator('#hits li').count(), 0, 'mẫu đổi thì kết quả của mẫu cũ phải đi');
    await p.tap('#sv-note button'); await p.waitForFunction(() => document.querySelectorAll('#sv-list li').length === 2); await p.done();
  },
  async 'máy tính: sao lưu mẫu ra tệp, xoá sạch dữ liệu của trang rồi khôi phục; tệp hỏng thì nói rõ và không nhận gì'(br) {
    const p = await open(br, 'saoluu', { viewport: { width: 1360, height: 860 }, acceptDownloads: true }); await p.click('#save'); await says(p, '#saved', /^Đã lưu/);
    await p.click('#tab-device'); await says(p, '#dv-samples', /Có 1 mẫu/); const [file] = await Promise.all([p.waitForEvent('download'), p.click('#dv-save')]); assert.match(file.suggestedFilename(), /^soi-nen-\d{4}-\d\d-\d\d\.json$/); const kept = fs.readFileSync(await file.path(), 'utf8'); await p.snap('man');
    await p.evaluate(async () => { for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name); for (const k of await caches.keys()) await caches.delete(k); localStorage.clear(); }); await p.reload(); await says(p, '#dv-samples', /Chưa có mẫu nào/); assert.ok(await p.isDisabled('#dv-save'));
    const give = body => p.setInputFiles('#dv-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(body) });
    await give(kept.slice(0, 500)); await says(p, '#dv-error', /không phải tệp sao lưu/); await give(kept.replace(/"px":\[[^,]+,/, '"px":[null,')); await says(p, '#dv-error', /hỏng ở mẫu thứ 1/); await says(p, '#dv-samples', /Chưa có mẫu nào/);
    await give(kept); await says(p, '#dv-note', /Đã nhận 1 mẫu/); assert.ok(await p.isHidden('#dv-error')); await says(p, '#dv-samples', /Có 1 mẫu/); await give(kept); await says(p, '#dv-note', /đã có sẵn cả 1 mẫu/);
    await p.click('#tab-match'); await p.click('#src-saved'); await p.waitForSelector('#sv-list li'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li', { timeout: 60000 }); assert.match(await text(p, '#hits li .where'), /BTC 4 giờ27\/10\/2024/); await p.done();
  },
  async 'máy tính: màn Trên máy nói đúng đang giữ bao nhiêu, kể lại từng chặng của lượt tìm, xoá nến xong tìm vẫn đúng'(br) {
    const p = await open(br, 'trenmay', { viewport: { width: 1360, height: 860 } }, await market()); await held(p); await p.click('#tf-sets button:nth-child(2)'); await p.click('#find'); await p.waitForSelector('#find', { state: 'hidden' }); await p.waitForSelector('#find', { state: 'visible', timeout: 60000 });
    const size = f => fs.statSync(path.join(WEB, 'data', f)).size, mb = [...new Set(p.bins)].reduce((s, f) => s + size(f), 0) / 1e6; assert.ok(mb > 1);
    await p.click('#tab-device'); await says(p, '#dv-held', /Đang giữ/); assert.equal((await text(p, '#dv-held')).match(/Đang giữ ([\d,]+) MB/)[1], mb.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })); assert.match(await text(p, '#dv-held'), /còn cho trang này khoảng [\d.,]+ [GM]B/);
    const facts = await text(p, '#dv-facts'); assert.match(facts, new RegExp(await version(p))); assert.match(facts, /mở được khi mất mạng/); assert.match(facts, /nhanh hơn giờ sàn 4(19,[5-9]|20,\d) giây/); assert.match(facts, /WebAssembly/);
    const found = await p.$$eval('#dv-notes li', l => l.map(x => x.textContent).find(t => /Tìm \d+ nến/.test(t))); assert.match(found, /chờ sàn [\d.]+ ms, quét [\d.]+ ms, nến sau đó [\d.]+ ms, vẽ [\d.]+ ms/); assert.match(found, /tải [\d.]+, mở nén [\d.]+, gộp [\d.]+, so [\d.]+/);
    const [, total] = found.match(/: ([\d,]+) giây/), laps = [...found.split('(')[0].matchAll(/([\d.]+) ms/g)].reduce((s, m) => s + +m[1].replace('.', ''), 0); assert.ok(Math.abs(laps / 1000 - +total.replace(',', '.')) < 0.06, found); await p.snap('man');
    await p.evaluate(() => { navigator.clipboard.writeText = async t => { window.copied = t; }; }); await p.click('#dv-copy'); await says(p, '#dv-note', /Đã chép/); assert.match(await p.evaluate(() => window.copied), /Bản của trang.*\n[^]*Tìm \d+ nến/);
    await p.click('#dv-wipe'); await says(p, '#dv-held', /Chưa giữ nến nào/); assert.ok(await p.isDisabled('#dv-wipe')); assert.equal(await p.evaluate(async () => (await (await caches.open('nen')).keys()).filter(r => r.url.includes('.bin')).length), 0);
    await p.click('#tab-match'); await says(p, '#tf-text', /cần tải/); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#find', { state: 'visible', timeout: 60000 }); assert.match(await text(p, '#hits li .where'), /BTC 4 giờ27\/10\/2024/); await p.done();
  },
  async 'máy tính: mở thẳng tới màn Kho nến hay Trên máy thì ở yên màn đó, về Đối chiếu thì ảnh mẫu mới được đọc'(br) {
    for (const [at, sel] of [['#kho-nen', '#candle h2'], ['#tren-may', '#dv-held']]) {
      const p = await open(br, 'thang', { viewport: { width: 1200, height: 800 } }, null, () => {}, home, at); await p.waitForSelector(sel); await p.waitForTimeout(1500);
      assert.equal(new URL(p.url()).hash, at); assert.ok(await p.isVisible(sel)); assert.equal(await p.locator('#hits li').count(), 0); await p.click('#tab-match'); await p.waitForSelector('#hits li'); await p.done();
    }
    await (await open(br, 'lac', {}, null, null, home, '#constructor')).done(); // địa chỉ lạ thì mở màn Đối chiếu, không ra trang trống
  },
  async 'máy tính: một mảng hỏng thì chỉ mảng đó dừng và nói ra, các mảng khác vẫn chạy, hết hỏng thì tự lành'(br) {
    // Điện thoại hết bộ nhớ dành cho hình vẽ: canvas còn đó nhưng xin ngữ cảnh vẽ thì được null.
    const p = await open(br, 'colap', { viewport: { width: 1360, height: 860 } }, await market(), p => p.addInitScript(() => { const { getContext } = HTMLCanvasElement.prototype; HTMLCanvasElement.prototype.getContext = function (...a) { return window.sick && this.closest(window.sick) ? null : getContext.apply(this, a); }; })), radar = () => p.$$eval('#radar-grid button:not(:disabled)', l => l.length);
    await p.waitForSelector('#hits li'); await p.evaluate(() => { window.sick = '#lv-chart'; }); await p.click('#src-live'); await says(p, '#by-live', /Phần này vừa gặp lỗi/); await p.waitForFunction(() => document.querySelectorAll('#radar-grid button:not(:disabled)').length > 15);
    await p.waitForTimeout(4500); assert.equal(await p.locator('#by-live .broken').count(), 1, 'hỏng nhiều nhịp vẫn chỉ một lời báo'); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); await p.waitForSelector('#hits li', { timeout: 60000 }); assert.ok(await radar() > 15); assert.ok(await p.isHidden('#error'));
    await p.click('#tab-device'); await p.waitForSelector('#dv-notes li'); assert.match(await text(p, '#dv-notes'), /Lỗi ở by-live: TypeError/); await p.click('#tab-match'); await p.evaluate(() => { window.sick = null; }); await p.waitForSelector('#by-live .broken', { state: 'detached' });
    await p.evaluate(() => { window.sick = '#hits'; }); await p.click('#find'); await says(p, '#summary', /Phần này vừa gặp lỗi/); await says(p, '#sum-text', /đoạn giống nhất/); await p.evaluate(() => { window.sick = null; document.querySelector('#summary .broken button')?.click(); }); await p.waitForSelector('#summary .broken', { state: 'detached' }); await p.done();
  },
  async 'hai khổ màn hình: đi bằng phím Tab thì chỗ đang đứng không bao giờ bị che'(br) {
    await Promise.all([{ viewport: { width: 1280, height: 720 } }, { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }].map(async opt => {
      const p = await open(br, `tab${opt.viewport.width}`, opt), at = async where => assert.deepEqual(await covered(p), [], `${opt.viewport.width}: ${where}`);
      await at('ảnh và kết quả'); await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await p.waitForSelector('#editor', { state: 'visible' }); await at('sửa nến');
      await p.click('#src-live'); await says(p, '#lv-price', /USDT/); await at('nến trực tiếp');
      await p.click('#tab-archive'); await p.waitForSelector('#candle h2'); await at('kho nến');
      await noSideScroll(p); await p.done();
    }));
  },
  async 'máy tính: chế độ tương phản cao của Windows: biểu đồ vẫn ra hình, nhìn ra nút đang chọn'(br) {
    const p = await open(br, 'tuongphan', { viewport: { width: 1280, height: 860 }, forcedColors: 'active' });
    const candles = await inks(p, 'up', 'down'), hues = async (sel, where) => { const all = await paints(p, sel); assert.ok(candles.every(c => all.includes(c)), `${where}: tìm ${candles.join(' và ')}, chỉ thấy ${all.slice(0, 5).join(' | ')}`); };
    const differ = async (a, b) => { const [x, y] = [(await legible(p, a)).base, (await legible(p, b)).base]; assert.ok(Math.max(x, y) / Math.min(x, y) >= 3, `nền của ${a} trông như ${b}`); };
    await hues('#hits canvas', 'kết quả'); await differ('#src-photo', '#src-live'); await differ('#tab-match', '#tab-archive'); await differ('#tf-chips [aria-pressed=true]', '#tf-chips [aria-pressed=false]'); await p.snap('ketqua');
    for (const b of ['#tab-match', '#tab-archive', '#src-photo', '#src-live', 'label[for=file]', '#crop', '#find', '#save', '#swap', '#sum-bar .u', '#sum-bar .d', '#sum-bar .n', '#hits .quiet']) assert.ok((await legible(p, b)).ok, `không đọc được chữ ở ${b}`);
    await p.click('#src-live'); await says(p, '#lv-price', /USDT/); await hues('#lv-chart', 'nến trực tiếp');
    await p.click('#tab-archive'); await p.waitForSelector('#candle h2'); await p.waitForTimeout(300); await hues('#chart tr:first-child td:nth-child(2) canvas', 'kho nến'); await differ('#ar-tfs [aria-pressed=true]', '#ar-tfs [aria-pressed=false]'); await p.snap('kho');
    await p.done();
  },
  async 'máy tính: bật nến dễ phân biệt thì nến tăng rỗng, nến giảm đặc ở mọi hình; tab khác đổi theo, mở lại vẫn nhớ'(br) {
    const wide = { viewport: { width: 1360, height: 860 } }, p = await open(br, 'nende', wide), q = await p.context().newPage(), on = (p, yes) => p.waitForFunction(yes => document.documentElement.hasAttribute('data-easy') === yes, yes);
    await offline(q); await q.goto(`${home.url}#tren-may`); await q.waitForSelector('#dv-easy'); assert.ok(!await q.isChecked('#dv-easy'));
    await p.click('#lasts [data-last="20"]'); await p.click('#find'); await says(p, '#hits .where', /Khớp dáng 20\/20/); const { px } = await cut('BTC', '4h', '2024-11-03T08:00Z', 40);
    // Xem tận nơi từng nến của đoạn đầu, chỉ xét nến có thân đủ cao: màu nến gặp đầu tiên khi đi từ mép trái vào, và màu ở giữa thân.
    const bodies = colors => p.$eval('#hits canvas', (c, [px, colors]) => {
      const k = c.width / c.clientWidth, g = c.getContext('2d'), h = c.clientHeight, step = c.clientWidth / 40, hi = Math.max(...px.filter((_, j) => j % 4 === 1)), lo = Math.min(...px.filter((_, j) => j % 4 === 2)), y = v => 6 + (hi - v) / (hi - lo) * (h - 12);
      const at = (x, y) => [...g.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data].slice(0, 3).join();
      return Array.from({ length: 40 }, (_, j) => ({ o: px[4 * j], c: px[4 * j + 3], x: (j + 0.5) * step })).filter(b => Math.abs(y(b.o) - y(b.c)) > 5).map(b => { const m = (y(b.o) + y(b.c)) / 2; const row = Array.from({ length: Math.floor(step) }, (_, x) => at(b.x - step / 2 + x + 0.5, m)); return { up: b.c > b.o, back: b.x > c.clientWidth / 2 ? 'veil' : 'panel', edge: row.find(v => colors.includes(v)), mid: at(b.x + 2, m) }; });
    }, [px, colors]);
    const check = async open => { const [up, down, panel, veil] = await inks(p, 'up', 'down', 'panel', 'veil'), all = await bodies([up, down]); assert.ok(all.filter(b => b.up).length > 5 && all.filter(b => !b.up).length > 5);
      for (const b of all) { assert.equal(b.edge, b.up ? up : down); assert.equal(b.mid, !b.up ? down : !open ? up : { panel, veil }[b.back], JSON.stringify(b)); } return [up, down]; };
    const plain = await check(false); await q.check('#dv-easy'); await on(p, true); const easy = await check(true); assert.notDeepEqual(easy, plain); await p.snap('ketqua');
    await p.click('#save'); await p.click('#src-saved'); await p.waitForSelector('#sv-list .thumb'); const [inner, rim] = await p.$eval('#sv-list .thumb .u:not([vector-effect])', b => [getComputedStyle(b).fill, getComputedStyle(b).stroke].map(v => v.match(/\d+/g).join())); assert.deepEqual([inner, rim], [(await inks(p, 'veil'))[0], easy[0]]);
    await p.click('#tab-archive'); await p.waitForSelector('#candle h2'); await p.waitForTimeout(300); const chart = '#chart tr:first-child td', body = await paints(p, `${chart}:nth-child(2) canvas`);
    assert.ok(easy.every(c => body.includes(c)) && !plain.some(c => body.includes(c)), body.join(' | ')); assert.ok((await paints(p, `${chart}:nth-child(3) canvas`, 1000)).includes((await inks(p, 'ink'))[0]), 'nhãn giá cuối phải có nền'); await p.snap('kho');
    await p.reload(); await on(p, true); await p.click('#tab-device'); await p.waitForSelector('#dv-easy'); assert.ok(await p.isChecked('#dv-easy')); await p.uncheck('#dv-easy'); await on(q, false); await p.done();
    const s = await open(br, 'dam', { ...wide, contrast: 'more' }); await on(s, true); await s.click('#tab-device'); await s.waitForSelector('#dv-easy'); assert.ok(await s.isChecked('#dv-easy'), 'máy để tương phản cao thì bật sẵn'); await s.uncheck('#dv-easy'); await on(s, false); await s.reload(); await on(s, false); await s.done();
  },
  // CLS của Core Web Vitals. Tệp nào cũng tới chậm để thấy đủ các bước nửa chừng, thứ mà ở máy chủ ngay cạnh thì gộp lại trong một khung hình.
  async 'hai khổ màn hình: mạng chậm, mở trang, đọc ảnh, tìm, qua từng màn mà trang không nhảy'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'];
    const early = fs.readFileSync(path.join(home.dir, 'index.html'), 'utf8').match(/data-next="([^"]*)"/)[1].split(' ').map(f => `js/${f}.js`);
    await Promise.all([['điện thoại', phone], ['máy tính', { viewport: { width: 1360, height: 860 } }]].map(async ([who, opt]) => {
      const asked = new Set(); let late;
      const site = await market(), p = await open(br, 'nhay', { ...opt, serviceWorkers: 'block' }, site, async p => {
        p.on('request', q => asked.add(q.url().slice(home.url.length))); p.on('requestfinished', q => { if (q.url().endsWith('js/main.js')) late ??= early.filter(f => !asked.has(f)); }); // main.js về tới nơi thì mọi tệp nó cần phải được xin cả rồi
        await p.route(u => u.origin === new URL(home.url).origin, async r => { await new Promise(ok => { setTimeout(ok, /sample|manifest|js.ui/.test(r.request().url()) ? 250 : 60); }); await r.continue().catch(() => {}); });
        await p.addInitScript(() => { window.jumps = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.jumps.push([+e.value.toFixed(4), e.sources.map(s => s.node?.id || s.node?.className || s.node?.nodeName).join(' ')]); }).observe({ type: 'layout-shift', buffered: true }); });
      });
      const still = async where => { await p.waitForTimeout(400); const all = await p.evaluate(() => window.jumps.splice(0)), sum = all.reduce((s, x) => s + x[0], 0); assert.ok(sum <= 0.01, `${who}, ${where}: trang nhảy ${sum.toFixed(3)}, ở ${JSON.stringify(all)}`); };
      await p.waitForSelector('#hits li', { timeout: 30000 }); assert.deepEqual(late, [], `${who}: mã phải được xin một lượt, không chờ từng bậc import`); await p.waitForFunction(() => document.querySelectorAll('#radar-grid button:not(:disabled)').length > 15); await still('mở trang, đọc ảnh mẫu, tìm lần đầu');
      await p.click('#find'); await p.waitForSelector('#find', { state: 'visible', timeout: 60000 }); await still('bấm tìm');
      await p.click('#src-live'); await says(p, '#lv-state', /Trực tiếp/); await still('nến trực tiếp');
      await p.evaluate(() => { location.hash = '#kho-nen'; }); await p.waitForSelector('#candle h2'); await still('kho nến');
      await p.evaluate(() => { location.hash = '#tren-may'; }); await p.waitForSelector('#dv-facts dd'); await still('trên máy');
      await p.done();
    }));
  },
  async 'điện thoại: đang bật tiết kiệm dữ liệu thì không tự tải nến, bấm tìm mới tải'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], p = await open(br, 'tietkiem', phone, null, p => p.addInitScript(() => { Object.defineProperty(NetworkInformation.prototype, 'saveData', { get: () => true }); }));
    await says(p, '#read-count', /Đọc được 64 nến/); await p.waitForTimeout(1000); assert.deepEqual(p.bins, []); assert.match(await text(p, '#sum-title'), /Chưa có kết quả/);
    await p.tap('#tf-sets [data-set="0"]'); await p.tap('#find'); await p.waitForSelector('#hits li'); assert.ok(p.bins.length); await p.done();
  },
  async 'máy tính: mỗi đoạn ghi rõ khớp dáng mấy nến, vạch dưới đáy hình đúng bằng số nến trái dáng; kho nến gọi đúng tên dáng từng nến'(br) {
    const { shapes, named } = await import('./oracle.js'), p = await open(br, 'dang', { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 }); await p.waitForSelector('#hits li');
    // In ra thì hình nào cũng được vẽ. Đếm vạch ở hàng điểm ảnh sát đáy, trong phần của đoạn giống.
    const cards = await p.evaluate(() => { dispatchEvent(new Event('beforeprint')); return [...document.querySelectorAll('#hits li')].map(li => {
      const c = li.querySelector('canvas'), row = c.getContext('2d').getImageData(0, c.height - 3, c.width, 1).data, on = Array.from({ length: Math.floor(c.width / 2) - 4 }, (_, x) => row[4 * x + 3] > 128);
      return { fit: li.querySelector('.where').innerText.match(/Khớp dáng (\d+)\/(\d+)/).slice(1).map(Number), ticks: on.filter((v, x) => v && !on[x - 1]).length, say: c.getAttribute('aria-label') };
    }); });
    assert.equal(cards.length, 20); for (const { fit: [ok, n], ticks, say } of cards) { assert.equal(n, 64); assert.equal(ticks, n - ok); assert.ok(say.includes(`khớp dáng ${ok}/64 nến`) && /trái dáng ở nến \d/.test(say) === ok < n, say); }
    const clean = cards.filter(c => !c.ticks).length; assert.ok(cards[0].ticks === 0 && clean < 20, 'ảnh mẫu cắt từ kho nên đoạn đầu phải khớp hết, và phải có đoạn để thử vạch'); assert.ok((await text(p, '#sum-shape')).startsWith(`${clean} đoạn không có nến nào trái dáng`));
    // Đi từng nến bằng bàn phím, chép lại bốn giá hiện ra rồi tự gọi tên bằng trọng tài. steps nến đầu chỉ để lấy đà.
    const read = () => p.evaluate(() => { const v = Object.fromEntries([...document.querySelectorAll('#candle dl div')].map(d => [...d.children].map(x => x.textContent))); return { px: ['Mở', 'Cao', 'Thấp', 'Đóng'].map(k => +v[k].replace(/\D/g, '')), shape: document.querySelector('#candle h2 small:last-child').textContent }; });
    const walk = async n => { const out = [await read()]; while (out.length < n) { await p.keyboard.press('ArrowRight'); out.push(await read()); } return out; };
    await p.locator('#hits li').nth(1).locator('button').click(); await p.waitForSelector('#candle h2'); await p.mouse.move(0, 0); await p.focus('#chart'); const own = await walk(64);
    shapes(own.flatMap(c => c.px)).forEach((x, k) => assert.equal(own[k].shape, `Dáng: ${named(x)} (so với cả đoạn giống)`, `nến ${k + 1} của đoạn giống`));
    await p.click('#ar-tfs [data-tf="1d"]'); await p.fill('#ar-date', '2021-04-01'); await p.click('#ar-go button'); await says(p, '#candle', /^01\/04\/2021/); await p.mouse.move(0, 0); await p.focus('#chart'); const free = await walk(100), seen = new Set();
    for (let k = 19; k < 100; k++) { const want = named(shapes(free.slice(k - 19, k + 1).flatMap(c => c.px)).at(-1)); assert.equal(free[k].shape, `Dáng: ${want} (so với 20 nến gần nhất)`); want.split(', ').forEach(s => seen.add(s)); }
    assert.ok(seen.size > 6, [...seen].join(' | ')); await p.done();
  },
  async 'máy tính: đi từng nến bằng phím mũi tên qua mép biểu đồ không bỏ sót nến nào, chữ thập đứng đúng nến đang tả'(br) {
    const p = await open(br, 'tungnen', { viewport: { width: 900, height: 860 } }); await p.click('#tab-archive'); await p.waitForSelector('#candle h2');
    await p.fill('#ar-date', '2021-04-01'); await p.click('#ar-go button'); await says(p, '#candle', /^01\/04\/2021/); await p.mouse.move(0, 0); await p.focus('#chart');
    const date = async () => (await text(p, '#candle h2')).slice(0, 10).split('/').reverse().join('-'), step = async key => { await p.keyboard.press(key); await p.waitForTimeout(40); }; // bấm nhanh như người thật
    for (let k = 1; k <= 80; k++) { await step('ArrowRight'); assert.equal(await date(), new Date(Date.UTC(2021, 3, 1 + k)).toISOString().slice(0, 10)); }
    // Vạch đứng của chữ thập: vừa cuộn xong mà nó lệch nến thì lùi một nến sẽ nhảy hai khoảng.
    const line = () => p.evaluate(() => { const c = [...document.querySelectorAll('#chart tr:first-child td:nth-child(2) canvas')].at(-1), { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height), sum = Array(c.width).fill(0); for (let i = 3; i < data.length; i += 4) if (data[i]) sum[(i >> 2) % c.width]++; return sum.indexOf(Math.max(...sum)); });
    const at = [await line()]; for (let k = 0; k < 2; k++) { await step('ArrowLeft'); at.push(await line()); }
    assert.ok(Math.abs(at[0] - 2 * at[1] + at[2]) <= 1 && at[0] > at[1], `vạch đứng ở ${at}`); await p.done();
  },
  async 'điện thoại: hàng khung giờ trượt ngang: chạm vào nút mới ló ra một phần vẫn trúng nút đó; danh mục kho chỉ xin một lần'(br) {
    const ask = [], p = await open(br, 'truotngang', { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true }, BARE, p => p.on('request', r => { if (r.url().endsWith('manifest.json')) ask.push(r.url()); }));
    await p.waitForSelector('#hits li'); assert.equal(ask.length, 1); await p.tap('#tab-archive'); await p.waitForSelector('#candle h2');
    const at = await p.$$eval('#ar-tfs button', all => { const box = all[0].parentElement; box.scrollLeft = 0; const b = all.find(b => b.getBoundingClientRect().right > innerWidth), r = b.getBoundingClientRect(); box.scrollLeft = r.left - innerWidth + 12; return { tf: b.dataset.tf, seen: innerWidth - b.getBoundingClientRect().left, y: r.top + r.height / 2 }; });
    assert.equal(Math.round(at.seen), 12, 'hàng nút phải tràn tới sát mép màn hình'); await p.touchscreen.tap(316, at.y); await p.waitForSelector(`#ar-tfs [data-tf="${at.tf}"][aria-pressed=true]`);
    // Nút có khi nằm vừa khít mép màn hình, nên phải có mép mờ mới biết là còn nút khuất. Không còn thì không mờ.
    const edges = async at => p.$eval('#ar-tfs', async (b, at) => { b.scrollLeft = at; await new Promise(ok => { requestAnimationFrame(() => requestAnimationFrame(ok)); }); const s = getComputedStyle(b); return s.maskImage.includes('gradient') && [s.getPropertyValue('--from'), s.getPropertyValue('--to')]; }, at);
    for (const width of [320, 360, 390, 430, 768]) { await p.setViewportSize({ width, height: 700 }); assert.deepEqual([await edges(0), await edges(1e4)], [['0px', '32px'], ['32px', '0px']], `${width}`); }
    await p.done();
  },
  async 'điện thoại: chỉ vẽ những hình gần tầm mắt, cuộn tới đâu thấy hình tới đó, in ra thì đủ cả'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], p = await open(br, 'luoi', phone);
    const drawn = () => p.$$eval('#hits canvas', all => all.map(c => c.width > 1 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v)).map(Number).join('')), wait = re => p.waitForFunction(r => new RegExp(r).test([...document.querySelectorAll('#hits canvas')].map(c => +(c.width > 1)).join('')), re.source);
    await p.evaluate(() => scrollTo(0, 0)); await wait(/0{16}$/); assert.match(await drawn(), /^1{0,4}0{16,}$/);
    await p.locator('#hits li').nth(10).scrollIntoViewIfNeeded(); await wait(/^0{4,}1+0{4,}$/); assert.match(await drawn(), /^0{4,}1{3,9}0{4,}$/, 'hình đã đi xa thì trả lại bộ nhớ');
    // Màn hình này một điểm trang là 2,625 điểm ảnh, vậy mà cạnh nến vẫn phải khít điểm ảnh: phần "sau đó" chỉ có đúng hai màu nến, không có màu pha nào ở rìa.
    const mixed = await p.$$eval('#hits canvas', (all, [up, down]) => all.filter(c => c.width > 1).map(c => { const x = Math.ceil(c.width / 2) + 2, { data: d } = c.getContext('2d').getImageData(x, 0, c.width - x, c.height); let ok = 0, bad = 0; for (let i = 0; i < d.length; i += 4) { const [r, g, b] = d.subarray(i, i + 3); if (Math.max(r, g, b) - Math.min(r, g, b) > 24) [up, down].includes(`${r},${g},${b}`) ? ok++ : bad++; } return [ok > 500, bad]; }), await inks(p, 'up', 'down'));
    assert.ok(mixed.length > 2); for (const m of mixed) assert.deepEqual(m, [true, 0], 'nến bị nhoè');
    // Dải nền xám của đoạn khớp phải đổi theo giao diện: nhạt khi nền sáng, đậm khi nền tối.
    const grey = () => p.$$eval('#hits canvas', all => { const c = all.find(c => c.width > 1), { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height), v = []; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) < 24) v.push(data[i]); return v.reduce((s, x) => s + x, 0) / v.length; });
    const day = await grey(); await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(100); assert.match(await drawn(), /^0{4,}1{3,9}0{4,}$/); const night = await grey(); assert.ok(night < day - 60, `xám ${day.toFixed(0)} thành ${night.toFixed(0)}`);
    await p.evaluate(() => { dispatchEvent(new Event('beforeprint')); }); assert.equal(await drawn(), '1'.repeat(20)); await p.done();
  },
  async 'điện thoại: chọn nến trực tiếp, tìm, giao diện tối'(br) {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13'], site = await market(), p = await open(br, 'dttructiep', { ...iphone, colorScheme: 'dark' }, site);
    await p.tap('#src-live'); await p.tap('#lv-assets [data-asset="LINK"]'); await p.tap('#lv-tfs [data-tf="15m"]'); await p.tap('#lv-lens [data-len="60"]');
    await p.waitForFunction(() => document.getElementById('lv-state').textContent === 'Trực tiếp' && !document.getElementById('find').disabled);
    await p.tap('#tf-sets button:nth-child(1)'); await p.tap('#find'); await p.waitForSelector('#hits li'); assert.match(await text(p, '#sum-from'), /60 nến LINK 15 phút/);
    await p.waitForTimeout(700); await p.snap('ketqua'); await noSideScroll(p); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200); await p.snap('chon');
    await p.tap('#lv-tfs [data-tf="1w"]'); await p.reload(); await p.waitForFunction(() => /USDT/.test(document.getElementById('lv-price').textContent)); assert.ok(await inView(p, '#lv-tfs [data-tf="1w"]'), 'thấy được khung đã nhớ');
    await p.tap('#tab-archive'); await p.waitForSelector('#candle h2'); await p.tap('#tab-match'); await p.waitForSelector('#lv-tfs', { state: 'visible' }); assert.ok(await inView(p, '#lv-tfs [data-tf="1w"]')); await p.done();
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
for (const [name, opt] of Object.entries({ 'máy tính': { viewport: { width: 1360, height: 860 } }, 'điện thoại': (({ defaultBrowserType, ...x }) => x)(devices['iPhone 13']) })) for (const [look, colorScheme] of [['sáng', 'light'], ['tối', 'dark']])
  tests[`${name}: mọi màn đạt chuẩn tiếp cận, giao diện ${look}`] = async br => {
    const p = await open(br, `axe-${colorScheme}`, { ...opt, colorScheme }, await market());
    await p.focus('#shot'); await p.keyboard.press('ArrowRight'); await p.selectOption('#ahead', '20'); await says(p, '#sum-text', /20 nến sau đó/); await fair(p, 'ảnh, sửa nến, kết quả');
    await p.setInputFiles('#file', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await says(p, '#error', /Không mở được/); await fair(p, 'báo lỗi');
    await p.click('#src-live'); await says(p, '#lv-state', /Trực tiếp/); await p.waitForFunction(() => document.querySelectorAll('#radar-grid button:not(:disabled)').length > 15); await fair(p, 'nến trực tiếp');
    await p.click('#tab-archive'); await p.waitForSelector('#candle h2'); await fair(p, 'kho nến');
    await p.click('#tab-match'); await p.waitForSelector('#save:enabled'); await p.click('#save'); await says(p, '#saved', /Đã lưu/); await fair(p, 'vừa lưu mẫu'); await p.click('#src-saved'); await p.waitForSelector('#sv-list li'); await fair(p, 'mẫu đã lưu'); await p.click('#sv-list [data-key^="name/"]'); await fair(p, 'đổi tên mẫu');
    await p.click('#tab-device'); await says(p, '#dv-held', /Đang giữ/); await fair(p, 'trên máy');
    await p.done();
  };
for (const prefs of [{ tfs: '1h' }, { tfs: { a: 1 }, assets: 'BTC' }, { tfs: ['constructor', 7], assets: ['toString', null] }, { mode: 'live', live: { tf: '7m', asset: 'DOGE' } }, { mode: 'live', live: { len: 'abc' } }, { mode: 'live', live: { len: 9999, feedOf: 1, stores: 2 } }, { mode: ['live'], auto: 'có', live: 5 }])
  tests[`máy tính: cài đặt lưu trong máy bị hỏng vẫn dùng được: ${JSON.stringify(prefs)}`] = async br => {
    const p = await open(br, 'hong', {}, await market(), p => p.addInitScript(x => { for (const [k, v] of Object.entries(x)) localStorage.setItem(`nen.${k}`, JSON.stringify(v)); }, prefs));
    if (prefs.mode === 'live') { await says(p, '#lv-price', /USDT/); await p.click('#tf-sets button:nth-child(1)'); await p.click('#find'); }
    await p.waitForSelector('#hits li'); assert.ok(await p.isHidden('#error')); await p.done();
  };

// Mỗi nhân một kịch bản một lúc: mở hết cùng lúc thì trang nào cũng chậm và bài thử hỏng oan.
(async () => {
  home = await new Host(await publish()).open();
  const br = await chromium.launch(), queue = Object.entries(tests).filter(([n]) => !only || n.includes(only)), total = queue.length; let bad = 0;
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism()) }, async () => {
    for (let next; (next = queue.shift());) {
      const [name, f] = next, t = Date.now(), took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
      try { await f(br); console.log(`ok ${took()} ${name}`); } catch (e) { bad++; console.log(`HỎNG ${took()} ${name}\n${e.stack.split('\n').slice(0, 6).join('\n')}`); }
    }
  }));
  await br.close(); for (const h of Host.all) h.close(); fs.rmSync(TMP, { recursive: true }); process.exitCode = bad || !total ? 1 : 0;
  console.log(total ? `${total - bad} kịch bản đạt, ${bad} hỏng` : `không có kịch bản nào tên có "${only}"`);
})();

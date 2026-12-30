// Thử toàn bộ thao tác trong trình duyệt thật, khổ máy tính và điện thoại.   node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên] [chromium | firefox | webkit]
const { AsyncLocalStorage } = require('node:async_hooks');
const { devices, ...engines } = require('playwright'), assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { WEB, WHO, Host, publish, publishDist, enter, ran, close } = require('./site.cjs');
const FX = path.resolve(__dirname, 'fixtures'), OUT = process.argv[2], ENGINE = process.argv[4] || 'chromium';
const TRACE_DIR = path.resolve(__dirname, '..', 'test-results'), TRACE_FORCE = process.env.E2E_TRACE === '1', TRACE_OFF = process.env.E2E_TRACE === '0', activeTraces = new AsyncLocalStorage();
const traceSlug = s => s.replaceAll(/[đĐ]/g, 'd').normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').replaceAll(/[^a-zA-Z0-9_-]+/g, '-').replaceAll(/^-|-$/g, '').slice(0, 64) || 'case';
let home; // máy chủ chung của các kịch bản: trang đã đóng dấu như lúc đăng thật
const MAN = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json'))).assets, API = 'https://data-api.binance.vision/**', M = 60000;
// Không bài nào gọi Binance thật: hoặc chặn hẳn, hoặc trả lời bằng sàn giả. Lời gọi nào lọt qua cũng chỉ tới một cổng không ai nghe.
const NOWHERE = { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' };
const offline = p => p.route(API, r => r.abort());
// n nến của kho, từ nến chứa thời điểm iso. -> { at, px }
async function cut(asset, tf, iso, n) {
  const { decode } = await import('../web/js/core/codec.js');
  const { fold, slot, timeOf, weave } = await import('../web/js/core/frame.js');
  const a = MAN[asset], m = a.tf[tf], at = slot(m, Date.parse(iso));
  if (m.blocks.length > 0) {
    const b = m.blocks[Math.floor(at / 262144)], o = at % 262144;
    const { px } = decode(fs.readFileSync(path.join(WEB, 'data', b.file)), b.hash);
    return { at, px: [...px.subarray(4 * o, 4 * (o + n))].map(v => v / 10 ** a.digits) };
  }
  const base = a.tf[m.derivedFrom];
  const startFine = Math.max(0, slot(base, timeOf(m, at)));
  const endFine = Math.min(base.count, slot(base, timeOf(m, at + n) - 1) + 1);
  const b0 = Math.floor(startFine / 262144), b1 = Math.floor((endFine - 1) / 262144);
  const parts = [];
  for (let k = b0; k <= b1; k++) {
    const blk = base.blocks[k], dec = decode(fs.readFileSync(path.join(WEB, 'data', blk.file)), blk.hash);
    const baseFirst = k * 262144, take = Math.min(dec.n, Math.max(0, endFine - baseFirst)), aOff = Math.max(0, startFine - baseFirst);
    parts.push(fold({ first: baseFirst + aOff, px: dec.px.subarray(4 * aOff, 4 * take), idle: dec.idle.subarray(aOff, take) }, base, m));
  }
  const { px } = weave(parts, at, n, m.seam ? { at: m.binanceFrom - 1, px: m.seam } : null);
  return { at, px: [...px].map(v => v / 10 ** a.digits) };
}
// Sàn giả: giờ sàn dừng ở 100 giây trước khi nến 5 phút (và 15 phút) đóng, còn đồng hồ máy người xem chạy nhanh 7 phút.
async function market() {
  const { FakeBinance } = await import('./fake-binance.js'), t0 = Date.now(), end = Math.ceil(Math.max(...Object.values(MAN).map(a => a.tf['1m'].end)) / (15 * M)) * 15 * M + 15 * M - 100000;
  const x = new FakeBinance({ assets: MAN }, () => end + x.skip + Date.now() - t0);
  Object.assign(x, { skip: 0, down: false, lag: 0, clock: end + 7 * M }); // lag: sàn trả lời chậm mấy mili giây
  x.attach = async p => { await p.clock.install({ time: x.clock }); await x.serve(p); };
  x.serve = async p => {
    await p.route(API, async r => { if (x.lag) await new Promise(ok => { setTimeout(ok, x.lag); }); if (x.down) return r.abort(); const { status, body } = x.reply(new URL(r.request().url())); return r.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } }); });
  };
  // Cả sàn lẫn máy người xem cùng nhảy tới. Người xem vẫn ngồi đó, thỉnh thoảng chạm vào máy: không ai chạm trong 30 phút thì trang tự khoá.
  x.forward = async (p, ms) => { for (let left = ms; left > 0; left -= 20 * M) { const jump = Math.min(left, 20 * M); await p.keyboard.press('Shift'); x.skip += jump; await p.clock.fastForward(jump); } };
  return x;
}

// Tín hiệu mà trang phải ghi cho mẫu trực tiếp lúc này, đọc từ chính nến của sàn giả và nến 8 giờ của kho. -> [[tên, giá trị], ...]
async function told(site, asset, tf) {
  const { LEAD, place, read } = await import('../web/js/core/context.js'), { signs } = await import('../web/js/ui/format.js'), { digits, tf: { [tf]: { start, step }, '8h': eight } } = MAN[asset];
  const row = (k, i) => site.candle(asset, k, i).slice(1, 5), whole = a => a.map(v => Math.round(v * 10 ** digits)), end = site.slot(asset, tf, site.now()), first = end - LEAD - 1;
  const now = site.slot(asset, '8h', start + (end - 1) * step), from = now - 6, filed = await cut(asset, '8h', new Date(eight.start + from * eight.step).toISOString(), Math.min(6, eight.count - from));
  const sessions = whole([...filed.px, ...Array.from({ length: Math.max(0, now - eight.count) }, (_, k) => row('8h', eight.count + k)).flat()]); // những phiên đã đóng, phần kho chưa có thì của sàn
  const facts = read(whole(Array.from({ length: LEAD + 1 }, (_, k) => row(tf, first + k)).flat()), LEAD, place({ tf, start, step, first, eight: { start: eight.start + from * eight.step, px: sessions } }));
  return signs(facts, tf, 0).map(([name, text]) => [name, name.startsWith('Giờ') ? new Date(start + end * step + 7 * 60 * M).toISOString().slice(11, 16) : text]);
}

// first(p): việc cần làm trước khi trang mở, ví dụ chặn một tệp. host: máy chủ riêng, khi kịch bản cần đổi bản hay cắt mạng. opt.stranger: không tự đăng nhập.
async function open(br, name, { stranger = false, ...opt }, site, first, host = home, at = '') {
  if (ENGINE === 'firefox') { opt = { ...opt }; delete opt.isMobile; } // Firefox của Playwright không có kiểu điện thoại, chỉ có khổ màn hình và ngón tay
  const ctx = await br.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', proxy: NOWHERE, ...opt }), p = await ctx.newPage(); if (!stranger) await ctx.addInitScript(enter, WHO);
  const store = activeTraces.getStore();
  let tracing = false;
  if (store?.trace) { await ctx.tracing.start({ screenshots: true, snapshots: true }); tracing = true; }
  const traceRec = {
    ctx,
    name,
    async stop(savePath) {
      if (!tracing) return;
      tracing = false;
      if (savePath) {
        fs.mkdirSync(TRACE_DIR, { recursive: true });
        await ctx.tracing.stop({ path: savePath });
      } else {
        await ctx.tracing.stop();
      }
    },
  };
  ctx.on('close', () => { tracing = false; store?.bag.delete(traceRec); });
  store?.bag.add(traceRec);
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
  if (!first && !stranger) await opened(p);
  p.snap = s => OUT && p.screenshot({ path: `${OUT}/${name}-${s}.png` });
  p.done = async () => { assert.deepEqual(p.errors, []); store?.bag.delete(traceRec); await traceRec.stop(); await ctx.close(); };
  p.name = name;
  return p;
}
const upload = async (p, f) => { await p.setInputFiles('#file', path.join(FX, f)); await p.waitForSelector('#by-photo', { state: 'visible' }); await p.waitForFunction(() => document.getElementById('shot-wait').hidden); };
const opened = p => p.waitForFunction(() => document.getElementById('scope-summary')?.textContent.trim().length > 0);
const openScan = async (p, { sample = true } = {}) => {
  await opened(p); if (await p.locator('#by-photo').isHidden()) await p.click('#src-photo');
  await p.waitForSelector('#by-photo', { state: 'visible' });
  await p.waitForSelector('#scan-ai-input', { state: 'visible' });
  await p.waitForFunction(() => document.getElementById('shot-wait').hidden);
  if (sample && !await p.evaluate(() => /nến/.test(document.getElementById('read-count').textContent))) {
    await p.setInputFiles('#file', path.join(WEB, 'sample.webp'));
    await p.waitForFunction(() => document.getElementById('shot-wait').hidden && /nến/.test(document.getElementById('read-count').textContent));
  }
};
const openStudio = async p => {
  if (await p.locator('#scope-pop.is-open').isVisible()) await p.keyboard.press('Escape');
  if (await p.locator('#photo-studio').isHidden()) await p.click('#photo-edit-btn');
  await p.waitForSelector('#photo-studio', { state: 'visible' });
};
const aiFind = async p => {
  if (await p.locator('#scope-pop.is-open').isVisible()) await p.keyboard.press('Escape');
  const btn = p.locator('button[data-ai-act="find"]').last();
  await btn.waitFor({ state: 'visible' });
  await btn.click();
};
const aiDone = p => p.waitForSelector('#scan-ai-prog', { state: 'hidden', timeout: 90000 });
const ready = p => p.waitForSelector('#find:enabled', { state: 'attached' }); // trang đã mở xong và tìm được
// Vân tay của phần [từ, tới) chiều cao mỗi hình, tính bằng điểm của trang từ đáy lên: hình đổi thì số đổi. Hàng giờ dưới chân hình cao từ 22 tới 36.
const prints = (p, sel, from = 0, to = Infinity) => p.$$eval(sel, (all, [from, to]) => all.map(c => { const k = c.width / c.clientWidth, z = Math.round(c.height - from * k), a = Math.max(0, Math.round(c.height - to * k)); let h = 7; for (const v of new Uint32Array(c.getContext('2d').getImageData(0, a, c.width, z - a).data.buffer)) h = Math.imul(h ^ v, 16777619); return h; }), [from, Math.min(to, 1e6)]);
// Ngón tay thật của Chromium: đi từ [x, y] này tới [x, y] kia. Nhiều ngón: đưa vào nhiều cặp.
const fingers = async p => {
  const cdp = await p.context().newCDPSession(p), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  return async (...paths) => { const at = f => paths.map(([[x0, y0], [x1, y1]]) => [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]); for (let k = 1; k <= paths.length; k++) await touch('touchStart', at(0).slice(0, k)); for (let k = 1; k <= 8; k++) { await touch('touchMove', at(k / 8)); await p.waitForTimeout(8); } await touch('touchEnd', []); };
};
const settle = async (p, look) => { for (let was = null, now = JSON.stringify(await look()); was !== now;) { await p.waitForTimeout(250); was = now; now = JSON.stringify(await look()); } return look(); }; // đợi hình trôi hết đà
const noSideScroll = async p => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'trang bị tràn ngang');
// Ảnh PNG. Không đưa điểm ảnh thì được ảnh một màu: tệp bé tí mà mở ra thì khổng lồ.
const png = ({ width: w, height: h, data }) => {
  const u32 = (...a) => { const b = Buffer.alloc(4 * a.length); a.forEach((v, i) => b.writeUInt32BE(v, 4 * i)); return b; }, chunk = (kind, data) => { const b = Buffer.concat([Buffer.from(kind), data]); return Buffer.concat([u32(data.length), b, u32(zlib.crc32(b))]); };
  const rows = data ? Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.from([0, ...data.subarray(4 * w * y, 4 * w * (y + 1))]))) : Buffer.alloc((Math.ceil(w / 8) + 1) * h);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', Buffer.concat([u32(w, h), Buffer.from(data ? [8, 6, 0, 0, 0] : [1, 0, 0, 0, 0])])), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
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
// Đi hết màn hình bằng phím Tab. -> những chỗ mà cái đang được chọn bị che, dù chỉ một góc (WCAG 2.4.11 và 2.4.12; axe không kiểm được)
const covered = async p => {
  const bad = [], seen = new Set(); await p.evaluate(() => { const a = Object.assign(document.createElement('b'), { tabIndex: -1 }); document.body.prepend(a); a.focus(); a.remove(); scrollTo(0, 0); }); // bắt đầu từ đầu trang
  for (let k = 0; k < 160; k++) {
    await p.keyboard.press('Tab');
    const v = await p.evaluate(async () => {
      await new Promise(ok => { requestAnimationFrame(ok); }); let e = document.activeElement; if (e === document.body) return null;
      const name = e.id || `${e.closest('[id]').id} ${e.textContent.slice(0, 16)}`; if (e.matches('#file')) e = e.nextElementSibling;
      const r = e.getBoundingClientRect(), y = Math.min(r.height, 60); // khối cao hơn cả màn hình thì chỉ cần thấy phần đầu
      return { name, ok: [[0.1, 0.15], [0.9, 0.15], [0.5, 0.5], [0.1, 0.85], [0.9, 0.85]].every(([a, b]) => { const t = document.elementFromPoint(r.left + a * r.width, r.top + b * y); return t && (e.contains(t) || t.contains(e)); }) };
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
const inks = (p, ...names) => p.evaluate(names => { const i = document.createElement('i'); document.body.append(i); i.style.forcedColorAdjust = 'none'; const out = names.map(n => { i.style.color = `var(--${n})`; return getComputedStyle(i).color.match(/\d+/g).join(); }); i.remove(); return out; }, names);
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
    const { drawChart } = await import('./draw-chart.js'), { px, at } = await cut('BTC', '4h', '2021-09-03T00:00Z', 95), low = Math.min(...px), k = 600 / (Math.max(...px) - low), v = px.map(x => Math.round((x - low) * k));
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
    const { timeOf } = await import('../web/js/core/frame.js');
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
    const { defaultBrowserType, ...phone } = devices['Pixel 7'], site = await new Host(home.dir).open(), p = await open(br, 'caidat', phone, BARE, null, site), hits = () => p.$$eval('#hits .where', l => l.map(e => e.textContent)); // đoạn ngoài màn hình thì trình duyệt chưa dựng, nên innerText của nó rỗng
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
    await p.tap('#find'); await after(90, ''); assert.equal((await took())[0], 0, 'mẫu 700 nến, dài hơn phần chồng của hai khối'); await p.done();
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
  async 'hai khổ màn hình: mạng chậm, mở trang, tìm, sang màn ảnh rồi quay lại mà trang không nhảy; danh mục kho chỉ xin một lần'(br) {
    const { defaultBrowserType, ...phone } = devices['Pixel 7'];
    const early = fs.readFileSync(path.join(home.dir, 'index.html'), 'utf8').match(/data-next="([^"]*)"/)[1].split(' ').map(f => `js/${f}.js`);
    await Promise.all([['điện thoại', phone], ['máy tính', { viewport: { width: 1360, height: 860 } }]].map(async ([who, opt]) => {
      const asked = []; let late;
      const site = await market(), p = await open(br, 'nhay', { ...opt, serviceWorkers: 'block' }, site, async p => {
        p.on('request', q => asked.push(q.url().slice(home.url.length))); p.on('requestfinished', q => { if (q.url().endsWith('js/main.js')) late ??= early.filter(f => !asked.includes(f)); }); // main.js về tới nơi thì mọi tệp nó cần phải được xin cả rồi
        await p.route(u => u.origin === new URL(home.url).origin, async r => { await new Promise(ok => { setTimeout(ok, /sample|manifest|js.ui/.test(r.request().url()) ? 250 : 60); }); await r.continue().catch(() => {}); });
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
    const site = await new Host(home.dir).open(), p = await open(br, 'cobanmoi', {}, BARE, null, site); await held(p); await ready(p); await p.click('#find'); await p.waitForFunction(() => document.querySelectorAll('#hits li').length === 20); await p.waitForSelector('#progress', { state: 'hidden' });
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
    const a = home.dir, dead = await publish(edit('js/main.js', 'window.started?.();', 'throw new Error("hỏng");')), site = await new Host(a).open(), p = await open(br, 'banhong', {}, BARE, null, site); await held(p);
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

// Mỗi nhân một kịch bản một lúc: mở hết cùng lúc thì trang nào cũng chậm và bài thử hỏng oan.
(async () => {
  home = await new Host(await publish()).open();
  const br = await engines[ENGINE].launch(), queue = Object.entries(tests).filter(([n]) => !only || n.includes(only)), total = queue.length; let bad = 0;
  const runCase = async (name, f, trace) => {
    const store = { bag: new Set(), trace };
    try {
      await activeTraces.run(store, () => f(br));
      for (const rec of store.bag) {
        await rec.stop().catch(err => console.error(`cảnh báo dừng trace ${rec.name}: ${err.message}`));
        await rec.ctx.close().catch(err => console.error(`cảnh báo đóng context ${rec.name}: ${err.message}`));
      }
      return { ok: true, saved: [] };
    } catch (err) {
      const saved = [];
      let idx = 0;
      for (const rec of store.bag) {
        const outFile = trace ? path.join(TRACE_DIR, `trace-${traceSlug(name)}-${rec.name}-${++idx}.zip`) : null;
        if (outFile) {
          await rec.stop(outFile).then(
            () => saved.push(path.relative(path.resolve(__dirname, '..'), outFile)),
            e => console.error(`cảnh báo ghi trace ${rec.name}: ${e.message}`),
          );
        }
        await rec.ctx.close().catch(e => console.error(`cảnh báo đóng context ${rec.name}: ${e.message}`));
      }
      return { ok: false, err, saved };
    }
  };
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism()) }, async () => {
    for (let next; (next = queue.shift());) {
      const [name, f] = next, t = Date.now(), took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
      let res = await runCase(name, f, TRACE_FORCE);
      // Cơ chế Playwright on-first-retry: lần 1 chạy 0 overhead; nếu hỏng thì thử lại đúng 1 lần kèm full trace (screenshots + snapshots)
      if (!res.ok && !TRACE_OFF && !TRACE_FORCE) {
        res = await runCase(name, f, true);
      }
      if (res.ok) {
        console.log(`ok ${took()} ${name}`);
      } else {
        bad++;
        const traceHint = res.saved.length ? `\n   trace (mở bằng npx playwright show-trace): ${res.saved.join(', ')}` : '';
        console.log(`HỎNG ${took()} ${name}${traceHint}\n${res.err.stack.split('\n').filter(l => !/^\s+at .*(?:node_modules|node:)/.test(l)).slice(0, 24).join('\n')}`);
      }
    }
  }));
  await br.close(); close(); process.exitCode = bad || !total ? 1 : 0;
  console.log(total ? `${total - bad} kịch bản đạt, ${bad} hỏng` : `không có kịch bản nào tên có "${only}"`);
})();

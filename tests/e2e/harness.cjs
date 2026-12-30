// Thử toàn bộ thao tác trong trình duyệt thật, khổ máy tính và điện thoại.   node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên] [chromium | firefox | webkit]
const { AsyncLocalStorage } = require('node:async_hooks');
const { devices, ...engines } = require('playwright'), assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { WEB, WHO, Host, publish, publishDist, enter, ran, close } = require('../site.cjs');
const POS_ARGS = process.argv.slice(2).filter(a => !a.startsWith('--'));
const FX = path.resolve(__dirname, '../fixtures'), OUT = POS_ARGS[0] || '', ENGINE = POS_ARGS[2] || 'chromium';
const TRACE_DIR = path.resolve(__dirname, '../..', 'test-results'), TRACE_FORCE = process.env.E2E_TRACE === '1', TRACE_OFF = process.env.E2E_TRACE === '0', activeTraces = new AsyncLocalStorage();
const traceSlug = s => s.replaceAll(/[đĐ]/g, 'd').normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').replaceAll(/[^a-zA-Z0-9_-]+/g, '-').replaceAll(/^-|-$/g, '').slice(0, 64) || 'case';
const state = { home: null }; // máy chủ chung của các kịch bản: trang đã đóng dấu như lúc đăng thật
const MAN = JSON.parse(fs.readFileSync(path.join(WEB, 'data/manifest.json'))).assets, API = 'https://data-api.binance.vision/**', M = 60000;
// Không bài nào gọi Binance thật: hoặc chặn hẳn, hoặc trả lời bằng sàn giả. Lời gọi nào lọt qua cũng chỉ tới một cổng không ai nghe.
const NOWHERE = { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' };
const offline = p => p.route(API, r => r.abort());
// n nến của kho, từ nến chứa thời điểm iso. -> { at, px }
async function cut(asset, tf, iso, n) {
  const { decode } = await import('../../web/js/core/codec.js');
  const { fold, slot, timeOf, weave } = await import('../../web/js/core/frame.js');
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
  const { FakeBinance } = await import('../fake-binance.js'), t0 = Date.now(), end = Math.ceil(Math.max(...Object.values(MAN).map(a => a.tf['1m'].end)) / (15 * M)) * 15 * M + 15 * M - 100000;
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
  const { LEAD, place, read } = await import('../../web/js/core/context.js'), { signs } = await import('../../web/js/ui/format.js'), { digits, tf: { [tf]: { start, step }, '8h': eight } } = MAN[asset];
  const row = (k, i) => site.candle(asset, k, i).slice(1, 5), whole = a => a.map(v => Math.round(v * 10 ** digits)), end = site.slot(asset, tf, site.now()), first = end - LEAD - 1;
  const now = site.slot(asset, '8h', start + (end - 1) * step), from = now - 6, filed = await cut(asset, '8h', new Date(eight.start + from * eight.step).toISOString(), Math.min(6, eight.count - from));
  const sessions = whole([...filed.px, ...Array.from({ length: Math.max(0, now - eight.count) }, (_, k) => row('8h', eight.count + k)).flat()]); // những phiên đã đóng, phần kho chưa có thì của sàn
  const facts = read(whole(Array.from({ length: LEAD + 1 }, (_, k) => row(tf, first + k)).flat()), LEAD, place({ tf, start, step, first, eight: { start: eight.start + from * eight.step, px: sessions } }));
  return signs(facts, tf, 0).map(([name, text]) => [name, name.startsWith('Giờ') ? new Date(start + end * step + 7 * 60 * M).toISOString().slice(11, 16) : text]);
}

// first(p): việc cần làm trước khi trang mở, ví dụ chặn một tệp. host: máy chủ riêng, khi kịch bản cần đổi bản hay cắt mạng. opt.stranger: không tự đăng nhập.
async function open(br, name, { stranger = false, ...opt }, site, first, host = state.home, at = '') {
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


module.exports = {
  devices, engines, assert, fs, os, path, zlib,
  WEB, WHO, Host, publish, publishDist, enter, ran, close,
  FX, OUT, ENGINE, TRACE_DIR, TRACE_FORCE, TRACE_OFF, activeTraces, traceSlug,
  state, MAN, API, M, NOWHERE, offline, cut, market, told, open,
  upload, opened, openScan, openStudio, aiFind, aiDone, ready,
  prints, fingers, settle, noSideScroll, png, LEAKS, act, covered,
  legible, paints, inks, fair, inView, openPop, pickAsset, pickTf,
  text, says, version, held, tried, shelf, listed, edit, BARE,
};

// TẠM, chỉ để dò. Vòng một đã rõ: xoá trắng #shot và #loupe ngay lúc mở ảnh thì lượt nào Safari trên máy Mac cũng đứng 15 giây (9 trên 9), không xoá thì không lượt nào (0 trên 9).
// Vòng này hỏi: rời trang rồi mở lại trong cùng một thẻ có hỏng không, có phải vì trang xoá canvas lúc rời đi không; canvas nào gây chuyện; và khi đã kẹt thì cách nào còn vẽ, còn lấy điểm ảnh được, bao lâu thì hết.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import site from './site.cjs';

const MINUTES = Number(process.env.PHUT ?? 11), KIND = process.argv[2] ?? 'mac';
const sh = (cmd, ...args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return `${e.stdout ?? ''}`.trim(); } };

// Chạy trong trang trước mọi mã khác: lệnh vẽ nào lâu hơn 150 mili giây hay ném lỗi, và lúc nào luồng chính đứng im.
const SPY = `
window.ops = [];
addEventListener('pagehide', () => { window.leaving = true; }, true);
for (const type of ['contextlost', 'contextrestored']) addEventListener(type, e => { window.ops.push((performance.now() / 1000).toFixed(2) + 's ' + type + ' [' + (e.target?.id || 'canvas khác') + ']'); }, true);
{
  const at = t => (t / 1000).toFixed(2) + 's ', name = c => (c?.id || (c?.isConnected ? 'trong trang' : 'rời')) + ' ' + c?.width + 'x' + c?.height;
  const say = (what, who, t, bad) => { const ms = Math.round(performance.now() - t); if (ms > 150 || bad) window.ops.push(at(t) + what + ' [' + who + '] ' + ms + ' ms' + (bad ? ' HỎNG ' + bad : '')); };
  const P = CanvasRenderingContext2D.prototype;
  for (const n of ['getImageData', 'putImageData', 'drawImage', 'fillRect', 'clearRect', 'fill', 'stroke', 'strokeRect', 'fillText', 'measureText', 'setTransform']) {
    const f = P[n];
    P[n] = function (...a) { const t = performance.now(), who = name(this.canvas); let bad = ''; try { return f.apply(this, a); } catch (e) { bad = e.name + ' ' + e.message; throw e; } finally { say(n, who, t, bad); } };
  }
  let last = performance.now();
  setInterval(() => { const now = performance.now(); if (now - last > 1000) window.ops.push(at(last) + 'LUỒNG CHÍNH ĐỨNG ' + Math.round(now - last) + ' ms'); last = now; }, 100);
}
`;
const WORKER = `
onmessage = async ({ data: { blob, often } }) => {
  const t = performance.now();
  try {
    const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: often });
    g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let sum = 0; for (let i = 0; i < d.length; i += 997) sum += d[i];
    postMessage('tổng ' + sum + ' sau ' + Math.round(performance.now() - t) + ' ms');
  } catch (e) { postMessage(e.name + ' ' + e.message + ' sau ' + Math.round(performance.now() - t) + ' ms'); }
};
`;
const swap = (file, spot, now) => { const s = readFileSync(file, 'utf8'); assert.equal(s.split(spot).length, 2, `${file}: phải có đúng một chỗ ${spot}`); writeFileSync(file, s.replace(spot, () => now)); };
const wipe = c => `if (${c}.width && ${c}.height) ${c}.getContext?.('2d')?.clearRect(0, 0, ${c}.width, ${c}.height);`;
// shot, loupe: xoá trắng canvas này lúc mở ảnh, như mã cũ. first: lấy điểm ảnh trước khi đem ảnh đi vẽ. hold: rời trang thì để yên các canvas. bare: chỉ thu canvas về 0, không vẽ gì lên nó trước đó.
const edit = ({ shot, loupe, first, hold, bare }) => dir => {
  const main = `${dir}/js/main.js`, photo = `${dir}/js/ui/photo.js`; writeFileSync(main, SPY + readFileSync(main, 'utf8')); writeFileSync(`${dir}/js/do-worker.js`, WORKER);
  swap(`${dir}/js/io/trust.js`, "'js/worker.js', 'sw.js'", "'js/worker.js', 'js/do-worker.js', 'sw.js'");
  if (shot) swap(photo, "    this.canvas.style.height = '';\n", `    this.canvas.style.height = '';\n    ${wipe('this.canvas')}\n`);
  if (loupe) swap(`${dir}/js/ui/editor.js`, "    put($('say'), '');\n  }\n\n  get candle", `    put($('say'), '');\n    ${wipe('this.box')}\n  }\n\n  get candle`);
  if (first) { swap(photo, 'g.drawImage(bmp, 0, 0, c.width, c.height);', 'g.drawImage(bmp, 0, 0, c.width, c.height); this.px = g.getImageData(0, 0, c.width, c.height);'); swap(photo, 'const data = ctx.getImageData(0, 0, width, height);', 'const data = this.px ?? ctx.getImageData(0, 0, width, height); this.px = null;'); }
  if (hold) swap(`${dir}/js/ui/auth-gate.js`, "  if (typeof HTMLCanvasElement !== 'function') return;\n  for", "  if (typeof HTMLCanvasElement !== 'function' || globalThis.leaving) return;\n  for");
  if (bare) swap(`${dir}/js/ui/auth-gate.js`, "      el.getContext('2d')?.clearRect(0, 0, el.width, el.height);\n", '');
};
const KINDS = { mới: {}, 'rời trang để yên': { hold: true }, 'chỉ thu về 0': { bare: true }, cũ: { shot: true, loupe: true }, 'chỉ shot': { shot: true }, 'chỉ loupe': { loupe: true }, 'cũ mà lấy điểm ảnh trước': { shot: true, loupe: true, first: true } };
const ORDER = ['mới', 'cũ', 'rời trang để yên', 'chỉ thu về 0', 'mới', 'cũ mà lấy điểm ảnh trước', 'rời trang để yên', 'chỉ thu về 0', 'chỉ shot', 'chỉ loupe', 'mới', 'rời trang để yên', 'chỉ thu về 0', 'cũ mà lấy điểm ảnh trước'], AGAIN = ['mới', 'rời trang để yên', 'chỉ thu về 0'];

// Bao nhiêu màu khác nhau trong một khung của ảnh PNG: canvas hỏng thì trắng trơn, chỉ vài màu.
function colours(png, { x, y, w, h }) {
  const b = Buffer.from(png, 'base64'), parts = []; let W = 0, size = 4;
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), kind = b.toString('latin1', i + 4, i + 8); if (kind === 'IHDR') { W = b.readUInt32BE(i + 8); assert.equal(b[i + 16], 8, 'PNG phải là 8 bit'); size = { 2: 3, 6: 4 }[b[i + 17]]; assert.ok(size, 'PNG phải là RGB hay RGBA'); } if (kind === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(parts)), row = W * size, seen = new Set(); let up = Buffer.alloc(row);
  for (let r = 0; r * (row + 1) < raw.length && r < y + h; r++) {
    const kind = raw[r * (row + 1)], now = Buffer.from(raw.subarray(r * (row + 1) + 1, (r + 1) * (row + 1)));
    for (let i = 0; i < row; i++) { const a = i >= size ? now[i - size] : 0, c = i >= size ? up[i - size] : 0, u = up[i], p = a + u - c, [pa, pu, pc] = [Math.abs(p - a), Math.abs(p - u), Math.abs(p - c)]; now[i] += [0, a, u, (a + u) >> 1, pa <= pu && pa <= pc ? a : pu <= pc ? u : c][kind]; }
    if (r >= y) for (let k = Math.max(0, x); k < Math.min(W, x + w); k++) seen.add(now.readUIntBE(k * size, 3)); up = now;
  }
  return seen.size;
}

export default async ({ call, go, run, insist, until, press, ready, watch, drag, tap, log, pause, use, now }) => {
  const t0 = Date.now(), hosts = {}, first = {}, again = {}; for (const [kind, how] of Object.entries(KINDS)) { hosts[kind] = await new site.Host(await site.publish(edit(how))).open(); first[kind] = []; again[kind] = []; }
  const fresh = async () => {
    if (now()) await call('DELETE', `/session/${now()}`).catch(() => {});
    if (KIND === 'mac') { sh('pkill', '-9', '-x', 'Safari'); sh('pkill', '-9', '-f', 'com.apple.WebKit'); await pause(500); }
    const { sessionId } = await insist('Safari mới', () => call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari' } } }), 120000); use(sessionId);
  };
  const ops = () => run(() => window.ops.splice(0).join('\n        ') || 'không có gì chậm hay hỏng').catch(e => e.message);
  // Trên màn hình thật, canvas này đang có bao nhiêu màu.
  const shown = async sel => {
    try { const box = await run(sel => { const e = document.querySelector(sel); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(), k = devicePixelRatio; return { x: Math.ceil(r.x * k), y: Math.ceil(r.y * k), w: Math.floor(r.width * k), h: Math.floor(Math.min(r.height, innerHeight - r.y) * k) }; }, sel); return `${colours(await call('GET', `/session/${now()}/screenshot`), box)} màu`; } catch (e) { return `không chụp được: ${e.message.slice(0, 80)}`; }
  };
  const state = () => run(() => (document.getElementById('read-count').textContent === '64 nến' ? 'được' : !document.getElementById('error').hidden && document.getElementById('error').textContent)).catch(e => `lỗi ${e.message}`);
  const settle = async (t, most) => { for (;;) { const v = await state(); if (v || Date.now() - t > most) return { sec: (Date.now() - t) / 1000, v: v || 'chờ mãi không xong' }; await pause(100); } };
  const probe = async (worker = true) => {
    await run(worker => {
      window.probed = ''; const out = [], one = (name, o) => {
        const t = performance.now(), c = document.createElement('canvas'); c.width = c.height = 400;
        try { const g = c.getContext('2d', o); g.fillStyle = '#f00'; g.fillRect(0, 0, 400, 400); return `${name}: ${[...g.getImageData(9, 9, 1, 1).data]} sau ${Math.round(performance.now() - t)} ms`; } catch (e) { return `${name}: ${e.name} sau ${Math.round(performance.now() - t)} ms`; }
      };
      (async () => {
        out.push(one('thường'), one('đọc nhiều', { willReadFrequently: true })); if (!worker) return;
        const { script } = await import(new URL('js/io/trust.js', document.baseURI).href), blob = await (await fetch('sample.webp')).blob();
        for (const often of [false, true]) out.push(await new Promise(ok => {
          const name = `worker ${often ? 'đọc nhiều' : 'thường'}: `, w = new Worker(script('js/do-worker.js'), { type: 'module' }), end = text => { clearTimeout(timer); w.terminate(); ok(name + text); }, timer = setTimeout(end, 20000, 'im suốt 20 giây');
          w.onmessage = e => end(e.data); w.onerror = e => end(`hỏng ${e.message}`); w.postMessage({ blob, often });
        }));
      })().catch(e => out.push(String(e))).finally(() => { window.probed = out.join(' | '); });
    }, worker);
    for (let k = 0; k < 500; k++) { const v = await run(() => window.probed); if (v) return v; await pause(100); } return 'thử mãi không xong';
  };
  // Hai canvas mới, một thường một đọc nhiều, tô 120 màu rồi đặt lên góc trang: trên màn hình thật có thấy hình không.
  const visible = async () => {
    await run(() => { for (const [k, o] of [undefined, { willReadFrequently: true }].entries()) { const c = document.createElement('canvas'); c.className = 'thu'; c.width = c.height = 120; c.style.cssText = `position:fixed;z-index:9999;top:0;left:${k * 130}px;width:120px;height:120px`; document.body.append(c); const g = c.getContext('2d', o); for (let i = 0; i < 120; i++) { g.fillStyle = `rgb(${2 * i},${255 - 2 * i},90)`; g.fillRect(i, 0, 1, 120); } } });
    await pause(700); const out = []; for (const [k, name] of ['thường', 'đọc nhiều'].entries()) out.push(`${name} ${await shown(`.thu:nth-of-type(${k + 1})`).then(v => v, e => e.message)}`); await run(() => { for (const c of document.querySelectorAll('.thu')) c.remove(); }); return `hai canvas mới trên màn: ${out.join(', ')}`;
  };
  // Mở lại trang trong cùng một thẻ. Trang nhớ là đang xem ảnh, nên đăng nhập xong thì tự đọc lại ảnh mẫu.
  const reopen = async kind => { const t = Date.now(); await go('/url', { url: hosts[kind].url }); await run(site.enter, site.WHO); const r = await settle(t, 30000); return { ...r, text: `${r.sec.toFixed(1)} giây, ${r.v}, ảnh trên màn ${await shown('#shot')}; ${await probe()}\n        ${await ops()}` }; };

  for (let k = 0; Date.now() - t0 < MINUTES * 60000 && k < ORDER.length * 3; k++) {
    const kind = ORDER[k % ORDER.length], host = hosts[kind];
    try {
      if (k) await fresh();
      await go('/url', { url: host.url }); await watch(); await ready(); await until('có nến trên chart', () => /\d/.test(document.getElementById('lv-num').textContent)); if (KIND === 'mac') { await drag('#lv-chart', 120, 6); await tap('#lv-now'); }
      await press('find'); await until('tìm theo nến trực tiếp, ra 20 đoạn', () => document.querySelectorAll('#hits li').length === 20);
      if (!k) log(`   ${await visible()}`); const chart = await shown('#lv-chart'), t = Date.now(); await press('src-photo'); const { sec, v } = await settle(t, 60000); first[kind].push(sec);
      log(`== lượt ${k}, ${kind}: chart trên màn ${chart}; đọc ảnh ${sec.toFixed(1)} giây, ${v}, ảnh trên màn ${await shown('#shot')}\n        ${await ops()}`);
      if (kind === 'cũ') { // đã kẹt rồi: cái gì còn chạy, bao lâu thì hết, thẻ mới thì sao
        log(`   ${await probe()}; ${await visible()}`); await press('src-live'); await pause(1000); log(`   về nến trực tiếp: chart trên màn ${await shown('#lv-chart')}`);
        const t1 = Date.now(); for (const s of [5, 10, 20, 30, 45, 60]) { await pause(Math.max(0, t1 + s * 1000 - Date.now())); log(`   ${s} giây sau: ${await probe(false)}`); }
        const { handle } = await go('/window/new', { type: 'tab' }); await go('/window', { handle }); await go('/url', { url: host.url }); await ready(); const t2 = Date.now(); await press('src-photo'); const r = await settle(t2, 30000); log(`   thẻ mới: ${r.sec.toFixed(1)} giây, ${r.v}, ảnh trên màn ${await shown('#shot')}; ${await probe()}`);
      } else if (sec < 8 && v === 'được' && AGAIN.includes(kind)) {
        await until('service worker đã giữ trọn trang', () => navigator.serviceWorker.controller || (navigator.serviceWorker.getRegistration().then(r => { window.held = r?.active; }), window.held?.state === 'activated'));
        for (const how of ['có mạng', 'có mạng', 'mất mạng', 'mất mạng']) { if (how === 'mất mạng') host.close(); const r = await reopen(kind); again[kind].push(r); log(`   mở lại, ${how}: ${r.text}`); }
      }
      await run(site.told); await pause(300); log(`   sổ ghi của trang: ${(await run(() => window.told)).split('\n').slice(0, 5).join(' / ')}`);
    } catch (e) { log(`== lượt ${k}, ${kind}: HỎNG ${e.message.slice(0, 500)}`); }
    if (!host.srv.listening) await host.open();
  }
  log('== tổng kết'); for (const kind of Object.keys(KINDS)) log(`   ${kind}: lần đầu đứng ${first[kind].filter(s => s > 8).length}/${first[kind].length} (${first[kind].map(s => s.toFixed(1)).join(' ')}); mở lại hỏng ${again[kind].filter(r => r.v !== 'được').length}/${again[kind].length}, đứng ${again[kind].filter(r => r.sec > 8).length} (${again[kind].map(r => r.sec.toFixed(1)).join(' ')})`);
};

// Trang chạy trên Safari thật của Apple, qua trình điều khiển có sẵn của nó (safaridriver, theo chuẩn WebDriver). Chỉ chạy được trên macOS, nên GitHub chạy hộ.
//     node tests/safari.mjs mac        Safari trên máy Mac
//     node tests/safari.mjs iphone     Safari trên iPhone giả lập
// Bộ kịch bản đầy đủ nằm ở tests/e2e.cjs. Ở đây chỉ hỏi những điều mà nhân WebKit chạy trên Linux không trả lời được: Safari thật có mở, đọc ảnh, tìm, và mở lại khi mất mạng không.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import site from './site.cjs';

const PORT = 4723, DRIVER = `http://127.0.0.1:${PORT}`, KIND = process.argv[2] ?? 'mac', t0 = Date.now();
const pause = ms => new Promise(ok => { setTimeout(ok, ms); }), log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} giây `, ...a);
async function call(method, path, body) {
  const res = await fetch(DRIVER + path, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(240000) }), { value } = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${value?.error} ${value?.message}`);
  return value;
}

// iPhone đời mới nhất có trong máy, đã bật xong. -> mã máy giả lập
function phone() {
  const { devices } = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { maxBuffer: 1e8 })), all = Object.entries(devices).flatMap(([os, list]) => list.filter(d => d.name.startsWith('iPhone')).map(d => ({ ...d, os: os.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number) ?? [0, 0] })));
  const [best] = all.sort((a, b) => b.os[0] - a.os[0] || b.os[1] - a.os[1] || Number(/Pro|Plus|Air|e$/.test(a.name)) - Number(/Pro|Plus|Air|e$/.test(b.name))); assert.ok(best, 'không có iPhone giả lập nào');
  log(`bật ${best.name}, iOS ${best.os.join('.')}`); execFileSync('xcrun', ['simctl', 'bootstatus', best.udid, '-b'], { stdio: 'ignore', timeout: 600000 }); log('đã bật xong');
  return best.udid;
}

const host = await new site.Host(await site.publish()).open(), udid = KIND === 'iphone' ? phone() : null, driver = spawn('safaridriver', ['-p', String(PORT)], { stdio: 'inherit' });
let id;
try {
  for (let i = 0; ; i++) try { await call('GET', '/status'); break; } catch (e) { if (i > 50) throw e; await pause(200); }
  ({ sessionId: id } = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari', ...(udid ? { platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': udid } : {}) } } }));
  const go = (path, body = {}) => call('POST', `/session/${id}${path}`, body), run = (f, ...args) => go('/execute/sync', { script: `return (${f}).apply(null, arguments)`, args });
  const until = async (what, f, ms = 90000) => { const t = Date.now(); for (;;) { const v = await run(f).catch(e => { if (Date.now() - t > ms) throw e; }); if (v) { log(`${what} (${((Date.now() - t) / 1000).toFixed(1)} giây)`); return v; } if (Date.now() - t > ms) throw new Error(`chờ mãi không thấy: ${what}. Trang đang ghi: ${await run(() => document.body.innerText.slice(0, 1500))}`); await pause(100); } };
  const text = s => run(s => document.querySelector(s).innerText, s), found = () => document.querySelectorAll('#hits li').length === 20;
  await go('/url', { url: host.url }); log(await run(() => navigator.userAgent));
  await until('đọc xong ảnh mẫu', () => /^Đọc được \d+ nến/.test(document.getElementById('read-count').textContent)); assert.equal(await text('#read-count'), 'Đọc được 64 nến');
  await until('ra 20 đoạn giống', found); const first = await text('#hits li:first-child'); assert.match(first, /99,9%[^]*BTC 4 giờ[^]*Khớp dáng 64\/64/); const all = await run(() => [...document.querySelectorAll('#hits li .where')].map(b => b.innerText.replace(/\n/g, ' ')));
  assert.ok(await run(() => document.documentElement.scrollWidth <= innerWidth), 'trang bị tràn ngang'); assert.ok(await run(() => document.getElementById('error').hidden), await text('#error'));
  await until('service worker đã giữ trọn trang', () => navigator.serviceWorker.controller || (navigator.serviceWorker.getRegistration().then(r => { window.held = r?.active; }), window.held?.state === 'activated'));
  await run(() => { location.hash = '#tren-may'; }); await until('màn Trên máy', () => document.querySelectorAll('#dv-facts dd').length > 4); log((await text('#view-device')).replace(/\n+/g, ' | '));
  assert.match(await text('#dv-facts'), /mở được khi mất mạng[^]*WebAssembly/);
  await run(() => { location.hash = '#kho-nen'; }); await until('màn Kho nến', () => document.querySelector('#candle h2')); log((await text('#candle')).replace(/\n+/g, ' '));
  host.close(); await go('/url', { url: host.url }); await until('mất mạng vẫn mở được và vẫn ra 20 đoạn', found); assert.deepEqual(await run(() => [...document.querySelectorAll('#hits li .where')].map(b => b.innerText.replace(/\n/g, ' '))), all);
  log(`ĐẠT trên ${KIND}`);
} catch (e) { console.log(`HỎNG trên ${KIND}: ${e.stack}`); process.exitCode = 1; } finally { if (id) await call('DELETE', `/session/${id}`).catch(() => {}); driver.kill(); site.close(); }

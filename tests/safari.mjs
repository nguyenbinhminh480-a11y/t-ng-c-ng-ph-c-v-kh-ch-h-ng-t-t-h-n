// Trang chạy trên Safari thật của Apple, qua trình điều khiển có sẵn của nó (safaridriver, theo chuẩn WebDriver). Chỉ chạy được trên macOS, nên GitHub chạy hộ.
//     node tests/safari.mjs mac        Safari trên máy Mac
//     node tests/safari.mjs iphone     Safari trên iPhone giả lập
//     PATH="$PWD/tests/fake:$PATH" node tests/safari.mjs iphone     thử chính kịch bản này trước khi nhờ máy Mac: bên trong là Chromium, máy nào cũng chạy được, 25 giây
// Bộ kịch bản đầy đủ nằm ở tests/e2e.cjs. Ở đây chỉ hỏi những điều mà nhân WebKit chạy trên Linux không trả lời được: Safari thật có mở, đọc ảnh, tìm, vuốt được chart, và mở lại khi mất mạng không.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { shoot, slide, small } from './screen.mjs';
import site from './site.cjs';

const PORT = 4723, DRIVER = `http://127.0.0.1:${PORT}`, KIND = process.argv[2] ?? 'mac', t0 = Date.now();
const LONG = 500; // mili giây: iPhone coi lần nhấn dài hơn chừng này là nhấn giữ, không phải chạm
const pause = ms => new Promise(ok => { setTimeout(ok, ms); }), log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} giây `, ...a);
// Mỗi lệnh đi trên một kết nối riêng. Lúc chụp màn hình thì cả chương trình này đứng im, có hôm 39 giây: trình điều khiển đóng kết nối rảnh mà ở đây không hay, lệnh kế tiếp gửi vào kết nối đã chết.
async function call(method, path, body, limit = 240000) {
  const res = await fetch(DRIVER + path, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', connection: 'close' }, signal: AbortSignal.timeout(limit) }), { value } = await res.json();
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

let driver, dead = 'chưa bật'; // vì sao trình điều khiển đang không chạy, null là đang chạy
function start() {
  const d = driver = spawn('safaridriver', ['-p', String(PORT), '--diagnose'], { stdio: 'inherit' }); dead = null;
  d.on('error', e => { dead = e.message; }); d.on('exit', (code, signal) => { dead = `trình điều khiển tự tắt, mã ${code ?? signal}`; });
}
// Làm f tới khi được, tối đa ms mili giây; trình điều khiển tắt giữa chừng thì bật lại. Không ai ngồi trước máy đó mà xem, nên lý do hỏng nào cũng ghi ra.
async function insist(what, f, ms) {
  for (let t = Date.now(), last; ; await pause(500)) try { if (dead) start(); const v = await f(); log(what); return v; } catch (e) {
    const why = [e.message, e.cause?.code ?? e.cause?.message, dead].filter(Boolean).join(', '); if (why !== last) log(`${what}: chưa được, ${last = why}`);
    if (Date.now() - t > ms) throw e;
  }
}

const host = await new site.Host(await site.publish()).open();
let id, held = false; // held: ngón tay còn trên màn, trình điều khiển không trả lời nữa
const go = (path, body = {}, limit = undefined) => call('POST', `/session/${id}${path}`, body, limit), run = (f, ...args) => go('/execute/sync', { script: `return (${f}).apply(null, arguments)`, args });
try {
  // Bật trình điều khiển trước, vì lúc iPhone giả lập vừa bật xong thì máy bận rất lâu.
  await insist('trình điều khiển đã sẵn sàng', () => call('GET', '/status'), 120000); const udid = KIND === 'iphone' ? phone() : null;
  ({ sessionId: id } = await insist('đã nối được với Safari', () => call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari', ...(udid ? { platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': udid } : {}) } } }), 300000));
  // Hỏi trang 100 mili giây một lần. Một câu hỏi mà lâu mới có lời đáp là trang đứng im: mã của nó, hay lời gọi sang tiến trình khác của Safari, đang chiếm luồng chính.
  const until = async (what, f, ms = 90000) => {
    const t = Date.now(), sec = ms => (ms / 1000).toFixed(1); let still = 0;
    for (;;) {
      const asked = Date.now(), v = await run(f).catch(e => { if (Date.now() - t > ms) throw e; }); still = Math.max(still, Date.now() - asked);
      if (v) { log(`${what} (${sec(Date.now() - t)} giây${still > 1000 ? `, có lúc trang đứng im ${sec(still)} giây` : ''})`); return v; }
      if (Date.now() - t > ms) throw new Error(`chờ mãi không thấy: ${what}. Trang đang ghi: ${await run(() => document.body.innerText.slice(0, 1500))}`); await pause(100);
    }
  };
  const press = id => run(id => { document.getElementById(id).click(); }, id);
  // Khoá chỉ nằm trong bộ nhớ nên lần mở nào cũng phải đăng nhập. iPhone thấy một ô mật khẩu có chữ được gửi đi thì lần mở trang kế tiếp hiện bảng "Save Password?" ngay giữa màn hình,
  // và cú vuốt sau đó trúng cái bảng chứ không trúng trang. Bảng đó của iPhone, trình điều khiển không đóng được. Đổi ô thành ô chữ thường cũng không tránh được, vì Safari nhớ ô nào từng là ô mật khẩu.
  // Nên ô thật luôn để trống: mật khẩu chỉ nằm trong mã của trang, chỗ Safari không nhìn vào.
  const ready = async () => {
    if (KIND === 'iphone') await run(() => { let typed = ''; Object.defineProperty(document.getElementById('auth-pass'), 'value', { configurable: true, get: () => typed, set: v => { typed = v; } }); });
    await run(site.enter, site.WHO); await until('đăng nhập xong, bấm Tìm được', () => !document.getElementById('find').disabled);
  };
  const hits = () => run(() => [...document.querySelectorAll('#hits li')].map(li => [li.querySelector('.score'), ...li.querySelector('.where').children].map(b => b.textContent).join(' ')));
  // Ảnh mẫu đi qua đúng đường của một ảnh thật: worker, bộ đọc, tìm trong cả kho. Đáp án biết trước: ảnh vẽ từ một đoạn BTC 4 giờ.
  const photo = async () => {
    await press('src-photo'); await until('đọc xong ảnh mẫu', () => document.getElementById('read-count').textContent === '64 nến');
    await press('find'); await until('tìm theo ảnh, ra 20 đoạn', () => document.querySelectorAll('#hits li').length === 20 && document.querySelector('#hits .where b').textContent === 'BTC 4 giờ' && document.querySelector('#hits .score').textContent === '99,9%');
    return hits();
  };
  // Trang nhận được những sự kiện nào trong một cú vuốt hay một cú chạm, ở phần tử nào. Safari bị điều khiển báo khác ngón tay thật (cả cú vuốt có khi chỉ một lần dời), mà ở đây không ai xem tận mắt được, nên ghi hết ra.
  const watch = () => run(() => { window.seen = []; for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchend', 'touchcancel', 'click']) addEventListener(type, e => { const at = e.changedTouches?.[0] ?? e; window.seen.push(`${type.replace('pointer', '')} ${e.target.id || e.target.nodeName} ${Math.round(at.clientX)},${Math.round(at.clientY)} lúc ${Math.round(e.timeStamp)}`); }, { capture: true, passive: true }); });
  const heard = () => run(() => window.seen.splice(0).join(' | ') || 'không gì cả');
  // Đợi tối đa hai giây cho trang nhận được một trong những sự kiện này, vì máy bận thì nó tới trễ. -> có tới không
  const comes = async (...types) => { for (let k = 0; k < 20; k++) { if (await run(types => window.seen.some(s => types.includes(s.split(' ')[0])), types)) return true; await pause(100); } return false; };
  // Ngón tay của iPhone, hay chuột của máy Mac, đặt xuống ở điểm đầu, đi qua những điểm sau rồi nhấc lên.
  // Suốt một lệnh, trình điều khiển của iPhone coi như tay còn nhấn, kể cả sau nhịp nhấc. Tới lệnh kế tiếp nó mới biết là không nhấn: trỏ lại đúng chỗ thì ngón tay nhấc lên ở đó.
  const act = (actions, limit) => go('/actions', { actions: [{ type: 'pointer', id: 'tay', parameters: { pointerType: KIND === 'iphone' ? 'touch' : 'mouse' }, actions }] }, limit);
  const stroke = (at, ms) => { const [from, ...on] = at.map(([x, y], k) => ({ type: 'pointerMove', duration: k ? ms : 0, x, y })); return [from, { type: 'pointerDown', button: 0 }, ...on, { type: 'pointerUp', button: 0 }]; };
  const hand = async (...at) => {
    const [x, y] = at.at(-1); await act(stroke(at, 250)); await act([{ type: 'pointerMove', duration: 0, x, y }]);
    if (!await comes('up', 'cancel')) { await call('DELETE', `/session/${id}/actions`); log(`trình điều khiển chưa nhấc tay, bảo nó nhấc: ${await comes('up', 'cancel') ? 'được' : 'vẫn chưa'}`); }
  };
  // Chỗ để vuốt trên phần tử này, chắc chắn ngón tay chạm trúng nó.
  const spot = async sel => {
    const [x, y, on] = await run(sel => { const e = document.querySelector(sel), b = e.getBoundingClientRect(), x = Math.round(b.x + b.width / 2), y = Math.round(b.y + b.height / 3); return [x, y, document.elementFromPoint(x, y) === e]; }, sel);
    assert.ok(on, `${sel} ở ${x},${y}: bị che hay nằm ngoài màn hình, vuốt không tới`); return [x, y];
  };
  const drag = async (sel, dx, dy) => { const [x, y] = await spot(sel); await hand([x, y], [x + dx, y + dy]); log(`vuốt ${sel} từ ${x},${y} đi ${dx},${dy}. Trang nhận được: ${await heard()}`); };
  // Hai lệnh đặt tay và nhấc tay thường cách nhau 30 tới 160 mili giây, nhưng có hôm máy của GitHub bận, lệnh sau tới trễ 2 giây: đó là nhấn giữ nên không có cú bấm nào. Trễ vậy thì chạm lại.
  // Nhấn ngắn mà vẫn không thành cú bấm thì là lỗi thật: không thử lại, để bước ngay sau đó báo hỏng.
  const tap = async (sel, left = 5) => {
    const [x, y, over] = await run(sel => { const b = document.querySelector(sel).getBoundingClientRect(), x = Math.round(b.x + b.width / 2), y = Math.round(b.y + b.height / 2), e = document.elementFromPoint(x, y); return [x, y, e?.closest(sel) ? '' : e?.outerHTML.slice(0, 80) ?? 'ngoài màn hình']; }, sel);
    assert.equal(over, '', `${sel} bị che, chạm không tới`); await hand([x, y]); const hit = await comes('click');
    const press = await run(() => { const [down, up] = ['down', 'up'].map(kind => Number(window.seen.findLast(s => s.startsWith(`${kind} `))?.split(' lúc ')[1])); return Math.round(up - down); }); log(`chạm ${sel}, tay ở trên màn ${press} mili giây. Trang nhận được: ${await heard()}`);
    if (!hit && press > LONG && left > 1) await tap(sel, left - 1);
  }, scrolled = () => run(() => Math.round(scrollY));
  // TẠM, chỉ để dò: Safari thật làm gì khi tiến trình đồ hoạ của nó chết hay treo.
  const explore = async () => {
    const sh = (...a) => { try { return execFileSync(a[0], a.slice(1), { encoding: 'utf8' }).trim(); } catch (e) { return `mã ${e.status} ${e.stdout ?? ''}`; } };
    const who = () => sh('pgrep', '-fl', 'WebKit.GPU').split('\n').map(x => x.slice(0, 40) + '…' + x.slice(-60)).join(' || ') + ' trạng thái ' + sh('sh', '-c', 'ps -axo pid,stat,comm | grep WebKit.GPU | grep -v grep | cut -c1-16 | tr "\\n" ","');
    const step = async (what, f) => { const t = Date.now(); let v; try { v = await f(); } catch (e) { v = `HỎNG ${e.message}`; } log(`   ${what} [${Date.now() - t} ms]${v === undefined || v === null ? '' : `: ${v}`}`); };
    const inks = () => run(() => [...document.querySelectorAll('canvas')].filter(c => c.width && c.getClientRects().length).slice(0, 5).map(c => { const name = c.id || 'hình kết quả'; try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 0; return `${name} ${(100 * n / (d.length / 4)).toFixed(1)}%`; } catch (e) { return `${name} ${e.name}: ${e.message}`; } }).join(', '));
    const state = () => run(() => [document.getElementById('read-count').textContent, document.getElementById('error').hidden ? 'không lỗi' : document.getElementById('error').textContent, document.getElementById('shot-wait').hidden ? 'đọc xong' : 'ĐANG ĐỌC', document.getElementById('find').disabled ? 'Tìm bị khoá' : 'Tìm bấm được'].join(' | '));
    const done = async (ms = 60000) => { const t = Date.now(); let still = 0; await pause(150); for (;;) { const a = Date.now(), v = await run(() => document.getElementById('shot-wait').hidden).catch(e => `lỗi ${e.message}`); still = Math.max(still, Date.now() - a); if (v === true || Date.now() - t > ms) return `${await state()}; trang đứng im lâu nhất ${still} ms`; await pause(50); } };
    const book = async () => { await run(site.told); await pause(500); return '\n' + (await run(() => window.told)).split('\n').slice(0, 8).join('\n'); };
    const drop = () => run(() => { fetch('sample.webp').then(r => r.blob()).then(b => { const d = new DataTransfer(); d.items.add(new File([b], 'x.webp', { type: 'image/webp' })); document.getElementById('view-match').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); }); });
    const wrap = () => run(() => {
      window.ops = []; const P = CanvasRenderingContext2D.prototype;
      for (const name of ['getImageData', 'drawImage', 'fillRect', 'fill', 'stroke', 'fillText', 'measureText', 'clearRect']) { const f = P[name]; P[name] = function (...a) { const t = performance.now(); let bad = ''; try { return f.apply(this, a); } catch (e) { bad = ` NÉM ${e.name}: ${e.message}`; throw e; } finally { const ms = performance.now() - t; if (bad || ms > 200) window.ops.push(`${name} ${Math.round(ms)} ms${bad}`); } }; }
      const make = window.createImageBitmap; window.createImageBitmap = (...a) => { const t = performance.now(); return make(...a).then(v => { window.ops.push(`createImageBitmap ${Math.round(performance.now() - t)} ms`); return v; }, e => { window.ops.push(`createImageBitmap ${Math.round(performance.now() - t)} ms NÉM ${e.name}: ${e.message}`); throw e; }); };
      const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (...a) { const g = get.apply(this, a); if (!g) window.ops.push(`getContext trả về ${g}`); return g; };
      const red = o => { const c = document.createElement('canvas'); c.width = c.height = 300; const g = c.getContext('2d', o); g.fillStyle = '#f00'; g.fillRect(0, 0, 300, 300); return g; };
      window.kept = { thường: red(), 'đọc nhiều': red({ willReadFrequently: true }) };
      for (const [k, c] of [...Object.entries(window.kept).map(([k, g]) => [k, g.canvas]), ...[...document.querySelectorAll('canvas')].slice(0, 5).map(c => [c.id || 'hình kết quả', c])]) for (const t of ['contextlost', 'contextrestored', 'webglcontextlost']) c.addEventListener(t, () => window.ops.push(`${k}: ${t}`));
      createImageBitmap(window.kept.thường.canvas).then(b => { window.kept.bitmap = b; });
    });
    const kept = () => run(() => Object.entries(window.kept).map(([k, g]) => { try { if (k === 'bitmap') { const c = document.createElement('canvas'); c.width = c.height = 9; const q = c.getContext('2d'); q.drawImage(g, 0, 0); return `bitmap ${[...q.getImageData(5, 5, 1, 1).data]}`; } return `${k} ${[...g.getImageData(5, 5, 1, 1).data]} lost=${g.isContextLost?.()}`; } catch (e) { return `${k} ${e.name}: ${e.message}`; } }).join('; '));
    const fresh = () => run(() => [undefined, { willReadFrequently: true }].map(o => { const t = performance.now(), name = o ? 'mới đọc nhiều' : 'mới thường', c = document.createElement('canvas'); c.width = c.height = 300; try { const g = c.getContext('2d', o); g.fillStyle = '#f00'; g.fillRect(0, 0, 300, 300); return `${name} ${[...g.getImageData(5, 5, 1, 1).data]} ${Math.round(performance.now() - t)} ms`; } catch (e) { return `${name} ${e.name}: ${e.message} ${Math.round(performance.now() - t)} ms`; } }).join('; '));
    const ops = () => run(() => window.ops.splice(0).join(' | ') || 'không có gì chậm hay hỏng');
    const look = async () => { await step('khung cũ của trang', inks); await step('khung giữ riêng', kept); await step('khung vừa tạo', fresh); await step('lệnh vẽ chậm hay hỏng', ops); };
    log('== nền: chưa đụng gì'); await step('gắn đồng hồ', wrap); await step('mở ảnh', async () => { await drop(); return done(); }); const seek = async () => { await press('find'); const t = Date.now(); while (Date.now() - t < 30000 && await run(() => document.querySelectorAll('#hits canvas').length !== 20)) await pause(100); return state(); }; await step('tìm', seek); await pause(300); await look(); await step('tiến trình', who);
    log('== giết tiến trình đồ hoạ'); await step('giết', () => sh('pkill', '-9', '-f', 'WebKit.GPU')); await pause(1500); await step('tiến trình', who); await look(); await step('tìm lại', seek); await pause(300); await look();
    await step('đọc lại ảnh đang mở', async () => { await press('swap'); return done(); }); await step('đổi màu về như cũ', async () => { await press('swap'); return done(); }); await look();
    await step('mở ảnh khác', async () => { await drop(); return done(); }); await look(); await step('sổ ghi', book);
    log('== giết đúng lúc đang mở ảnh'); await step('mở rồi giết ngay', async () => { await drop(); sh('pkill', '-9', '-f', 'WebKit.GPU'); return done(); }); await step('lệnh vẽ', ops); await step('mở ảnh khác', async () => { await drop(); return done(); }); await look(); await step('sổ ghi', book);
    log('== treo tiến trình đồ hoạ, không thả ra'); await step('treo', () => sh('pkill', '-STOP', '-f', 'WebKit.GPU')); await step('tiến trình', who);
    await step('mở ảnh', async () => { await drop(); return done(70000); }); await step('lệnh vẽ', ops); await step('tiến trình', who); await step('mở ảnh lần nữa', async () => { await drop(); return done(70000); }); await look(); await step('sổ ghi', book);
    log('== thả ra'); await step('thả', () => sh('pkill', '-CONT', '-f', 'WebKit.GPU')); await pause(1500); await step('tiến trình', who); await step('mở ảnh', async () => { await drop(); return done(); }); await look();
    log('== mở lại trang'); await step('mở lại', async () => { await go('/url', { url: host.url }); await run(site.enter, site.WHO); const t = Date.now(); while (Date.now() - t < 40000 && await run(() => document.getElementById('find').disabled)) await pause(100); return state(); }); await step('sổ ghi', book);
    if (KIND === 'mac') { log('== mở lại 40 lần liền'); const took = []; for (let k = 0; k < 40; k++) { const t = Date.now(); await go('/url', { url: host.url }); await run(site.enter, site.WHO); while (Date.now() - t < 30000 && await run(() => document.getElementById('find').disabled)) await pause(50); took.push(Date.now() - t); if (took.at(-1) > 6000) { await step(`lần ${k} mất ${took.at(-1)} ms`, state); await step('sổ ghi', book); } } log(`   mili giây: ${took.join(' ')}`); }
  };
  await go('/url', { url: host.url }); log(await run(() => navigator.userAgent)); await watch(); await ready();
  await until('có nến trên chart', () => /\d/.test(document.getElementById('lv-num').textContent)); assert.equal(await run(() => document.getElementById('lv-now').hidden), true);
  await drag('#lv-chart', 120, 6); await until('vuốt ngang thì chart đi về quá khứ', () => !document.getElementById('lv-now').hidden, 10000); assert.equal(await scrolled(), 0, 'vuốt ngang mà trang cuộn');
  await tap('#lv-now'); await until('chạm nút thì về nến mới nhất', () => document.getElementById('lv-now').hidden, 10000);
  const live = async () => { await press('find'); await until('tìm theo nến trực tiếp, ra 20 đoạn', () => document.querySelectorAll('#hits li').length === 20); log((await hits())[0]); };
  await live();
  const first = await photo(); assert.equal(new Set(first).size, 20, first.join('\n')); await run(site.ran); assert.equal(await until('biết lượt tìm vừa rồi chạy bằng gì', () => window.ran), 'WebAssembly');
  assert.ok(await run(() => document.documentElement.scrollWidth <= innerWidth), 'trang bị tràn ngang'); assert.equal(await run(() => document.getElementById('error').hidden ? '' : document.getElementById('error').textContent), '');
  await until('service worker đã giữ trọn trang', () => navigator.serviceWorker.controller || (navigator.serviceWorker.getRegistration().then(r => { window.held = r?.active; }), window.held?.state === 'activated'));
  await run(() => { window.old = true; }); host.close(); await go('/url', { url: host.url }); log('mở lại khi mất mạng'); await watch(); await ready();
  assert.deepEqual(await run(() => [window.old ?? 'trang mới', !!navigator.serviceWorker.controller]), ['trang mới', true], 'chưa thật sự mở lại, hoặc mở lại mà không qua service worker');
  assert.deepEqual(await photo(), first);
  if (process.env.DO_HOA) { await explore(); log('dò xong'); }
  // Vuốt dọc trên hình kết quả thì trang phải cuộn. Lúc ngón tay đang cuộn trang thật, iPhone giả lập không nghe lệnh nào của trình điều khiển nữa, kể cả lệnh nhấc tay: hai bên chờ nhau mãi.
  // Chính trang cũng không gọi về máy chủ được. Vì vậy việc này đứng cuối cùng, và xét bằng cách chụp màn hình trước và sau khi vuốt xem nội dung đã trôi đi bao xa.
  // Tìm xong thì trang tự cuộn tới kết quả. Trang đã cuộn thì iPhone giả lập đặt ngón tay cao hơn chỗ cần đúng bằng quãng đã cuộn, có khi ra ngoài màn hình và trang không hay biết gì. Nên về đầu trang rồi mới vuốt.
  if (KIND === 'iphone' && !process.env.DO_HOA) {
    await host.open(); await press('src-live'); await live(); await pause(1500); await run(() => scrollTo({ top: 0, behavior: 'instant' })); await pause(500); assert.equal(await scrolled(), 0);
    const [x, y] = await spot('#hits canvas'), before = shoot(udid), k = before.w / await run(() => innerWidth); let after = before, far = 0; await heard();
    // Cả cú vuốt mà chỉ một lần dời thì trang không trôi: iPhone dùng lần dời đầu để nhận ra đây là cú cuộn, từ lần sau mới cuộn theo tay.
    held = true; const path = Array.from({ length: 9 }, (_, k) => [x + k, y - 20 * k]), done = await act(stroke(path, 40), 30000).then(() => 'xong', e => e.message); log(`vuốt dọc trên hình từ ${x},${y} đi 8,-160 qua tám bước: ${done}`);
    for (const t = Date.now(); far < 80 && Date.now() - t < 20000;) { after = shoot(udid); const s = slide(before, after); far = s.off < s.still / 2 ? s.by / k : 0; log(`màn hình đã trôi ${(s.by / k).toFixed(1)}, chỗ khớp nhất còn lệch ${s.off.toFixed(2)} mức sáng, đứng yên thì lệch ${s.still.toFixed(2)}`); }
    log(`màn hình trước và sau khi vuốt:\n${small(before)}\n${small(after)}`);
    const told = () => `đã cuộn ${Math.round(scrollY)}, nhận được ${window.seen.join(' | ')}`;
    log(`trang tự ghi: ${await go('/execute/sync', { script: `return (${told})()`, args: [] }, 30000).then(v => { held = false; return v; }, e => e.message)}`);
    assert.ok(far >= 80, `vuốt dọc 160 trên hình kết quả mà trang trôi ${far.toFixed(1)}`);
  }
  log(`ĐẠT trên ${KIND}`);
} catch (e) {
  console.log(`HỎNG trên ${KIND}: ${e.stack}${e.cause ? `\nvì: ${e.cause.stack ?? e.cause}` : ''}`); process.exitCode = 1;
  if (id && !held) await run(site.told).then(() => pause(1000)).then(() => run(() => window.told)).then(v => console.log(`sổ ghi của trang, mới nhất đứng đầu:\n${v}`), e => console.log(`không đọc được sổ ghi của trang: ${e.message}`));
} finally { if (id && !held) await call('DELETE', `/session/${id}`).catch(() => {}); driver?.kill(); site.close(); }

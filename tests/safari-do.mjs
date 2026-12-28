// TẠM, chỉ để dò: vì sao Safari trên máy Mac có lượt đứng đúng 15 giây lúc đọc ảnh, rồi mở lại trang thì hỏng hẳn. Từ commit 228cfe5 (xoá trắng hai canvas ngay trước lúc lấy điểm ảnh) thì 3 trên 4 lượt bị vậy, trước đó 0 trên 20.
// Mỗi lượt bật một Safari mới tinh, mở một bản của trang, làm đúng những việc của bài thật rồi đo giờ đọc ảnh. Các bản thay phiên nhau, chỉ khác nhau ở chỗ xoá trắng canvas.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import site from './site.cjs';

const MINUTES = Number(process.env.PHUT ?? 10), KIND = process.argv[2] ?? 'mac', later = promisify(execFile);
const sh = (cmd, ...args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return `${e.stdout ?? ''}`.trim(); } };

// Chạy trong trang trước mọi mã khác: lệnh vẽ nào lâu hơn 150 mili giây hay ném lỗi, và lúc nào luồng chính đứng im.
const SPY = `
window.ops = [];
{
  const at = t => (t / 1000).toFixed(2) + 's ', name = c => (c?.id || (c?.isConnected ? 'trong trang' : 'rời')) + ' ' + c?.width + 'x' + c?.height;
  const say = (what, who, t, bad) => { const ms = Math.round(performance.now() - t); if (ms > 150 || bad) window.ops.push(at(t) + what + ' [' + who + '] ' + ms + ' ms' + (bad ? ' HỎNG ' + bad : '')); };
  const P = CanvasRenderingContext2D.prototype;
  for (const n of ['getImageData', 'putImageData', 'drawImage', 'fillRect', 'clearRect', 'fill', 'stroke', 'strokeRect', 'fillText', 'measureText', 'setTransform']) {
    const f = P[n];
    P[n] = function (...a) { const t = performance.now(), who = name(this.canvas); let bad = ''; try { return f.apply(this, a); } catch (e) { bad = e.name + ' ' + e.message; throw e; } finally { say(n, who, t, bad); } };
  }
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...a) { const t = performance.now(); let g; try { g = get.apply(this, a); return g; } finally { say('getContext', name(this), t, g ? '' : 'trả về ' + g); } };
  const make = window.createImageBitmap;
  window.createImageBitmap = (...a) => { const t = performance.now(); return make(...a).then(v => { say('createImageBitmap', '', t, ''); return v; }, e => { say('createImageBitmap', '', t, String(e)); throw e; }); };
  let last = performance.now();
  setInterval(() => { const now = performance.now(); if (now - last > 1000) window.ops.push(at(last) + 'LUỒNG CHÍNH ĐỨNG ' + Math.round(now - last) + ' ms'); last = now; }, 100);
}
`;
const SHOT = "if (this.canvas.width && this.canvas.height) this.canvas.getContext?.('2d')?.clearRect(0, 0, this.canvas.width, this.canvas.height);";
const BOX = "if (this.box.width && this.box.height) this.box.getContext?.('2d')?.clearRect(0, 0, this.box.width, this.box.height);";
const put = (file, spot, more) => { const s = readFileSync(file, 'utf8'); assert.equal(s.split(spot).length, 2, `${file}: phải có đúng một chỗ ${spot}`); writeFileSync(file, s.replace(spot, () => spot + more)); };
// when: điều kiện để xoá trắng trong reset(); null là không xoá.
const edit = when => dir => {
  const main = `${dir}/js/main.js`; writeFileSync(main, SPY + readFileSync(main, 'utf8')); if (when === null) return;
  put(`${dir}/js/ui/photo.js`, "    this.canvas.style.height = '';\n", `    if (${when}) { ${SHOT} }\n`);
  put(`${dir}/js/ui/editor.js`, "    put($('say'), '');\n  }\n\n  get candle", ''); // chỗ này còn đúng một nơi thì mới sửa
  const f = `${dir}/js/ui/editor.js`, s = readFileSync(f, 'utf8'); writeFileSync(f, s.replace("    put($('say'), '');\n  }\n\n  get candle", () => `    put($('say'), '');\n    if (${when}) { ${BOX} }\n  }\n\n  get candle`));
};
const KINDS = { cũ: 'true', mới: null, 'chỉ lúc mở': 'window.daMo', 'chỉ lúc dựng': '!window.daMo' };
const ORDER = ['cũ', 'mới', 'chỉ lúc mở', 'cũ', 'chỉ lúc dựng', 'mới'];

export default async ({ call, go, run, insist, until, press, ready, watch, drag, tap, hits, log, pause, use, now }) => {
  const t0 = Date.now(), hosts = {}, took = {}; let looked = 0;
  for (const [kind, when] of Object.entries(KINDS)) { hosts[kind] = await new site.Host(await site.publish(edit(when))).open(); took[kind] = []; }
  const fresh = async () => {
    if (now()) await call('DELETE', `/session/${now()}`).catch(() => {});
    if (KIND === 'mac') { sh('pkill', '-9', '-x', 'Safari'); sh('pkill', '-9', '-f', 'com.apple.WebKit'); await pause(500); }
    const { sessionId } = await insist('Safari mới', () => call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari' } } }), 120000); use(sessionId);
  };
  // Ngăn xếp của các tiến trình Safari ngay lúc đang đứng: ai chờ ai. Chỉ giữ những dòng nói về vẽ, về chờ.
  const stacks = async () => {
    const out = [];
    for (const [what, keep, most] of [['WebKit.GPU', /./, 130], ['WebKit.WebContent', /Canvas|ImageBuffer|Rendering|IPC|wait|semaphore|Sync/i, 45]]) for (const pid of sh('pgrep', '-f', what).split('\n').filter(Boolean).slice(0, 4)) {
      const text = await later('sudo', ['sample', pid, '1', '-mayDie'], { maxBuffer: 1e8 }).then(r => r.stdout, e => `không chụp được: ${e.message}`), from = text.indexOf('Call graph:'), to = text.indexOf('Total number in stack');
      const lines = (from === -1 ? text : text.slice(from, to === -1 ? undefined : to)).split('\n').filter(l => keep.test(l)).map(l => l.replaceAll(/\s+load address.*|\[0x[0-9a-f,.x]+\]/g, '').replace(/\(in ([^)]+)\)/, '«$1»').slice(0, 170));
      out.push(`---- ${what} ${pid}: ${lines.length} dòng\n${lines.slice(0, most).join('\n')}`);
    }
    return out.join('\n');
  };
  const ops = () => run(() => window.ops.splice(0).join('\n        ') || 'không có gì chậm hay hỏng').catch(e => e.message);
  let snap = null; const shoot = () => { snap ??= stacks(); };
  const read = async (deep = false) => {
    await run(() => { window.daMo = true; }); const t = Date.now(); snap = null; await press('src-photo');
    for (;;) {
      const timer = deep ? setTimeout(shoot, 3500) : null;
      const v = await run(() => (document.getElementById('read-count').textContent === '64 nến' ? 'được' : !document.getElementById('error').hidden && document.getElementById('error').textContent)).catch(e => `lỗi ${e.message}`); clearTimeout(timer);
      if (v || Date.now() - t > 60000) { if (snap) log(`   ngăn xếp lúc đang đứng:\n${await snap}`); return { sec: (Date.now() - t) / 1000, v: v || 'chờ mãi không xong' }; }
      await pause(100);
    }
  };
  const enter = async kind => { await go('/url', { url: hosts[kind].url }); await watch(); await ready(); };
  // Lấy điểm ảnh được không, với đủ kiểu canvas: trong trang và trong một worker riêng.
  const probe = () => run(() => [['thường', undefined], ['đọc nhiều', { willReadFrequently: true }]].map(([name, o]) => {
    const t = performance.now(), c = document.createElement('canvas'); c.width = c.height = 400;
    try { const g = c.getContext('2d', o); g.fillStyle = '#f00'; g.fillRect(0, 0, 400, 400); return `${name}: ${[...g.getImageData(9, 9, 1, 1).data]} sau ${Math.round(performance.now() - t)} ms`; } catch (e) { return `${name}: ${e.name} ${e.message} sau ${Math.round(performance.now() - t)} ms`; }
  }).join(' | '));

  for (let k = 0; Date.now() - t0 < MINUTES * 60000; k++) {
    const kind = ORDER[k % ORDER.length];
    try {
      if (k) await fresh();
      await enter(kind); await until('có nến trên chart', () => /\d/.test(document.getElementById('lv-num').textContent)); if (KIND === 'mac') { await drag('#lv-chart', 120, 6); await tap('#lv-now'); }
      await press('find'); await until('tìm theo nến trực tiếp, ra 20 đoạn', () => document.querySelectorAll('#hits li').length === 20);
      const { sec, v } = await read(looked < 2); took[kind].push(sec); log(`== lượt ${k}, bản ${kind}: đọc ảnh ${sec.toFixed(1)} giây, ${v}; lệnh chậm hay hỏng:\n        ${await ops()}`);
      if ((sec > 8 || v !== 'được') && looked++ < 3) {
        log(`   lấy điểm ảnh ngay sau đó: ${await probe()}`); await press('find'); await until('tìm theo ảnh, ra 20 đoạn', () => document.querySelectorAll('#hits li').length === 20, 20000).catch(e => log(`   ${e.message.slice(0, 300)}`)); log(`   ${(await hits())[0]}; ${await ops()}`);
        for (const again of [1, 2]) { await enter(kind); const r = await read(); log(`   mở lại trang lần ${again}: đọc ảnh ${r.sec.toFixed(1)} giây, ${r.v}; ${await probe()}\n        ${await ops()}`); }
        await run(site.told); await pause(500); log(`   sổ ghi của trang:\n${(await run(() => window.told)).split('\n').slice(0, 8).join('\n')}`);
      }
    } catch (e) { log(`== lượt ${k}, bản ${kind}: HỎNG ${e.message.slice(0, 600)}`); }
  }
  log('== tổng kết: đọc ảnh mất bao nhiêu giây ở từng lượt'); for (const [kind, list] of Object.entries(took)) log(`   ${kind}: ${list.filter(s => s > 8).length} lượt đứng trên ${list.length} lượt | ${list.map(s => s.toFixed(1)).join(' ')}`);
};

// Bảng biến giao diện của style.css: đồng bộ chủ đề tối/sáng, đủ tương phản WCAG 2.2, phân biệt với người mù màu và khớp màu dự phòng của canvas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ink } from '../web/js/ui/draw.js';

const file = f => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const CSS = file('style.css').replaceAll(/\/\*[^]*?\*\/|@font-face\{[^}]*\}/g, '');
const JS = readdirSync(new URL('../web/js/', import.meta.url), { recursive: true }).filter(f => f.endsWith('.js')).map(f => [f, file(`js/${f}`).replaceAll(/^\s*\/\/.*$/gm, '')]);
const rules = [...CSS.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, who, body]) => ({
  who: who.trim(),
  all: body.split(/;(?![^(]*\))/).map(d => d.match(/^\s*([\w-]+)\s*:\s*([^]*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]),
}));
const varsOf = who => Object.fromEntries(rules.filter(r => r.who === who).flatMap(r => r.all).filter(([k]) => k.startsWith('--')).map(([k, v]) => [k.slice(2), v]));
const DARK = varsOf(':root'), LIGHT_OWN = varsOf(':root[data-theme=light]'), LIGHT = { ...DARK, ...LIGHT_OWN };

// Tương phản theo WCAG 2.2, và khoảng cách hai màu trong OKLab (nhân 100) như người mù màu nhìn thấy, theo mô phỏng của Machado 2009.
const rgb = s => [1, 3, 5].map(i => Number.parseInt(s.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const light = c => dot(rgb(c), [0.2126, 0.7152, 0.0722]);
const contrast = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const EYES = {
  'mắt thường': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'mù đỏ': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'mù lục': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'mù lam': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const LMS = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]];
const LAB = [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]];
const lab = (c, eye) => { const seen = eye.map(r => Math.min(1, Math.max(0, dot(r, rgb(c))))), lms = LMS.map(r => Math.cbrt(dot(r, seen))); return LAB.map(r => dot(r, lms)); };
const apart = (a, b, eye) => 100 * Math.hypot(...lab(a, eye).map((v, i) => v - lab(b, eye)[i]));

test('bảng biến CSS đủ cặp tối/sáng, không thiếu tên và không có biến thừa bị bỏ không', () => {
  const darkKeys = Object.keys(DARK), lightKeys = Object.keys(LIGHT_OWN);
  assert.ok(darkKeys.length > 0 && lightKeys.length > 0, 'phải có đủ bảng biến :root và :root[data-theme=light]');
  assert.deepEqual(darkKeys.filter(k => k !== 't' && !(k in LIGHT_OWN)), [], 'mọi biến màu/bóng ở nền tối đều phải có bản tương ứng ở nền sáng');
  assert.deepEqual(lightKeys.filter(k => !(k in DARK)), [], 'nền sáng không được khai biến lạ chưa có ở :root');

  const used = new Set([
    ...[...CSS.matchAll(/var\(--([\w-]+)/g)].map(m => m[1]),
    ...JS.flatMap(([, code]) => [...code.matchAll(/['"`]--([\w-]+)['"`]/g)].map(m => m[1])),
  ]);
  const own = new Set(rules.flatMap(r => r.all.map(([k]) => k).filter(k => k.startsWith('--')).map(k => k.slice(2))));
  assert.deepEqual([...used].filter(k => !own.has(k)), [], 'không được dùng biến CSS chưa khai báo');
  assert.deepEqual([...own].filter(k => !used.has(k)), [], 'không được để thừa biến CSS không dùng');
});

test('mọi cặp chữ và tín hiệu màu trong bảng đạt chuẩn tương phản WCAG 2.2 trên cả nền tối lẫn nền sáng', () => {
  assert.ok(Math.abs(contrast('#ffffff', '#000000') - 21) < 1e-9 && Math.abs(contrast('#777777', '#ffffff') - 4.478) < 0.001); // hai mốc chuẩn WCAG
  for (const [where, t, dark] of [['nền tối', DARK, true], ['nền sáng', LIGHT, false]]) {
    const need = (least, a, b) => {
      assert.match(t[a], /^#[\da-f]{6}$/i, `${where}: --${a} phải là mã màu hex 6 chữ số`);
      assert.match(t[b], /^#[\da-f]{6}$/i, `${where}: --${b} phải là mã màu hex 6 chữ số`);
      const r = contrast(t[a], t[b]);
      assert.ok(r >= least, `${where}: --${a} trên --${b} mới được ${r.toFixed(2)}, cần >= ${least}`);
    };
    for (const bg of ['bg', 'panel', 'surface', 'veil']) {
      need(4.5, 'ink', bg);
      need(4.5, 'soft', bg);
      for (const accent of ['up', 'down', 'warn', 'focus']) need(dark ? 4.5 : 3, accent, bg);
    }
    need(4.5, 'on-main', 'main');
    need(4.5, 'on-down', 'down');
  }
  assert.match(CSS, /\.alert\{[^}]*background:var\(--down\)[^}]*color:var\(--on-down\)/, '.alert phải dùng biến màu theo chủ đề (--down / --on-down), không cứng #000');
});

test('nến tăng và nến giảm phân biệt được với người mù màu, kèm ký hiệu hướng và hỗ trợ tiếp cận', () => {
  for (const [where, t] of [['nền tối', DARK], ['nền sáng', LIGHT]]) {
    assert.ok(apart(t.up, t.down, EYES['mắt thường']) >= 30, `${where}: --up và --down phải tách rõ trong mắt thường`);
    for (const [who, eye] of Object.entries(EYES)) {
      const d = apart(t.up, t.down, eye);
      assert.ok(d >= 6, `${where}, ${who}: --up và --down chỉ cách nhau ${d.toFixed(1)} trong OKLab`);
    }
  }
  assert.match(CSS, /\.up::before\{[^}]*content:"▲ "/, 'tín hiệu tăng phải có mũi tên ▲ đi kèm màu (WCAG 1.4.1)');
  assert.match(CSS, /\.down::before\{[^}]*content:"▼ "/, 'tín hiệu giảm phải có mũi tên ▼ đi kèm màu (WCAG 1.4.1)');
  assert.match(CSS, /:focus-visible\b/, 'phải có viền lấy nét bàn phím :focus-visible');
  assert.match(CSS, /@media\(prefers-reduced-motion:reduce\)/, 'phải tôn trọng cài đặt giảm chuyển động');
});

test('bảng màu dự phòng của canvas trong draw.js khớp từng mã hex với style.css ở cả nền tối lẫn nền sáng', () => {
  const drawSrc = file('js/ui/draw.js');
  const requested = [...new Set([...drawSrc.matchAll(/ink\(\[([^\]]+)\]\)/g)].flatMap(m => [...m[1].matchAll(/'(--[\w-]+)'/g)].map(x => x[1])))];
  const paletteKeys = ['--bg', '--panel', '--veil', '--ink', '--soft', '--line', '--line-hi', '--up', '--down'];
  for (const k of requested) assert.ok(paletteKeys.includes(k), `draw.js gọi ink('${k}') nhưng chưa có trong danh sách kiểm bảng màu dự phòng`);

  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle, prevMatch = globalThis.matchMedia;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.matchMedia = () => ({ matches: false });
  try {
    for (const [theme, table] of [['', DARK], ['light', LIGHT]]) {
      globalThis.document = { documentElement: { dataset: theme ? { theme } : {} }, body: { append() {} } };
      const got = ink(paletteKeys);
      paletteKeys.forEach((k, i) => assert.equal(got[i].toLowerCase(), table[k.slice(2)].toLowerCase(), `draw.js FALLBACK(${theme || 'dark'})[${k}] bị lệch style.css`));
    }
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle; globalThis.matchMedia = prevMatch;
  }
});

test('di động: tuân thủ WCAG 1.4.4, chỉ khoá chụm cục bộ trên canvas/loupe, ô nhập >=16px và vùng chạm >=44px', async () => {
  const html = file('index.html');
  assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover[^"]*">/);
  assert.doesNotMatch(html, /user-scalable\s*=\s*no|maximum-scale\s*=\s*1\b/i, 'viewport không được cấm phóng to (WCAG 1.4.4)');
  assert.doesNotMatch(CSS, /html,body\{[^}]*touch-action:pan-x pan-y/, 'không được khoá touch-action toàn cục trên html,body (WCAG 1.4.4)');
  assert.match(CSS, /@media\(pointer:coarse\)\{[^\n]*font-size:16px/, 'mọi thiết bị cảm ứng phải giữ ô nhập >= 16px để Safari không tự phóng to');
  assert.match(CSS, /@media\(pointer:coarse\)\{[^\n]*#unsure,#stop,#fresh \.main,#fresh \.quiet\{[^}]*min-height:44px/, 'các nút #unsure, #stop, #fresh .main, #fresh .quiet trên cảm ứng phải đạt min-height:44px');
  assert.doesNotMatch(CSS, /@media\(pointer:coarse\)\{[^\n]*#unsure,#stop,#fresh \.main,#fresh \.quiet\{[^}]*min-height:34px/, 'không được hạ vùng chạm các nút cảm ứng xuống 34px');
  assert.match(CSS, /\.num-wrap:focus-within\{[^}]*outline:2px solid var\(--focus\)/, '.num-wrap:focus-within phải hiện viền tiêu điểm rõ ở chế độ thường');
  assert.match(CSS, /@media\(forced-colors:active\)\{[^\n]*\.num-wrap:focus-within\{[^}]*outline:2px solid Highlight/, '.num-wrap:focus-within phải giữ viền tiêu điểm tương phản ở forced-colors:active');
  assert.match(html, /<canvas id="lv-chart"[^>]*tabindex="0"[^>]*role="application"[^>]*aria-label="[^"]+"[^>]*aria-describedby="lv-chart-desc"/, '#lv-chart phải có aria-label và aria-describedby tĩnh');
  assert.match(html, /id="lv-chart-desc"[^>]*class="sr-only"/, 'phải có văn bản mô tả tĩnh #lv-chart-desc cho #lv-chart');
  assert.match(CSS, /touch-action:manipulation/, 'phải chặn trễ và phóng to chạm đúp bằng touch-action:manipulation');
  assert.match(CSS, /overscroll-behavior-y:contain/, 'phải giữ cuộn gọn không kéo giật toàn trang');
  assert.match(CSS, /#hits li\{[^}]*content-visibility:auto/, 'danh sách kết quả phải cô lập vẽ bằng content-visibility:auto');

  const domMod = await import('../web/js/ui/dom.js');
  assert.equal('lockMobileZoom' in domMod, false, 'dom.js không được còn hàm lockMobileZoom toàn cục');
  const mainSrc = file('js/main.js');
  assert.doesNotMatch(mainSrc, /lockMobileZoom/, 'main.js không được gọi lockMobileZoom toàn cục');

  // Kiểm chứng khoá chụm cục bộ chỉ gắn trên phần tử <canvas> trong steer.js và #loupe trong editor.js.
  const { steer } = await import('../web/js/ui/steer.js');
  const prevWin = globalThis.window;
  const handlers = {};
  const fakeCanvas = {
    clientWidth: 320,
    closest(sel) { return sel === 'canvas' ? fakeCanvas : null; },
    getBoundingClientRect: () => ({ left: 0, width: 320, height: 200 }),
    addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
    setPointerCapture() {},
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const ac = new AbortController();
  try {
    const view = { from: 0, to: 100, left: 0, vis: 40, part: 0.4, turn: 0, width: 320, pan: () => true, zoom: () => {}, jump: () => {}, toggle: () => false };
    steer(fakeCanvas, view, { foot: 24, paint: () => {}, signal: ac.signal });
    assert.equal(handlers.gesturestart?.length, 1, 'steer phải gắn gesturestart cục bộ trên canvas');
    assert.equal(handlers.touchmove?.length, 1, 'steer phải gắn touchmove cục bộ trên canvas');

    let gPrev = false;
    handlers.gesturestart[0]({ target: fakeCanvas, cancelable: true, preventDefault() { gPrev = true; } });
    assert.equal(gPrev, true, 'gesturestart trên canvas phải bị chặn');

    let oneFinger = false;
    handlers.touchmove[0]({ target: fakeCanvas, touches: [{}], cancelable: true, preventDefault() { oneFinger = true; } });
    assert.equal(oneFinger, false, 'cuộn 1 ngón trên canvas không bị chặn bởi bộ lọc chụm');

    let twoFinger = false;
    handlers.touchmove[0]({ target: fakeCanvas, touches: [{}, {}], cancelable: true, preventDefault() { twoFinger = true; } });
    assert.equal(twoFinger, true, 'chụm 2 ngón trên canvas phải bị chặn cục bộ');
    ac.abort();
  } finally {
    globalThis.window = prevWin;
  }
  assert.match(file('js/ui/editor.js'), /gesturestart/, 'editor.js phải khoá cử chỉ chụm cục bộ trên #loupe');
});

test('thông báo có bản mới (#fresh) nằm ngoài màn chính (#view-match) trong vùng landmark riêng để hiện cả ở màn đăng nhập', () => {
  const html = file('index.html');
  const viewMatch = html.match(/<main id="view-match"[^>]*>[\s\S]*?<\/main>/)?.[0] ?? '';
  assert.ok(viewMatch.length > 0, 'index.html phải có <main id="view-match">');
  assert.doesNotMatch(viewMatch, /id="fresh"/, '#fresh không được nằm trong <main id="view-match" hidden>, nếu không sẽ bị ẩn ở màn đăng nhập');
  assert.match(html, /<div role="region" aria-label="[^"]+">\s*<div id="fresh" role="status"><\/div>\s*<\/div>/, '#fresh nằm ngoài <main> phải thuộc một vùng landmark role="region" có tên để đạt chuẩn tiếp cận');
  assert.match(CSS, /@media\(min-width:961px\)\{[^}]*:root:has\(#view-match:not\(\[hidden\]\)\)\s*#fresh\{[^}]*left:43%/, 'chỉ đẩy #fresh sang left:43% khi #view-match đang mở, còn ở màn đăng nhập thì căn giữa');
  assert.match(CSS, /:root:has\(#fresh:not\(:empty\)\)\s*\.auth-gate\{[^}]*padding-bottom:/, 'màn đăng nhập phải chừa khoảng trống dưới đáy khi #fresh đang hiện');
});


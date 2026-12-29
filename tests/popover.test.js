// Kiểm thử đơn vị toàn diện cho giao diện hợp nhất 1 ô, bảng nổi, cấu hình gộp, tương phản màu OKX và vẽ canvas an toàn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { TF_NAME, TF_GROUPS, clock, countdown, liveStatus, findLabel, parseIntRange, pct, pctClass, rangePct, price, int, score, mb, signs, signNames, summarizeScope, summarizeSpan, summarizeConfig } from '../web/js/ui/format.js';
import { LEAD, NAMES, UPPER } from '../web/js/core/context.js';
import { bindPopover, placePopover } from '../web/js/ui/popover.js';
import { ink, fit, drawHit } from '../web/js/ui/draw.js';
import { View } from '../web/js/ui/view.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');
const screen = () => ['web/js/main.js', ...readdirSync(path.join(ROOT, 'web/js/ui')).map(f => `web/js/ui/${f}`)].map(read).join('\n'); // toàn bộ mã giao diện

test('TF_GROUPS phủ đủ, đúng thứ tự và không trùng lặp cả 15 khung thời gian', () => {
  const flat = TF_GROUPS.flatMap(([, list]) => list);
  assert.equal(flat.length, Object.keys(TF_NAME).length);
  assert.deepEqual(flat, Object.keys(TF_NAME));
  assert.equal(new Set(flat).size, flat.length);
  assert.equal(TF_GROUPS.length, 3, 'phân thành đúng 3 nhóm: Phút, Giờ, Ngày & dài hạn');
});

test('placePopover đặt dưới nút neo khi đủ chỗ và giữ trong mép khung nhìn', () => {
  const pos = placePopover(
    { top: 80, bottom: 114, left: 20, right: 160 },
    { width: 320, height: 220 },
    1440, 900, { align: 'start', gap: 6, pad: 8 },
  );
  assert.equal(pos.placement, 'bottom');
  assert.equal(pos.top, 120);
  assert.equal(pos.left, 20);
  assert.ok(pos.maxHeight >= 220);
});

test('placePopover tự lật lên trên khi chạm đáy khung nhìn', () => {
  const pos = placePopover(
    { top: 760, bottom: 798, left: 16, right: 240 },
    { width: 380, height: 280 },
    1440, 860, { align: 'start', gap: 6, pad: 8 },
  );
  assert.equal(pos.placement, 'top');
  assert.equal(pos.top, 760 - 6 - 280);
  assert.ok(pos.top >= 8);
});

test('placePopover kẹp ngang chuẩn trên điện thoại 390px kể cả align end', () => {
  const pos = placePopover(
    { top: 140, bottom: 176, left: 260, right: 378 },
    { width: 410, height: 240 },
    390, 844, { align: 'end', gap: 6, pad: 8 },
  );
  assert.equal(pos.left, 8);
  assert.ok(pos.left + Math.min(410, 390 - 16) <= 390 - 8);
});

test('summarizeScope xử lý đủ mọi trường hợp biên và ưu tiên nhãn gọn', () => {
  const all = ['BTC', 'ETH', 'BNB', 'SOL', 'LINK'];
  const allTfs = Object.keys(TF_NAME);
  const sets = [['Từ 1 giờ', allTfs.slice(5), '≥1h'], ['Từ 5 phút', allTfs.slice(2), '≥5m'], ['Cả 15 khung', allTfs, '15 khung']];
  assert.equal(summarizeScope([], all, allTfs, sets), 'Chưa chọn phạm vi');
  assert.equal(summarizeScope(all, all, [], sets), 'Chưa chọn phạm vi');
  assert.equal(summarizeScope(all, all, allTfs.slice(2), sets), '5 đồng · ≥5m');
  assert.equal(summarizeScope(['BTC'], all, ['4h'], sets), 'BTC · 4h');
  assert.equal(summarizeScope(['BTC', 'ETH'], all, ['5m', '15m', '1h'], sets), 'BTC, ETH · 3 khung');
  assert.equal(summarizeScope(['BTC', 'ETH', 'SOL'], all, allTfs, sets), '3/5 đồng · 15 khung');
  assert.equal(summarizeScope(all, all, allTfs.slice(5), [['Từ 1 giờ', allTfs.slice(5)]]), '5 đồng · Từ 1 giờ');
});

test('summarizeSpan và summarizeConfig gộp gọn mẫu đang so, xem tiếp và phạm vi tìm', () => {
  assert.equal(summarizeSpan(0, 0, 0), '');
  assert.equal(summarizeSpan(0, 63, 64), '64 nến');
  assert.equal(summarizeSpan(44, 63, 64), '20/64 cuối');
  assert.equal(summarizeSpan(5, 24, 64), '20 nến (#6–25)');
  assert.equal(summarizeConfig('5 nến', '5 đồng · 15 khung'), '5 nến · 5 đồng · 15 khung');
  assert.equal(summarizeConfig('5 nến', '5 đồng · ≥5m', 20), '5→20 nến · 5 đồng · ≥5m');
  assert.equal(summarizeConfig('20/64 cuối', '5 đồng · ≥5m', 10), '20/64 cuối · +10n · 5 đồng · ≥5m');
  assert.equal(summarizeConfig('', '5 đồng · ≥5m'), '5 đồng · ≥5m');
  assert.equal(summarizeConfig('40 nến', ''), '40 nến');
  assert.equal(summarizeConfig('', ''), 'Cấu hình tìm');
});

test('index.html bỏ tiêu đề/tab Đối chiếu/tab Kho nến, hợp nhất bộ chọn 1 ô, nút quét ảnh SVG, bảng cấu hình gộp và đạt CSP', () => {
  const html = read('web/index.html');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'CSP cấm inline style attribute trong HTML');
  assert.doesNotMatch(html, /<header\b|<nav\b|id="tab-match"|id="tab-archive"|id="view-archive"/i, 'đã bỏ hẳn thanh tiêu đề, tab Đối chiếu và tab Kho nến');
  assert.doesNotMatch(html, /class="seg"|Nến trực tiếp/, 'đã bỏ thanh chuyển tab cũ và tiêu đề thừa');
  assert.doesNotMatch(html, /id="lv-tf-more"|id="ar-tf-more"|id="lv-len-btn"/, 'không còn nút Khác hay nút số nến rời rạc');
  assert.match(html, /<h1 class="sr-only">minhno1<\/h1>/, 'vẫn giữ h1 ẩn cho trình đọc màn hình để đạt WCAG 2.2 AA');

  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  for (const need of ['lv-asset-btn', 'lv-tf-btn', 'src-photo', 'src-live', 'scope-btn', 'scope-pop', 'cfg-live', 'cfg-photo']) {
    assert.ok(ids.has(need), `thiếu phần tử hợp nhất #${need}`);
  }
  assert.match(html, /id="src-photo"[^>]*aria-label="Quét ảnh chart"/, 'nút quét ảnh phải có nhãn tiếp cận rõ ràng');
  const refs = [...html.matchAll(/\baria-controls="([^"]+)"/g)].map(m => m[1]);
  assert.ok(refs.length >= 4, 'mọi bộ chọn và bảng nổi phải khai báo aria-controls');
  for (const r of refs) assert.ok(ids.has(r), `aria-controls="${r}" không có id tương ứng`);
});

test('bảng màu đen OKX đạt tương phản WCAG 2.2 AA (>= 4.5:1) cho chữ chính, chữ phụ và màu tăng/giảm', () => {
  const css = read('web/style.css');
  const hex = name => {
    const m = css.match(new RegExp(`--${name}:(#[0-9a-f]{6})`, 'i'));
    assert.ok(m, `thiếu biến --${name}`);
    return m[1];
  };
  const lum = h => {
    const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(h.slice(i, i + 2), 16) / 255)
      .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((u, v) => v - u); return (x + 0.05) / (y + 0.05); };

  const bg = hex('bg'), panel = hex('panel'), surface = hex('surface');
  const inkC = hex('ink'), soft = hex('soft'), main = hex('main'), onMain = hex('on-main');
  const up = hex('up'), down = hex('down');

  assert.equal(bg, '#000000', 'nền gốc phải là đen thuần phong cách OKX');
  assert.ok(ratio(inkC, panel) >= 12, `ink/panel: ${ratio(inkC, panel).toFixed(2)}`);
  assert.ok(ratio(soft, panel) >= 4.5, `soft/panel: ${ratio(soft, panel).toFixed(2)}`);
  assert.ok(ratio(soft, surface) >= 4.5, `soft/surface: ${ratio(soft, surface).toFixed(2)}`);
  assert.ok(ratio(main, onMain) >= 15, `main/on-main: ${ratio(main, onMain).toFixed(2)}`);
  assert.ok(ratio(up, panel) >= 4.5, `up/panel: ${ratio(up, panel).toFixed(2)}`);
  assert.ok(ratio(down, panel) >= 4.5, `down/panel: ${ratio(down, panel).toFixed(2)}`);
  assert.ok(ratio('#000000', up) >= 4.5, `black/up: ${ratio('#000000', up).toFixed(2)}`);
  assert.ok(ratio('#000000', down) >= 4.5, `black/down: ${ratio('#000000', down).toFixed(2)}`);
});

test('ink() đọc trực tiếp màu hex mà không tạo DOM probe, và có lớp màu dự phòng khi CSS chưa sẵn sàng', () => {
  const vars = { '--bg': '#000000', '--ink': '#f5f5f7', '--up': '#00c087', '--down': '#f6465d', '--veil': '#17171b' };
  let created = 0;
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle;
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement() { created++; throw new Error('không nên tạo probe cho màu hex cụ thể'); },
    body: { append() {} },
  };
  globalThis.getComputedStyle = () => ({ getPropertyValue: n => vars[n] ?? '' });
  try {
    assert.deepEqual(ink(['--bg', '--ink', '--up', '--down', '--veil']), ['#000000', '#f5f5f7', '#00c087', '#f6465d', '#17171b']);
    assert.equal(created, 0);
    // Khi trình duyệt trả chuỗi rỗng (CSS chưa kịp áp dụng), lớp dự phòng phải trả đúng màu nền tối và màu tăng/giảm.
    globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
    assert.deepEqual(ink(['--bg', '--panel', '--up', '--down']), ['#000000', '#0a0a0c', '#00c087', '#f6465d']);
    globalThis.document.documentElement.dataset.theme = 'light';
    assert.deepEqual(ink(['--bg', '--panel', '--up', '--down']), ['#f4f5f7', '#ffffff', '#008a64', '#d92d43']);
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle;
  }
});

test('ink() tách probe riêng cho từng biến CSS động để không bị dính màu phần tử đầu trên iOS WebKit', () => {
  const vars = { '--bg': 'light-dark(#fff, #000)', '--up': 'light-dark(#0a0, #00c087)', '--down': 'light-dark(#c00, #f6465d)' };
  const resolved = { 'var(--bg)': 'rgb(0, 0, 0)', 'var(--up)': 'rgb(0, 192, 135)', 'var(--down)': 'rgb(246, 70, 93)' };
  const cache = new WeakMap();
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle;
  let removed = 0;
  globalThis.document = {
    documentElement: { isRoot: true, dataset: {} },
    createElement: () => ({ style: { color: '' }, remove() { removed++; } }),
    body: { append() {} },
  };
  // Mô phỏng đúng lỗi iOS WebKit: getComputedStyle() trên cùng 1 DOM node luôn trả lại màu lần đầu tiên đọc.
  globalThis.getComputedStyle = el => {
    if (el.isRoot) return { getPropertyValue: n => vars[n] ?? '' };
    if (!cache.has(el)) cache.set(el, resolved[el.style.color]);
    return { color: cache.get(el) };
  };
  try {
    assert.deepEqual(ink(['--bg', '--up', '--down']), ['rgb(0, 0, 0)', 'rgb(0, 192, 135)', 'rgb(246, 70, 93)']);
    assert.equal(removed, 3);
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle;
  }
});

test('drawHit không phát sinh NaN với mẫu phẳng và giới hạn bề rộng thân nến khi mẫu ngắn (5 nến)', () => {
  const rects = [], lines = [];
  const ctx = {
    setTransform() {}, beginPath() {}, moveTo() {}, stroke() {}, setLineDash() {}, fillText() {},
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, color: this.fillStyle }); },
    lineTo(x, y) { lines.push({ x, y }); },
  };
  const canvas = { clientWidth: 360, clientHeight: 132, getContext: () => ctx };
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle, prevDpr = globalThis.devicePixelRatio;
  const vars = { '--up': '#00c087', '--down': '#f6465d', '--ink': '#f5f5f7', '--veil': '#17171b', '--soft': '#8e929b', '--line-hi': '#35353e' };
  globalThis.devicePixelRatio = 2;
  globalThis.document = { documentElement: { dataset: {} }, body: { append() {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: n => vars[n] ?? '' });
  try {
    const flat = Array.from({ length: 5 }, () => [100, 100, 100, 100]).flat();
    const hit = { n: 5, ahead: 5, px: [100, 105, 98, 104, 104, 106, 99, 100, 100, 102, 95, 96, 96, 101, 95, 100, 100, 104, 99, 103], after: [103, 107, 102, 106, 106, 108, 101, 102] };
    drawHit(canvas, hit, flat);
    assert.ok(lines.length === 6 && lines.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), 'đường chia và đường mẫu không được có NaN');
    assert.equal(lines[0].x, 180.5, 'vạch phân cách phải nằm đúng ranh giới nến mẫu và phần sau đó');
    const bodies = rects.filter(r => r.color === '#00c087' || r.color === '#f6465d').map(r => r.w);
    assert.ok(bodies.includes(18) && Math.max(...bodies) <= 18, `bề rộng thân nến mẫu ngắn phải <= 18px, thực tế ${Math.max(...bodies)}`);
    assert.ok(rects.some(r => r.color === '#00c087') && rects.some(r => r.color === '#f6465d'), 'phải vẽ đủ cả nến tăng và nến giảm');
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle; globalThis.devicePixelRatio = prevDpr;
  }
});

test('mọi quy tắc :hover trong style.css đều nằm trong @media(hover:hover) để tránh kẹt hover tối chữ trên cảm ứng', () => {
  const css = read('web/style.css');
  const outside = css.replaceAll(/@media\(hover:hover\)\{[\s\S]*?\}\}/g, '');
  assert.doesNotMatch(outside, /:hover\b/, 'không được có quy tắc :hover bên ngoài @media(hover:hover)');
  assert.match(css, /:hover:not\(:disabled\):not\(\[aria-pressed=true\]\)/, 'hover mặc định phải loại trừ nút đang chọn [aria-pressed=true]');
});

test('chống nháy sáng: meta nền tối lúc tải trang, tái sử dụng bộ đệm canvas và backdrop trong suốt', () => {
  const html = read('web/index.html'), css = read('web/style.css');
  assert.match(html, /<meta name="color-scheme" content="dark">/, 'phải khai báo color-scheme tối trước khi nạp CSS');
  assert.match(html, /<meta name="theme-color" content="#000000">/, 'phải khai báo theme-color đen thuần');
  assert.match(css, /html,body\{[^}]*background:var\(--bg\)/, 'nền html phải đen để tránh nháy trắng khi kéo overscroll');
  assert.match(css, /\.pop-panel::backdrop\{background:transparent\}/, 'backdrop của popover không được chớp nền mặc định');

  // fit() không được gán lại width/height khi kích thước giữ nguyên (tránh giải phóng GPU backing store mỗi 2 giây).
  let writes = 0, cw = 0, ch = 0;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 2;
  const fakeCanvas = {
    clientWidth: 320, clientHeight: 160,
    get width() { return cw; }, set width(v) { writes++; cw = v; },
    get height() { return ch; }, set height(v) { writes++; ch = v; },
    getContext: () => ({ setTransform() {} }),
  };
  try {
    fit(fakeCanvas);
    assert.equal(writes, 2, 'lần đầu phải cấp kích thước canvas');
    fit(fakeCanvas);
    fit(fakeCanvas);
    assert.equal(writes, 2, 'lần vẽ sau cùng kích thước không được gán lại width/height');
  } finally {
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('cô lập vùng chạm: mọi phần tử position:absolute đều không chặn chạm và #file không đè nút thoát ←', () => {
  const html = read('web/index.html'), css = read('web/style.css');
  // Mọi khối CSS có position:absolute trong toàn dự án phải mang pointer-events:none để không cướp chạm nút bên dưới.
  const absRules = [...css.matchAll(/([^{}]+)\{([^{}]*position\s*:\s*absolute[^{}]*)\}/g)];
  assert.ok(absRules.length >= 4, 'phải kiểm đủ các khối position:absolute (.sr-only, #file, #aim, .ai-wait)');
  for (const [, sel, body] of absRules) {
    assert.match(body, /pointer-events\s*:\s*none/, `khối "${sel.trim()}" có position:absolute nhưng thiếu pointer-events:none`);
  }
  assert.match(css, /#file\{[^}]*clip-path:inset\(50%\)[^}]*pointer-events:none|#file\{[^}]*pointer-events:none[^}]*clip-path:inset\(50%\)/, '#file phải cắt gọn và vô hiệu hóa pointer-events');
  assert.doesNotMatch(html, /<label[^>]*for="file"[^>]*>Chọn ảnh<\/label>/, 'không giữ nút Chọn ảnh thừa ở ngoài khi đã có nút gửi ảnh trong khung chat AI');
  assert.match(html, /<input type="file" id="file"[^>]*tabindex="-1"[^>]*>/, '#file ẩn tách khỏi nút #src-live và chỉ mở qua nút gửi ảnh trong khung chat');
});

test('countdown và liveStatus gọn sạch: bỏ chữ "đóng nến sau" và chỉ hiển thị chấm trạng thái/cảnh báo', () => {
  assert.equal(countdown(Number.NaN), '');
  assert.equal(countdown(Infinity), '');
  assert.equal(countdown(-12), '00:00');
  assert.equal(countdown(0), '00:00');
  assert.equal(countdown(59), '00:59');
  assert.equal(countdown(60), '01:00');
  assert.equal(countdown(275), '04:35');
  assert.equal(countdown(3599), '59:59');
  assert.equal(countdown(3600), '01:00:00');
  assert.equal(countdown(86399), '23:59:59');
  assert.equal(countdown(86400), '1d 00:00:00');
  assert.equal(countdown(2 * 86400 + 3 * 3600 + 4 * 60 + 5), '2d 03:04:05');

  assert.deepEqual(liveStatus(null, false), ['init', 'Đang kết nối…']);
  assert.deepEqual(liveStatus(true, true), ['live', 'Trực tiếp']);
  assert.deepEqual(liveStatus(true, true, true), ['stale', 'Sàn tạm ngừng cập nhật nến mới']);
  assert.deepEqual(liveStatus(false, true), ['retry', 'Mất kết nối, đang thử lại']);
  assert.deepEqual(liveStatus(false, true, true), ['retry', 'Mất kết nối, đang thử lại']);
  assert.deepEqual(liveStatus(false, false), ['offline', 'Không gọi được Binance, dùng dữ liệu có sẵn']);
  assert.deepEqual(liveStatus(false, false, false, true), ['offline', 'Không gọi được Binance và chưa tải được dữ liệu']);
});

test('thanh đầu trực tiếp gói gọn 1 hàng: giá, biến động, đếm ngược và chấm cảnh báo nằm trong .lv-bar, không còn .ticker thừa', () => {
  const html = read('web/index.html'), css = read('web/style.css'), liveJs = read('web/js/ui/live-sample.js');
  assert.doesNotMatch(html, /class="ticker"/, 'không được tách riêng hàng .ticker gây thừa khoảng trống');
  assert.doesNotMatch(css, /\.ticker\b/, 'CSS không còn quy tắc .ticker thừa');
  assert.doesNotMatch(liveJs, /đóng nến sau /, 'không hiện chữ thừa "đóng nến sau" trước bộ đếm ngược');
  const lvBar = html.match(/<div class="lv-bar">[\s\S]*?<\/div>\s*<div id="lv-asset-pop"/)?.[0] ?? '';
  assert.ok(lvBar, 'phải có khối .lv-bar');
  for (const id of ['lv-asset-btn', 'lv-tf-btn', 'lv-state', 'lv-price', 'lv-num', 'lv-unit', 'lv-move', 'lv-left', 'src-photo']) {
    assert.ok(lvBar.includes(`id="${id}"`), `#${id} phải nằm gọn bên trong .lv-bar`);
  }
  assert.match(lvBar, /id="lv-state" class="lv-dot"[^>]*><span class="sr-only">/, 'chấm trạng thái chỉ hiện hình tròn, chữ dành cho trình đọc màn hình');
  assert.match(css, /\.lv-bar\{[^}]*container-type:inline-size/, '.lv-bar phải thích ứng theo container-type:inline-size');
  assert.match(css, /\.lv-dot\[data-state=live\]/, 'phải có màu chấm khi trực tiếp');
  assert.match(css, /\.lv-dot\[data-state=retry\]/, 'phải có màu chấm cảnh báo khi mất nối đang thử lại');
  assert.match(css, /\.lv-dot\[data-state=stale\]/, 'phải có màu chấm cảnh báo khi sàn ngừng cập nhật');
  assert.match(css, /\.lv-dot\[data-state=offline\]/, 'phải có màu chấm cảnh báo đỏ khi ngoại tuyến');
});

test('nút Tìm ngắn gọn và luôn nằm chung 1 hàng với ô phạm vi trên cả máy tính lẫn điện thoại', () => {
  assert.deepEqual(findLabel(0), ['Tìm', '', 'Tìm đoạn giống']);
  assert.deepEqual(findLabel(-5), ['Tìm', '', 'Tìm đoạn giống']);
  assert.deepEqual(findLabel(500_000), ['Tìm', '0,50 MB', 'Tìm 0,50 MB: tải nến về rồi tìm đoạn giống']);
  assert.deepEqual(findLabel(15_900_000), ['Tìm', '15,9 MB', 'Tìm 15,9 MB: tải nến về rồi tìm đoạn giống']);

  const html = read('web/index.html'), css = read('web/style.css'), appJs = screen();
  assert.match(html, /id="find"[^>]*>Tìm<\/button>/, 'nút tìm mặc định chỉ ghi "Tìm"');
  assert.doesNotMatch(appJs, /`Tìm đoạn giống/, 'giao diện không được ghi lại chữ dài "Tìm đoạn giống" lên nút');
  assert.match(css, /\.act-row\{[^}]*grid-template-columns:minmax\(0,1fr\) auto/, 'hàng hành động phải đặt ô phạm vi + nút Tìm trên cùng 1 hàng');
  assert.doesNotMatch(css, /\.big\{[^}]*width:100%/, 'nút Tìm không kéo dãn full chiều rộng tạo khoảng trống thừa');
  const mobile = css.match(/@media\(max-width:560px\)\{([\s\S]*?)\n@media/)?.[1] ?? '';
  assert.doesNotMatch(mobile, /\.act-row\{grid-template-columns:minmax\(0,1fr\)/, 'trên điện thoại không được bẻ .act-row xuống 2 hàng khi đang chờ bấm Tìm');
});

test('parseIntRange hỗ trợ không giới hạn trên (từ 1 trở lên) và chặn mọi đầu vào không hợp lệ', () => {
  assert.equal(parseIntRange('1', 1), 1);
  assert.equal(parseIntRange('  40 ', 1), 40);
  assert.equal(parseIntRange('0', 1), 1);
  assert.equal(parseIntRange('50000', 1), 50000);
  assert.equal(parseIntRange('0', 0), 0);
  assert.equal(parseIntRange('123456', 0), 123456);
  assert.equal(parseIntRange('9999', 5, 300), 300);
  assert.equal(parseIntRange('999999999999999999999', 1), null);
  assert.equal(parseIntRange('', 1), null);
  assert.equal(parseIntRange('   ', 0), null);
  assert.equal(parseIntRange('-10', 0), null);
  assert.equal(parseIntRange('12.5', 1), null);
  assert.equal(parseIntRange('abc', 1), null);
  assert.equal(parseIntRange('1e3', 1), null);
  assert.equal(parseIntRange(null, 1), null);
  assert.equal(parseIntRange(undefined, 1), null);
  assert.equal(parseIntRange(Number.NaN, 1), null);
});

test('drawHit vẽ an toàn với mẫu 1 nến và gộp theo cột điểm ảnh O(width) khi số nến lên tới hàng nghìn', () => {
  const rects = [];
  const ctx = {
    setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, fillText() {}, clearRect() {},
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, color: this.fillStyle }); },
  };
  const canvas = { clientWidth: 360, clientHeight: 132, getContext: () => ctx };
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle, prevDpr = globalThis.devicePixelRatio;
  const vars = { '--up': '#00c087', '--down': '#f6465d', '--ink': '#f5f5f7', '--veil': '#17171b', '--soft': '#8e929b', '--line-hi': '#35353e' };
  globalThis.devicePixelRatio = 2;
  globalThis.document = { documentElement: { dataset: {} }, body: { append() {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: n => vars[n] ?? '' });
  try {
    // 1 nến mẫu + 1 nến xem tiếp: vẽ sạch, có chấm đánh dấu nến mẫu và không NaN.
    const one = [100, 110, 95, 108];
    drawHit(canvas, { n: 1, ahead: 1, px: one, after: [108, 112, 104, 111] }, one);
    assert.ok(rects.length > 0 && rects.every(r => Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)));
    assert.ok(rects.some(r => r.color === '#f5f5f7' && r.w === 4 && r.h === 4), 'mẫu 1 nến phải vẽ điểm đánh dấu đường giá đóng');

    // 2000 nến mẫu + 2000 nến sau đó trên khung 360px: gộp theo cột điểm ảnh nên số fillRect <= 2 * 360 + 20 thay vì 8000.
    rects.length = 0;
    const big = Array.from({ length: 2000 }, (_, i) => [100 + (i % 7), 110 + (i % 7), 95 + (i % 7), 102 + (i % 5)]).flat();
    drawHit(canvas, { n: 2000, ahead: 2000, px: big, after: big }, big);
    assert.ok(rects.length < 900, `gộp cột điểm ảnh phải giữ số lệnh vẽ O(width), thực tế ${rects.length}`);
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle; globalThis.devicePixelRatio = prevDpr;
  }
});

test('Mẫu đối chiếu và Xem tiếp dùng ô nhập số thủ công không giới hạn (từ 1 trở lên), bỏ hẳn thanh trượt/nút bấm sẵn và bỏ toàn bộ khối tóm tắt + Giống ngay lúc này', () => {
  const html = read('web/index.html'), css = read('web/style.css'), appJs = screen();
  // Không còn thanh trượt #lv-len dạng range hay dãy nút bấm sẵn #lv-lens / #ahead-chips
  assert.doesNotMatch(html, /type="range"[^>]*id="lv-len"|id="lv-len"[^>]*type="range"/, '#lv-len không còn là thanh trượt range');
  assert.doesNotMatch(html, /id="lv-lens"|id="ahead-chips"|id="lv-len-text"/, 'không còn nút chọn nhanh số nến hay xem tiếp');
  assert.match(html, /<input type="number" id="lv-len" inputmode="numeric" min="1" step="1">/, '#lv-len nhận số nguyên từ 1 và không có thuộc tính max');
  assert.match(html, /<input type="number" id="ahead" inputmode="numeric" min="0" step="1" placeholder="= mẫu">/, '#ahead nhận số nguyên từ 0 và không có thuộc tính max');
  assert.doesNotMatch(appJs, /MAX_LEN|MAX_AHEAD/, 'giao diện không còn trần giả MAX_LEN/MAX_AHEAD');

  // Chống Safari iOS tự phóng to khi chạm ô nhập trên điện thoại
  const mobile = css.match(/@media\(max-width:560px\)\{([\s\S]*?)\n@media/)?.[1] ?? '';
  assert.match(mobile, /\.num-wrap input\{font-size:16px\}/, 'ô nhập số trên điện thoại phải có cỡ chữ 16px để không bị tự zoom');

  // Bỏ hẳn toàn bộ khối tóm tắt (#summary, #sum-bar, #caveat) và bảng Giống ngay lúc này (#radar, #radar-grid)
  assert.doesNotMatch(html, /id="summary"|id="sum-bar"|id="sum-text"|id="sum-from"|id="caveat"|id="radar"|id="radar-grid"|id="radar-note"|class="found-head"|Giống ngay lúc này|Lưu ý thống kê/, 'không còn khối #summary hay #radar trong HTML');
  assert.doesNotMatch(css, /#summary|#sum-bar|#sum-text|#sum-from|#caveat|#radar|\.found-head/, 'không còn CSS thừa của #summary hay #radar');
  assert.doesNotMatch(appJs, /radar\.js|stats\.js|sum-bar|sum-text|sum-from|caveat|radar-grid|radar-note|ahead-chips/, 'giao diện không còn tham chiếu tới radar/stats/summary');
  assert.doesNotMatch(appJs, /lv-lens|lv-len-text/, 'giao diện không còn tham chiếu tới #lv-lens hay #lv-len-text');
});

test('rangePct và drawHit 1 nến giữ nguyên tỷ lệ biên độ thật (realPrice) và vẽ khung đối chiếu nến mẫu rõ ràng', () => {
  assert.equal(rangePct(0.1636), '0,16%');
  assert.equal(rangePct(0.9064), '0,91%');
  assert.equal(rangePct(12.34), '12,3%');

  const strokes = [], rects = [];
  let curPath = [];
  const ctx = {
    setTransform() {}, setLineDash() {}, fillText() {}, clearRect() {},
    beginPath() { curPath = []; },
    moveTo(x, y) { curPath.push({ op: 'M', x, y }); },
    lineTo(x, y) { curPath.push({ op: 'L', x, y }); },
    stroke() { strokes.push({ color: this.strokeStyle, pts: curPath }); },
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, color: this.fillStyle }); },
  };
  const canvas = { clientWidth: 360, clientHeight: 132, getContext: () => ctx };
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle, prevDpr = globalThis.devicePixelRatio;
  const vars = { '--up': '#00c087', '--down': '#f6465d', '--ink': '#f5f5f7', '--veil': '#17171b', '--soft': '#8e929b', '--line-hi': '#35353e' };
  globalThis.devicePixelRatio = 2;
  globalThis.document = { documentElement: { dataset: {} }, body: { append() {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: n => vars[n] ?? '' });
  try {
    // Mẫu 1 nến 0,2% vs kết quả 1 nến 1,0% (lớn gấp 5 lần): khi realPrice=true, khung nét đứt của mẫu phải cao xấp xỉ 1/5 nến kết quả.
    const sample = [10000, 10010, 9990, 9995]; // range = 20 / 10000 = 0,2%
    const bigHit = [10000, 10050, 9950, 9975]; // range = 100 / 10000 = 1,0%
    drawHit(canvas, { n: 1, ahead: 1, realPrice: true, px: bigHit, after: [9975, 9990, 9960, 9970] }, sample);
    const wire = strokes.find(s => s.color === '#f5f5f7');
    assert.ok(wire && wire.pts.length >= 9, 'phải vẽ khung đối chiếu râu + thân của nến mẫu 1 nến');
    const ys = wire.pts.map(p => p.y), wireH = Math.max(...ys) - Math.min(...ys);
    const hitWick = rects.find(r => r.color === '#f6465d' && r.w <= 2);
    assert.ok(hitWick && wireH > 0 && wireH < hitWick.h * 0.3, `khung mẫu 0,2% phải nhỏ ~1/5 nến khớp 1,0%, thực tế ${wireH.toFixed(1)} vs ${hitWick?.h.toFixed(1)}`);

    // Chế độ ảnh (realPrice=false) với mẫu ngược chiều nến khớp: khung mẫu tuyệt đối không được lật ngược râu trên/dưới.
    strokes.length = 0;
    const photoRed = [-200, -180, -260, -240]; // h=-180 > o=-200 > c=-240 > l=-260
    const photoGreenHit = [10000, 10060, 9940, 10040]; // tăng ngược chiều
    drawHit(canvas, { n: 1, ahead: 1, realPrice: false, px: photoGreenHit, after: [10040, 10050, 10030, 10045] }, photoRed);
    const wirePhoto = strokes.find(s => s.color === '#f5f5f7');
    assert.ok(wirePhoto && wirePhoto.pts.length >= 9);
    const [hiPt, topPt, botPt, loPt] = wirePhoto.pts;
    assert.ok(hiPt.y <= topPt.y && topPt.y <= botPt.y && botPt.y <= loPt.y, 'khung đối chiếu chế độ ảnh phải giữ đúng thứ tự cao >= thân >= thấp');
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle; globalThis.devicePixelRatio = prevDpr;
  }
});

test('pct, pctClass và rangePct không bao giờ hiện +0,00% / −0,00% kèm mũi tên màu sai và đồng nhất ở mọi ngưỡng biên', () => {
  // Dưới ngưỡng làm tròn 0,005%: luôn hiển thị "0,00%" trung tính, không dấu và không tô màu tăng/giảm.
  for (const v of [0, -0, 0.002, -0.002, 0.004999, -0.004999]) {
    assert.equal(pct(v), '0,00%', `pct(${v}) phải trung tính`);
    assert.equal(pctClass(v), '', `pctClass(${v}) phải rỗng`);
  }
  // Đúng ngưỡng 0,005% trở lên: hiện dấu và màu đồng nhất.
  assert.equal(pct(0.005), '+0,01%');
  assert.equal(pctClass(0.005), 'up');
  assert.equal(pct(-0.005), '−0,01%');
  assert.equal(pctClass(-0.005), 'down');

  // Chuyển mượt từ 2 chữ số thập phân sang 1 chữ số tại 9,995% (không bị nhảy "10,00%").
  assert.equal(pct(9.9949), '+9,99%');
  assert.equal(pct(9.995), '+10,0%');
  assert.equal(pct(-9.995), '−10,0%');
  assert.equal(rangePct(9.9949), '9,99%');
  assert.equal(rangePct(9.995), '10,0%');

  // Giá trị không hữu hạn không bao giờ lọt chữ "NaN%" hay "∞%" ra giao diện.
  for (const bad of [Number.NaN, Infinity, -Infinity, undefined]) {
    assert.equal(pct(bad), '');
    assert.equal(pctClass(bad), '');
    assert.equal(rangePct(bad), '');
  }

  // Bất biến đồng bộ: results.js và live-sample.js đều dùng pctClass chung làm nguồn chân lý duy nhất.
  const resultsJs = read('web/js/ui/results.js'), liveJs = read('web/js/ui/live-sample.js');
  assert.match(resultsJs, /pctClass\(then\.change\)/, 'results.js phải dùng pctClass(then.change)');
  assert.match(liveJs, /pctClass\(move\)/, 'live-sample.js phải dùng pctClass(move)');
});

test('take() kiểm tra mẫu rỗng trước khi đọc mốc thời gian before của mẫu', async () => {
  const { LiveSample } = await import('../web/js/ui/live-sample.js'), store = { slot: (tf, t) => t / 1000 + 7 };
  const take = (count, len) => {
    const rows = Array.from({ length: count }, (_, k) => ({ t: 1000 * (k + 1), px: [100 + k, 110 + k, 90 + k, 105 + k] }));
    return Object.assign(Object.create(LiveSample.prototype), { feedOf: () => ({ rows, form: null }), stores: { BTC: store }, asset: 'BTC', tf: '5m', len }).take();
  };
  assert.equal(take(0, 40), null, 'chưa có nến nào thì không có mẫu, và không được ném TypeError');
  const all = take(3, 40), some = take(50, 40);
  assert.equal(all.px.length, 12); assert.equal(all.before, 1000, 'mẫu ngắn hơn yêu cầu thì tính từ nến đầu tiên đang có');
  assert.equal(some.px.length, 160); assert.equal(some.before, 11000, 'chỉ so với những đoạn kết thúc trước nến đầu của mẫu');
  assert.ok(some.meta.rel > 0 && some.realPrice && some.key === 'BTC/5m/40/50000/149,159,139,154');
  // Tín hiệu bối cảnh nhìn lại xa hơn mẫu, nên phải đưa kèm đủ nến đứng trước, và nói đúng nến đầu là nến nào của kho.
  assert.deepEqual({ ...some.around, px: some.around.px.length }, { store, tf: '5m', first: 8, px: 200 }, 'có ít nến thì đưa hết');
  const long = take(300, 1).around; assert.equal(long.px.length, 4 * (LEAD + 1)); assert.equal(long.first, 300 - LEAD + 7); assert.deepEqual(long.px.slice(-4), [399, 409, 389, 404], 'nến cuối phải là nến cuối của mẫu');
});

test('sàn sửa giá nến vừa đóng thì đã là mẫu khác: phải tìm lại và vẽ lại; nến đang chạy nhúc nhích thì mẫu vẫn vậy', async () => {
  const { LiveSample } = await import('../web/js/ui/live-sample.js'), { document: was } = globalThis, chart = { clientWidth: 320, clientHeight: 160 };
  const el = { textContent: '', getAttribute: () => null, setAttribute() {}, removeAttribute() {} }, form = c => ({ t: 3000, px: [118, 119, 110, c] }), rows = c => [{ t: 1000, px: [100, 110, 90, 105] }, { t: 2000, px: [105, 120, 100, c] }];
  const feed = { rows: rows(118), form: form(118) }, live = Object.assign(Object.create(LiveSample.prototype), { feedOf: () => feed, stores: { BTC: { digits: 2 } }, asset: 'BTC', tf: '5m', len: 2, tick() {}, draw() { drawn++; } }); let drawn = 0;
  globalThis.document = { getElementById: id => id === 'lv-chart' ? { ...el, ...chart } : el };
  try {
    const { key } = live; live.paint(); live.paint(); assert.equal(drawn, 1, 'không có gì mới thì không vẽ lại');
    feed.form = form(117); live.paint(); assert.deepEqual([live.key, drawn], [key, 2]);
    feed.rows = rows(117); live.paint(); assert.notEqual(live.key, key, 'giá đóng đã sửa mà trang vẫn tưởng là mẫu cũ thì không tìm lại'); assert.equal(drawn, 3);
  } finally { globalThis.document = was; }
});

test('tín hiệu của mẫu và tín hiệu bị lệch được ghi bằng lời, theo khung của đúng đoạn đang nói tới', () => {
  const closed = Date.UTC(2026, 11, 26, 7, 35), side = (side, at = 0.5) => ({ side, at });
  const full = { up1: { k: 2, m: 3, dir: -1, at: 0.351 }, up2: { k: 7, m: 12, dir: 1, at: 0.8 }, sweep: side(0, 0.349), fvg: 0, atr: 1.4166, streak: -3, ibs: { at: 0.8249, up: 0.05, low: 0.4 }, er: -0.352, hour: 455, day: 2, session: 0, round: 1, pace: 1.12 };
  assert.deepEqual(Object.keys(full).sort(), [...NAMES].sort(), 'tín hiệu nào cũng phải có lời');
  assert.deepEqual(signs(full, '5m', closed), [
    ['Nến 15m', 'giảm, xong 2/3, giá ở 35%'], ['Nến 1h', 'tăng, xong 7/12, giá ở 80%'], ['Donchian 14', 'trong kênh, giá ở 35%'], ['FVG', 'không có'], ['Nến / ATR 14', '1,42 lần'], ['Chuỗi nến', '3 nến giảm'],
    ['IBS', '0,82, râu trên 5%, dưới 40%'], ['ER 14', '−0,35'], ['Giờ đóng nến', clock(closed)], ['Hôm trước', 'quét đáy (PDL)'], ['Phiên trước', 'trong biên độ'], ['Số tròn', 'chạm mốc, đóng bên trên'], ['ATR 14 / ATR 100', '1,12 lần'],
  ]);
  const say = (k, v, tf = '5m') => signs({ ...Object.fromEntries(NAMES.map(x => [x, null])), [k]: v }, tf, closed).map(([, text]) => text).join();
  assert.deepEqual([1, 2, 3, 4].map(k => say('sweep', side(k))), ['quét đỉnh', 'quét đáy', 'đóng trên đỉnh', 'đóng dưới đáy']);
  assert.deepEqual([0, 1, 2, 3, 4].map(k => say('day', k)), ['trong biên độ', 'quét đỉnh (PDH)', 'quét đáy (PDL)', 'đóng trên đỉnh (PDH)', 'đóng dưới đáy (PDL)']);
  assert.deepEqual([0, 1, 2, 3, 4].map(k => say('session', k)), ['trong biên độ', 'quét đỉnh', 'quét đáy', 'đóng trên đỉnh', 'đóng dưới đáy']);
  assert.deepEqual([0, 1, 2, 3, 4].map(k => say('round', k)), ['ở xa mốc', 'chạm mốc, đóng bên trên', 'chạm mốc, đóng bên dưới', 'sát trên mốc', 'sát dưới mốc']);
  assert.deepEqual([1, -1].map(k => say('fvg', k)), ['tăng', 'giảm']); assert.deepEqual([0, 1, 4, -4].map(k => say('streak', k)), ['nến không thân', '1 nến tăng', 'từ 4 nến tăng', 'từ 4 nến giảm']);
  assert.equal(say('up1', { k: 1, m: 1, dir: 0, at: 0.5 }), 'đứng giá, xong 1/1, giá ở 50%'); assert.deepEqual([0, 0.004, 1].map(v => say('er', v)), ['0,00', '0,00', '1,00']);
  // Tín hiệu mẫu không có thì không ghi ra, chứ không ghi số 0.
  assert.deepEqual(signs({ ...full, day: null, session: null }, '5m', closed).map(([k]) => k).filter(k => /trước/.test(k)), []);
  // Đoạn 1 giờ thì nến lớn của nó là 4 giờ và 1 ngày; khung tuần không có nến nào lớn hơn để so.
  assert.equal(signNames(['pace', 'hour', 'up2', 'up1'], '1h'), 'nến 4h, nến 1d, giờ, ATR 14/100'); assert.equal(signNames(['day', 'up1', 'up2', 'ibs', 'round'], '1w'), 'nến khung lớn, IBS và râu, hôm trước, số tròn'); assert.equal(signNames([], '5m'), '');
  for (const tf of Object.keys(TF_NAME)) assert.equal(signNames(NAMES, tf).split(', ').length, UPPER[tf] ? NAMES.length : NAMES.length - 1, tf);
});

test('price, int, score và mb trả chuỗi rỗng với đầu vào không hữu hạn hoặc digits không hợp lệ', () => {
  for (const bad of [Number.NaN, Infinity, -Infinity, undefined, null, '12']) {
    assert.equal(price(bad, 2), '', `price(${String(bad)}, 2)`);
    assert.equal(int(bad), '', `int(${String(bad)})`);
    assert.equal(score(bad), '', `score(${String(bad)})`);
    assert.equal(mb(bad), '', `mb(${String(bad)})`);
  }
  for (const badDigits of [Number.NaN, Infinity, -1, 1.5, 400, '2']) {
    assert.equal(price(12345, badDigits), '', `price(12345, ${String(badDigits)})`);
  }
  // Giữ nguyên hoàn toàn hành vi hợp lệ hiện có.
  assert.equal(price(12345, 2), '123,45');
  assert.equal(price(12345, 4), '1,2345');
  assert.equal(price(42, 0), '42,00');
  assert.equal(int(1234567), '1.234.567');
  assert.equal(score(0.9999), '99,9%');
  assert.equal(score(1.2), '100,0%');
  assert.equal(score(-0.1), '0,0%');
  assert.equal(mb(500_000), '0,50 MB');
  assert.equal(mb(15_900_000), '15,9 MB');
  assert.equal(mb(-1), '');
});

test('LiveSample.paint() không hiển thị đơn vị " USDT" mồ côi khi giá không hữu hạn', async () => {
  const { LiveSample } = await import('../web/js/ui/live-sample.js');
  const makeEl = extra => ({ textContent: '', className: '', attrs: {}, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; }, ...extra });
  const ctx = { setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, fillRect() {}, fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1 };
  const els = {
    'lv-chart': makeEl({ clientWidth: 320, clientHeight: 160, getContext: () => ctx }),
    'lv-num': makeEl(),
    'lv-unit': makeEl(),
    'lv-move': makeEl(),
    'lv-now': makeEl({ hidden: true }),
  };
  const vars = { '--up': '#00c087', '--down': '#f6465d', '--ink': '#f5f5f7', '--soft': '#8e929b', '--veil': '#17171b', '--panel': '#0a0a0c', '--line-hi': '#35353e' };
  const prevDoc = globalThis.document, prevStyle = globalThis.getComputedStyle, prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 1;
  globalThis.document = { getElementById: id => els[id], documentElement: { dataset: {} }, body: { append() {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: n => vars[n] ?? '' });
  try {
    const paint = (rows, storedErr = null) => LiveSample.prototype.paint.call({
      feed: { rows, form: null, storedErr }, n: rows.length, len: rows.length,
      stores: { BTC: { digits: 2, slot: () => 0 } }, asset: 'BTC', tf: '5m', name: 'BTC 5 phút',
      tick() {}, sample: () => rows.flatMap(r => r.px), view: new View(), draw: LiveSample.prototype.draw,
    }, true);
    paint([{ t: 0, px: [10000, 10100, 9900, 10050] }]);
    assert.equal(els['lv-num'].textContent, '100,50');
    assert.equal(els['lv-unit'].textContent, ' USDT');
    paint([{ t: 0, px: [10000, 10100, 9900, Number.NaN] }]);
    assert.equal(els['lv-num'].textContent, 'Đang tải…');
    assert.equal(els['lv-unit'].textContent, '');
    paint([{ t: 0, px: [10000, 10100, 9900, Infinity] }], new Error('offline'));
    assert.equal(els['lv-num'].textContent, 'Chưa có dữ liệu');
    assert.equal(els['lv-unit'].textContent, '');
  } finally {
    globalThis.document = prevDoc; globalThis.getComputedStyle = prevStyle; globalThis.devicePixelRatio = prevDpr;
  }
});

test('bindPopover().place() xóa maxHeight cũ trước khi đo lại chiều cao thật, tránh đè nút neo/tràn đáy khung nhìn và giữ nguyên scrollTop khi cuộn', () => {
  const prevDoc = globalThis.document, prevAdd = globalThis.addEventListener, prevW = globalThis.innerWidth, prevH = globalThis.innerHeight, prevNode = globalThis.Node;
  const listeners = new Map();
  class FakeNode {
    constructor(children = []) { this.children = children; }
    contains(el) { return el === this || this.children.some(c => c.contains(el)); }
  }
  const makeEl = (rectFn, children = []) => Object.assign(new FakeNode(children), {
    attrs: {}, dataset: {}, style: { maxWidth: '', maxHeight: '', top: '', left: '', visibility: '' },
    hidden: false, scrollTop: 0,
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener() {},
    focus() {},
    getBoundingClientRect: rectFn,
  });

  let vw = 667, vh = 375, triggerRect = { top: 327, bottom: 365, left: 16, right: 240 };
  const NATURAL_H = 497;
  const innerChild = makeEl(() => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }));
  const trigger = makeEl(() => triggerRect);
  const panel = makeEl(() => {
    const mh = Number.parseFloat(panel.style.maxHeight);
    return { top: 0, bottom: 0, left: 0, right: 360, width: 360, height: Number.isFinite(mh) ? Math.min(NATURAL_H, mh) : NATURAL_H };
  }, [innerChild]);
  // Mô phỏng hành vi thật của trình duyệt: bỏ maxHeight khiến phần tử giãn hết chiều cao tự nhiên và trình duyệt đặt scrollTop về 0.
  let rawMaxH = '';
  Object.defineProperty(panel.style, 'maxHeight', {
    get: () => rawMaxH,
    set: v => { rawMaxH = v; if (!v) panel.scrollTop = 0; },
    enumerable: true,
    configurable: true,
  });

  globalThis.Node = FakeNode;
  globalThis.document = { addEventListener: (k, f) => { (listeners.get(`doc:${k}`) ?? listeners.set(`doc:${k}`, []).get(`doc:${k}`)).push(f); } };
  globalThis.addEventListener = (k, f) => { (listeners.get(`win:${k}`) ?? listeners.set(`win:${k}`, []).get(`win:${k}`)).push(f); };
  Object.defineProperty(globalThis, 'innerWidth', { get: () => vw, configurable: true });
  Object.defineProperty(globalThis, 'innerHeight', { get: () => vh, configurable: true });

  try {
    const api = bindPopover(trigger, panel);

    // 1. Mở ở màn hình thấp 667x375 -> bị kẹp maxHeight = 313px, đóng lại rồi mở ở 390x620 với nút neo ở gần đáy (top=552).
    api.open();
    assert.equal(panel.style.maxHeight, '313px');
    api.close();

    vw = 390; vh = 620; triggerRect = { top: 552, bottom: 590, left: 16, right: 240 };
    api.open();
    const top1 = Number.parseFloat(panel.style.top), maxH1 = Number.parseFloat(panel.style.maxHeight);
    const renderedH1 = Math.min(NATURAL_H, maxH1);
    assert.equal(panel.dataset.placement, 'top');
    assert.equal(top1, 552 - 6 - NATURAL_H, 'phải đo chiều cao tự nhiên 497px thay vì 313px cũ');
    assert.ok(top1 + renderedH1 <= triggerRect.top, `không được đè nút neo (${top1 + renderedH1} > ${triggerRect.top})`);
    assert.ok(top1 + renderedH1 <= vh, `không được tràn đáy khung nhìn (${top1 + renderedH1} > ${vh})`);

    // 2. Bị kẹp 160px ở dưới, sau đó chuyển sang nơi dưới có 180px và trên có 450px: phải lật lên trên thay vì kẹt dưới do đo nhầm 160 <= 180.
    vw = 390; vh = 400; triggerRect = { top: 164, bottom: 200, left: 16, right: 240 }; // above=150, below=186 -> bottom, maxHeight=186
    api.place();
    assert.equal(panel.dataset.placement, 'bottom');
    assert.equal(panel.style.maxHeight, '186px');

    vw = 390; vh = 700; triggerRect = { top: 464, bottom: 500, left: 16, right: 240 }; // above=450, below=186
    api.place();
    assert.equal(panel.dataset.placement, 'top', 'phải lật lên trên vào khoảng 450px thay vì bị kẹt dưới do maxHeight cũ 186px');

    // 3. Cuộn bên trong chính panel không được đặt lại scrollTop về 0; cuộn trang bên ngoài cũng phải giữ nguyên scrollTop của panel.
    vw = 667; vh = 375; triggerRect = { top: 327, bottom: 365, left: 16, right: 240 };
    api.place();
    panel.scrollTop = 120;
    for (const fn of listeners.get('win:scroll') ?? []) fn({ target: panel });
    assert.equal(panel.scrollTop, 120, 'cuộn chính bảng nổi không được nhảy về đầu');
    for (const fn of listeners.get('win:scroll') ?? []) fn({ target: innerChild });
    assert.equal(panel.scrollTop, 120, 'cuộn phần tử con trong bảng nổi không được nhảy về đầu');
    for (const fn of listeners.get('win:scroll') ?? []) fn({ target: new FakeNode() });
    assert.equal(panel.scrollTop, 120, 'cuộn khung ngoài vẫn phải giữ nguyên vị trí cuộn của bảng nổi');

    api.close();
  } finally {
    globalThis.document = prevDoc;
    globalThis.addEventListener = prevAdd;
    globalThis.Node = prevNode;
    Object.defineProperty(globalThis, 'innerWidth', { value: prevW, writable: true, configurable: true });
    Object.defineProperty(globalThis, 'innerHeight', { value: prevH, writable: true, configurable: true });
  }
});


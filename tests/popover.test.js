// Kiểm thử đơn vị cho bảng nổi popover, bố cục HTML, tương phản màu OKX, ink(), chống nháy và cô lập vùng chạm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bindPopover, placePopover } from '../web/js/ui/popover.js';
import { ink, fit } from '../web/js/ui/draw.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');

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

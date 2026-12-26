// Những mảnh giao diện dùng chung: ô nhập số, ô báo lỗi, và diễn biến sau đoạn giống. Trang chạy thật thì đã có tests/e2e.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numberBox } from '../web/js/ui/dom.js';
import { Editor } from '../web/js/ui/editor.js';
import { clear, fail } from '../web/js/ui/notice.js';
import { TFS } from '../web/js/ui/format.js';
import { Scope } from '../web/js/ui/scope.js';
import { notes } from '../web/js/service/journal.js';
import { aftermath } from '../web/js/service/search.js';
import { Store } from '../web/js/service/store.js';

const withPage = async (els, run) => { const was = globalThis.document; globalThis.document = { activeElement: null, getElementById: id => els[id] }; try { await run(globalThis.document); } finally { globalThis.document = was; } };

test('ô nhập số: đổi ngay trong lúc gõ, gõ dở hay gõ sai thì số đang dùng giữ nguyên, rời ô thì hiện lại đúng số đó', () => withPage({}, page => {
  const make = opt => { const box = { value: '', blur() { this.onblur(); } }, got = []; let now = opt.start; const show = numberBox(box, { ...opt, now: () => now, set: v => { now = v; got.push(v); } }); show(); return { box, got, show, type: t => { box.value = t; box.oninput(); }, now: () => now }; };
  const len = make({ min: 1, start: 40 });
  assert.equal(len.box.value, '40');
  len.type('6'); len.type('60'); assert.deepEqual(len.got, [6, 60]);
  for (const t of ['', '-', '0', '6e1', '12.5', '99999999999999999999']) len.type(t);
  assert.equal(len.now(), 60, 'chưa phải một số dùng được thì chưa đổi gì'); len.box.blur(); assert.equal(len.box.value, '60');
  len.type(''); len.box.onkeydown({ key: 'Enter', preventDefault() {} }); assert.equal(len.box.value, '60', 'Enter cũng là rời ô');
  len.type('0'); len.box.blur(); assert.equal(len.now(), 1); assert.equal(len.box.value, '1', 'nhỏ hơn mức thấp nhất thì lấy mức thấp nhất');
  // Ô trống cũng là một lựa chọn: xem tiếp đúng bằng số nến của mẫu.
  const ahead = make({ min: 0, none: 0, start: 12 });
  assert.equal(ahead.box.value, '12'); ahead.type(''); assert.equal(ahead.now(), 0); ahead.box.blur(); assert.equal(ahead.box.value, '');
  ahead.type('0'); ahead.box.blur(); assert.equal(ahead.box.value, ''); assert.deepEqual(ahead.got, [0]);
  // Đang gõ thì phần khác của trang có vẽ lại cũng không được giật chữ khỏi tay người dùng.
  ahead.type('7'); ahead.box.value = '7x'; page.activeElement = ahead.box; ahead.show(); assert.equal(ahead.box.value, '7x'); page.activeElement = null; ahead.show(); assert.equal(ahead.box.value, '7');
}));

test('báo lỗi: câu của trang thì hiện nguyên văn, câu của trình duyệt thì thay bằng lời dễ hiểu; việc nào hết lỗi chỉ gỡ lời của việc đó', async t => {
  const box = { hidden: true, textContent: '' }, seen = [];
  t.mock.method(console, 'error', e => seen.push(e));
  await withPage({ error: box }, () => {
    fail(new Error('Không tải được dữ liệu nến.'), 'nến trực tiếp'); assert.equal(box.hidden, false); assert.equal(box.textContent, 'Không tải được dữ liệu nến.'); assert.equal(seen.length, 0);
    clear('đọc ảnh'); assert.equal(box.hidden, false, 'việc khác chạy được không có nghĩa là nến trực tiếp đã hết lỗi'); clear('nến trực tiếp'); assert.equal(box.hidden, true);
    // Lỗi lập trình trong worker sang tới trang chỉ còn là một Error thường, câu chữ vẫn là tiếng Anh của trình duyệt.
    for (const e of [new TypeError("Cannot read properties of undefined (reading 'px')"), new Error('memory access out of bounds'), undefined, 'chuỗi trần']) { fail(e, 'tìm'); assert.match(box.textContent, /^Trang gặp lỗi ngoài dự kiến/); clear(); assert.equal(box.hidden, true); }
    assert.equal(seen.length, 4, 'người sửa mã vẫn phải thấy lỗi gốc'); assert.ok(notes().some(l => /Lỗi ở tìm: Error: memory access/.test(l.text)));
    fail(new DOMException('Đã dừng', 'AbortError')); assert.equal(box.hidden, true, 'người dùng tự bấm dừng thì không phải lỗi');
  });
});

test('diễn biến sau đoạn giống: chỉ lấy nến đã đóng, đoạn nằm cuối kho thì nói là chưa có nến sau', async () => {
  const asked = [], row = k => [100 + k, 110 + k, 90 + k, 105 + k], store = { count: () => 50, range: async (tf, i, n, signal) => { asked.push([tf, i, n]); signal?.throwIfAborted(); return { i, n, px: Int32Array.from(Array.from({ length: n }, (_, k) => row(i + k)).flat()) }; } };
  const [mid, edge, last] = await aftermath([10, 44, 47].map(i => ({ store, tf: '1h', i, score: 0.9 })), 3, 5);
  assert.deepEqual(asked, [['1h', 10, 8], ['1h', 44, 6], ['1h', 47, 3]], 'không hỏi quá nến cuối đã đóng');
  assert.equal(mid.px.length, 12); assert.equal(mid.after.length, 20); assert.equal(mid.then.bars, 5); assert.equal(mid.ahead, 5); assert.equal(mid.score, 0.9);
  assert.ok(Math.abs(mid.then.change - (122 / 117 - 1) * 100) < 1e-9, 'tính từ giá đóng của nến cuối trong đoạn');
  assert.equal(edge.then.bars, 3); assert.equal(last.after.length, 0); assert.equal(last.then, null);
  await assert.rejects(aftermath([{ store, tf: '1h', i: 1 }], 3, 5, AbortSignal.abort()), { name: 'AbortError' });
});

test('số MB ghi trên nút: mẫu trực tiếp thì kể cả nến 8 giờ của mọi đồng đang tìm và của chính đồng làm mẫu, ảnh thì không', () => withPage(new Proxy({}, { get: () => ({}) }), () => {
  const man = JSON.parse(readFileSync(new URL('../web/data/manifest.json', import.meta.url))), stores = Object.fromEntries(Object.keys(man.assets).map(a => [a, Object.assign(new Store('https://x.test/', man, a), { shelf: { has: () => false, near: () => false } })]));
  let own = null; const scope = new Scope({ get: (k, ok, none) => none, set() {} }, () => {}, () => own); scope.open(stores);
  const size = (tfs, assets = Object.keys(stores)) => { Object.assign(scope, { tfs, assets }); return scope.bytes; }, small = TFS.slice(2), eight = a => stores[a].bytes('8h'), all = Object.keys(stores).reduce((s, a) => s + eight(a), 0);
  const bare = size(small), one = size(['1h'], ['BTC']); assert.equal(bare, Object.values(stores).reduce((s, x) => s + x.bytes('5m'), 0)); assert.equal(one, stores.BTC.bytes('1h'));
  own = 'ETH'; assert.equal(size(small), bare + all); assert.equal(size(['1h'], ['BTC']), one + eight('BTC') + eight('ETH'), 'mẫu là ETH mà chỉ tìm trong BTC thì vẫn phải biết đỉnh đáy phiên trước của ETH');
  assert.equal(size(['8h'], ['ETH']), eight('ETH'), 'đang tìm trong khung 8 giờ thì không kể hai lần'); assert.equal(size([], ['BTC']), 0, 'chưa chọn khung nào thì chưa có gì để tải'); assert.equal(size(['1h'], []), 0);
}));

test('khung phóng to: nhãn của bốn vạch không đè lên nhau, kể cả khi nến chỉ là một vạch ngang', async t => {
  const words = [], g = new Proxy({ measureText: s => ({ width: 7 * s.length }), fillText: (s, x, y) => words.push({ s, x, y }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
  const on = new Map(), box = { clientWidth: 500, clientHeight: 176, style: {}, getContext: () => g, addEventListener: (k, f) => on.set(k, f), removeEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }), matches: () => false, focus() {} }, els = new Proxy({ loupe: box }, { get: (o, id) => o[id] ??= {} });
  t.after(() => { delete globalThis.devicePixelRatio; }); globalThis.devicePixelRatio = 2;
  await withPage(els, () => {
    const doji = { x: 50, o: -100, h: -98, l: -102, c: -100 }, flat = { x: 60, o: -100, h: -100, l: -100, c: -100 }, tall = { x: 70, o: -130, h: -60, l: -140, c: -70 };
    const sheet = { candles: [doji, flat, tall], image: { width: 200, height: 200 }, pitch: 10, width: 6 }, editor = new Editor(sheet, { redraw: () => editor.draw(), edited() {}, leave() {} });
    for (let i = 0; i < 3; i++) {
      words.length = 0; editor.select(i); assert.deepEqual(words.map(w => w.s).sort(), ['Cao', 'Mở', 'Thấp', 'Đóng'], `nến ${i + 1}`);
      const y = Object.fromEntries(words.map(w => [w.s, w.y]));
      assert.ok(y.Thấp - y.Cao >= 20 && y.Mở - y.Đóng >= 20, `nến ${i + 1}: ${JSON.stringify(y)}`);
      for (const w of words) assert.ok(w.y >= 10 && w.y <= 166, `nhãn ${w.s} của nến ${i + 1} phải nằm trong khung`);
    }
    // Bốn vạch của nến phẳng trùng nhau: chạm phía nào của vạch thì dời vạch của phía đó, không thì có một chiều kéo mãi không ăn.
    const drag = (x, from, to) => { editor.select(1); Object.assign(flat, { o: -100, h: -100, l: -100, c: -100 }); const e = (type, y) => on.get(type)({ type, isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, preventDefault() {} }); e('pointerdown', from); e('pointermove', to); e('pointerup', to); return { ...flat }; };
    const up = drag(60, 80, 40), down = drag(60, 96, 136), high = drag(440, 80, 40), low = drag(440, 96, 136);
    assert.ok(up.c > up.o && up.l === -100, `kéo thân lên: ${JSON.stringify(up)}`); assert.ok(down.o < down.c && down.h === -100, `kéo thân xuống: ${JSON.stringify(down)}`);
    assert.ok(high.h > -100 && high.l === -100, `kéo râu lên: ${JSON.stringify(high)}`); assert.ok(low.l < -100 && low.h === -100, `kéo râu xuống: ${JSON.stringify(low)}`);
  });
});

test('MatchScreen.beat: nhịp cũ đọc kho chậm không được ghi đè trạng thái của nhịp mới hơn', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stubEl = () => ({
    hidden: false, disabled: false, value: '', textContent: '', style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevRO = globalThis.ResizeObserver;
  const prevAdd = globalThis.addEventListener;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.addEventListener = () => {};
  globalThis.document = {
    activeElement: null, hidden: false,
    getElementById: id => els[id],
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
    });
    let releaseSlow;
    const states = [];
    const feed = { stale: false, stored: () => new Promise(ok => { releaseSlow = ok; }) };
    screen.live = {
      feed, empty: false, ready: true, summary: '',
      paint() {}, state(ok) { states.push(ok); }, show() {}, tick() {},
    };
    screen.finder.auto = () => {};

    const slowOffline = screen.beat(false); // nhịp 1 chậm (đang await feed.stored)
    await screen.beat(true);                // nhịp 2 mới hơn hoàn tất ngay với ok = true
    releaseSlow();
    await slowOffline;

    assert.deepEqual(states, [true], 'nhịp cũ hoàn tất sau không được ghi đè trạng thái mới');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('MatchScreen: tải phần đọc ảnh thất bại tạm thời không khoá vĩnh viễn màn ảnh và thử lại thành công khi mạng ổn', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stubEl = () => ({
    hidden: true, disabled: false, value: '', textContent: '', style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevRO = globalThis.ResizeObserver;
  const prevAdd = globalThis.addEventListener;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.addEventListener = () => {};
  globalThis.document = {
    activeElement: null, hidden: false,
    getElementById: id => els[id],
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    let loads = 0, constructed = 0, releaseSecond;
    const opened = [], attempts = [];
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      constructor() { constructed++; }
      show() {}
      quit() { return false; }
      take() { return null; }
      async open(blob, note) { this.blank = false; this.filled = true; this.ready = true; opened.push([blob, note]); }
    }
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: attempt => {
        attempts.push(attempt);
        loads++;
        if (loads === 1) return Promise.reject(new TypeError('Failed to fetch'));
        return new Promise(ok => { releaseSecond = () => ok({ PhotoSample: FakePhotoSample }); });
      },
    });

    // Lần 1: bấm sang màn ảnh lúc mạng rớt tạm thời -> báo lỗi dễ hiểu, tắt vòng chờ, chưa có ảnh.
    els['src-photo'].onclick();
    await new Promise(ok => setImmediate(ok));
    assert.deepEqual(attempts, [0]);
    assert.equal(constructed, 0);
    assert.equal(els['shot-wait'].hidden, true);
    assert.equal(els.error.hidden, false);
    assert.match(els.error.textContent, /^Chưa tải được phần đọc ảnh.*tải lại trang/);
    assert.equal(screen.photo.blank, true);

    // Lần 2: mạng đã hồi phục -> gọi đồng thời (#src-photo + mở ảnh) phải thử tải lại đúng 1 lần và gỡ lỗi cũ.
    els['src-photo'].onclick();
    const retryA = screen.show(new Blob(['a']));
    const retryB = screen.show(new Blob(['b']));
    assert.deepEqual(attempts, [0, 1], 'sau khi lỗi tạm thời phải thử tải lại với số lần thử tăng lên và gộp gọi song song');
    assert.equal(els['shot-wait'].hidden, false, 'đang tải lại phải hiện vòng chờ');
    assert.equal(els.error.hidden, true, 'thử lại phải gỡ lỗi cũ');
    releaseSecond();
    await Promise.all([retryA, retryB]);

    assert.equal(constructed, 1, 'PhotoSample chỉ dựng đúng một lần');
    assert.equal(els['shot-wait'].hidden, true);
    assert.equal(els.error.hidden, true, 'tải thành công thì lỗi cũ phải biến mất');
    assert.equal(opened.length, 2);

    // Lần 3: đã nạp thành công thì giữ nguyên bản đã tải, không gọi import lại.
    await screen.show(new Blob(['c']));
    assert.equal(loads, 2, 'đã nạp xong thì không tải lại nữa');
    assert.equal(constructed, 1);
    assert.equal(opened.length, 3);
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('MatchScreen: lỗi mạng khi tải ảnh mẫu tuỳ chọn không báo lỗi ngoài dự kiến và không che lỗi tải phần đọc ảnh', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const seen = [];
  t.mock.method(console, 'error', e => seen.push(e));
  const stubEl = () => ({
    hidden: true, disabled: false, value: '', textContent: '', style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevRO = globalThis.ResizeObserver;
  const prevAdd = globalThis.addEventListener;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.addEventListener = () => {};
  globalThis.document = {
    activeElement: null, hidden: false,
    getElementById: id => els[id],
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    let constructed = 0;
    const opened = [];
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      constructor() { constructed++; }
      show() {}
      quit() { return false; }
      take() { return null; }
      async open(blob, note) { this.blank = false; this.filled = true; this.ready = true; opened.push([blob, note]); }
    }

    // Ca 1: sample.webp rớt mạng nhưng phần đọc ảnh tải bình thường -> không báo lỗi, sẵn sàng nhận ảnh từ máy.
    const okScreen = new MatchScreen({
      pool: {}, reader: {}, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      demo: () => Promise.reject(new TypeError('Failed to fetch')),
      loadPhoto: async () => ({ PhotoSample: FakePhotoSample }),
    });
    els['src-photo'].onclick();
    await new Promise(ok => setImmediate(ok));
    assert.equal(constructed, 1, 'phần đọc ảnh vẫn phải dựng xong');
    assert.equal(els.error.hidden, true, 'không có ảnh mẫu thì để trống màn ảnh chứ không hiện lỗi ngoài dự kiến');
    assert.equal(seen.length, 0, 'không được đổ console.error như lỗi lập trình');
    await okScreen.show(new Blob(['local']));
    assert.equal(opened.length, 1);

    // Ca 2: sample.webp lỗi trước còn phần đọc ảnh lỗi sau -> vẫn hiện đúng thông báo tiếng Việt của phần đọc ảnh.
    const failScreen = new MatchScreen({
      pool: {}, reader: {}, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      demo: () => Promise.reject(new TypeError('Failed to fetch')),
      loadPhoto: async () => { await new Promise(ok => setImmediate(ok)); throw new TypeError('Failed to fetch module'); },
    });
    els['src-photo'].onclick();
    await new Promise(ok => setImmediate(ok));
    await new Promise(ok => setImmediate(ok));
    assert.equal(failScreen.mode, 'photo');
    assert.equal(els.error.hidden, false);
    assert.match(els.error.textContent, /^Chưa tải được phần đọc ảnh.*tải lại trang/);
    assert.equal(seen.length, 0, 'lỗi tải phần đọc ảnh là lỗi tiếng Việt có chủ đích, không bị demo() che mất');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('edition.keep: tháo listener statechange sau khi worker cài xong và bỏ qua reg.update() khi tab đang ẩn', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 10_000_000 });
  const prevDoc = globalThis.document;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevHist = globalThis.history;
  const prevAdd = globalThis.addEventListener;
  const prevBC = globalThis.BroadcastChannel;
  const listeners = new Map();
  let updates = 0, freshCount = 0;

  const docHandlers = {};
  const worker = {
    state: 'installing',
    addEventListener(k, fn) { (listeners.get(k) ?? listeners.set(k, new Set()).get(k)).add(fn); },
    removeEventListener(k, fn) { listeners.get(k)?.delete(fn); },
  };
  const reg = {
    installing: worker, waiting: null, active: null,
    addEventListener() {},
    update: async () => { updates++; },
  };

  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.document = {
    hidden: true,
    documentElement: { dataset: { version: 'test1234' } },
    addEventListener(k, fn) { docHandlers[k] = fn; },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        controller: {},
        addEventListener() {},
        register: async () => reg,
        getRegistration: async () => reg,
      },
    },
  });
  globalThis.history = { state: null, replaceState() {} };
  globalThis.addEventListener = () => {};

  try {
    const edition = await import(`../web/js/io/edition.js?test=${Date.now()}`);
    await edition.keep(() => { freshCount++; });

    assert.equal(listeners.get('statechange')?.size, 1, 'đang lắng nghe worker installing');
    assert.equal(updates, 0, 'tab đang ẩn thì không gọi reg.update()');

    // Cho qua hơn 1 giờ trong khi tab vẫn ẩn: setInterval vẫn phải bỏ qua reg.update()
    t.mock.timers.tick(3_700_000);
    assert.equal(updates, 0, 'tab ẩn suốt hơn 1 giờ vẫn không đánh thức reg.update()');

    // Hiện tab lại: onWake gọi look() và cập nhật 1 lần
    globalThis.document.hidden = false;
    docHandlers.visibilitychange?.();
    assert.equal(updates, 1, 'vừa mở lại tab phải kiểm tra bản mới ngay');

    // Worker chuyển sang installed -> onFresh được gọi và listener statechange bị gỡ sạch
    worker.state = 'installed';
    for (const fn of Array.from(listeners.get('statechange') ?? [])) fn();
    await Promise.resolve();
    assert.equal(freshCount, 1);
    assert.equal(listeners.get('statechange')?.size, 0, 'listener statechange phải được gỡ sau khi xong');
  } finally {
    globalThis.document = prevDoc;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc); else delete globalThis.navigator;
    globalThis.history = prevHist;
    globalThis.addEventListener = prevAdd;
    if (prevBC === undefined) delete globalThis.BroadcastChannel; else globalThis.BroadcastChannel = prevBC;
  }
});

// Những mảnh giao diện dùng chung: ô nhập số, ô báo lỗi, và diễn biến sau đoạn giống. Trang chạy thật thì đã có tests/e2e.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ErrorCode, UserError, codedError } from '../web/js/core/candles.js';
import { numberBox } from '../web/js/ui/dom.js';
import { Editor } from '../web/js/ui/editor.js';
import { clear, fail, ours } from '../web/js/ui/notice.js';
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

test('báo lỗi: UserError/userFacing hiện nguyên văn (kể cả chỉ có dấu Latin-1), lỗi thường đổi thành lời dễ hiểu; việc nào hết lỗi chỉ gỡ lời của việc đó', async t => {
  const box = { hidden: true, textContent: '' }, seen = [];
  t.mock.method(console, 'error', e => seen.push(e));
  await withPage({ error: box }, () => {
    fail(new UserError('Không tải được dữ liệu nến.'), 'nến trực tiếp'); assert.equal(box.hidden, false); assert.equal(box.textContent, 'Không tải được dữ liệu nến.'); assert.equal(seen.length, 0);
    clear('đọc ảnh'); assert.equal(box.hidden, false, 'việc khác chạy được không có nghĩa là nến trực tiếp đã hết lỗi'); clear('nến trực tiếp'); assert.equal(box.hidden, true);
    // Câu chỉ có nguyên âm Latin-1 (á, à, ó, ũ) từng bị regex cũ bỏ sót nay luôn hiện nguyên văn qua UserError/userFacing.
    const latin1 = new UserError('Loi co á à ó ũ!');
    assert.equal(ours(latin1), true);
    fail(latin1, 'đọc ảnh'); assert.equal(box.textContent, 'Loi co á à ó ũ!'); clear('đọc ảnh');
    // Lỗi từ worker tái tạo lại có userFacing: true hoặc codedError đều được nhận diện tường minh.
    const fromWorker = Object.assign(new Error('Tệp nến bị hỏng'), { userFacing: true });
    assert.equal(ours(fromWorker), true);
    assert.equal(ours(codedError('Dữ liệu hỏng', ErrorCode.BROKEN)), true);
    // Lỗi lập trình (kể cả mang chữ tiếng Việt nhưng không gắn UserError/userFacing) không được xem là lỗi người dùng.
    for (const e of [new TypeError("Cannot read properties of undefined (reading 'px')"), new Error('memory access out of bounds'), new Error('Lỗi nội bộ chưa gắn cờ'), undefined, 'chuỗi trần']) {
      assert.equal(ours(e), false);
      fail(e, 'tìm'); assert.match(box.textContent, /^Trang gặp lỗi ngoài dự kiến/); clear(); assert.equal(box.hidden, true);
    }
    assert.equal(seen.length, 5, 'người sửa mã vẫn phải thấy lỗi gốc'); assert.ok(notes().some(l => /Lỗi ở tìm: Error: memory access/.test(l.text)));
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
  own = 'ETH'; assert.equal(size(small), bare + all); assert.equal(size(['1h'], ['BTC']), one + eight('ETH'), 'mẫu là ETH mà chỉ tìm trong BTC thì BTC dùng chung khối 1h cho 8h và vẫn phải biết đỉnh đáy phiên trước của ETH');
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

test('bật tắt Tự tìm lại khi có nến mới (#lv-auto): bật lên phải kích hoạt tìm, tắt giữa lượt tự tìm phải dừng, forget/stop không làm kẹt, và không báo giả khi chưa sẵn sàng', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stubEl = () => ({
    hidden: false, disabled: false, checked: false, value: '', textContent: '', clientWidth: 300, style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
    matches: () => false, focus() {},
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
    const { Finder } = await import('../web/js/ui/finder.js');
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    const saved = new Map();
    const prefs = { get: (k, ok, d) => saved.has(k) && ok(saved.get(k)) ? saved.get(k) : d, set: (k, v) => saved.set(k, v) };

    // 1. Khi phạm vi rỗng hoặc chưa armed (còn tải 1,9 MB <= 5 MB): không được báo active/badge giả, và bật #lv-auto lên phải kích hoạt tìm ngay.
    const key = 'BTC/5m/40/1000';
    let freeBytes = 5e6;
    const scope = { list: [], bytes: 0, shelf: undefined };
    const runs = [];
    const finder = new Finder({
      pool: {}, scope, results: { show: async () => true, clear() {} }, prefs,
      source: () => ({ key, take: () => ({ key, px: [100, 110, 90, 105] }) }),
      ahead: () => 0, free: () => freeBytes, onIdle() {},
    });
    finder.find = async (asked = false) => { runs.push({ asked, key }); };

    assert.equal(els['lv-auto'].checked, true);
    assert.equal(finder.eager, false, 'chưa chọn đồng/khung nào thì không được coi là sẵn sàng tự tìm');
    assert.equal(finder.active, false);

    scope.list = [{ store: {}, tf: '1h' }];
    scope.bytes = 1_900_000; // nhỏ hơn ngưỡng 5 MB nhưng người dùng chưa bấm Tìm
    assert.equal(finder.eager, true);
    assert.equal(finder.active, false, 'chưa bấm Tìm và còn dữ liệu cần tải thì chưa hoạt động thật');
    assert.match(finder.note, /Tìm/, 'phải nói rõ lý do chưa tự chạy');

    // Người dùng tắt rồi bật lại #lv-auto khi trong ngưỡng 5 MB -> phải bật armed và chạy tự tìm ngay.
    els['lv-auto'].checked = false; els['lv-auto'].onchange();
    assert.equal(finder.note, '');
    assert.equal(runs.length, 0);
    els['lv-auto'].checked = true; els['lv-auto'].onchange();
    assert.equal(finder.armed, true, 'bật #lv-auto trong ngưỡng cho phép phải kích hoạt armed');
    assert.equal(finder.active, true);
    assert.equal(finder.note, '');
    assert.deepEqual(runs, [{ asked: false, key: 'BTC/5m/40/1000' }]);

    // Khi vượt ngưỡng 5 MB hoặc đang bật tiết kiệm dữ liệu: không tự tải nhưng phải hiện ghi chú rõ ràng.
    scope.bytes = 16_000_000;
    assert.equal(finder.active, false);
    assert.match(finder.note, /tải trước/);
    scope.bytes = 1_500_000; freeBytes = 0;
    assert.equal(finder.active, false);
    assert.match(finder.note, /tiết kiệm dữ liệu/);

    // 2. Bấm Dừng (#stop) phải giữ trạng thái dừng qua các nhịp beat() kế tiếp kể cả khi bytes = 0, và chỉ chạy lại khi bấm Tìm hoặc bật #lv-auto.
    scope.bytes = 0; freeBytes = 5e6;
    els.stop.onclick();
    assert.equal(finder.armed, false);
    finder.arm();
    assert.equal(finder.armed, false, 'nhịp beat sau khi bấm Dừng không được tự bật lại armed');
    els['lv-auto'].checked = true; els['lv-auto'].onchange();
    assert.equal(finder.armed, true, 'bật lại #lv-auto phải gỡ trạng thái dừng');
    assert.equal(runs.length, 2);

    // 3. Tắt #lv-auto giữa lượt tự tìm đang chạy phải huỷ lượt đó và xoá mốc #tried để bật lại là tìm được ngay; lượt người dùng bấm Tìm thì không bị huỷ.
    let resolveRefresh = () => {};
    let refreshed = 0;
    const makeStore = () => ({
      asset: 'BTC', block: 100, overlap: 10, built: 1, shelf: null,
      catchUp: async () => { refreshed++; return new Promise(ok => { resolveRefresh = () => ok(true); }); },
      jobs: () => [], slot: () => 10, count: () => 10, size: () => 10,
    });
    const src = { get key() { return key; }, take: () => ({ key, px: [100, 110, 90, 105], realPrice: true }) };
    const realFinder = new Finder({
      pool: { stop() {}, run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }) },
      scope: { list: [{ store: makeStore(), tf: '5m' }], bytes: 0, shelf: undefined },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_, __, d) => d, set() {} },
      source: () => src,
      ahead: () => 0, free: () => 5e6, onIdle() {},
    });
    const origFind = realFinder.find.bind(realFinder);
    realFinder.armed = true;
    const autoRun = origFind(false);
    await new Promise(ok => setImmediate(ok));
    assert.equal(realFinder.running, true);
    // Tắt #lv-auto giữa lượt tự tìm -> phải dừng lượt đang chạy
    els['lv-auto'].checked = false; els['lv-auto'].onchange();
    await autoRun;
    assert.equal(realFinder.running, false, 'tắt #lv-auto phải dừng lượt tự tìm đang chạy');
    // Bật lại #lv-auto -> phải chạy lại cho đúng nến vừa bị dừng (không bị kẹt #tried)
    let restarted = 0;
    realFinder.find = async () => { restarted++; };
    els['lv-auto'].checked = true; els['lv-auto'].onchange();
    assert.equal(restarted, 1, 'bật lại #lv-auto sau khi huỷ phải tìm lại được đúng nến đó');

    // Lượt người dùng tự bấm Tìm (asked=true): tắt #lv-auto không được huỷ giữa chừng
    const manualFinder = new Finder({
      pool: { stop() {}, run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }) },
      scope: { list: [{ store: makeStore(), tf: '5m' }], bytes: 0, shelf: undefined },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_, __, d) => d, set() {} },
      source: () => src,
      ahead: () => 0, free: () => 5e6, onIdle() {},
    });
    const prevMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = () => ({ matches: false });
    try {
      const manualRun = manualFinder.find(true);
      await new Promise(ok => setImmediate(ok));
      assert.equal(manualFinder.running, true);
      els['lv-auto'].checked = false; els['lv-auto'].onchange();
      assert.equal(manualFinder.running, true, 'tắt #lv-auto không được huỷ lượt người dùng vừa bấm Tìm');
      resolveRefresh();
      await manualRun;
      assert.equal(manualFinder.running, false);

      // 4. forget() (chuyển live -> photo -> live) phải xoá #tried thật sự đã ghi bởi find() để khi quay lại live không bị trống kết quả mãi.
      const beforeForget = refreshed;
      manualFinder.armed = true;
      els['lv-auto'].checked = true;
      manualFinder.auto();
      assert.equal(refreshed, beforeForget, 'đang hiện đúng mẫu vừa tìm thì auto() không chạy lặp');
      manualFinder.forget();
      const rerun = manualFinder.auto();
      void rerun;
      await new Promise(ok => setImmediate(ok));
      assert.equal(refreshed, beforeForget + 1, 'sau forget() phải cho phép tự tìm lại cùng mẫu khi quay lại live');
      resolveRefresh();
      await new Promise(ok => setImmediate(ok));
    } finally {
      if (prevMatchMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = prevMatchMedia;
    }

    // 5. MatchScreen.draw() ẩn badge "Tự tìm" và hiện #lv-auto-note khi chưa armed dù scope <= 5 MB.
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 5e6, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
    });
    Object.defineProperty(screen.scope, 'list', { get: () => [{ store: {}, tf: '1h' }] });
    Object.defineProperty(screen.scope, 'bytes', { get: () => 1_900_000 });
    screen.draw();
    assert.equal(els['lv-auto-badge'].hidden, true, 'chưa armed thì không được hiện nhãn Tự tìm gây hiểu nhầm');
    assert.equal(els['lv-auto-note'].hidden, false, 'phải hiện ghi chú cạnh ô bật/tắt');
    assert.match(els['lv-auto-note'].textContent, /Tìm/);
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('chốt giao diện M1: tiến độ hẹp không hiện NaN%, nút xoá nến tự chặn <= 5 nến, kéo thả nhận ảnh type rỗng', async () => {
  const stubEl = () => ({
    hidden: false, disabled: false, checked: false, value: '', textContent: '', clientWidth: 180, clientHeight: 100, style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
    matches: () => false, focus() {},
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevAdd = globalThis.addEventListener;
  const listeners = {};
  globalThis.addEventListener = (k, fn) => { listeners[k] = fn; };
  globalThis.document = { activeElement: null, hidden: false, getElementById: id => els[id], addEventListener() {}, removeEventListener() {} };
  try {
    // 1. Finder khung hẹp với all === 0 -> "Đã so 0%" thay vì "Đã so NaN%".
    const { Finder } = await import('../web/js/ui/finder.js');
    const store = { asset: 'BTC', block: 100, overlap: 10, built: 1, shelf: null, catchUp: async () => true, jobs: () => [], slot: () => 0, count: () => 0, size: () => 0 };
    const finder = new Finder({
      pool: { stop() {}, run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }) },
      scope: { list: [{ store, tf: '5m' }], bytes: 0, shelf: undefined },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_, __, d) => d, set() {} },
      source: () => ({ key: 'k', take: () => ({ key: 'k', px: [100, 110, 90, 105] }) }),
      ahead: () => 0, free: () => 5e6, onIdle() {},
    });
    await finder.find(true);
    assert.doesNotMatch(els['bar-text'].textContent, /NaN/);

    // 2. Editor #ed-del.onclick tự chặn khi còn đúng 5 nến hoặc sel < 0.
    const candles = Array.from({ length: 5 }, (_, i) => ({ x: i * 10, o: 10, h: 12, l: 8, c: 11 }));
    const editor = new Editor({ candles, image: null, pitch: 10, width: 6 }, { redraw() {}, edited() {}, leave() {} });
    editor.sel = -1; els['ed-del'].onclick(); assert.equal(candles.length, 5);
    editor.sel = 2; els['ed-del'].onclick(); assert.equal(candles.length, 5);

    // 3. intake() cho phép kéo thả file có type === '' nhưng paste vẫn chỉ bắt image/*.
    const { intake } = await import('../web/js/ui/intake.js');
    const got = [], area = stubEl(); let wrong = 0, pastedPrevent = 0;
    intake(area, { onImage: f => got.push(f), onWrong: () => wrong++ });
    const emptyTypeFile = { type: '', name: 'chart.png' };
    area.ondrop({ preventDefault() {}, dataTransfer: { files: [emptyTypeFile] } });
    assert.deepEqual(got, [emptyTypeFile]);
    assert.equal(wrong, 0);
    listeners.paste({ preventDefault: () => pastedPrevent++, clipboardData: { files: [emptyTypeFile] } });
    assert.equal(pastedPrevent, 0, 'paste không được chặn tệp type rỗng không phải ảnh');
  } finally {
    globalThis.document = prevDoc;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('numberBox() bỏ qua phím Enter khi đang gõ tổ hợp IME (isComposing hoặc keyCode 229) và chỉ blur khi Enter thường', async () => {
  const { numberBox } = await import('../web/js/ui/dom.js');
  let val = 20, blurs = 0;
  const box = { value: '20', blur() { blurs++; } };
  numberBox(box, { min: 1, now: () => val, set: v => { val = v; } });

  for (const imeEvent of [
    { key: 'Enter', isComposing: true, keyCode: 13 },
    { key: 'Enter', isComposing: false, keyCode: 229 },
  ]) {
    let prevented = false;
    box.onkeydown({ ...imeEvent, preventDefault() { prevented = true; } });
    assert.equal(prevented, false, 'Enter trong lúc gõ IME không được preventDefault');
    assert.equal(blurs, 0, 'Enter trong lúc gõ IME không được blur sớm');
  }

  let prevented = false;
  box.onkeydown({ key: 'Enter', isComposing: false, keyCode: 13, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(blurs, 1);
});

test('Finder.find() huỷ gọn khi forget() xảy ra giữa lúc chờ from.load(), không chạy search hay hiện lỗi cũ', async () => {
  const stubEl = () => ({
    hidden: true, disabled: false, checked: true, value: '', textContent: '', clientWidth: 300, style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
    matches: () => false, focus() {},
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: null, hidden: false, getElementById: id => els[id], addEventListener() {}, removeEventListener() {} };
  try {
    const { Finder } = await import('../web/js/ui/finder.js');
    let releaseLoad = () => {}, rejectLoad = () => {};
    let took = 0, refreshed = 0;
    const src = {
      key: 'BTC/5m/40/1000',
      load: () => new Promise((ok, bad) => { releaseLoad = ok; rejectLoad = bad; }),
      take: () => { took++; return { key: 'BTC/5m/40/1000', px: [100, 110, 90, 105] }; },
    };
    const store = { asset: 'BTC', block: 100, overlap: 10, built: 1, shelf: null, catchUp: async () => { refreshed++; return true; }, jobs: () => [], slot: () => 0, count: () => 10, size: () => 10 };
    const finder = new Finder({
      pool: { stop() {}, run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }) },
      scope: { list: [{ store, tf: '5m' }], bytes: 0, shelf: undefined },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_, __, d) => d, set() {} },
      source: () => src,
      ahead: () => 0, free: () => 5e6, onIdle() {},
    });

    // Ca 1: forget() trước khi from.load() resolve -> không gọi take() hay hỏi sàn.
    const p1 = finder.find(true);
    finder.forget();
    releaseLoad(true);
    await p1;
    assert.equal(took, 0, 'forget() giữa lúc load() phải huỷ trước khi gọi take()');
    assert.equal(refreshed, 0, 'forget() giữa lúc load() không được bắt đầu tìm kiếm');
    assert.equal(finder.running, false);

    // Ca 2: forget() trước khi from.load() reject -> không hiển thị lỗi cũ sau khi đã khoá/chuyển.
    const p2 = finder.find(true);
    finder.forget();
    rejectLoad(new Error('Không tải được dữ liệu nến.'));
    await p2;
    assert.equal(els.error.hidden, true, 'lỗi từ lượt load() đã bị forget() không được hiện ra màn hình');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Finder.find() không xoá nhầm lỗi đang hiện khi no-op và không rò lỗi hay ghi #shown của lượt đã bị forget()', async () => {
  const stubEl = () => ({
    hidden: true, disabled: false, checked: true, value: '', textContent: '', clientWidth: 300, style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
    matches: () => false, focus() {},
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  const prevDoc = globalThis.document;
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.document = { activeElement: null, hidden: false, getElementById: id => els[id], addEventListener() {}, removeEventListener() {} };
  globalThis.matchMedia = () => ({ matches: false });
  try {
    const { Finder } = await import('../web/js/ui/finder.js');
    const { fail, clear } = await import('../web/js/ui/notice.js');

    /** @type {((err: Error) => void) | null} */
    let rejectShow = null;
    /** @type {((ok: boolean) => void) | null} */
    let resolveShow = null;
    let hasSource = true;
    const store = {
      asset: 'BTC', block: 100, overlap: 10, built: 1, shelf: null,
      catchUp: async () => true,
      jobs: () => [], slot: () => 0, count: () => 10, size: () => 10,
    };
    const src = { key: 'BTC/5m/40/1000', take: () => ({ key: 'BTC/5m/40/1000', px: [100, 110, 90, 105] }) };
    const finder = new Finder({
      pool: { stop() {}, run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }) },
      scope: { list: [{ store, tf: '5m' }], bytes: 0, shelf: undefined },
      results: {
        show: () => new Promise((ok, bad) => {
          resolveShow = ok;
          rejectShow = bad;
        }),
        clear() {},
      },
      prefs: { get: (_, __, d) => d, set() {} },
      source: () => (hasSource ? src : null),
      ahead: () => 0, free: () => 5e6, onIdle() {},
    });

    // Ca 1: Khi source() rỗng -> find() là no-op, không được gọi clear() xoá thông báo lỗi khác đang hiện.
    hasSource = false;
    fail(new UserError('Lỗi đang hiện từ nguồn khác.'), 'nến trực tiếp');
    assert.equal(els.error.hidden, false);
    await finder.find(true);
    assert.equal(els.error.hidden, false, 'find() khi thiếu nguồn không được xoá thông báo lỗi đang hiện');
    clear();

    // Ca 2: Khi lượt tìm đang chạy -> gọi find() lặp lại phải là no-op và không xoá lỗi đang hiện;
    // đồng thời nếu forget() xảy ra trước khi results.show() reject bằng lỗi không phải AbortError,
    // lỗi của lượt cũ không được rò ra #error.
    hasSource = true;
    const run1 = finder.find(true);
    await new Promise(ok => setImmediate(ok));
    assert.equal(finder.running, true);

    fail(new UserError('Cảnh báo ngoại lệ khác.'), 'đọc ảnh');
    assert.equal(els.error.hidden, false);
    await finder.find(true);
    assert.equal(els.error.hidden, false, 'find() gọi lại khi đang chạy không được xoá thông báo lỗi đang hiện');
    clear();

    finder.forget();
    rejectShow?.(new UserError('Không tải được dữ liệu nến.'));
    await run1;
    assert.equal(els.error.hidden, true, 'lỗi không phải AbortError từ lượt đã bị forget() không được hiện ra #error');
    assert.equal(finder.running, false);

    // Ca 3: Đối chứng — lỗi cùng vòng khi không forget() vẫn phải hiện đúng ra #error.
    const runActiveErr = finder.find(true);
    await new Promise(ok => setImmediate(ok));
    rejectShow?.(new UserError('Không tải được dữ liệu nến.'));
    await runActiveErr;
    assert.equal(els.error.hidden, false, 'lỗi của lượt hiện hành phải vẫn hiện ra #error');
    clear();

    // Ca 4: Khi results.show() resolve true sau khi forget() đã chạy -> không được ghi lại #shown (để auto() sau đó vẫn tìm được).
    const run2 = finder.find(true);
    await new Promise(ok => setImmediate(ok));
    assert.equal(finder.running, true);
    finder.forget();
    resolveShow?.(true);
    await run2;
    assert.equal(finder.running, false);

    let autoTriggered = 0;
    finder.armed = true;
    finder.find = async () => { autoTriggered++; };
    finder.auto();
    assert.equal(autoTriggered, 1, 'forget() trước khi results.show() resolve không được để lượt cũ ghi đè #shown/#tried');
  } finally {
    globalThis.document = prevDoc;
    if (prevMatchMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = prevMatchMedia;
  }
});

test('Editor: hoàn tác (#ed-undo) và phím Enter phải xoá trạng thái nudge để không mất lịch sử hoàn tác hay đảo chiều nến sai', async t => {
  const g = new Proxy({ measureText: s => ({ width: 7 * s.length }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
  const on = new Map();
  const box = {
    clientWidth: 500, clientHeight: 176, style: {},
    getContext: () => g,
    addEventListener: (k, f) => on.set(k, f),
    removeEventListener() {},
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    matches: () => false,
    focus() {},
  };
  const els = new Proxy({ loupe: box }, { get: (o, id) => o[id] ??= { hidden: false, disabled: false, textContent: '' } });
  const key = k => on.get('keydown')({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
  t.after(() => { delete globalThis.devicePixelRatio; });
  globalThis.devicePixelRatio = 2;

  await withPage(els, () => {
    const c0 = { x: 50, o: -15, h: -10, l: -30, c: -20 }; // nến giảm (c < o)
    const c1 = { x: 60, o: -22, h: -12, l: -28, c: -16 }; // nến tăng (c > o)
    const sheet = {
      candles: [
        { ...c0 },
        { ...c1 },
        { x: 70, o: -18, h: -11, l: -25, c: -14 },
        { x: 80, o: -14, h: -10, l: -20, c: -17 },
        { x: 90, o: -17, h: -12, l: -24, c: -13 },
      ],
      image: { width: 200, height: 200 },
      pitch: 10,
      width: 6,
    };
    const editor = new Editor(sheet, { redraw: () => editor.draw(), edited() {}, leave() {} });

    // Ca 1: Bấm ArrowUp -> bấm #ed-undo (không bắn blur như trên Safari) -> bấm ArrowUp lần nữa vẫn phải lưu snapshot hoàn tác mới.
    editor.select(0);
    const origHigh = sheet.candles[0].h;
    key('ArrowUp');
    assert.equal(editor.undo.length, 1);
    assert.equal(els['ed-undo'].disabled, false);

    els['ed-undo'].onclick();
    assert.equal(sheet.candles[0].h, origHigh, 'hoàn tác lần 1 phải khôi phục vạch Cao ban đầu');
    assert.equal(editor.undo.length, 0);
    assert.equal(editor.nudge, null, 'hoàn tác phải xoá trạng thái nudge cũ');

    key('ArrowUp');
    assert.equal(editor.undo.length, 1, 'dời vạch lại sau khi hoàn tác phải tạo mục hoàn tác mới');
    assert.equal(els['ed-undo'].disabled, false, 'nút hoàn tác phải bật lại sau thao tác mới');
    els['ed-undo'].onclick();
    assert.equal(sheet.candles[0].h, origHigh, 'hoàn tác lần 2 phải khôi phục lại được vạch Cao ban đầu');

    // Ca 2: Đảo chiều nến giảm -> dời vạch thân -> hoàn tác 2 bước về lại nến giảm -> dời vạch đỉnh thân (Mở) không được làm nến lật sang tăng.
    els['ed-flip'].onclick(); // nến 0 thành tăng: o=-20, c=-15
    editor.level = 1; // vạch đỉnh thân
    key('ArrowUp');
    els['ed-undo'].onclick(); // bỏ bước ArrowUp -> nến 0 tăng
    els['ed-undo'].onclick(); // bỏ bước flip -> nến 0 giảm trở lại: o=-15, c=-20
    assert.ok(sheet.candles[0].c < sheet.candles[0].o, 'sau 2 lần hoàn tác nến 0 phải là nến giảm');
    key('ArrowUp');
    assert.ok(sheet.candles[0].o > -15, 'ArrowUp trên vạch đỉnh thân của nến giảm phải tăng giá Mở');
    assert.equal(sheet.candles[0].c, -20, 'giá Đóng của nến giảm không được bị kéo nhảy qua giá Mở làm lật chiều nến');
    assert.ok(sheet.candles[0].c < sheet.candles[0].o, 'nến giảm phải giữ nguyên chiều giảm');

    // Ca 3: Hoàn tác chuyển về cây nến khác (prevSel !== oldSel) sau #ed-add cũng phải xoá nudge cũ.
    els['ed-undo'].onclick(); // về lại trạng thái sạch
    editor.select(0);
    els['ed-add'].onclick(); // chèn nến tăng/doji tại sel = 1
    editor.level = 1;
    key('ArrowUp'); // nudge = { up: true } ở sel = 1
    els['ed-undo'].onclick(); // hoàn tác ArrowUp tại sel = 1
    els['ed-undo'].onclick(); // hoàn tác #ed-add -> quay về sel = 0 (nến giảm)
    assert.equal(editor.sel, 0);
    assert.equal(editor.nudge, null, 'hoàn tác đổi chỉ số nến phải xoá nudge cũ');
    key('ArrowUp');
    assert.equal(sheet.candles[0].c, -20, 'chỉnh nến 0 sau khi hoàn tác chuyển chỉ số không được dùng up cũ của nến 1');

    // Ca 4: Rời khung phóng to bằng Enter cũng phải đóng phiên nudge hiện tại.
    key('Enter');
    assert.equal(editor.nudge, null, 'rời khung phóng to bằng Enter phải xoá trạng thái nudge');
  });
});

test('edition.keep() tự hồi phục lịch kiểm tra bản mới khi đồng hồ hệ thống lùi ngược và holdPointer() không làm vỡ kéo thả khi setPointerCapture ném NotFoundError', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const prevDoc = globalThis.document;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevHist = globalThis.history;
  const prevAdd = globalThis.addEventListener;
  const prevBC = globalThis.BroadcastChannel;
  const origDateNow = Date.now;

  let updates = 0;
  let fakeNow = 1_800_000_000_000;
  Date.now = () => fakeNow;

  let removedUpdateFound = 0;
  const reg = {
    installing: null, waiting: null, active: { state: 'activated' },
    addEventListener() {},
    removeEventListener(ev) { if (ev === 'updatefound') removedUpdateFound++; },
    update: async () => { updates++; },
  };
  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.document = {
    hidden: false,
    documentElement: { dataset: { version: 'test5678' } },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener() {},
        register: async () => reg,
        getRegistration: async () => reg,
      },
    },
  });
  globalThis.history = { state: null, replaceState() {} };
  globalThis.addEventListener = () => {};

  try {
    const edition = await import(`../web/js/io/edition.js?rollback=${Date.now()}`);
    const stopKeep = await edition.keep(() => {});
    assert.equal(typeof stopKeep, 'function');
    assert.equal(updates, 0, 'lần mở đầu chưa có controller không hỏi update ngay lập tức');

    // Đồng hồ hệ thống lùi 2 giờ: nhịp setInterval kẹp lại mốc last = now thay vì đóng băng 3 giờ.
    fakeNow -= 7_200_000;
    t.mock.timers.tick(60_000);
    assert.equal(updates, 0);

    // Qua đúng 1 giờ sau mốc đã kẹp -> phải gọi reg.update() bình thường.
    fakeNow += 3_600_001;
    t.mock.timers.tick(60_000);
    assert.equal(updates, 1, 'sau khi đồng hồ lùi ngược, lịch hỏi bản mới vẫn phải chạy sau đúng 1 giờ');

    // Gọi hàm huỷ phải xoá interval và gỡ bộ nghe updatefound, không còn gọi update() nữa.
    stopKeep();
    stopKeep();
    assert.equal(removedUpdateFound, 1, 'hàm huỷ edition.keep() phải gỡ updatefound đúng một lần');
    fakeNow += 3_600_001;
    t.mock.timers.tick(60_000);
    assert.equal(updates, 1, 'sau khi huỷ edition.keep() không được tiếp tục chạy interval');

    // holdPointer() bỏ qua DOMException NotFoundError và cho phép steer() tiếp tục lắng nghe kéo thả.
    const { holdPointer } = await import('../web/js/ui/dom.js');
    const { steer } = await import('../web/js/ui/steer.js');
    let thrown = 0;
    const badCanvas = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }),
      setPointerCapture() { thrown++; throw new DOMException('No active pointer', 'NotFoundError'); },
      closest() { return badCanvas; },
    };
    assert.doesNotThrow(() => holdPointer(badCanvas, 7));
    assert.equal(thrown, 1);

    const listeners = new Map();
    const host = {
      addEventListener(k, fn) { (listeners.get(k) ?? listeners.set(k, []).get(k)).push(fn); },
      removeEventListener() {},
    };
    let panned = 0;
    const prevRAF = globalThis.requestAnimationFrame;
    const prevPerf = globalThis.performance;
    globalThis.requestAnimationFrame = () => 1;
    Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => 500 } });
    try {
      steer(host, {
        part: 1, left: 0, vis: 10, from: 0, to: 10, width: 200, turn: 1,
        pan(dx) { panned += dx; return true; }, zoom() {}, jump() {}, toggle() {},
      }, { foot: 20, paint() {} });
      const fire = (type, ev) => { for (const fn of listeners.get(type) ?? []) fn(ev); };
      assert.doesNotThrow(() => {
        fire('pointerdown', { target: badCanvas, button: 0, isPrimary: true, pointerId: 9, pointerType: 'mouse', clientX: 50, clientY: 40 });
        fire('pointermove', { pointerId: 9, clientX: 90, clientY: 40 });
        fire('pointerup', { pointerId: 9, clientX: 90, clientY: 40 });
      });
      assert.ok(panned > 0, 'kéo biểu đồ vẫn phải hoạt động bình thường dù setPointerCapture ném NotFoundError');
    } finally {
      globalThis.requestAnimationFrame = prevRAF;
      Object.defineProperty(globalThis, 'performance', { configurable: true, value: prevPerf });
    }
  } finally {
    Date.now = origDateNow;
    globalThis.document = prevDoc;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc); else delete globalThis.navigator;
    globalThis.history = prevHist;
    globalThis.addEventListener = prevAdd;
    if (prevBC === undefined) delete globalThis.BroadcastChannel; else globalThis.BroadcastChannel = prevBC;
  }
});

test('edition.keep() trên tab mở lần đầu: kiểm tra bản mới khi quay lại tab sau 65 giây, báo onFresh khi có bản v2 sau khi v1 đã hoạt động, và swap() nạp lại ngay khi bản v2 kích hoạt', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const prevDoc = globalThis.document;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevHist = globalThis.history;
  const prevLocDesc = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  const prevBC = globalThis.BroadcastChannel;
  const origDateNow = Date.now;

  let fakeNow = 1_900_000_000_000;
  Date.now = () => fakeNow;

  const docHandlers = {};
  const winHandlers = {};
  const regHandlers = {};
  const makeWorker = state => {
    const map = new Map();
    return {
      state,
      addEventListener(k, fn) { (map.get(k) ?? map.set(k, new Set()).get(k)).add(fn); },
      removeEventListener(k, fn) { map.get(k)?.delete(fn); },
      emit(k) { for (const fn of Array.from(map.get(k) ?? [])) fn(); },
      postMessage(what, ports) {
        if (what === 'đổi') {
          ports[0].postMessage(true);
          queueMicrotask(() => {
            this.state = 'activated';
            this.emit('statechange');
          });
        }
      },
    };
  };

  const v1 = makeWorker('installing');
  let updates = 0;
  let unregisters = 0;
  let freshCount = 0;
  let reloads = 0;
  const reg = {
    installing: v1,
    waiting: null,
    active: null,
    addEventListener(ev, fn) { regHandlers[ev] = fn; },
    removeEventListener(ev) { delete regHandlers[ev]; },
    update: async () => { updates++; },
    unregister: async () => { unregisters++; return true; },
  };

  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.document = {
    hidden: false,
    documentElement: { dataset: { version: 'first123' } },
    addEventListener(k, fn) { docHandlers[k] = fn; },
    removeEventListener(k) { delete docHandlers[k]; },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        controller: null,
        addEventListener() {},
        register: async () => reg,
        getRegistration: async () => reg,
      },
    },
  });
  globalThis.history = { state: null, replaceState() {} };
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { reload() { reloads++; } },
  });
  globalThis.addEventListener = (k, fn) => { winHandlers[k] = fn; };
  globalThis.removeEventListener = k => { delete winHandlers[k]; };

  try {
    const edition = await import(`../web/js/io/edition.js?firstvisit=${Date.now()}`);
    const stopKeep = await edition.keep(() => { freshCount++; });

    // 1. Lần mở đầu: v1 đang cài đặt rồi kích hoạt — không gọi update ngay và không báo bản mới giả cho v1.
    assert.equal(updates, 0, 'lần mở đầu chưa hỏi update ngay');
    v1.state = 'activated';
    reg.installing = null;
    reg.active = v1;
    v1.emit('statechange');
    await Promise.resolve();
    assert.equal(freshCount, 0, 'bản v1 tự cài lần đầu không được hiện thông báo Có bản mới');

    // 2. Quay lại tab sau 10 giây: vẫn hãm; sau 65 giây (< 1 giờ): phải hỏi reg.update() ngay.
    fakeNow += 10_000;
    docHandlers.visibilitychange?.();
    assert.equal(updates, 0, 'mới qua 10 giây thì vẫn hãm trên visibilitychange');

    fakeNow += 55_000;
    docHandlers.visibilitychange?.();
    assert.equal(updates, 1, 'quay lại tab sau 65 giây phải gọi reg.update() thay vì đợi đủ 1 giờ');

    // Có mạng lại sau thêm 60 giây cũng phải kiểm tra bản mới ngay.
    fakeNow += 60_000;
    winHandlers.online?.();
    assert.equal(updates, 2, 'vừa có mạng lại sau 60 giây phải gọi reg.update()');

    // 3. Bản v2 tới qua updatefound khi v1 đã active -> phải gọi onFresh() đúng 1 lần dù tab mở lần đầu (was === false).
    const v2 = makeWorker('installing');
    reg.installing = v2;
    regHandlers.updatefound?.();
    regHandlers.updatefound?.();
    v2.state = 'installed';
    reg.installing = null;
    reg.waiting = v2;
    v2.emit('statechange');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(freshCount, 1, 'tab mở lần đầu vẫn phải báo Có bản mới đúng 1 lần khi bản v2 cài xong');

    // 4. Bấm Dùng ngay (swap) trên tab !was: khi v2 kích hoạt thì reload ngay, không unregister và không giữ timer TURN.
    await edition.swap();
    assert.equal(reloads, 1, 'khi v2 đã kích hoạt thì tab !was phải nạp lại ngay');
    assert.equal(unregisters, 0, 'không được gỡ bỏ SW mới vừa kích hoạt xong');

    stopKeep();
  } finally {
    Date.now = origDateNow;
    globalThis.document = prevDoc;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc); else delete globalThis.navigator;
    globalThis.history = prevHist;
    if (prevLocDesc) Object.defineProperty(globalThis, 'location', prevLocDesc); else delete globalThis.location;
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
    if (prevBC === undefined) delete globalThis.BroadcastChannel; else globalThis.BroadcastChannel = prevBC;
  }
});

test('MatchScreen.pause() khi phần đọc ảnh chưa tải xong: mở khoá và thả ảnh phải tải lại ngay, không đánh rơi ảnh im lặng', async t => {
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
    let loads = 0, constructed = 0;
    const opened = [];
    /** @type {Array<(v: unknown) => void>} */
    const resolvers = [];
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      constructor() { constructed++; }
      show() {}
      clear() {}
      quit() { return false; }
      take() { return null; }
      async open(blob, note) { this.blank = false; this.filled = true; this.ready = true; opened.push([blob, note]); }
    }
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: () => {
        loads++;
        return new Promise(ok => { resolvers.push(ok); });
      },
    });

    // Bắt đầu tải phần đọc ảnh, sau đó khoá phiên rồi mở khoá trước khi lượt tải 1 xong.
    els['src-photo'].onclick();
    assert.equal(loads, 1);
    screen.pause();
    screen.resume();

    // Thả ảnh ngay khi phiên vừa mở lại: không được chờ/tái dùng promise đã bị huỷ ở lượt 1.
    const dropJob = screen.show(new Blob(['img-1']), 'test');
    assert.equal(loads, 2, 'sau khi pause()+resume() lúc chưa nạp xong phải khởi tạo lượt tải phần đọc ảnh mới');
    resolvers[1]?.({ PhotoSample: FakePhotoSample });
    await dropJob;
    resolvers[0]?.({ PhotoSample: FakePhotoSample });
    await Promise.resolve();
    assert.equal(constructed, 1, 'phải dựng PhotoSample cho lượt tải hợp lệ sau mở khoá');
    assert.equal(opened.length, 1, 'ảnh người dùng thả sau khi mở khoá không được bị đánh rơi im lặng');

    // Khi PhotoSample đã nạp xong, pause()+resume() rồi mở ảnh mới không được tải lại module.
    const screen2 = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: () => {
        loads++;
        return Promise.resolve({ PhotoSample: FakePhotoSample });
      },
    });
    const before = loads;
    await screen2.show(new Blob(['a']));
    screen2.pause();
    screen2.resume();
    await screen2.show(new Blob(['b']));
    assert.equal(loads, before + 1, 'đã có PhotoSample thì pause()+resume() không được tải lại module');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('MatchScreen: promise tải ảnh cũ về muộn không được xoá #loadingPhoto của lượt mới hay tạo đè PhotoSample', async t => {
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
    let loads = 0, constructed = 0;
    const opened = [];
    /** @type {Array<(v: unknown) => void>} */
    const resolvers = [];
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      constructor() { constructed++; }
      show() {}
      clear() {}
      quit() { return false; }
      take() { return null; }
      async open(blob, note) { this.blank = false; this.filled = true; this.ready = true; opened.push([blob, note]); }
    }
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: () => {
        loads++;
        return new Promise(ok => { resolvers.push(ok); });
      },
    });

    // Lượt 1 treo, pause()+resume() rồi lượt 2 hoàn tất trước; sau đó lượt 1 mới resolve muộn.
    els['src-photo'].onclick();
    screen.pause();
    screen.resume();
    const job2 = screen.show(new Blob(['img-a']), 'a');
    resolvers[1]?.({ PhotoSample: FakePhotoSample });
    await job2;
    const activePhoto = screen.photo;
    assert.equal(loads, 2);
    assert.equal(constructed, 1);

    // Lượt 1 về muộn không được xoá #loadingPhoto của lượt 2.
    resolvers[0]?.({ PhotoSample: FakePhotoSample });
    await Promise.resolve();
    await Promise.resolve();

    // Lần thả ảnh kế tiếp phải tái dùng đúng activePhoto, không nhập lại module hay dựng PhotoSample thứ hai.
    const job3 = screen.show(new Blob(['img-b']), 'b');
    resolvers[2]?.({ PhotoSample: FakePhotoSample });
    await job3;
    assert.equal(loads, 2, 'lượt 1 về muộn không được làm lần thả ảnh tiếp theo gọi loadPhoto lần 3');
    assert.equal(constructed, 1, 'không được dựng đè và làm rò rỉ PhotoSample cũ');
    assert.equal(screen.photo, activePhoto, 'phải giữ nguyên instance PhotoSample đã mount ở lượt 2');
    assert.equal(opened.length, 2);
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('MatchScreen: chuyển sang nến trực tiếp khi đang đối chiếu ảnh vẫn phải tắt tiến độ và mở khoá #searching trong AI Biểu đồ', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stubEl = () => ({
    hidden: true, disabled: false, value: '', textContent: '', style: {}, clientWidth: 320, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    append() {}, replaceChildren() {}, querySelector: () => null, querySelectorAll: () => [],
    matches: () => false, focus() {},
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
    createElement: () => stubEl(),
    addEventListener() {}, removeEventListener() {},
  };
  try {
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    /** @type {Array<[boolean, string, number]>} */
    const states = [];
    class FakePhotoSample {
      blank = false; filled = true; ready = true; err = null; summary = '5 nến';
      show() {}
      clear() {}
      quit() { return false; }
      take() { return { px: [10, 12, 9, 11, 11, 13, 10, 12], meta: null, realPrice: false }; }
      /** @param {boolean} busy @param {string} label @param {number} ratio */
      setSearchState(busy, label, ratio) { states.push([busy, label, ratio]); }
      async open() {}
    }
    const screen = new MatchScreen({
      pool: { stop() {}, run: () => new Promise(() => {}) },
      reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: async () => ({ PhotoSample: FakePhotoSample }),
    });
    const fakeStore = {
      asset: 'BTC', built: 1, block: 100, overlap: 10, digits: 2,
      tf: { '5m': { count: 10, start: 0, step: 300_000, end: 3_000_000, binanceFrom: 0, close: 100, idle: 0, blocks: [] } },
      count: () => 10, left: () => 0, timeOf: () => 0, slot: () => 0,
      catchUp: () => new Promise(() => {}),
      jobs: () => [], needs: () => [], renew: async () => false,
    };
    screen.scope.open({ BTC: fakeStore });
    await screen.show(new Blob(['img']));

    const job = screen.finder.start();
    await Promise.resolve();
    assert.equal(states.at(-1)?.[0], true, 'bắt đầu đối chiếu ảnh phải bật trạng thái busy=true');

    // Chuyển sang biểu đồ trực tiếp giữa lúc đang tìm: phải huỷ tìm và báo busy=false về PhotoSample.
    screen.use('live');
    await job;
    assert.equal(states.at(-1)?.[0], false, 'chuyển chế độ lúc đang đối chiếu ảnh không được để kẹt busy=true trong AI Biểu đồ');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('MatchScreen.resume() khi đang ở chế độ ảnh mà phần đọc ảnh bị huỷ lúc pause(): phải tự nạp lại ngay, không kẹt màn trắng', async t => {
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
    let loads = 0, constructed = 0;
    /** @type {Array<(v: unknown) => void>} */
    const resolvers = [];
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      constructor() { constructed++; }
      show() {}
      clear() {}
      quit() { return false; }
      take() { return null; }
      async open() {}
    }
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: () => {
        loads++;
        return new Promise(ok => { resolvers.push(ok); });
      },
    });

    els['src-photo'].onclick();
    assert.equal(loads, 1);
    screen.pause();
    screen.resume();
    assert.equal(loads, 2, 'resume() ở chế độ ảnh khi PhotoSample chưa nạp phải tự khởi chạy lại lượt tải');
    resolvers[1]?.({ PhotoSample: FakePhotoSample });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(constructed, 1, 'PhotoSample/ScanChat phải được gắn lại ngay sau mở khoá mà không cần người dùng thả ảnh');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});

test('style.css: ở chế độ AI Biểu đồ, thông báo 0 đoạn giống (#empty-hits) không bị ẩn theo luật trống kết quả', () => {
  const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
  const bareEmptyPhotoRules = css.match(/#view-match\[data-mode=photo\]:not\(:has\(#hits li\)\)/g) ?? [];
  assert.equal(bareEmptyPhotoRules.length, 0, 'luật ẩn .found ở chế độ ảnh phải kiểm cả #empty-hits:not([hidden]) để không nuốt mất thông báo 0 kết quả');
  const guardedRules = css.match(/#view-match\[data-mode=photo\]:not\(:has\(#hits li,#empty-hits:not\(\[hidden\]\)\)\)/g) ?? [];
  assert.ok(guardedRules.length >= 2, 'phải giữ luật ẩn .found khi cả #hits lẫn #empty-hits đều trống');
});

test('MatchScreen: LiveSample.#grow() hoàn tất nền sau khi chuyển sang chế độ ảnh không được xoá kết quả hay huỷ tìm kiếm ảnh', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const stubEl = () => ({
    hidden: false, disabled: false, value: '', textContent: '', style: {}, clientWidth: 0, clientHeight: 0,
    checked: true, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    replaceChildren() {}, append() {}, querySelector: () => null, querySelectorAll: () => [],
  });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() });
  els['lv-chart'].parentElement = stubEl();
  const prevDoc = globalThis.document;
  const prevRO = globalThis.ResizeObserver;
  const prevAdd = globalThis.addEventListener;
  const prevWin = globalThis.window;
  const prevDpr = globalThis.devicePixelRatio;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.addEventListener = () => {};
  globalThis.devicePixelRatio = 1;
  globalThis.document = {
    activeElement: null, hidden: false,
    getElementById: id => els[id],
    createElement: () => stubEl(),
    addEventListener() {}, removeEventListener() {},
  };
  globalThis.window = globalThis;
  try {
    const { MatchScreen } = await import('../web/js/ui/match-screen.js');
    /** @type {((v: boolean) => void) | null} */
    let finishGrow = null;
    const mkRow = i => ({ t: 1_700_000_000_000 + i * 300_000, px: [100, 110, 90, 105] });
    const feed = {
      rows: Array.from({ length: 20 }, (_, i) => mkRow(i)),
      form: null, live: true, stale: false, dated: null, left: 60_000, latest: mkRow(19), storedErr: null,
      ensure() { return new Promise(ok => { finishGrow = ok; }); },
      stored: async () => {},
    };
    const fakeStore = {
      asset: 'BTC', digits: 2, tf: { '5m': { start: 1_700_000_000_000, step: 300_000, count: 1000, end: 1_700_300_000_000 } },
      slot: (_tf, ts) => Math.floor((ts - 1_700_000_000_000) / 300_000),
      count: () => 1000, left: () => 0, bytes: () => 0, shelf: null,
    };
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 5e6, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: async () => ({
        PhotoSample: class {
          blank = false; filled = true; ready = true; err = null; summary = '20 nến';
          show() {}
          clear() {}
          quit() { return false; }
          take() { return null; }
        },
      }),
    });
    screen.open({ BTC: fakeStore }, () => feed, {});
    assert.ok(finishGrow, 'LiveSample phải tự kích hoạt feed.ensure() nền khi 20 < len(40)');

    // Người dùng chuyển sang chế độ AI Biểu đồ (photo) trước khi feed.ensure() hoàn tất.
    screen.use('photo');
    assert.equal(screen.mode, 'photo');
    let forgot = 0;
    const origForget = screen.finder.forget.bind(screen.finder);
    screen.finder.forget = () => { forgot++; origForget(); };

    // Nền tải thêm nến cũ cho LiveSample hoàn tất -> không được đụng tới finder của chế độ photo.
    feed.rows = Array.from({ length: 40 }, (_, i) => mkRow(i));
    finishGrow(true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(forgot, 0, 'LiveSample.#grow() nền hoàn tất khi đang ở chế độ photo không được gọi finder.forget()');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
  }
});

test('MatchScreen.show(): chuyển sang nến trực tiếp khi phần đọc ảnh còn đang tải vẫn mở ảnh nền chứ không bỏ rơi', async t => {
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
    const opened = [];
    /** @type {((v: unknown) => void) | null} */
    let resolveLoad = null;
    class FakePhotoSample {
      blank = true; filled = false; ready = false; err = null; summary = '';
      show() {}
      clear() {}
      quit() { return false; }
      take() { return null; }
      async open(blob, note) { this.blank = false; this.filled = true; this.ready = true; opened.push([blob, note]); }
    }
    const screen = new MatchScreen({
      pool: {}, reader: {}, demo: async () => null, free: () => 0, onFollow() {},
      prefs: { get: (_, __, d) => d, set() {} },
      loadPhoto: () => new Promise(ok => { resolveLoad = ok; }),
    });

    const job = screen.show(new Blob(['img-bg']), 'nền');
    assert.equal(screen.mode, 'photo');
    assert.equal(els['shot-wait'].hidden, false);

    // Chuyển sang nến trực tiếp trước khi module đọc ảnh tải xong.
    screen.use('live');
    assert.equal(screen.mode, 'live');
    resolveLoad?.({ PhotoSample: FakePhotoSample });
    await job;

    assert.equal(opened.length, 1, 'ảnh đã chọn phải tiếp tục được mở nền sau khi module tải xong');
    assert.equal(screen.mode, 'live', 'vẫn giữ nguyên chế độ nến trực tiếp đang xem');
    assert.equal(screen.photo.ready, true, 'khi quay lại màn ảnh phải đã có sẵn dữ liệu ảnh');
  } finally {
    globalThis.document = prevDoc;
    if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
    if (prevAdd === undefined) delete globalThis.addEventListener; else globalThis.addEventListener = prevAdd;
  }
});




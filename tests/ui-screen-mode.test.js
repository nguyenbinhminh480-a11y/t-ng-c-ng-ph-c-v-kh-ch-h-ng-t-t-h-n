// Kiểm thử MatchScreen chuyển chế độ ảnh/trực tiếp, resume() nạp lại phần đọc ảnh và cô lập LiveSample.#grow().
import test from 'node:test';
import assert from 'node:assert/strict';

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

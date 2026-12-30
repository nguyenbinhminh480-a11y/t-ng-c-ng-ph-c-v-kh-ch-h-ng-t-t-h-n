// Kiểm thử MatchScreen: beat chống ghi đè trạng thái, tải lười màn ảnh, thử lại, pause() và chống đua promise cũ.
import test from 'node:test';
import assert from 'node:assert/strict';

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

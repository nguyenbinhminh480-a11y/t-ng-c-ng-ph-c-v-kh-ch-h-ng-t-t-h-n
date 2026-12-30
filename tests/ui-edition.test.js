// Kiểm thử edition.keep(): vòng đời Service Worker, đồng hồ lùi ngược, holdPointer và kiểm bản mới trên tab mở lần đầu.
import test from 'node:test';
import assert from 'node:assert/strict';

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

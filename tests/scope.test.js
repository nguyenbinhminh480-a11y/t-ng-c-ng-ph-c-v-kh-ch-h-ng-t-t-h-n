// Kiểm thử toàn diện Scope (Symbol.dispose), vòng đời 50 chu kỳ không rò rỉ và các lỗi tranh chấp/rò rỉ Pha 2.4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DISPOSE, Scope } from '../web/js/core/scope.js';
import { AuthService } from '../web/js/service/auth.js';
import { Feed, Feeds, Live } from '../web/js/service/live.js';
import { Pool } from '../web/js/service/pool.js';
import { AuthGate } from '../web/js/ui/auth-gate.js';
import { Finder } from '../web/js/ui/finder.js';
import { MatchScreen } from '../web/js/ui/match-screen.js';
import { bindPopover } from '../web/js/ui/popover.js';
import { Results } from '../web/js/ui/results.js';

test('Scope giải phóng theo LIFO, bất biến khi gọi lặp, tương thích Symbol.dispose, gom AggregateError và tự cuộn ngược khi use() lỗi', () => {
  const order = [];
  const s = new Scope();
  s.add(() => order.push('1'));
  s.add(() => order.push('2'));
  s.add(() => order.push('3'));
  assert.equal(s.disposed, false);
  assert.equal(s.signal.aborted, false);
  s[DISPOSE]();
  assert.equal(s.disposed, true);
  assert.equal(s.signal.aborted, true);
  assert.deepEqual(order, ['3', '2', '1']);
  // Gọi destroy() lần 2 là no-op tuyệt đối
  s.destroy();
  assert.deepEqual(order, ['3', '2', '1']);

  // Khi nhiều cleanup cùng lỗi, vẫn chạy đủ tất cả rồi gom thành AggregateError
  const errScope = new Scope();
  let ranFirst = false;
  errScope.add(() => { ranFirst = true; throw new Error('err-1'); });
  errScope.add(() => { throw new Error('err-2'); });
  assert.throws(() => errScope.destroy(), err => err instanceof AggregateError && err.errors.length === 2);
  assert.equal(ranFirst, true);

  // use() tự cuộn ngược toàn bộ tài nguyên đã đăng ký nếu khối khởi tạo ném lỗi giữa chừng
  const rolled = [];
  const u = new Scope();
  assert.throws(() => u.use(sc => {
    sc.add(() => rolled.push('a'));
    sc.add(() => rolled.push('b'));
    throw new Error('boom');
  }), /boom/);
  assert.equal(u.disposed, true);
  assert.deepEqual(rolled, ['b', 'a']);
});

test('50 chu kỳ mở–khoá–xoá liên tiếp trên AuthService, AuthGate, MatchScreen, Results, Live không rò rỉ listener, timer hay observer', async () => {
  const prev = {
    document: globalThis.document,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    ResizeObserver: globalThis.ResizeObserver,
    MutationObserver: globalThis.MutationObserver,
    IntersectionObserver: globalThis.IntersectionObserver,
    localStorage: globalThis.localStorage,
    BroadcastChannel: globalThis.BroadcastChannel,
    Node: globalThis.Node,
    HTMLElement: globalThis.HTMLElement,
  };

  let activeListeners = 0;
  let activeIntervals = 0;
  let activeObservers = 0;
  const intervals = new Set();

  class FakeNode {
    contains() { return false; }
  }
  class FakeElement extends FakeNode {
    constructor(id = '') {
      super();
      this.id = id;
      this.hidden = false;
      this.value = '';
      this.type = 'password';
      this.disabled = false;
      this.checked = false;
      this.textContent = '';
      this.className = '';
      this.clientWidth = 360;
      this.clientHeight = 140;
      this.scrollTop = 0;
      this.style = { display: '', height: '', maxWidth: '', maxHeight: '', top: '', left: '', visibility: '', background: '', cursor: '', touchAction: '' };
      this.dataset = {};
      this.attrs = {};
      this.listeners = new Map();
      this.classList = { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, v) { if (v) this.set.add(c); else this.set.delete(c); } };
      this.firstElementChild = { textContent: '' };
      this.parentElement = { clientWidth: 360, clientHeight: 160 };
    }
    addEventListener(ev, fn, opts) {
      const sig = opts && typeof opts === 'object' ? opts.signal : null;
      if (sig?.aborted) return;
      const s = this.listeners.get(ev) ?? this.listeners.set(ev, new Set()).get(ev);
      if (!s.has(fn)) {
        s.add(fn);
        activeListeners++;
        sig?.addEventListener('abort', () => this.removeEventListener(ev, fn), { once: true });
      }
    }
    removeEventListener(ev, fn) {
      const s = this.listeners.get(ev);
      if (s?.delete(fn)) activeListeners--;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return Object.hasOwn(this.attrs, k); }
    removeAttribute(k) { delete this.attrs[k]; }
    focus() {}
    blur() {}
    replaceChildren() {}
    append() {}
    querySelectorAll() { return []; }
    closest() { return null; }
    getBoundingClientRect() { return { top: 20, bottom: 50, left: 10, right: 200, width: 190, height: 30 }; }
    getContext() { return { clearRect() {}, setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect() {}, setLineDash() {}, fillText() {} }; }
  }

  const els = new Map();
  const getEl = id => {
    let el = els.get(id);
    if (!el) { el = new FakeElement(id); els.set(id, el); }
    return el;
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const addTracked = (map, ev, fn) => {
    const s = map.get(ev) ?? map.set(ev, new Set()).get(ev);
    if (!s.has(fn)) { s.add(fn); activeListeners++; }
  };
  const delTracked = (map, ev, fn) => {
    const s = map.get(ev);
    if (s?.delete(fn)) activeListeners--;
  };

  class TrackedObserver {
    #alive = false;
    observe() { if (!this.#alive) { this.#alive = true; activeObservers++; } }
    unobserve() {}
    disconnect() { if (this.#alive) { this.#alive = false; activeObservers--; } }
  }

  let nextTimerId = 1;
  const storage = new Map();
  globalThis.Node = FakeNode;
  globalThis.HTMLElement = FakeElement;
  globalThis.ResizeObserver = TrackedObserver;
  globalThis.MutationObserver = TrackedObserver;
  globalThis.IntersectionObserver = TrackedObserver;
  globalThis.localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
    clear: () => storage.clear(),
    get length() { return storage.size; },
    key: i => [...storage.keys()][i] ?? null,
  };
  globalThis.BroadcastChannel = class {
    constructor() { this.onmessage = null; }
    postMessage() {}
    close() {}
  };
  globalThis.document = {
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    getElementById: getEl,
    querySelector: () => null,
    addEventListener: (ev, fn) => addTracked(docListeners, ev, fn),
    removeEventListener: (ev, fn) => delTracked(docListeners, ev, fn),
  };
  globalThis.addEventListener = (ev, fn) => addTracked(winListeners, ev, fn);
  globalThis.removeEventListener = (ev, fn) => delTracked(winListeners, ev, fn);
  globalThis.setInterval = () => {
    const id = nextTimerId++;
    intervals.add(id);
    activeIntervals++;
    return id;
  };
  globalThis.clearInterval = id => {
    if (intervals.delete(id)) activeIntervals--;
  };

  try {
    // Mở 1 chu kỳ làm nóng (để wireGlobals 1 lần duy nhất trong popover.js & tabs.js)
    const prefs = { get: (_k, _ok, d) => d, set() {} };
    const fakePool = { run: async () => ({ hits: [], folds: {}, rise: [], spent: [0, 0, 0, 0], fast: false, kept: true }), stop() {} };
    const runCycle = async () => {
      const auth = new AuthService({ listen: true, verify: async () => ({ ok: true, key: /** @type {CryptoKey} */ ({}) }) });
      const gate = new AuthGate(auth);
      const screen = new MatchScreen({
        pool: fakePool, reader: fakePool, prefs,
        demo: async () => null, free: () => 0, onFollow() {},
      });
      const live = new Live(() => {});
      const feeds = new Feeds({});
      screen.pause();
      gate.lock('wipe');
      await auth.signOut('manual', false);
      feeds[DISPOSE]();
      live[DISPOSE]();
      screen[DISPOSE]();
      gate[DISPOSE]();
      auth[DISPOSE]();
    };

    await runCycle();
    const baseListeners = activeListeners;
    const baseIntervals = activeIntervals;
    const baseObservers = activeObservers;

    for (let i = 0; i < 50; i++) {
      await runCycle();
    }

    assert.equal(activeListeners - baseListeners, 0, `rò rỉ ${activeListeners - baseListeners} listener sau 50 chu kỳ`);
    assert.equal(activeIntervals - baseIntervals, 0, `rò rỉ ${activeIntervals - baseIntervals} timer sau 50 chu kỳ`);
    assert.equal(activeObservers - baseObservers, 0, `rò rỉ ${activeObservers - baseObservers} observer sau 50 chu kỳ`);
    assert.equal(baseIntervals, 0, 'không được còn setInterval hoạt động sau khi destroy');
    assert.equal(baseObservers, 0, 'không được còn observer hoạt động sau khi destroy');
  } finally {
    Object.assign(globalThis, prev);
  }
});

test('Pool phân biệt permanentBroken (Worker bị chặn SecurityError) để không bật lại broken=false sau #alone()', async () => {
  const prevWorker = globalThis.Worker;
  let attempts = 0;
  globalThis.Worker = class {
    constructor() {
      attempts++;
      const err = new Error('Worker bị chặn bởi CSP');
      err.name = 'SecurityError';
      throw err;
    }
  };
  try {
    const pool = new Pool(2, {
      url: 'worker.js',
      here: async () => async () => ({ ok: 42 }),
    });
    const out1 = await pool.run('scan', []);
    assert.deepEqual(out1, { ok: 42 });
    assert.equal(pool.broken, true, 'khi Worker bị chặn SecurityError (permanentBroken), pool.broken phải giữ nguyên true sau #alone()');
    const out2 = await pool.run('scan', []);
    assert.deepEqual(out2, { ok: 42 });
    assert.equal(attempts, 1, 'không được tạo lại Worker ở lượt chạy kế tiếp sau lỗi permanentBroken');
  } finally {
    globalThis.Worker = prevWorker;
  }
});

test('Feed.ensure() tôn trọng AbortSignal và chặn vòng lặp vô hạn khi dữ liệu không làm giảm mốc first', async () => {
  let rangeCalls = 0;
  const fakeStore = {
    asset: 'BTC',
    slot: (_tf, t) => Math.floor(t / 60_000),
    timeOf: (_tf, i) => i * 60_000,
    count: () => 500,
    refresh: async () => {},
    range: async (_tf, from, n, signal) => {
      rangeCalls++;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      // Trả về đúng cùng 1 mốc không cũ hơn (gây kẹt vòng lặp nếu không có prevFirst guard)
      const px = new Int32Array(4 * n).fill(100);
      const idle = new Uint8Array(n);
      return { i: from, n, px, idle };
    },
  };
  const feed = new Feed(/** @type {StoreLike} */ (/** @type {unknown} */ (fakeStore)), '1m');
  feed.rows = [{ t: 100 * 60_000, closed: true, idle: 0, px: [100, 100, 100, 100] }];

  // Đã hủy sẵn qua AbortSignal -> không gọi store.range()
  const ac = new AbortController();
  ac.abort();
  assert.equal(await feed.ensure(200, { signal: ac.signal }), false);
  assert.equal(rangeCalls, 0);

  // Dữ liệu lỗi không lùi mốc -> dừng an toàn thay vì quay vô hạn
  const ac2 = new AbortController();
  const grew = await feed.ensure(200, { signal: ac2.signal });
  assert.equal(grew, true);
  assert.ok(rangeCalls <= 2, `số lần gọi range phải bị chặn, thực tế ${rangeCalls}`);
});

test('Popover tự đưa tiêu điểm vào phần tử đầu tiên và bẫy phím Tab / Shift+Tab trong hộp thoại', () => {
  const prevDoc = globalThis.document, prevNode = globalThis.Node, prevEl = globalThis.HTMLElement;
  let focused = null;
  class FakeNode {
    constructor(children = []) { this.children = children; }
    contains(el) { return el === this || this.children.some(c => c.contains(el)); }
  }
  const markFocused = (/** @type {FakeEl} */ el) => { focused = el; globalThis.document.activeElement = el; };
  class FakeEl extends FakeNode {
    constructor(name, children = []) {
      super(children);
      this.name = name;
      this.hidden = false;
      this.style = { maxWidth: '', maxHeight: '', top: '', left: '', visibility: '' };
      this.dataset = {};
      this.attrs = {};
      this.classList = { add() {}, remove() {} };
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    hasAttribute(k) { return Object.hasOwn(this.attrs, k); }
    addEventListener() {}
    removeEventListener() {}
    closest() { return null; }
    focus() { markFocused(this); }
    getBoundingClientRect() { return { top: 10, bottom: 40, left: 10, right: 200, width: 190, height: 30 }; }
    querySelectorAll() { return this.children; }
  }
  const keyHandlers = [];
  const b1 = new FakeEl('b1'), b2 = new FakeEl('b2');
  const trigger = new FakeEl('trigger');
  const panel = new FakeEl('panel', [b1, b2]);
  const prevW = globalThis.innerWidth;
  const prevH = globalThis.innerHeight;
  const prevAdd = globalThis.addEventListener;
  globalThis.innerWidth = 1024;
  globalThis.innerHeight = 768;
  globalThis.addEventListener = () => {};
  globalThis.Node = FakeNode;
  globalThis.HTMLElement = FakeEl;
  globalThis.document = {
    activeElement: trigger,
    addEventListener: (ev, fn) => { if (ev === 'keydown') keyHandlers.push(fn); },
  };
  try {
    const pop = bindPopover(trigger, panel);
    pop.open();
    assert.equal(focused, b1, 'mở popover phải tự focus phần tử đầu tiên bên trong');
    // Kiểm tra bẫy Tab vòng từ phần tử cuối về đầu và Shift+Tab từ đầu về cuối
    b2.focus();
    let prevented = false;
    keyHandlers.forEach(fn => fn({ key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } }));
    assert.equal(prevented, true);
    assert.equal(focused, b1, 'Tab ở phần tử cuối phải quay vòng về phần tử đầu');
    prevented = false;
    keyHandlers.forEach(fn => fn({ key: 'Tab', shiftKey: true, preventDefault() { prevented = true; } }));
    assert.equal(prevented, true);
    assert.equal(focused, b2, 'Shift+Tab ở phần tử đầu phải quay vòng về phần tử cuối');
    assert.equal(typeof pop[DISPOSE], 'function');
    pop[DISPOSE]();
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
    globalThis.HTMLElement = prevEl;
    globalThis.innerWidth = prevW;
    globalThis.innerHeight = prevH;
    globalThis.addEventListener = prevAdd;
  }
});

test('Results.paint(true) không gọi getBoundingClientRect() trong vòng vẽ nóng', () => {
  const prevDoc = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  const prevRO = globalThis.ResizeObserver;
  let rectCalls = 0;
  const canvas = {
    clientWidth: 320,
    clientHeight: 132,
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() { rectCalls++; return { top: 0, bottom: 132, height: 132 }; },
    getContext: () => ({ setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, fillRect() {}, fillText() {} }),
  };
  const list = {
    clientWidth: 360,
    clientHeight: 500,
    classList: { toggle() {} },
    addEventListener() {},
    removeEventListener() {},
    replaceChildren() {},
    querySelectorAll: () => [canvas],
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.document = {
    getElementById: id => (id === 'hits' ? list : { hidden: true, textContent: '', replaceChildren() {} }),
    documentElement: { dataset: {} },
  };
  try {
    const res = new Results();
    res.found = { hits: [], n: 5, sample: [1, 2, 1, 2], facts: null, around: null };
    res.paint(true);
    assert.equal(rectCalls, 0, 'Results.paint(true) tuyệt đối không được gọi getBoundingClientRect()');
    res[DISPOSE]();
  } finally {
    globalThis.document = prevDoc;
    globalThis.IntersectionObserver = prevIO;
    globalThis.ResizeObserver = prevRO;
  }
});

test('Results.show() khi gặp lỗi không phải huỷ vẫn giữ #latest mới để again() thử lại đúng lượt', async () => {
  const prevDoc = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  const prevRO = globalThis.ResizeObserver;
  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    className: '',
    hidden: true,
    textContent: '',
    clientWidth: 0,
    clientHeight: 0,
    classList: { toggle() {} },
    setAttribute() {},
    getAttribute: () => null,
    append() {},
    replaceChildren() {},
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
  });
  const byId = new Map([
    ['hits', makeEl('ul')],
    ['empty-hits', makeEl('p')],
    ['signs', makeEl('div')],
    ['signs-name', makeEl('p')],
    ['signs-list', makeEl('ul')],
  ]);
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.document = {
    getElementById: id => byId.get(id) ?? makeEl(),
    createElement: tag => makeEl(tag),
    documentElement: { dataset: {} },
  };
  let calls2 = 0;
  const found1 = {
    n: 1,
    sample: [10, 12, 9, 11],
    realPrice: true,
    facts: null,
    around: null,
    hits: [{
      score: 0.9,
      tf: '5m',
      i: 0,
      near: null,
      store: {
        asset: 'BTC',
        count: () => 2,
        timeOf: () => 1_700_000_000_000,
        range: async () => ({ px: Int32Array.from([10, 12, 9, 11, 11, 13, 10, 12]) }),
      },
    }],
  };
  const found2 = {
    n: 1,
    sample: [20, 22, 19, 21],
    realPrice: true,
    facts: null,
    around: null,
    hits: [{
      score: 0.92,
      tf: '15m',
      i: 0,
      near: null,
      store: {
        asset: 'ETH',
        count: () => 2,
        timeOf: () => 1_700_000_000_000,
        range: async () => {
          calls2++;
          if (calls2 === 1) throw new Error('mạng đứt');
          return { px: Int32Array.from([20, 22, 19, 21, 21, 23, 20, 22]) };
        },
      },
    }],
  };
  try {
    const res = new Results();
    assert.equal(await res.show(found1, 0), true);
    assert.equal(res.found?.sample, found1.sample);
    await assert.rejects(() => res.show(found2, 0), /mạng đứt/);
    await res.again(0);
    assert.equal(calls2, 2, 'again() phải thử lại đúng found2 thay vì quay về found1 cũ');
    assert.equal(res.found?.sample, found2.sample, 'kết quả sau khi thử lại phải là ETH (found2)');
    res[DISPOSE]();
  } finally {
    globalThis.document = prevDoc;
    globalThis.IntersectionObserver = prevIO;
    globalThis.ResizeObserver = prevRO;
  }
});

test('Finder.stop() trong lúc đang chờ from.load() huỷ lượt tìm, không gọi take() hay báo lỗi muộn', async () => {
  const prevDoc = globalThis.document;
  const makeEl = () => ({
    hidden: false,
    checked: true,
    value: 0,
    textContent: '',
    clientWidth: 320,
    onclick: null,
    onchange: null,
    matches: () => false,
    focus() {},
    setAttribute() {},
    replaceChildren() {},
  });
  const byId = new Map([
    ['find', makeEl()],
    ['stop', makeEl()],
    ['lv-auto', makeEl()],
    ['bar', makeEl()],
    ['bar-text', makeEl()],
    ['progress', makeEl()],
    ['error', makeEl()],
  ]);
  globalThis.document = {
    getElementById: id => byId.get(id) ?? makeEl(),
    documentElement: { dataset: {} },
  };
  try {
    /** @type {() => void} */
    let resolveLoad = () => {};
    let took = 0;
    const source = {
      key: 'BTC/5m/1',
      load: () => new Promise(ok => { resolveLoad = () => ok(true); }),
      take: () => {
        took++;
        return { px: [10, 12, 9, 11], meta: null, realPrice: true };
      },
    };
    const finder = new Finder({
      pool: { run: async () => ({ hits: [], rise: [], spent: [0, 0, 0, 0], cuts: [], folds: {} }), stop() {} },
      scope: { list: [{ store: { asset: 'BTC', built: 1, count: () => 0, size: () => 0, block: 10, overlap: 0, tf: {}, jobs: () => [], catchUp: async () => false, timeOf: () => 0, slot: () => 0, renew: async () => false }, tf: '5m' }], bytes: 0 },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_k, _ok, fallback) => fallback, set() {} },
      source: () => source,
      ahead: () => 0,
      free: () => Infinity,
      onIdle() {},
    });
    const pending = finder.start();
    finder.stop();
    resolveLoad();
    await pending;
    assert.equal(took, 0, 'stop() trong lúc from.load() đang chờ không được gọi take() hay mở lượt tìm mới');
    assert.equal(finder.running, false);
  } finally {
    globalThis.document = prevDoc;
  }
});

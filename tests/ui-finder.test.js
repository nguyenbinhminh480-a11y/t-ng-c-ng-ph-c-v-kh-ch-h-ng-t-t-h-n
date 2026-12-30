// Kiểm thử tự tìm lại (#lv-auto) và Finder.find(): huỷ gọn khi forget(), không rò lỗi hay xoá nhầm trạng thái.
import test from 'node:test';
import assert from 'node:assert/strict';
import { UserError } from '../web/js/core/candles.js';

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

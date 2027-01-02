// Màn đối chiếu và phần ảnh khi con AI theo nến thật: trang hỏi sàn đúng dãy AI cần, và thôi hỏi ngay khi người dùng rời đi.
import test from 'node:test';
import assert from 'node:assert/strict';
import './fake-browser.js';
import { fakeBitmap } from './helpers/photo-harness.js';

const pen = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 20 }) : k === 'getImageData' ? (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {}), set: () => true });
const stubEl = () => ({
  hidden: true, disabled: false, value: '1', max: '1', textContent: '', className: '', style: {}, dataset: {}, clientWidth: 600, clientHeight: 300, width: 600, height: 300, parentElement: { clientWidth: 600 },
  classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, append() {}, replaceChildren() {}, remove() {},
  querySelector: () => null, querySelectorAll: () => [], matches: () => false, contains: () => false, focus() {}, click() {}, scrollIntoView() {}, getContext: () => pen, getBoundingClientRect: () => ({ left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 }),
});

/** Trang giả đủ cho hai lớp giao diện này, trả lại nguyên trạng khi xong. */
async function onPage(t, run) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const els = new Proxy({}, { get: (o, id) => o[id] ??= stubEl() }), was = {}, fake = {
    document: { activeElement: null, hidden: false, getElementById: id => (id === 'scan-ai' ? null : els[id]), createElement: stubEl, addEventListener() {}, removeEventListener() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, addEventListener() {}, devicePixelRatio: 1, createImageBitmap: async () => fakeBitmap(200, 120),
  };
  for (const [k, v] of Object.entries(fake)) { was[k] = globalThis[k]; globalThis[k] = v; }
  try { await run(els); } finally { for (const [k, v] of Object.entries(was)) { if (v === undefined) Reflect.deleteProperty(globalThis, k); else globalThis[k] = v; } }
}

test('MatchScreen: ở mục AI thì hỏi sàn dãy nến AI cần, mỗi nhịp và mỗi giây đều chuyển tới AI; sang mục Trực tiếp thì trả lại', async t => onPage(t, async els => {
  const { MatchScreen } = await import('../web/js/ui/match-screen.js');
  const feed = { tf: '15m' }, home = { tf: '5m', stale: false }, beats = [], seen = {}; let ticks = 0, follows = 0;
  class FakePhotoSample {
    blank = false; filled = false; ready = false; err = null; summary = ''; feed = null;
    constructor(_, callbacks) { Object.assign(seen, callbacks); }
    show() {} clear() { this.feed = null; } quit() { return false; } take() { return null; }
    async beat(ok) { beats.push(ok); }
    tick() { ticks++; }
  }
  const screen = new MatchScreen({ pool: { stop() {} }, reader: {}, demo: async () => null, free: () => 0, onFollow() { follows++; }, prefs: { get: (_, __, d) => d, set() {} }, loadPhoto: async () => ({ PhotoSample: FakePhotoSample }) });
  assert.equal(screen.focus, null);
  els['src-photo'].onclick(); await new Promise(setImmediate);
  assert.equal(screen.focus, null, 'AI chưa theo nến nào thì không hỏi sàn'); assert.equal(seen.stores(), null); assert.equal(seen.asset(), null);
  screen.photo.feed = feed; const before = follows; seen.onFollow();
  assert.equal(follows, before + 1); assert.equal(screen.focus, feed);
  await screen.beat(false); await screen.beat(true); assert.deepEqual(beats, [false, true]);
  t.mock.timers.tick(3000); assert.equal(ticks, 3); document.hidden = true; t.mock.timers.tick(3000); assert.equal(ticks, 3, 'tab bị che thì khỏi đếm giờ'); document.hidden = false;
  screen.live = { feed: home, asset: 'SOL', ready: false, summary: '', tick() {}, show() {} }; assert.equal(seen.asset(), 'SOL');
  screen.use('live'); assert.equal(screen.focus, home); t.mock.timers.tick(2000); assert.equal(ticks, 3);
  screen.use('photo'); assert.equal(screen.focus, feed, 'quay lại AI thì theo tiếp dãy cũ');
  screen.pause(); const quiet = follows; seen.onFollow(); assert.equal(follows, quiet, 'đã khoá thì không hỏi sàn nữa'); await screen.beat(true); assert.equal(beats.length, 2);
}));

test('PhotoSample: gửi ảnh mới, bấm Mới hay khoá trang thì AI thôi theo nến thật; kéo đoạn mẫu thì không', async t => onPage(t, async () => {
  const { PhotoSample } = await import('../web/js/ui/photo-sample.js');
  const jobs = [], pool = { run: (fn, args) => new Promise((resolve, reject) => { jobs.push({ fn, args, resolve, reject }); }), stop() {} };
  const store = { asset: 'BTC', digits: 2 }; let follows = 0;
  const sample = new PhotoSample(pool, { onChange() {}, onSpan() {}, onWait() {}, stores: () => ({ BTC: store }), asset: () => 'BTC', onFollow: () => { follows++; } });
  const candles = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, o: -10, h: -20, l: -5, c: -15 }));
  const read = async () => { const job = sample.open({ name: 'a.png' }); while (!jobs.length) await new Promise(setImmediate); jobs.pop().resolve({ candles, pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] }); await job; };
  await read(); assert.equal(sample.feed, null);
  const watch = async () => { assert.equal(sample.live.ask('BTC 5 phút'), true); while (!sample.feed) await new Promise(setImmediate); assert.equal(sample.feed.tf, '5m'); };
  const asked = sample.live.ask('BTC 5 phút'); sample.setMatches(null); assert.ok(asked && sample.live.on, 'đang tải phần chấm cũng là đang theo nến thật');
  await watch(); assert.ok(follows >= 1); follows = 1; sample.setMatches(null); sample.live.tick(); await sample.beat(false); assert.equal(sample.feed.tf, '5m', 'kết quả tìm bị bỏ thì không liên quan tới nến thật');
  await read(); assert.equal(sample.feed, null, 'gửi ảnh mới là chuyển sang hỏi về ảnh'); assert.equal(follows, 2);
  await watch(); sample.setMatches({ hits: [{ score: 0.9, tf: '5m', store, ahead: 0 }] }, 10); assert.equal(sample.feed, null, 'vừa đối chiếu ảnh xong thì nói về ảnh');
  await watch(); sample.clear(); assert.equal(sample.feed, null); assert.equal(follows, 6);
  sample.live.ask('BTC 5 phút'); sample.destroy(); await new Promise(setImmediate); await new Promise(setImmediate); assert.equal(sample.feed, null, 'gỡ bỏ lúc đang tải thì tải xong cũng không theo nữa');
}));

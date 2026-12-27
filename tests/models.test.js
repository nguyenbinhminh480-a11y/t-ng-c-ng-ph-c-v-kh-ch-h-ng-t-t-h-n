// Kiểm thử các mô hình miền: OHLC, ErrorCode, TailBuffer, enum bối cảnh <-> format.js và CandleDocument độc lập DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ErrorCode, MOST, OHLC, TailBuffer, codedError, errorCode, isErrorCode, isFlatCandle, sane } from '../web/js/core/candles.js';
import { BreakoutSide, FvgDirection, RoundProximity } from '../web/js/core/context.js';
import { TF_CHIPS, signs } from '../web/js/ui/format.js';
import { groupedChips } from '../web/js/ui/dom.js';
import { CandleDocument } from '../web/js/ui/editor.js';
import { script } from '../web/js/io/trust.js';

test('OHLC, sane, isFlatCandle và ErrorCode giữ đúng hợp đồng bất biến miền', () => {
  assert.deepEqual(OHLC, { OPEN: 0, HIGH: 1, LOW: 2, CLOSE: 3, STRIDE: 4 });
  assert.equal(Object.isFrozen(OHLC), true);
  assert.equal(Object.isFrozen(ErrorCode), true);

  assert.equal(sane(100, 120, 90, 110), true);
  assert.equal(sane(1, MOST, 1, MOST), true);
  assert.equal(sane(0, 10, 0, 5), false);
  assert.equal(sane(100, MOST + 1, 90, 110), false);
  assert.equal(sane(100, 95, 90, 110), false);
  assert.equal(sane(Number.NaN, 100, 90, 100), false);

  assert.equal(isFlatCandle(500, 500, 500, 500, 500), true);
  assert.equal(isFlatCandle(500, 500, 500, 500, -1), true);
  assert.equal(isFlatCandle(500, 500, 500, 500, 501), false);
  assert.equal(isFlatCandle(500, 505, 500, 500, 500), false);

  const cause = new Error('gốc');
  const err = codedError('Kho đang cập nhật', ErrorCode.STALE, cause);
  assert.equal(errorCode(err), 'stale');
  assert.equal(isErrorCode(err, ErrorCode.STALE), true);
  assert.equal(isErrorCode(err, ErrorCode.BROKEN), false);
  assert.equal(err.cause, cause);
  assert.equal(errorCode(null), undefined);
  assert.equal(errorCode('stale'), undefined);
  assert.equal(errorCode({ code: 123 }), undefined);
});

test('TailBuffer: adoptShift, appendFlat, setClosed, snapshot/restore, toCandleTail và loadPersisted kiểm định nghiêm ngặt', () => {
  const tail = new TailBuffer();
  tail.setClosed(0, [100, 110, 95, 105], 0);
  tail.appendFlat(105);
  tail.form = { t: 2000, closed: false, idle: 0, px: [105, 120, 100, 115] };
  assert.equal(tail.closedCount, 2);
  assert.equal(tail.totalCount, 3);

  const packed = tail.toCandleTail();
  assert.ok(packed);
  assert.deepEqual([...packed.px], [100, 110, 95, 105, 105, 105, 105, 105, 105, 120, 100, 115]);
  assert.deepEqual([...packed.idle], [0, 1, 0]);
  assert.equal(packed.form, true);

  const snap = tail.snapshot();
  tail.kept = 2;
  tail.setClosed(2, [115, 130, 110, 125], 0);
  tail.restore(snap, 0);
  assert.equal(tail.kept, 2);
  tail.restore(snap, 1);
  assert.deepEqual(tail.px, [105, 105, 105, 105]);
  assert.deepEqual(tail.idle, [1]);
  assert.equal(tail.form?.t, 2000);
  assert.equal(tail.kept, 0);

  tail.restore(snap, -2);
  assert.deepEqual(tail.px, []);
  assert.deepEqual(tail.idle, []);

  // Kiểm tra adoptShift dương và âm đặt lại kept = 0.
  tail.setClosed(0, [200, 210, 190, 205], 0);
  tail.setClosed(1, [205, 220, 200, 215], 0);
  tail.kept = 2;
  tail.adoptShift(1);
  assert.deepEqual(tail.px, [205, 220, 200, 215]);
  assert.equal(tail.kept, 0);
  tail.adoptShift(-1);
  assert.equal(tail.closedCount, 0);

  // Kiểm tra loadPersisted chấp nhận bản hợp lệ và từ chối bản hỏng.
  const ok = tail.loadPersisted(
    { t: 1000, digits: 2, px: Int32Array.of(100, 110, 95, 105, 105, 105, 105, 105), idle: Uint8Array.of(0, 1) },
    2,
    105,
    () => 1,
  );
  assert.equal(ok, true);
  assert.deepEqual(tail.px, [105, 105, 105, 105]);
  assert.equal(tail.kept, 1);

  const badTail = new TailBuffer();
  assert.equal(
    badTail.loadPersisted(
      { t: 1000, digits: 2, px: Int32Array.of(100, 110, 95, 105), idle: Uint8Array.of(1) },
      2,
      100,
      () => 0,
    ),
    false,
    'nến idle=1 không phẳng phải bị từ chối',
  );
  assert.equal(badTail.closedCount, 0);
});

test('Mọi giá trị enum BreakoutSide, FvgDirection, RoundProximity đều khớp nhãn hiển thị trong ui/format.js', () => {
  for (const side of Object.values(BreakoutSide)) {
    const out = signs({ sweep: { side, at: 0.5 }, session: side, day: side }, '5m', 0);
    assert.equal(out.length, 3);
    for (const [, text] of out) assert.ok(text.length > 0, `thiếu nhãn cho BreakoutSide=${side}`);
  }
  for (const fvg of Object.values(FvgDirection)) {
    const [[, text]] = signs({ fvg }, '5m', 0);
    assert.ok(text.length > 0, `thiếu nhãn cho FvgDirection=${fvg}`);
  }
  for (const round of Object.values(RoundProximity)) {
    const [[, text]] = signs({ round }, '5m', 0);
    assert.ok(text.length > 0, `thiếu nhãn cho RoundProximity=${round}`);
  }
});

test('CandleDocument: chỉnh mức OHLC giữ đúng bất biến, hỗ trợ thêm/xoá/đảo chiều và hoàn tác độc lập với DOM', () => {
  const makeCandles = n => Array.from({ length: n }, (_, i) => ({
    x: 10 + i * 12,
    o: 100 + i,
    h: 110 + i,
    l: 90 + i,
    c: 105 + i,
    guess: true,
  }));
  const sheet = { image: null, candles: makeCandles(5), pitch: 12, width: 8 };
  const doc = new CandleDocument(sheet);

  // Không cho xoá khi còn đúng 5 nến tối thiểu.
  assert.equal(doc.canDelete, false);
  assert.equal(doc.removeAt(2), null);

  // Chèn thêm nến thứ 6 rồi xoá lại được.
  const addedIdx = doc.insertAfter(2);
  assert.equal(addedIdx, 3);
  assert.equal(sheet.candles.length, 6);
  assert.equal(sheet.candles[3].x, (sheet.candles[2].x + sheet.candles[4].x) / 2);
  assert.equal(doc.canDelete, true);

  // Đảo chiều nến và kiểm bất biến OHLC khi kéo mức giá vượt biên.
  assert.equal(doc.flip(0), true);
  assert.deepEqual([sheet.candles[0].o, sheet.candles[0].c, sheet.candles[0].guess], [105, 100, false]);

  const c = sheet.candles[0];
  doc.adjustLevel(c, false, 0, 50); // kéo Cao xuống thấp hơn đỉnh thân -> bị chặn ở đỉnh thân
  assert.equal(c.h, Math.max(c.o, c.c));
  doc.adjustLevel(c, false, 3, 200); // kéo Thấp lên cao hơn đáy thân -> bị chặn ở đáy thân
  assert.equal(c.l, Math.min(c.o, c.c));
  doc.adjustLevel(c, false, 1, 200); // kéo đỉnh thân lên cao hơn Cao -> Cao phải nâng theo
  assert.equal(c.h, 200);
  // Giá trị không hữu hạn (NaN/Infinity) bị bỏ qua, không làm hỏng nến.
  const beforeBad = { ...c };
  doc.adjustLevel(c, false, 0, Number.NaN);
  doc.adjustLevel(c, false, 1, Infinity);
  doc.adjustLevel(c, false, 3, -Infinity);
  assert.deepEqual(c, beforeBad);

  // Hoàn tác khôi phục đúng trạng thái trước flip và trước insertAfter.
  assert.equal(doc.popUndo(), 0);
  assert.equal(sheet.candles[0].o, 100);
  assert.equal(doc.popUndo(), 2);
  assert.equal(sheet.candles.length, 5);
  assert.equal(doc.popUndo(), null);

  // Giới hạn ngăn xếp hoàn tác ở 50 bước.
  for (let i = 0; i < 65; i++) doc.save(0);
  assert.equal(doc.history.length, 50);
});

test('TF_CHIPS đóng băng sâu và groupedChips đi nhánh O(1) không dựng lại DOM qua các nhịp vẽ', () => {
  assert.equal(Object.isFrozen(TF_CHIPS), true);
  for (const group of TF_CHIPS) {
    assert.equal(Object.isFrozen(group), true);
    assert.equal(Object.isFrozen(group[1]), true);
  }
  const oldDoc = globalThis.document;
  let replaces = 0;
  /** @param {string} tag */
  const makeEl = tag => {
    const el = {
      tag,
      className: '',
      textContent: '',
      type: '',
      dataset: /** @type {Record<string, string>} */ ({}),
      attrs: /** @type {Record<string, string>} */ ({}),
      children: /** @type {unknown[]} */ ([]),
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v);
      },
      getAttribute(k) { return this.attrs[k] ?? null; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) {
        replaces++;
        this.children = [...nodes];
      },
      querySelectorAll() {
        /** @type {Array<{ dataset: Record<string, string>, setAttribute: (k: string, v: string) => void, getAttribute: (k: string) => string | null }>} */
        const found = [];
        const walk = list => {
          for (const node of list) {
            if (node.dataset && 'tf' in node.dataset) found.push(node);
            if (node.children?.length) walk(node.children);
          }
        };
        walk(this.children);
        return found;
      },
    };
    return el;
  };
  globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({ createElement: makeEl }));
  const realStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = (...args) => {
    stringifyCalls++;
    return realStringify(...args);
  };
  try {
    const box = makeEl('div');
    const firstRender = ['1h', '4h', '1d', '1h', '15m'];
    for (const active of firstRender) {
      groupedChips(/** @type {HTMLElement} */ (/** @type {unknown} */ (box)), 'tf', TF_CHIPS, t => t === active);
    }
    assert.equal(replaces, 1, 'chỉ được dựng DOM một lần duy nhất cho danh sách đóng băng');
    assert.equal(stringifyCalls, 1, 'nhánh O(1) không được gọi lại JSON.stringify từ lượt vẽ thứ 2');
    const pressed = box.querySelectorAll().filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset['tf']);
    assert.deepEqual(pressed, ['15m']);
  } finally {
    JSON.stringify = realStringify;
    globalThis.document = oldDoc;
  }
});

test('trust.script chỉ chấp nhận tệp được phép (js/worker.js, sw.js) và từ chối đường dẫn lạ', () => {
  assert.match(String(script('js/worker.js')), /\/js\/worker\.js$/);
  assert.match(String(script('sw.js')), /\/sw\.js$/);
  assert.throws(() => script('js/guard.js'), TypeError);
  assert.throws(() => script('https://evil.example/x.js'), TypeError);
  assert.throws(() => script('../sw.js'), TypeError);
});

test('tabs.hear cô lập ngoại lệ từng hàm nghe trên cùng chủ đề BroadcastChannel', async () => {
  const oldBC = globalThis.BroadcastChannel;
  /** @type {Array<{ onmessage: ((ev: { data: unknown }) => void) | null }>} */
  const instances = [];
  class FakeBroadcastChannel {
    /** @type {((ev: { data: unknown }) => void) | null} */
    onmessage = null;
    constructor() { instances.push(this); }
    postMessage() {}
  }
  globalThis.BroadcastChannel = /** @type {typeof BroadcastChannel} */ (/** @type {unknown} */ (FakeBroadcastChannel));
  try {
    const tabs = await import('../web/js/io/tabs.js?isolated-test=1');
    const seen = [];
    tabs.hear('kho', () => { throw new Error('hàm nghe hỏng'); });
    tabs.hear('kho', body => { seen.push(body); });
    assert.equal(instances.length, 1);
    instances[0].onmessage?.({ data: { topic: 'kho', body: { ok: 42 } } });
    assert.deepEqual(seen, [{ ok: 42 }], 'ngoại lệ ở hàm nghe trước không được chặn hàm nghe sau');
  } finally {
    globalThis.BroadcastChannel = oldBC;
  }
});

test('tabs.hear trả về hàm huỷ đăng ký lũy đẳng, an toàn khi gọi giữa lúc phát và chỉ gỡ đúng 1 lượt đăng ký', async () => {
  const oldBC = globalThis.BroadcastChannel;
  /** @type {Array<{ onmessage: ((ev: { data: unknown }) => void) | null }>} */
  const instances = [];
  class FakeBroadcastChannel {
    /** @type {((ev: { data: unknown }) => void) | null} */
    onmessage = null;
    constructor() { instances.push(this); }
    postMessage() {}
  }
  globalThis.BroadcastChannel = /** @type {typeof BroadcastChannel} */ (/** @type {unknown} */ (FakeBroadcastChannel));
  try {
    const tabs = await import('../web/js/io/tabs.js?isolated-test=2');
    /** @type {string[]} */
    const seen = [];
    /** @type {(() => void) | undefined} */
    let offSelf;
    const selfRemoving = (/** @type {unknown} */ v) => {
      seen.push(`self:${String(v)}`);
      offSelf?.();
    };
    const shared = (/** @type {unknown} */ v) => { seen.push(`dup:${String(v)}`); };

    offSelf = tabs.hear('klines', selfRemoving);
    const offDup1 = tabs.hear('klines', shared);
    const offDup2 = tabs.hear('klines', shared);
    assert.equal(typeof offSelf, 'function', 'tabs.hear phải trả về hàm huỷ đăng ký');

    // Lần 1: selfRemoving tự gỡ giữa lúc phát -> cả hai lượt shared vẫn phải nhận đủ.
    instances[0].onmessage?.({ data: { topic: 'klines', body: 1 } });
    assert.deepEqual(seen, ['self:1', 'dup:1', 'dup:1']);

    // Gỡ lặp lại offSelf (lũy đẳng) và gỡ đúng 1 trong 2 lượt shared.
    offSelf();
    offDup1();
    offDup1();
    seen.length = 0;
    instances[0].onmessage?.({ data: { topic: 'klines', body: 2 } });
    assert.deepEqual(seen, ['dup:2'], 'huỷ 1 lượt đăng ký chỉ được gỡ đúng lượt đó, giữ nguyên lượt còn lại');

    offDup2();
    seen.length = 0;
    instances[0].onmessage?.({ data: { topic: 'klines', body: 3 } });
    assert.deepEqual(seen, [], 'sau khi gỡ hết, không còn hàm nghe nào chạy');
  } finally {
    globalThis.BroadcastChannel = oldBC;
  }
});

test('core/engine: trích xuất vector đặc trưng bất biến tỷ lệ, kiểm định chặt sổ đăng ký động cơ AI và nối thông service/jobs + search', async () => {
  const {
    DEFAULT_ENGINE, DEFAULT_ENGINE_ID, ENGINE_SCHEMA_VERSION, FEATURE_VECTOR_DIMS,
    createEngineRegistry, extractFeatures, resolveEngine, summarizeEngineRun,
  } = await import('../web/js/core/engine.js');
  const { run } = await import('../web/js/service/jobs.js');
  const { search } = await import('../web/js/service/search.js');

  // 1. Vector đặc trưng 6 chiều bất biến tỷ lệ, hữu hạn tuyệt đối, không nhìn trước.
  const basePx = Int32Array.of(100, 115, 95, 110, 110, 125, 105, 120, 120, 132, 118, 128);
  const scaledPx = Int32Array.from(basePx, v => v * 10);
  const f1 = extractFeatures(basePx);
  const f2 = extractFeatures(scaledPx);
  assert.equal(f1.schema, ENGINE_SCHEMA_VERSION);
  assert.equal(f1.bars, 3);
  assert.equal(f1.values.length, FEATURE_VECTOR_DIMS);
  assert.equal(Object.isFrozen(f1), true);
  for (let i = 0; i < FEATURE_VECTOR_DIMS; i++) {
    assert.ok(Number.isFinite(f1.values[i]), `đặc trưng[${i}] phải hữu hạn`);
    assert.ok(Math.abs(f1.values[i] - f2.values[i]) < 1e-12, `đặc trưng[${i}] phải bất biến khi nhân tỷ lệ giá`);
  }
  const flatFeat = extractFeatures([100, 100, 100, 100]);
  assert.deepEqual([...flatFeat.values], [0, 0, 0, 0, 0, 0]);
  const negFeat = extractFeatures([-200, -180, -240, -190]);
  assert.ok(negFeat.values.every(Number.isFinite));
  for (const badPx of [
    [],
    [100, Number.NaN, 90, 105],
    [100, Infinity, 90, 105],
    [100, 95, 90, 105], // high < close
    [100, 110, 102, 105], // low > open
  ]) {
    assert.throws(() => extractFeatures(badPx), RangeError, `phải từ chối ${JSON.stringify(badPx)}`);
  }

  // 2. Sổ đăng ký động cơ cô lập kiểm định chặt hợp đồng và đóng băng.
  const reg = createEngineRegistry();
  assert.equal(reg.has(DEFAULT_ENGINE_ID), true);
  assert.equal(resolveEngine(undefined, reg), DEFAULT_ENGINE);
  assert.throws(() => resolveEngine('khong-ton-tai', reg), /Không tìm thấy động cơ phân tích/);
  assert.throws(() => reg.register({ ...DEFAULT_ENGINE }), /đã tồn tại/);
  assert.throws(() => reg.register({ ...DEFAULT_ENGINE, id: 'BAD ID!' }), RangeError);
  assert.throws(() => reg.register({ ...DEFAULT_ENGINE, id: 'custom-v2', schema: 999 }), RangeError);
  for (const badCap of [
    null,
    { wasm: 'yes', contextSignals: 13, featureDims: 6 },
    { wasm: true, contextSignals: -1, featureDims: 6 },
    { wasm: true, contextSignals: 13, featureDims: 1.5 },
  ]) {
    assert.throws(() => reg.register({ ...DEFAULT_ENGINE, id: 'bad-cap', capabilities: /** @type {EngineCapabilities} */ (/** @type {unknown} */ (badCap)) }), RangeError);
  }

  const custom = reg.register({ ...DEFAULT_ENGINE, id: 'proprietary-ai-v2', version: '2.0.0', capabilities: { wasm: false, contextSignals: 13, featureDims: 6 } });
  assert.equal(Object.isFrozen(custom), true);
  assert.equal(resolveEngine('proprietary-ai-v2', reg).version, '2.0.0');

  const meta = summarizeEngineRun(custom, { fast: false, total: 1000, hits: 5 });
  assert.equal(Object.isFrozen(meta), true);
  assert.deepEqual(meta, {
    id: 'proprietary-ai-v2', version: '2.0.0', schema: ENGINE_SCHEMA_VERSION,
    accelerated: false, candidatesScanned: 1000, hitsReturned: 5, featureDims: FEATURE_VECTOR_DIMS,
  });

  // 3. service/jobs và service/search đi qua hợp đồng động cơ, từ chối engineId lạ và trả SearchResult.engine bất biến.
  const blockPx = Int32Array.from([...basePx, ...basePx, ...basePx]);
  const idle = new Uint8Array(blockPx.length / 4);
  const jobRes = await run({
    op: 'scan',
    args: [{ raw: { n: 9, px: blockPx, idle }, sample: basePx, starts: 7, keep: 3, floor: 0, aheads: [] }],
  });
  assert.ok(jobRes.hits.length > 0);
  await assert.rejects(
    run({ op: 'scan', args: [{ raw: { n: 9, px: blockPx, idle }, sample: basePx, starts: 7, keep: 3, floor: 0, aheads: [], engineId: 'unknown-ai' }] }),
    /Không tìm thấy động cơ phân tích/,
  );

  const fakeStore = {
    asset: 'BTC', block: 100, overlap: 10, built: 1, shelf: null,
    refresh: async () => {},
    jobs: () => [],
    slot: () => 10, count: () => 10, size: () => 10, tf: {},
  };
  const searchRes = await search([{ store: fakeStore, tf: '5m' }], { stop() {}, run: async () => jobRes }, basePx, () => {});
  assert.equal(searchRes.engine?.id, DEFAULT_ENGINE_ID);
  assert.equal(searchRes.engine?.schema, ENGINE_SCHEMA_VERSION);
  assert.equal(Object.isFrozen(searchRes.engine), true);
  await assert.rejects(
    search([{ store: fakeStore, tf: '5m' }], { stop() {}, run: async () => jobRes }, basePx, () => {}, undefined, { engineId: 'unknown-ai' }),
    /Không tìm thấy động cơ phân tích/,
  );
});

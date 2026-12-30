// Kiểm thử thành phần giao diện dùng chung: ô nhập số/IME, báo lỗi UserError, diễn biến sau đoạn, Editor và style.css.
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
import { withPage } from './helpers/ui-harness.js';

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

test('style.css: ở chế độ AI Biểu đồ, thông báo 0 đoạn giống (#empty-hits) không bị ẩn theo luật trống kết quả', () => {
  const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
  const bareEmptyPhotoRules = css.match(/#view-match\[data-mode=photo\]:not\(:has\(#hits li\)\)/g) ?? [];
  assert.equal(bareEmptyPhotoRules.length, 0, 'luật ẩn .found ở chế độ ảnh phải kiểm cả #empty-hits:not([hidden]) để không nuốt mất thông báo 0 kết quả');
  const guardedRules = css.match(/#view-match\[data-mode=photo\]:not\(:has\(#hits li,#empty-hits:not\(\[hidden\]\)\)\)/g) ?? [];
  assert.ok(guardedRules.length >= 2, 'phải giữ luật ẩn .found khi cả #hits lẫn #empty-hits đều trống');
});

// Những mảnh giao diện dùng chung: ô nhập số, ô báo lỗi, và diễn biến sau đoạn giống. Trang chạy thật thì đã có tests/e2e.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { numberBox } from '../web/js/ui/dom.js';
import { clear, fail } from '../web/js/ui/notice.js';
import { notes } from '../web/js/service/journal.js';
import { aftermath } from '../web/js/service/search.js';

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

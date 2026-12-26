// Sổ ghi của trang: lỗi và những việc lớn vừa làm, để khi có chuyện thì biết chuyện gì, và khi chậm thì biết chậm ở chặng nào.
import test from 'node:test';
import assert from 'node:assert/strict';
import { note, notes, oops, stopwatch } from '../web/js/service/journal.js';

test('sổ ghi chỉ giữ những dòng gần nhất, dòng mới ở trên; một lỗi lặp mãi thì đếm số lần chứ không đẩy dòng khác ra', () => {
  note('Mở trang'); for (let k = 0; k < 500; k++) oops(new TypeError('hỏng'), 'bảng ngay lúc này');
  assert.equal(notes().length, 2); assert.equal(notes()[0].times, 500); assert.match(notes()[0].text, /bảng ngay lúc này.*TypeError: hỏng/); assert.equal(notes()[0].bad, true); assert.equal(notes()[1].text, 'Mở trang');
  for (let k = 0; k < 500; k++) note(`việc ${k}`);
  assert.equal(notes().length, 40); assert.equal(notes()[0].text, 'việc 499');
});

test('ghi được mọi kiểu lỗi mà trình duyệt có thể ném ra, kể cả thứ không phải Error; người dùng tự bấm dừng thì không phải lỗi', () => {
  for (const e of [undefined, null, 'chữ', 7, {}, Object.create(null), new DOMException('đầy', 'QuotaExceededError')]) assert.doesNotThrow(() => oops(e, 'thử'), String(typeof e));
  assert.match(notes()[0].text, /QuotaExceededError: đầy/);
  const [top] = notes(), { times } = top; oops(new DOMException('Đã dừng', 'AbortError'), 'tìm'); assert.equal(notes()[0], top); assert.equal(top.times, times);
});

test('đồng hồ nhiều chặng: các chặng nối nhau cộng lại đúng bằng cả việc, và chặng nào cũng hiện trong thẻ Performance', async () => {
  const seen = [], see = new PerformanceObserver(l => seen.push(...l.getEntries().map(e => e.name))); see.observe({ entryTypes: ['measure'] });
  const w = stopwatch('Tìm'), rest = ms => new Promise(ok => setTimeout(ok, ms));
  await rest(20); w.lap('chờ sàn'); await rest(30); w.lap('quét'); w.lap('vẽ'); w.done('Tìm xong', 'WebAssembly');
  const [{ text, ms, laps, more }] = notes(); assert.equal(text, 'Tìm xong'); assert.equal(more, 'WebAssembly'); assert.deepEqual(laps.map(l => l[0]), ['chờ sàn', 'quét', 'vẽ']);
  assert.ok(Math.abs(laps.reduce((s, l) => s + l[1], 0) - ms) < 1e-6); assert.ok(laps[0][1] >= 18 && laps[1][1] >= 28 && laps[2][1] < 15, JSON.stringify(laps));
  await rest(5); see.disconnect(); assert.deepEqual(seen, ['Tìm: chờ sàn', 'Tìm: quét', 'Tìm: vẽ']); assert.equal(performance.getEntriesByType('measure').length, 0, 'trang mở cả tháng cũng không tích lại');
});

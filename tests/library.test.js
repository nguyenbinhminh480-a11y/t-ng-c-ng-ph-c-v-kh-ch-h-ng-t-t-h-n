// Mẫu người dùng đã lưu: giữ trên máy, sao lưu ra tệp, khôi phục từ tệp, và không bao giờ nhận dữ liệu hỏng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxes, other } from './fake-browser.js';
import { MIN_LEN, MAX_LEN } from '../web/js/core/match.js';
const { pack, unpack } = await import('../web/js/core/backup.js');
const { Library } = await import('../web/js/service/library.js');

const wave = (n, k = 0) => Array.from({ length: n }, (_, i) => { const o = 100 + 9 * Math.sin(i + k), c = 100 + 9 * Math.sin(i + 1 + k); return [o, Math.max(o, c) + 0.25, Math.min(o, c) - 1 / 3, c]; }).flat();
const settle = () => new Promise(ok => setTimeout(ok, 10));

test('mẫu đã lưu còn nguyên từng số khi mở lại trang, sao lưu ra tệp rồi khôi phục cũng vậy', async () => {
  const a = new Library(), px = wave(40);
  assert.deepEqual(await a.list(), []);
  const { x, had } = await a.add('Hai đáy', px); assert.equal(had, false); assert.equal(x.name, 'Hai đáy');
  await a.add('Sóng', wave(MIN_LEN, 2)); await a.add('Dài nhất', wave(MAX_LEN, 5));
  const again = await new Library().list();
  assert.deepEqual(again.map(s => s.name), ['Dài nhất', 'Sóng', 'Hai đáy'], 'mẫu mới lưu đứng đầu'); assert.deepEqual([...again[2].px], px);
  const text = await a.save(), kept = structuredClone(await a.list()); boxes.sample.clear();
  const b = new Library(); assert.deepEqual(await b.load(text), { added: 3, had: 0 }); assert.deepEqual(await b.list(), kept);
  assert.deepEqual(await b.load(text), { added: 0, had: 3 }, 'nhập hai lần không sinh ra mẫu trùng'); assert.equal((await b.list()).length, 3);
});

test('lưu lại đúng mẫu đã có thì không thêm bản thứ hai; đổi tên, xoá, và hoàn tác việc xoá', async () => {
  boxes.sample.clear(); const a = new Library(), { x } = await a.add('Một', wave(20)), twin = await a.add('Tên khác', wave(20));
  assert.equal(twin.had, true); assert.equal(twin.x.id, x.id); assert.equal((await a.list()).length, 1);
  await a.rename(x.id, '  Đáy\nđôi\u0000  '); assert.equal((await new Library().list())[0].name, 'Đáy đôi');
  await a.rename(x.id, '   '); assert.equal((await a.list())[0].name, 'Đáy đôi', 'tên trống thì giữ tên cũ');
  const gone = await a.remove(x.id); assert.deepEqual(await new Library().list(), []); await a.restore(gone); assert.deepEqual([...(await new Library().list())[0].px], wave(20));
});

test('tab khác vừa lưu thì tab này thấy ngay', async () => {
  boxes.sample.clear(); const a = new Library(); let told = 0; a.watch(() => { told++; }); await a.list();
  boxes.sample.set('x1', { id: 'x1', name: 'Từ tab kia', at: 5, px: Float64Array.from(wave(10)) }); other('sample'); await settle();
  assert.equal(told, 1); assert.deepEqual((await a.list()).map(s => s.name), ['Từ tab kia']);
});

test('mẫu hỏng trong máy thì bỏ qua đúng mẫu đó, các mẫu khác vẫn dùng được', async () => {
  boxes.sample.clear(); const good = { id: 'g', name: 'Tốt', at: 1, px: Float64Array.from(wave(12)) }; boxes.sample.set('g', good);
  for (const [k, bad] of Object.entries({ a: { px: 'x' }, b: { px: Float64Array.from(wave(3)) }, c: { px: Float64Array.from([1, 2, 3]) }, d: { px: null }, e: { px: Float64Array.from(wave(12)).fill(NaN, 3, 4) } })) boxes.sample.set(k, { id: k, name: 'Hỏng', at: 1, ...bad });
  assert.deepEqual((await new Library().list()).map(s => s.id), ['g']);
});

test('tệp sao lưu hỏng ở bất cứ chỗ nào thì không nhận gì cả, và nói rõ hỏng ở đâu', async () => {
  boxes.sample.clear(); const list = [1, 2, 3].map(k => ({ id: `m${k}`, name: `Mẫu ${k}`, at: k, px: Float64Array.from(wave(10, k)) })), text = pack(list, 7), a = new Library();
  assert.deepEqual(unpack(text), list);
  const edit = f => { const o = JSON.parse(text); f(o); return JSON.stringify(o); };
  const wrongs = {
    'không phải JSON': ['<html>', /không phải tệp sao lưu/], 'rỗng': ['', /không phải tệp sao lưu/], 'null': ['null', /không phải tệp sao lưu/], 'JSON của ứng dụng khác': ['{"samples":[]}', /không phải tệp sao lưu/],
    'bản sau này ghi ra': [edit(o => { o.format = 2; }), /bản mới hơn/], 'cụt nửa chừng': [text.slice(0, -40), /không phải tệp sao lưu/], 'thiếu danh sách': [edit(o => { o.samples = {}; }), /không phải tệp sao lưu/],
    'giá thành chữ': [edit(o => { o.samples[1].px[5] = '1'; }), /mẫu thứ 2/], 'giá null': [edit(o => { o.samples[2].px[0] = null; }), /mẫu thứ 3/], 'cao thấp hơn thấp': [edit(o => { o.samples[0].px[1] = -50; }), /mẫu thứ 1/],
    'lẻ nến': [edit(o => { o.samples[0].px.pop(); }), /mẫu thứ 1/], 'quá ngắn': [edit(o => { o.samples[0].px.length = 16; }), /mẫu thứ 1/], 'quá dài': [edit(o => { o.samples[0].px = wave(MAX_LEN + 1); }), /mẫu thứ 1/], 'giá quá lớn': [edit(o => { o.samples[0].px = wave(10).map(v => v * 1e300); }), /mẫu thứ 1/],
    'mẫu phẳng': [edit(o => { o.samples[0].px.fill(5); }), /mẫu thứ 1/], 'thiếu mã': [edit(o => { delete o.samples[1].id; }), /mẫu thứ 2/], 'mã lạ': [edit(o => { o.samples[1].id = '../x'; }), /mẫu thứ 2/], 'tên không phải chữ': [edit(o => { o.samples[1].name = { a: 1 }; }), /mẫu thứ 2/], 'ngày hỏng': [edit(o => { o.samples[1].at = 'hôm qua'; }), /mẫu thứ 2/],
    'quá nhiều mẫu': [edit(o => { o.samples = Array(5001).fill(o.samples[0]); }), /quá nhiều/],
  };
  for (const [what, [bad, says]] of Object.entries(wrongs)) { await assert.rejects(a.load(bad), says, what); assert.deepEqual(await a.list(), [], `${what}: không nhận phần nào`); }
  assert.deepEqual(await a.load(text), { added: 3, had: 0 });
});

test('tên mẫu trong tệp sao lưu không bao giờ thành mã, và bị cắt khi quá dài', () => {
  const evil = '<img src=x onerror=alert(1)>', [x, y] = unpack(pack([{ id: 'a', name: evil, at: 1, px: Float64Array.from(wave(10)) }, { id: 'b', name: 'dài '.repeat(100), at: 1, px: Float64Array.from(wave(10, 1)) }], 1));
  assert.equal(x.name, evil, 'giữ nguyên chữ: trang chỉ ghi nó vào textContent'); assert.ok(y.name.length <= 80);
});

test('máy hết chỗ hay trình duyệt không cho lưu thì nói rõ, không giả vờ là đã lưu', async () => {
  boxes.sample.clear(); const a = new Library(), put = boxes.sample.set; await a.list();
  boxes.sample.set = () => { throw new DOMException('đầy', 'QuotaExceededError'); };
  try { await assert.rejects(a.add('X', wave(10)), /hết chỗ/); } finally { boxes.sample.set = put; }
  assert.deepEqual(await a.list(), []); assert.equal((await a.add('X', wave(10))).had, false);
});

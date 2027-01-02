// Con AI trên nến thật: hiểu câu hỏi nhắc đồng và khung nào, và câu trả lời chọn 0/1 luôn nói đủ số bài đạt, điểm nhóm, tỉ lệ đúng đã đo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chain } from './helpers/bit-chains.js';
import { BIT_GROUPS, weighBits } from '../web/js/core/bits.js';
import { BIT_RECORD } from '../web/js/core/bits/record.js';
import { createScanAdvisor, detectScanIntent, reasonScan } from '../web/js/core/scan-ai.js';
import { readMarket } from '../web/js/core/scan-live.js';
import { TFS } from '../web/js/ui/format.js';

const ALL = ['BTC', 'ETH', 'BNB', 'SOL', 'LINK'];
const read = (question, now = {}) => readMarket(question, { assets: ALL, frames: TFS, asset: 'BTC', tf: '5m', live: false, photo: false, ...now });
const line = got => (got && 'tf' in got ? `${got.asset}/${got.tf}` : got);

const finish = steps => { for (;;) { const { done, value } = steps.next(); if (done) return value; } };
const real = chain(21), verdict = finish(weighBits(Array.from(real.t, (t, i) => ({ t, closed: true, vol: real.v[i], px: [real.o[i], real.h[i], real.l[i], real.c[i]] })), real.t.at(-1) + 3e5));
const grade = (pass, score, fails) => ({ pass, score, groups: verdict.now.groups, fails });
const candles = Array.from({ length: 100 }, (_, i) => ({ x: i, o: real.o[i], h: real.h[i], l: real.l[i], c: real.c[i], guess: false }));
const snap = (live = {}) => ({
  candles, span: /** @type {const} */ ([0, 99]),
  live: { asset: 'BTC', tf: '5m', name: 'BTC 5 phút', at: '14:35', old: null, have: 980, bits: verdict, tally: { right: 0, total: 0 }, more: ['BTC 15 phút', 'ETH 5 phút'], ...live },
});
const words = reply => [reply.answer, ...reply.bullets, ...reply.steps.flatMap(s => [s.title, s.detail]), ...reply.metrics.flatMap(m => [m.label, m.value]), ...reply.suggestions, ...(reply.table ? [reply.table.title, ...reply.table.rows.flat()] : [])].join('\n');
const metric = (reply, label) => reply.metrics.find(m => m.label === label)?.value;
const comma = (v, places = 1) => v.toFixed(places).replace('.', ',');

test('câu hỏi nhắc đồng nào, khung nào thì theo đúng dãy nến đó, kể cả gõ tắt, gõ hoa hay đọc bằng giọng nói', () => {
  for (const [question, want] of [
    ['BTC 5 phút', 'BTC/5m'], ['btc 15p', 'BTC/15m'], ['ETH khung 15', 'ETH/15m'], ['khung 1 giờ', 'BTC/1h'], ['eth m15 chọn 0 hay 1', 'ETH/15m'], ['Bitcoin mười lăm phút', 'BTC/15m'], ['xem Ethereum năm phút', 'ETH/5m'],
    ['SOLUSDT 1h', 'SOL/1h'], ['bnb/usdt H4', 'BNB/4h'], ['solana', 'SOL/5m'], ['LINK', 'LINK/5m'], ['link 15m', 'LINK/15m'], ['chainlink nửa tiếng', 'LINK/30m'], ['BTC 15M', 'BTC/15m'], ['BTC 1M', 'BTC/1M'], ['BTC một giờ', 'BTC/1h'],
    ['5 phút', 'BTC/5m'], ['chọn 0/1', 'BTC/5m'], ['nến thật', 'BTC/5m'], ['giá hiện tại bao nhiêu', 'BTC/5m'], ['chạy 100 bài kiểm định', 'BTC/5m'],
  ]) assert.equal(line(read(question)), want, question);
});

test('đang xem nến thật: chỉ nhắc khung thì giữ đồng, chỉ nhắc đồng thì giữ khung, không nhắc gì thì giữ nguyên dãy', () => {
  const live = { asset: 'ETH', tf: '15m', live: true };
  assert.equal(line(read('5 phút', live)), 'ETH/5m'); assert.equal(line(read('còn SOL thì sao', live)), 'SOL/15m'); assert.equal(line(read('BNB 5 phút', live)), 'BNB/5m');
  for (const question of ['Mẫu hình nến', 'chọn 0/1', '10 nến cuối', 'Râu nến', 'giá hiện tại', 'nến số 5 mở ra sao', 'giải thích thêm']) assert.equal(read(question, live), null, question);
});

test('đang xem ảnh thì câu hỏi về ảnh không bị kéo sang nến thật; muốn về ảnh thì chỉ cần nhắc tới ảnh', () => {
  const photo = { photo: true };
  for (const question of ['Cấu trúc đỉnh đáy hiện tại thế nào?', '10 nến cuối', 'chart này 15 phút, râu nến ra sao', 'chọn 0/1', 'gửi link cho bạn', 'Tìm 20 đoạn giống', 'Ảnh này mờ không', 'có mẫu hình nào không']) assert.equal(read(question, photo), null, question);
  for (const [question, want] of [['BTC 5 phút', 'BTC/5m'], ['15 phút', 'BTC/15m'], ['khung 15m', 'BTC/15m'], ['xem nến thật', 'BTC/5m'], ['so với SOL', 'SOL/5m']]) assert.equal(line(read(question, photo)), want, question);
  assert.deepEqual(read('xem lại ảnh', { photo: true, live: true }), { photo: true });
  assert.equal(read('xem lại ảnh', { live: true }), null, 'chưa gửi ảnh thì không có ảnh để về');
});

test('đồng không có trong kho thì nói tên đồng đó chứ không lặng lẽ đưa nến của đồng khác', () => {
  for (const [question, name] of [['DOGE 5 phút', 'DOGE'], ['xrpusdt', 'XRP'], ['ADA/USDT 15m', 'ADA'], ['TON m5', 'TON']]) assert.deepEqual(read(question), { missing: name }, question);
  assert.equal(line(read('XOR 15 phút')), 'BTC/15m'); assert.equal(line(read('nhờ AI chấm 5 phút')), 'BTC/5m');
});

test('mua bán thì luôn từ chối; hỏi 0 hay 1, kiểm định, nến kế tiếp thì ra thẻ 0/1', () => {
  for (const q of ['BTC 5 phút có nên mua không', 'chọn 0/1 để long hay short', 'Tín hiệu vào lệnh', 'dự báo giá ngày mai']) assert.equal(detectScanIntent(q, true), 'advice', q);
  for (const q of ['chọn 0/1', 'dự đoán 0 hay 1', '1 hay 0', 'số bài đạt', 'bộ 100 bài', 'kiểm định ngẫu nhiên', 'đồng bộ 0/1', 'XOR', 'tỉ lệ đúng đã đo', 'nến tiếp theo tăng hay giảm', 'chấm theo nhóm']) assert.equal(detectScanIntent(q, true), 'bits', q);
});

test('thẻ 0/1 nói đủ: chọn số nào cho nến nào, hai nhánh đạt mấy bài, điểm nhóm, và tỉ lệ đúng đã đo kèm số lần, khoảng, so với đồng xu', () => {
  const { right, total } = BIT_RECORD['BTC/5m'], p = right / total, z = 1.959964, mid = (p + z * z / (2 * total)) / (1 + z * z / total), half = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / (1 + z * z / total);
  for (const question of ['', 'BTC 5 phút', 'chọn 0/1', 'dự đoán 0 hay 1']) {
    const r = reasonScan(snap(), question), { up, down, choice } = verdict;
    assert.match(r.answer, new RegExp(`^Chọn ${choice.bit} \\(nến ${choice.bit ? 'tăng' : 'giảm'}\\) cho nến BTC 5 phút mở lúc 14:35`), question);
    assert.ok(r.answer.includes(`${up.pass}/100`) && r.answer.includes(`${down.pass}/100`), r.answer);
    const said = r.bullets.find(b => b.includes('2025–2026'));
    assert.ok(said.includes(`${comma(100 * p)}%`) && said.includes(comma(100 * (mid - half))) && said.includes(comma(100 * (mid + half))) && said.includes(total.toLocaleString('vi-VN')), said);
    assert.equal(metric(r, 'Đúng đã đo'), `${comma(100 * p)}%`); assert.equal(metric(r, 'Đạt'), `${verdict.now.pass}/100`);
    assert.equal(metric(r, 'Thêm 1'), `${up.pass}/100`); assert.equal(metric(r, 'Thêm 0'), `${down.pass}/100`);
    assert.match(r.disclaimer, /không tín hiệu mua\/bán/); assert.deepEqual(r.suggestions.slice(0, 2), ['BTC 15 phút', 'ETH 5 phút']);
  }
  const verdicts = Object.entries(BIT_RECORD).map(([key]) => reasonScan(snap({ asset: key.split('/')[0], tf: key.split('/')[1] }), '').bullets.find(b => b.includes('2025–2026')));
  assert.ok(verdicts.every(b => /(?:ngang|kém|hơn) tung đồng xu/.test(b)), 'dãy nào cũng phải nói thẳng so với đồng xu');
});

test('điểm nhóm quyết định, kể cả khi bên được chọn đạt ít bài hơn; điểm gần bằng nhau thì ghi đủ số lẻ để thấy bên nào hơn', () => {
  const r = reasonScan(snap({ bits: { ...verdict, up: grade(93, 94.31, [1, 2]), down: grade(94, 94.28, [7]), choice: { bit: 1, by: 'score' } } }), '');
  assert.match(r.answer, /^Chọn 1/); assert.match(r.answer, /93\/100.*94\/100/s); assert.match(r.answer, /94,31.*94,28/s);
  const tie = reasonScan(snap({ bits: { ...verdict, up: grade(94, 94.3, [7]), down: grade(94, 94.3, [9]), choice: { bit: 0, by: 'lean' } } }), '');
  assert.match(tie.answer, /^Chọn 0 \(nến giảm\)/); assert.match(tie.answer, /bằng điểm/); assert.match(tie.answer, /nghiêng về 0/);
  const none = reasonScan(snap({ bits: { ...verdict, up: verdict.now, down: verdict.now, choice: null } }), '');
  assert.doesNotMatch(none.answer, /^Chọn/); assert.match(none.answer, /chưa chọn/);
});

test('nêu tên những bài chỉ một nhánh đạt, và bảng nhóm cộng lại đúng số bài đạt', () => {
  const r = reasonScan(snap({ bits: { ...verdict, up: grade(95, 95.2, [1, 2, 3, 4, 5]), down: grade(96, 94.2, [1, 7, 11, 12]), choice: { bit: 1, by: 'score' } } }), ''), text = r.bullets.join('\n');
  const name = id => BIT_GROUPS.flatMap(g => g.tests).find(t => t.id === id).name;
  assert.match(text, /chỉ đạt khi thêm 1/i); for (const id of [7, 11, 12]) assert.ok(text.includes(`#${id} ${name(id)}`), `thiếu bài ${id}`);
  assert.match(text, /chỉ đạt khi thêm 0/i); for (const id of [2, 3, 4]) assert.ok(text.includes(`#${id} ${name(id)}`), `thiếu bài ${id}`);
  assert.match(text, /1 bài nữa/, 'nhiều hơn 3 bài thì nói còn mấy bài'); assert.doesNotMatch(text, /#1 /, 'bài cả hai nhánh cùng rớt thì không kể');
  const { table } = reasonScan(snap(), ''), body = table.rows.filter(row => BIT_GROUPS.some(g => g.name === row[0]));
  assert.equal(body.length, 11); assert.deepEqual(table.head.slice(1), ['Lúc này', 'Thêm 1', 'Thêm 0']);
  ['now', 'up', 'down'].forEach((key, k) => {
    assert.equal(body.reduce((s, row) => s + Number(row[k + 1].split('/')[0]), 0), verdict[key].pass);
    assert.ok(table.rows.some(row => row[k + 1] === comma(verdict[key].score)), 'bảng có điểm nhóm');
  });
});

test('giá cũ, thiếu nến hay khung chưa đo mức đạt thì không chọn, nói rõ vì sao và không bịa số bài đạt', () => {
  for (const [live, why] of [[{ old: '14:20', bits: null }, /dừng từ 14:20/], [{ bits: null, have: 412 }, /412 nến có màu.*960/], [{ tf: '1h', name: 'BTC 1 giờ', bits: null }, /5 và 15 phút/]]) {
    const r = reasonScan(snap(live), 'chọn 0/1');
    assert.match(r.answer, why); assert.doesNotMatch(r.answer, /^Chọn/); assert.doesNotMatch(words(r), /\d+\/100/); assert.equal(metric(r, 'Đạt'), undefined); assert.equal(r.table ?? null, null);
  }
  assert.match(reasonScan(snap({ old: '14:20', bits: null }), '').bullets.join('\n'), /2025–2026/, 'giá cũ thì tỉ lệ đúng đã đo vẫn hiện');
  const hour = reasonScan(snap({ tf: '1h', name: 'BTC 1 giờ', bits: null }), 'BTC 1 giờ');
  assert.equal(hour.intent, 'overview'); assert.match(hour.answer, /100 nến BTC 1 giờ/); assert.match(hour.bullets.join('\n'), /5 và 15 phút/);
});

test('đếm những lần đã chọn từ lúc mở trang; chưa có lần nào thì không viết 0/0', () => {
  assert.match(reasonScan(snap({ tally: { right: 3, total: 5 } }), '').bullets.join('\n'), /Từ lúc bạn mở BTC 5 phút: đúng 3\/5 lần chọn/);
  assert.doesNotMatch(words(reasonScan(snap(), '')), /Từ lúc bạn mở|0\/0/);
});

test('hỏi cấu trúc, râu, mẫu hình trên nến thật: không nhắc tới ảnh, không gọi nút của ảnh, và vẫn hiện số bài đạt cùng tỉ lệ đúng đã đo', () => {
  for (const [question, intent] of [['Cấu trúc đỉnh đáy', 'structure'], ['Râu nến', 'wick'], ['Mẫu hình nến', 'patterns'], ['Biến động', 'volatility'], ['Xu hướng', 'trend'], ['10 nến cuối', 'recent'], ['nến #7', 'candle'], ['độ tin cậy', 'trust'], ['tìm 20 đoạn giống', 'search'], ['thống kê 20 đoạn', 'matches'], ['có nên mua không', 'advice'], ['bạn là ai', 'greeting'], ['cách hoạt động', 'method']]) {
    const r = reasonScan(snap(), question);
    assert.equal(r.intent, intent, question); assert.doesNotMatch(words(r), /ảnh|nến cam/i, `${question}: ${words(r)}`);
    assert.equal(r.action ?? null, null, question); assert.equal(metric(r, 'Đạt'), `${verdict.now.pass}/100`, question); assert.match(metric(r, 'Đúng đã đo'), /^\d\d,\d%$/, question);
  }
  assert.match(reasonScan(snap(), 'tìm 20 đoạn giống').answer, /mục Trực tiếp rồi chọn BTC 5 phút/);
  assert.match(reasonScan(snap(), 'có nên mua không').answer, /không dự báo giá.*không tín hiệu mua\/bán/i);
  assert.match(reasonScan(snap(), 'có nên mua không').bullets.join(' '), /tung đồng xu/, 'hỏi mua bán thì nói luôn tỉ lệ đúng thật');
});

test('hỏi tiếp trên nến thật thì đi qua từng khía cạnh, không dẫn sang mục chỉ dành cho ảnh', () => {
  const advisor = createScanAdvisor(), history = [], seen = [];
  for (let k = 0; k < 5; k++) { const r = advisor.reason(snap(), 'giải thích thêm', history); seen.push(r.intent); history.push({ role: 'ai', text: r.answer, intent: r.intent }); }
  assert.deepEqual(seen, ['overview', 'structure', 'patterns', 'wick', 'volatility']);
});

test('chỉ có ảnh mà hỏi 0/1 thì nói cần bao nhiêu nến; chưa có gì thì chỉ cách gõ', () => {
  const photo = reasonScan({ candles: candles.slice(0, 60), span: [0, 59] }, 'chọn 0/1');
  assert.equal(photo.intent, 'bits'); assert.match(photo.answer, /960 nến/); assert.match(photo.answer, /ảnh.*60 nến/i); assert.ok(photo.suggestions.includes('BTC 5 phút')); assert.equal(photo.action ?? null, null);
  const empty = reasonScan(null, 'chọn 0/1'); assert.match(empty.answer, /BTC 5 phút/); assert.match(reasonScan(null, 'AI phân tích được gì?').bullets.join(' '), /BTC 5 phút/);
});

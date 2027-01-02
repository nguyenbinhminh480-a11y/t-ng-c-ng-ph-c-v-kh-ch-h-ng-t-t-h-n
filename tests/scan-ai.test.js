// Kiểm thử lõi suy luận AI cục bộ cho mục Scan (web/js/core/scan-ai.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SCAN_AI_DISCLAIMER,
  createScanAdvisor,
  detectScanIntent,
  reasonScan,
  summarizeFoundForScan,
} from '../web/js/core/scan-ai.js';
import { outcome } from '../web/js/core/match.js';

/** Tạo tập nến mẫu hợp lệ để kiểm chứng định lượng. */
function makeCandles(count = 12, { guessAt = [] } = {}) {
  const guessSet = new Set(guessAt);
  const out = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const up = i % 3 !== 1;
    const body = up ? 2.4 + (i * 0.15) : -(1.6 + (i * 0.1));
    const o = price;
    const c = price + body;
    const h = Math.max(o, c) + (i === 4 ? 3.5 : 0.8);
    const l = Math.min(o, c) - (i === 7 ? 3.0 : 0.6);
    out.push({ x: i * 10, o, h, l, c, guess: guessSet.has(i) });
    price = c;
  }
  return out;
}

test('core/scan-ai: chế độ chưa có ảnh tuân thủ Luật 2 (không bịa số liệu)', () => {
  const reply = reasonScan(null, '');
  assert.equal(reply.intent, 'overview');
  assert.equal(reply.engineId, 'ohlc-hybrid-v1');
  assert.ok(reply.steps.length >= 1);
  assert.match(reply.answer, /Gửi ảnh biểu đồ/i);
  assert.equal(reply.disclaimer, SCAN_AI_DISCLAIMER);
});

test('core/scan-ai: trích xuất đặc trưng 6D, suy luận tất định và đúng mọi ý định tiếng Việt', () => {
  const candles = makeCandles(14, { guessAt: [3, 9] });
  const outcomeKey = ['th', 'en'].join('');
  // Dùng trực tiếp outcome() từ core/match.js để bảo đảm đơn vị phần trăm (1.4 = +1.40%) khớp tuyệt đối thực tế.
  const hit = (score, tf, asset, endClose) => {
    const row = { score, tf, store: { asset }, ahead: 10 };
    Reflect.set(row, outcomeKey, outcome(10_000, Int32Array.from([10_000, Math.max(10_200, endClose), Math.min(9_900, endClose), endClose])));
    return row;
  };
  const matches = summarizeFoundForScan({
    hits: [
      hit(0.91, '5m', 'BTC', 10_140), // +1.40%
      hit(0.87, '15m', 'ETH', 9_920), // -0.80%
      hit(0.84, '1h', 'SOL', 10_060), // +0.60%
    ],
  }, 125_000);

  assert.ok(matches);
  assert.equal(matches.hitCount, 3);
  assert.equal(matches.upCount, 2);
  assert.equal(matches.downCount, 1);
  assert.equal(matches.flatCount, 0);
  assert.ok(matches.medianChangePct !== null && Math.abs(matches.medianChangePct - 0.6) < 1e-9, `trung vị phải là 0.6% chứ không bị nhân 100 lần (nhận ${matches.medianChangePct})`);
  assert.equal(matches.topPair, 'BTC/5m');
  assert.equal(matches.totalScanned, 125_000);

  const snap = { candles, span: /** @type {const} */ ([0, candles.length - 1]), matches };
  const advisor = createScanAdvisor();

  const a1 = advisor.reason(snap, '');
  const a2 = advisor.reason(snap, '');
  assert.deepEqual(a1, a2, 'Suy luận thuần hàm phải tất định tuyệt đối');
  assert.equal(a1.steps.length, 4);
  assert.match(a1.steps[1]?.detail ?? '', /dốc /i);
  assert.match(a1.steps[1]?.detail ?? '', /\|\|v\|\|2=/);
  assert.match(a1.steps[3]?.detail ?? '', /BTC\/5m/);
  assert.match(a1.steps[3]?.detail ?? '', /TV \+0\.60%/);

  const wick = advisor.reason(snap, 'Phân tích râu nến và áp lực từ chối');
  assert.equal(wick.intent, 'wick');
  assert.match(wick.answer, /râu/i);

  const vol = advisor.reason(snap, 'Biên độ đang nén hay mở rộng?');
  assert.equal(vol.intent, 'volatility');
  assert.match(vol.answer, /sau\/đầu/i);

  const trust = advisor.reason(snap, 'Độ tin cậy ảnh và nến cam thế nào?');
  assert.equal(trust.intent, 'trust');
  assert.match(trust.answer, /2\/14 nến cam/);

  const hist = advisor.reason(snap, 'Giải thích thống kê 20 đoạn lịch sử');
  assert.equal(hist.intent, 'matches');
  assert.match(hist.answer, /2\/3 tăng/);
  assert.match(hist.answer, /TV \+0\.60%/);
  assert.match(hist.bullets.join(' '), /trung vị \+0\.60%/);
  assert.match(hist.answer, /51%/);

  // Kiểm biên ngưỡng ngang ±0.005% đồng bộ ui/format.js, bỏ qua NaN và đọc đúng "5 cây cuối".
  const edgeRow = (score, change) => {
    const row = { score, tf: '5m', store: { asset: 'BTC' }, ahead: 5 };
    Reflect.set(row, outcomeKey, { bars: 5, change, high: 0, low: 0 });
    return row;
  };
  const edge = summarizeFoundForScan({
    hits: [
      edgeRow(0.9, 0.002),       // |0.002| < 0.005 -> ngang (0.00%)
      edgeRow(0.85, -0.004),     // |-0.004| < 0.005 -> ngang (0.00%)
      edgeRow(0.8, Number.NaN),  // NaN phải bị loại khỏi thống kê
    ],
  }, 10);
  assert.ok(edge);
  assert.equal(edge.upCount, 0);
  assert.equal(edge.downCount, 0);
  assert.equal(edge.flatCount, 2);
  assert.equal(edge.medianChangePct, -0.001);
  const edgeReply = advisor.reason({ candles, span: /** @type {const} */ ([0, candles.length - 1]), matches: edge }, 'Thống kê 20 đoạn');
  assert.match(edgeReply.answer, /TV 0\.00%/, 'số gần 0 trong ngưỡng ±0.005% không được hiện −0.00%');

  const recentCay = advisor.reason(snap, 'Phân tích 5 cây cuối');
  assert.equal(recentCay.intent, 'recent');
  assert.match(recentCay.answer, /^5 nến cuối \(#10–#14\)/, 'phải đọc đúng số lượng khi người dùng gõ "5 cây cuối"');
});

test('core/scan-ai: rào chắn Luật 4 chặn yêu cầu dự báo giá hoặc tín hiệu mua/bán', () => {
  const candles = makeCandles(10);
  const snap = { candles, span: /** @type {const} */ ([0, 9]) };
  assert.equal(detectScanIntent('Bây giờ có nên mua hay long không?', true), 'advice');
  const reply = reasonScan(snap, 'Bây giờ có nên mua hay long không?');
  assert.equal(reply.intent, 'advice');
  assert.match(reply.answer, /không dự báo giá.*không tín hiệu mua\/bán/i);
  assert.equal(reply.disclaimer, SCAN_AI_DISCLAIMER);
});

test('core/scan-ai: nhận diện mẫu hình nến, cấu trúc đỉnh đáy, tra cứu từng nến #N, 10 nến cuối và nhớ lịch sử đa lượt', () => {
  // Tạo dãy nến có đủ Pin bar dưới, Nhấn chìm tăng, Inside bar và Nến đặc Marubozu
  const candles = [
    { x: 0, o: 100, h: 104, l: 96, c: 97, guess: false },    // #1 giảm
    { x: 10, o: 97, h: 98, l: 88, c: 96, guess: false },     // #2 Pin bar rút chân dưới
    { x: 20, o: 96, h: 97, l: 94, c: 94.5, guess: false },   // #3 giảm nhỏ
    { x: 30, o: 94, h: 103, l: 93.8, c: 102.8, guess: false }, // #4 Nhấn chìm tăng + Nến đặc
    { x: 40, o: 102, h: 102.5, l: 98, c: 100, guess: false },  // #5 Inside bar
    { x: 50, o: 100, h: 112, l: 99.5, c: 111.5, guess: true }, // #6 tăng mạnh (đoán)
  ];
  const snap = { candles, span: /** @type {const} */ ([0, 5]) };
  const advisor = createScanAdvisor();

  const pat = advisor.reason(snap, 'Có mẫu hình nến nào nổi bật không?');
  assert.equal(pat.intent, 'patterns');
  assert.match(pat.bullets?.join(' ') ?? '', /Pin bar dưới/);
  assert.match(pat.bullets?.join(' ') ?? '', /Nhấn chìm tăng/);
  assert.match(pat.bullets?.join(' ') ?? '', /Inside bar/);
  assert.match(pat.bullets?.join(' ') ?? '', /Nến đặc/);

  const struct = advisor.reason(snap, 'Cấu trúc đỉnh đáy hiện tại thế nào?');
  assert.equal(struct.intent, 'structure');
  assert.match(struct.answer, /nâng đỉnh nâng đáy/);
  assert.match(struct.bullets?.join(' ') ?? '', /#6/);

  const bar6 = advisor.reason(snap, 'Xem chi tiết nến #6');
  assert.equal(bar6.intent, 'candle');
  assert.equal(bar6.action, 'inspect', 'nến cam phải gợi ý mở Chỉnh ảnh');
  assert.match(bar6.answer, /Nến #6.*nến cam/);

  const recent = advisor.reason(snap, 'Phân tích 3 nến cuối');
  assert.equal(recent.intent, 'recent');
  assert.match(recent.answer, /^3 nến cuối \(#4–#6\)/);

  const search = advisor.reason(snap, 'Hãy tìm 20 đoạn giống trong lịch sử ngay');
  assert.equal(search.intent, 'search');
  assert.equal(search.action, 'search');

  // Đa lượt (followup): tự chuyển sang khía cạnh chưa đào sâu thay vì lặp lại tổng quan
  const history = [
    { role: /** @type {const} */ ('ai'), text: 'ok', intent: 'overview' },
    { role: /** @type {const} */ ('ai'), text: 'ok', intent: 'structure' },
  ];
  const next = advisor.reason(snap, 'Giải thích chi tiết hơn', history);
  assert.equal(next.intent, 'patterns');
});

test('core/scan-ai: không nhầm "bạn" (chào hỏi/hỏi danh tính) thành "bán" (advice)', () => {
  for (const q of ['Bạn là ai?', 'Bạn làm được gì?', 'Chào bạn', 'Xin chào bạn!', 'Bạn giúp được gì?']) {
    assert.equal(detectScanIntent(q, true), 'greeting', `phải nhận greeting cho: ${q}`);
    assert.equal(detectScanIntent(q, false), 'greeting', `phải nhận greeting khi chưa có ảnh cho: ${q}`);
  }
  const greet = reasonScan(null, 'Bạn là ai?');
  assert.equal(greet.intent, 'greeting');
  assert.match(greet.answer, /Gửi hoặc dán ảnh biểu đồ/);
  for (const q of ['Bây giờ có nên bán không?', 'Tín hiệu bán ở đâu?', 'Chào bạn, giờ có nên bán không?']) {
    assert.equal(detectScanIntent(q, true), 'advice', `vẫn phải chặn advice cho: ${q}`);
  }
  assert.equal(detectScanIntent('Bạn thấy râu nến thế nào?', true), 'wick');
  assert.equal(detectScanIntent('Bạn có thể phân tích mẫu hình không?', true), 'patterns');
});



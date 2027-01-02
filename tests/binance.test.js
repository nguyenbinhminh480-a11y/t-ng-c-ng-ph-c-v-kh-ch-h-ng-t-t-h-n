// Cửa ngõ dữ liệu Binance: kiểm chặt giá OHLC, khối lượng, mốc thời gian, phản hồi lỗi và đồng hồ sàn khi máy nhảy giờ.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import './fake-browser.js';

const BASE_TIME = 1_798_067_600_000;
const STEP = 300_000; // 5m

let handler = null;
globalThis.fetch = async url => handler(new URL(String(url)));

const { klines, now, skew, sync, parseKlines, parseServerTime } = await import('../web/js/io/binance.js');
// Hỏi sàn rồi kiểm ngay câu trả lời, như Store.read() làm.
const ask = async (asset, digits, tf, query) => { const { raw, asked } = await klines(asset, tf, query); return parseKlines(raw, digits, asked); };

const row = (t, [o, h, l, c] = ['100.00', '105.00', '98.00', '102.00'], vol = '12.5', close = t + STEP - 1) => [t, o, h, l, c, vol, close];

test('parseKlines nhận đúng nến hợp lệ, kể cả nến phẳng khối lượng 0 và danh sách rỗng', () => {
  const clock = BASE_TIME + STEP + 5000;
  assert.deepEqual(parseKlines([], 2, clock), []);
  const out = parseKlines([
    row(BASE_TIME, ['100.00', '100.00', '100.00', '100.00'], '0.00000000'),
    row(BASE_TIME + STEP, ['100.00', '105.25', '99.50', '104.75'], '42.1'),
  ], 2, clock);
  assert.deepEqual(out, [
    { t: BASE_TIME, closed: true, idle: 1, px: [10000, 10000, 10000, 10000], vol: 0 },
    { t: BASE_TIME + STEP, closed: false, idle: 0, px: [10000, 10525, 9950, 10475], vol: 42.1 },
  ]);
});

test('parseKlines chặn mọi bất thường OHLC, NaN/Inf, giá <= 0, tràn số, khối lượng sai và mốc thời gian sai/trùng/ngược', () => {
  const clock = BASE_TIME + 10 * STEP;
  const badPayloads = [
    ['không phải mảng', { code: -1121, msg: 'Invalid symbol' }],
    ['hàng cụt cột', [[BASE_TIME, '100', '105', '98', '102', '1']]],
    ['giá NaN', [row(BASE_TIME, ['NaN', '105', '98', '102'])]],
    ['giá Infinity', [row(BASE_TIME, ['100', 'Infinity', '98', '102'])]],
    ['giá rỗng', [row(BASE_TIME, ['', '105', '98', '102'])]],
    ['giá null', [row(BASE_TIME, [null, '105', '98', '102'])]],
    ['giá 0', [row(BASE_TIME, ['0', '105', '0', '102'])]],
    ['giá âm', [row(BASE_TIME, ['-10', '105', '-12', '102'])]],
    ['giá dưới nửa bước làm tròn về 0', [row(BASE_TIME, ['0.001', '0.002', '0.001', '0.002'])]],
    ['giá tràn số nguyên an toàn', [row(BASE_TIME, ['1e16', '1e16', '1e16', '1e16'])]],
    ['đỉnh thấp hơn đáy [100, 90, 110, 100]', [row(BASE_TIME, ['100', '90', '110', '100'])]],
    ['đỉnh thấp hơn mở/đóng', [row(BASE_TIME, ['100', '101', '98', '102'])]],
    ['đáy cao hơn mở/đóng', [row(BASE_TIME, ['100', '105', '101', '102'])]],
    ['khối lượng âm', [row(BASE_TIME, undefined, '-0.5')]],
    ['khối lượng NaN', [row(BASE_TIME, undefined, 'abc')]],
    ['khối lượng rỗng', [row(BASE_TIME, undefined, '')]],
    ['giờ mở không phải số nguyên', [row('1798067600000')]],
    ['giờ mở âm', [row(-1)]],
    ['giờ đóng nhỏ hơn giờ mở', [row(BASE_TIME, undefined, '1', BASE_TIME - 1)]],
    ['trùng giờ mở', [row(BASE_TIME), row(BASE_TIME)]],
    ['ngược thứ tự thời gian', [row(BASE_TIME + STEP), row(BASE_TIME)]],
  ];
  for (const [label, payload] of badPayloads) {
    assert.throws(() => parseKlines(payload, 2, clock), /không hợp lệ/, label);
  }
  // Giờ mở không nằm đúng vạch của khung thì cũng không nhận: ghi vào là lệch cả dãy phía sau.
  assert.throws(() => parseKlines([row(BASE_TIME + 1000)], 2, clock, t => t % STEP === BASE_TIME % STEP), /Mốc thời gian nến từ Binance không hợp lệ/);
  assert.throws(() => parseKlines([], -1, clock), RangeError);
  assert.throws(() => parseKlines([], 2, Number.NaN), RangeError);
  // Chặn chuỗi hex/octal/binary/khoa học cho cả giá lẫn khối lượng, và nến khối lượng 0 nhưng OHLC không phẳng.
  for (const [label, payload] of [
    ['giá hex', [row(BASE_TIME, ['0x10', '0x10', '0x10', '0x10'])]],
    ['giá nhị phân', [row(BASE_TIME, ['0b10', '0b10', '0b10', '0b10'])]],
    ['giá bát phân', [row(BASE_TIME, ['0o10', '0o10', '0o10', '0o10'])]],
    ['giá mũ', [row(BASE_TIME, ['1e2', '1e2', '1e2', '1e2'])]],
    ['giá dấu cộng', [row(BASE_TIME, ['+10', '10', '10', '10'])]],
    ['giá có xuống dòng cuối', [row(BASE_TIME, ['1.00\n', '1.00', '1.00', '1.00'])]],
    ['giá có khoảng trắng đầu', [row(BASE_TIME, [' 1.00', '1.00', '1.00', '1.00'])]],
    ['khối lượng hex', [row(BASE_TIME, undefined, '0x10')]],
    ['khối lượng có xuống dòng cuối', [row(BASE_TIME, undefined, '1.0\n')]],
    ['khối lượng 0 nhưng không phẳng', [row(BASE_TIME, ['10.00', '11.00', '9.00', '10.50'], '0')]],
  ]) {
    assert.throws(() => parseKlines(payload, 2, clock), /không hợp lệ/, label);
  }
  // Làm tròn chuỗi thập phân chính xác: 1.005 * 100 phải ra 101 thay vì 100 do lỗi float IEEE 754.
  assert.deepEqual(parseKlines([row(BASE_TIME, ['1.005', '1.005', '1.005', '1.005'], '1')], 2, clock)[0].px, [101, 101, 101, 101]);
  assert.deepEqual(parseKlines([row(BASE_TIME, ['1.004', '1.004', '1.004', '1.004'], '1')], 2, clock)[0].px, [100, 100, 100, 100]);
});

test('parseServerTime và sync() chặn giờ máy chủ hỏng và không đầu độc now()', async () => {
  for (const bad of [null, {}, { serverTime: '123' }, { serverTime: Number.NaN }, { serverTime: 0 }, { serverTime: -5 }, { serverTime: 1.5 }]) {
    assert.throws(() => parseServerTime(bad), /không hợp lệ/);
  }
  // Cho sync() thành công trước để thiết lập độ lệch sạch, sau đó ép so lại giờ với phản hồi hỏng.
  mock.timers.enable({ apis: ['Date'], now: BASE_TIME });
  try {
    let serverNow = BASE_TIME - 5000;
    handler = u => u.pathname.endsWith('/time')
      ? Response.json({ serverTime: serverNow })
      : Response.json([row(BASE_TIME - STEP)]);
    await sync();
    assert.ok(Math.abs(now() - serverNow) <= Math.max(100, (skew()?.err ?? 0) + 50));

    // Đẩy quá 1 giờ để sync() gọi lại /time, nhưng sàn trả serverTime hỏng: phải báo lỗi và giữ nguyên now() hữu hạn.
    mock.timers.tick(2 * 3_600_000);
    handler = () => Response.json({ serverTime: 'broken' });
    await assert.rejects(sync(), /Giờ máy chủ Binance không hợp lệ/);
    assert.ok(Number.isFinite(now()), 'now() không bao giờ được thành NaN sau lỗi /time');

    // Khôi phục /time bình thường và kiểm tra phản hồi HTML (không phải JSON) ở /klines.
    serverNow = Date.now();
    handler = u => u.pathname.endsWith('/time')
      ? Response.json({ serverTime: serverNow })
      : new Response('<html>502</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    await assert.rejects(ask('BTC', 2, '5m', 'limit=2'), /không đọc được/);
  } finally {
    mock.timers.reset();
  }
});

test('đồng hồ máy nhảy đột ngột ±10 phút (< 1 giờ): tự so lại giờ sàn, không biến nến đang chạy thành đã đóng', async () => {
  mock.timers.enable({ apis: ['Date'], now: BASE_TIME + 5 * 3_600_000 });
  try {
    let realTime = BASE_TIME + 120_000; // đang giữa nến 5 phút [BASE_TIME, BASE_TIME + STEP - 1]
    let timeCalls = 0;
    handler = u => {
      if (u.pathname.endsWith('/time')) {
        timeCalls++;
        return Response.json({ serverTime: realTime });
      }
      return Response.json([
        row(BASE_TIME - STEP),
        row(BASE_TIME, ['100.00', '105.00', '98.00', '102.00'], '8.0', BASE_TIME + STEP - 1),
      ]);
    };

    const first = await ask('BTC', 2, '5m', 'limit=2');
    assert.equal(first[0].closed, true);
    assert.equal(first[1].closed, false, 'nến hiện tại đang chạy');
    const callsAfterFirst = timeCalls;

    // Giả lập hệ điều hành nhảy đồng hồ nhanh thêm 10 phút (< 1 giờ TTL) trong khi giờ thực của sàn chỉ nhích 1 giây.
    mock.timers.tick(10 * 60_000);
    realTime += 1000;
    const afterForward = await ask('BTC', 2, '5m', 'limit=2');
    assert.ok(timeCalls > callsAfterFirst, 'phải gọi lại /time ngay khi đồng hồ máy nhảy nhanh 10 phút');
    assert.equal(afterForward[1].closed, false, 'nến đang chạy tuyệt đối không được bị đánh dấu đã đóng');

    // Giả lập đồng hồ máy lùi lại 10 phút: cũng phải so lại ngay để không nhận nhầm nến đã đóng thành đang chạy.
    const callsAfterForward = timeCalls;
    mock.timers.setTime(Date.now() - 10 * 60_000);
    realTime = BASE_TIME + STEP + 5000; // nến BASE_TIME lúc này thực sự đã đóng
    const afterBackward = await ask('BTC', 2, '5m', 'limit=2');
    assert.ok(timeCalls > callsAfterForward, 'phải gọi lại /time ngay khi đồng hồ máy lùi 10 phút');
    assert.equal(afterBackward[1].closed, true, 'nến đã đóng phải được nhận đúng sau khi đồng hồ máy lùi');
  } finally {
    mock.timers.reset();
  }
});

test('Feed.poll() từ chối nến hỏng từ sàn và giữ nguyên dãy nến sạch trước đó', async () => {
  const { Feed } = await import('../web/js/service/live.js');
  mock.timers.enable({ apis: ['Date'], now: BASE_TIME + 120_000 });
  try {
    const stubStore = {
      asset: 'BTC',
      digits: 2,
      tf: { '5m': { step: STEP } },
      slot: (_, ms) => Math.floor((ms - BASE_TIME) / STEP),
      timeOf: (_, i) => BASE_TIME + i * STEP,
      read: (_, { raw, asked }) => parseKlines(raw, 2, asked),
    };
    const feed = new Feed(stubStore, '5m');
    mock.timers.tick(2 * 3_600_000);
    let payload = [
      row(BASE_TIME - 2 * STEP, ['100.00', '104.00', '99.00', '103.00']),
      row(BASE_TIME - STEP, ['103.00', '106.00', '102.00', '105.00']),
      row(BASE_TIME, ['105.00', '107.00', '104.00', '106.50'], '5.0', BASE_TIME + STEP - 1),
    ];
    handler = u => u.pathname.endsWith('/time')
      ? Response.json({ serverTime: BASE_TIME + 120_000 })
      : Response.json(payload);

    await feed.poll();
    assert.equal(feed.rows.length, 2);
    assert.deepEqual(feed.rows.at(-1).px, [10300, 10600, 10200, 10500]);
    assert.deepEqual(feed.form.px, [10500, 10700, 10400, 10650]);

    // Lượt sau sàn trả về nến NaN hoặc đỉnh thấp hơn đáy: poll() phải báo lỗi và không làm hỏng dữ liệu đang hiển thị.
    for (const bad of [
      [row(BASE_TIME - STEP, ['NaN', '106.00', '102.00', '105.00'])],
      [row(BASE_TIME - STEP, ['100.00', '90.00', '110.00', '100.00'])],
    ]) {
      payload = bad;
      await assert.rejects(feed.poll(), /Giá nến từ Binance không hợp lệ/);
      assert.equal(feed.rows.length, 2);
      assert.deepEqual(feed.rows.at(-1).px, [10300, 10600, 10200, 10500]);
      assert.deepEqual(feed.form.px, [10500, 10700, 10400, 10650]);
    }
  } finally {
    mock.timers.reset();
  }
});

test('Retry-After trên phản hồi 429/418 được tôn trọng có trần 300 giây và rest() bỏ qua NaN/Infinity', async () => {
  const { rest, resting } = await import('../web/js/io/binance.js');
  rest(Number.NaN);
  rest(Infinity);
  rest(-5000);
  assert.equal(resting(), 0, 'giá trị không hữu hạn hoặc âm không được bật cooling');

  let clockNow = 100_000;
  const origPerfNow = performance.now.bind(performance);
  Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => clockNow });
  mock.timers.enable({ apis: ['Date'], now: BASE_TIME + 12 * 3_600_000 });
  try {
    // 1. Retry-After: 120 -> cooling 120 giây (nhiều hơn mặc định 60 giây).
    handler = () => new Response('rate limited', { status: 429, headers: { 'retry-after': '120' } });
    await assert.rejects(klines('BTC', '5m', 'limit=1'), { status: 429 });
    assert.ok(resting() >= 119_000 && resting() <= 120_000, `phải nghỉ ~120s theo Retry-After, thực tế ${resting()}`);

    // 2. Sau 121 giây hết phạt; Retry-After cực lớn (99999s) bị kẹp trần 300 giây.
    clockNow += 121_000;
    assert.equal(resting(), 0);
    handler = () => new Response('banned', { status: 418, headers: { 'retry-after': '99999' } });
    await assert.rejects(klines('BTC', '5m', 'limit=1'), { status: 418 });
    assert.equal(resting(), 300_000, 'Retry-After quá lớn phải bị kẹp trần 300s');
    clockNow += 301_000;
    assert.equal(resting(), 0);
  } finally {
    Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: origPerfNow });
    mock.timers.reset();
  }
});

test('Clock.sync() giữ lại mẫu giờ hợp lệ khi lượt đo bổ sung lỗi mạng, fail-fast khi lượt đầu lỗi và không nhận giá trị NaN hoặc err âm', async () => {
  const { Clock } = await import('../web/js/io/clock.js');
  let perfMs = 10_000;
  const origPerfNow = performance.now.bind(performance);
  Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => perfMs });
  mock.timers.enable({ apis: ['Date'], now: BASE_TIME });
  try {
    // 1. Mạng chậm: lượt 1 đo 1500ms, lượt 2 đo tốt hơn 1200ms, lượt 3 lỗi mạng -> phải giữ mẫu tốt nhất (1200ms, err=600ms) thay vì huỷ kết quả và ném lỗi.
    let calls = 0;
    const c1 = new Clock(async () => {
      calls++;
      if (calls === 1) { perfMs += 1500; return BASE_TIME + 5000; }
      if (calls === 2) { perfMs += 1200; return BASE_TIME + 6500; }
      throw new Error('Binance trả lời 503');
    });
    await c1.sync();
    assert.equal(calls, 3);
    assert.equal(c1.err, 600, 'phải chốt sai số từ lượt đo hợp lệ nhanh nhất (1200ms / 2)');
    assert.ok(c1.off !== null && Number.isFinite(c1.now()), 'đồng hồ phải được hiệu chuẩn hợp lệ');
    // Kiểm chứng mốc now() khớp đúng công thức there - mid + perfMs của lượt 2 (mid = 11500 + 600 = 12100, perfMs = 12700 -> now = BASE_TIME + 6500 + 600)
    assert.equal(c1.now(), BASE_TIME + 7100);

    // 2. Lượt 1 đo chậm 1400ms, lượt 2 lỗi ngay -> dừng đo bổ sung ngay (chỉ 2 lượt gọi, không gọi lượt 3) và giữ mẫu lượt 1 (err=700ms).
    let calls2 = 0;
    const c2 = new Clock(async () => {
      calls2++;
      if (calls2 === 1) { perfMs += 1400; return BASE_TIME + 10_000; }
      throw new Error('hết giờ');
    });
    await c2.sync();
    assert.equal(calls2, 2, 'lỗi ở lượt đo bổ sung phải dừng ngay không thử thừa lượt 3');
    assert.equal(c2.err, 700);
    assert.ok(c2.off !== null);

    // 3. Lượt đầu thất bại (chưa có mẫu best nào) -> phải fail-fast sau đúng 1 lần gọi và giữ nguyên trạng thái chưa hiệu chuẩn.
    let calls3 = 0;
    const c3 = new Clock(async () => {
      calls3++;
      throw new Error('mất mạng');
    });
    await assert.rejects(c3.sync(), /mất mạng/);
    assert.equal(calls3, 1, 'khi chưa có mẫu nào thì lỗi lượt đầu phải dừng ngay');
    assert.equal(c3.off, null);

    // 4. ask() trả về NaN/Infinity không được đầu độc now(); và nếu performance.now() bất thường đi lùi thì err vẫn >= 0.
    const cBad = new Clock(async () => Number.NaN);
    await assert.rejects(cBad.sync(), /Mốc thời gian không hợp lệ/);
    assert.equal(cBad.off, null);
    assert.ok(Number.isFinite(cBad.now()));

    const cBack = new Clock(async () => {
      perfMs -= 50;
      return BASE_TIME + 20_000;
    });
    await cBack.sync();
    assert.ok(cBack.err >= 0, 'err không bao giờ được âm để tránh kéo mốc asked về tương lai');
  } finally {
    Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: origPerfNow });
    mock.timers.reset();
  }
});



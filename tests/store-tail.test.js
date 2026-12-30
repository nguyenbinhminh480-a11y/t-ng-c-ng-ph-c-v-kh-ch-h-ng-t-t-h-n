// Kiểm thử QuotaExceededError, manifest hỏng, AbortSignal, Store.refresh, Shelf cơ bản và đuôi IndexedDB.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance, candles, edition, START, HOUR, shelf, boxes, disk, env, Store, search, run, pull, exchangeNow, stopwatch, notes, pool, serve, flat, visit, tick } from './helpers/store-harness.js';

test('nơi lưu báo đầy (QuotaExceededError): không đánh dấu "đã có sẵn" cho tệp chưa lưu được, phản ánh đúng từng khối', async () => {
  const rows = candles(900, 6e6); // 2 khối (500 + 400)
  const s1 = await visit(rows, 900);
  const fullBytes = s1.bytes('1h');
  assert.equal(s1.left(['1h']), fullBytes);

  try {
    // 1. Nơi lưu đầy hoàn toàn khi search(): vẫn tìm đúng kết quả nhưng left() phải giữ nguyên 100% vì lưu được 0/2 khối.
    disk.full = () => true;
    const { hits } = await search([{ store: s1, tf: '1h' }], pool, flat(rows, 100, 130), () => {});
    assert.equal(hits[0].i, 100);
    assert.deepEqual([...shelf.keys()].filter(u => u.includes('.bin')), []);
    assert.equal(s1.left(['1h']), fullBytes, 'lưu 0/2 khối thì không được báo còn 0 byte');

    // 2. Nơi lưu đầy một nửa (chỉ lưu được khối 0, khối 1 báo đầy) qua Store.range(): left() phải đúng bằng dung lượng khối 1.
    const s2 = await visit(rows, 900);
    const [u0, u1] = [s2.url('1h', 0), s2.url('1h', 1)];
    disk.full = u => u === u1;
    assert.deepEqual([...(await s2.range('1h', 480, 40)).px], flat(rows, 480, 520));
    assert.equal(shelf.has(u0), true);
    assert.equal(shelf.has(u1), false);
    assert.equal(s2.left(['1h']), s2.tf['1h'].blocks[1].bytes, 'chỉ khối 0 lưu được nên left() phải đúng bằng khối 1');

    // 3. Bản lưu cũ bị hỏng bị xóa khỏi Cache Storage, sau đó ghi lại gặp đầy chỗ: phải coi là chưa có.
    const s3 = await visit(rows, 900);
    const b0 = s3.url('1h', 0);
    shelf.set(b0, Buffer.from('bản lưu hỏng'));
    s3.shelf.note(b0, true);
    assert.equal(s3.left(['1h']), s3.tf['1h'].blocks[1].bytes);
    disk.full = () => true;
    assert.deepEqual([...(await s3.range('1h', 10, 20)).px], flat(rows, 10, 30));
    assert.equal(shelf.has(b0), false);
    assert.equal(s3.left(['1h']), s3.bytes('1h'), 'bản hỏng đã bị xóa và không ghi lại được thì phải coi là chưa có');
  } finally {
    disk.full = () => false;
  }
});

test('pull() xử lý sạch Response không có luồng res.body (body=null, HTTP 204) thay vì lỗi TypeError', async () => {
  const payload = Uint8Array.from([1, 2, 3, 4, 5, 6]);
  const rows = candles(600, 6e6), s = await visit(rows, 600);

  let tries = 0;
  env.how = () => {
    tries++;
    // Phản hồi hợp lệ nhưng body là null (chẳng hạn Response giả lập / proxy không trả ReadableStream).
    return { ok: true, status: 200, body: null, arrayBuffer: async () => payload.buffer.slice(0) };
  };
  const got = await pull(s.url('1h', 0));
  assert.deepEqual([...got], [...payload], 'phải đọc đủ byte qua arrayBuffer() khi res.body=null');
  assert.equal(tries, 1, 'không được thất bại giả và thử lại khi res.body=null');

  // HTTP 204 No Content có res.body === null: phải trả về mảng rỗng ngay ở lượt đầu, không văng TypeError.
  tries = 0;
  env.how = () => { tries++; return new Response(null, { status: 204 }); };
  const empty = await pull(s.url('1h', 0));
  assert.equal(empty.byteLength, 0);
  assert.equal(tries, 1);
});

test('manifest.json bị hỏng (HTML captive portal, JSON cụt, HTTP 204 hoặc sai cấu trúc): báo lỗi tiếng Việt rõ ràng và không làm hỏng Store đang chạy', async () => {
  const rows = candles(600, 6e6), s = await visit(rows, 600);
  const badBodies = [
    () => new Response('<!doctype html><html><body>Login Wi-Fi</body></html>', { status: 200 }),
    () => new Response('{"block":500,"assets":', { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => new Response(JSON.stringify({}), { status: 200 }),
    () => new Response(JSON.stringify({ block: 500, overlap: 40, built: 1, assets: {} }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 600, blocks: [] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: -5, blocks: [] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, blocks: [{ file: '../secret.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, blocks: [{ file: 'https://evil.test/x.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, blocks: [{ file: 'btc/1h-00.bin', hash: 'abc&x=1', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { '<img src=x onerror=alert(1)>': { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, blocks: [{ file: 'btc/1h-00.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { constructor: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, blocks: [{ file: 'btc/1h-00.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, seam: [1, 2, Number.NaN, 4], blocks: [{ file: 'btc/1h-00.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
    () => new Response(JSON.stringify({
      block: 500, overlap: 40, built: 1,
      assets: { BTC: { digits: 2, tf: { '1h<script>': { start: START, step: HOUR, count: 10, blocks: [{ file: 'btc/1h-00.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
    }), { status: 200 }),
  ];

  for (const makeRes of badBodies) {
    env.how = makeRes;
    await assert.rejects(
      Store.open(new URL(`http://kho${env.name++}.test/data/`)),
      err => err instanceof Error && !(err instanceof SyntaxError) && !(err instanceof TypeError) && /Danh mục dữ liệu nến không hợp lệ/.test(err.message),
      'Store.open() không được để lọt SyntaxError/TypeError thô hay chấp nhận danh mục rỗng/hỏng',
    );
  }

  // Khi đang chạy bình thường mà gặp stale rồi tải phải manifest.json hỏng: báo lỗi rõ và giữ nguyên trạng thái Store cũ.
  const prevBuilt = s.built, prevCount = s.tf['1h'].count;
  env.files = {}; // kích hoạt 404 -> stale -> renew()
  env.how = () => new Response('<html>502 Bad Gateway</html>', { status: 200 });
  await assert.rejects(
    s.range('1h', 10, 5),
    err => err instanceof Error && !(err instanceof SyntaxError) && /Danh mục dữ liệu nến không hợp lệ/.test(err.message),
  );
  assert.equal(s.built, prevBuilt);
  assert.equal(s.tf['1h'].count, prevCount);
});

test('search() gỡ bỏ abort listener sau khi xong và từ chối ngay khi AbortSignal đã bị hủy sẵn', async () => {
  const rows = candles(600, 6e6), s = await visit(rows, 600);
  let stops = 0, runs = 0;
  const spyPool = {
    run(op, args, first) { runs++; return pool.run(op, args, first); },
    stop() { stops++; pool.stop(); },
  };

  // 1) Lượt tìm hoàn thành bình thường: hủy signal về sau KHÔNG được gọi pool.stop() nữa (không rò rỉ listener).
  const ac = new AbortController();
  const res = await search([{ store: s, tf: '1h' }], spyPool, flat(rows, 100, 130), () => {}, ac.signal);
  assert.equal(res.hits[0].i, 100);
  assert.equal(stops, 0);
  ac.abort();
  assert.equal(stops, 0, 'abort sau khi search() đã kết thúc không được kích hoạt listener cũ gọi pool.stop()');

  // 2) Signal đã bị hủy trước khi gọi search(): từ chối ngay lập tức, không chạy thêm tác vụ nào trên pool.
  const pre = new AbortController();
  pre.abort(new DOMException('Đã hủy từ trước', 'AbortError'));
  const runsBefore = runs;
  await assert.rejects(
    search([{ store: s, tf: '1h' }], spyPool, flat(rows, 100, 130), () => {}, pre.signal),
    { name: 'AbortError' },
    'signal đã aborted phải bị từ chối ngay thay vì chạy hết',
  );
  assert.equal(runs, runsBefore, 'không được gọi pool.run() khi signal đã aborted từ trước');
});

test('Store.refresh(): không nhân đôi nến vừa đóng vào t.form khi đồng hồ lệch nhẹ, và dừng ngay khi gặp nến đang chạy hoặc trang 1000 nến không tiến tới', async () => {
  const rows = candles(1005, 6e6), s = await visit(rows, 1000);
  const kline = (slotIdx, px, open = false) => {
    const t = START + slotIdx * HOUR;
    const closeTime = open ? Math.max(t + HOUR - 1, Math.ceil(exchangeNow()) + 60_000) : t + HOUR - 1;
    return [t, ...px.map(v => String(v / 100)), '1', closeTime];
  };

  const prevFetch = globalThis.fetch;
  try {
    // Khởi tạo tail gồm 5 nến đã đóng [1000..1004] và 1 nến đang chạy [1005].
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json([
          ...Array.from({ length: 5 }, (_, k) => kline(1000 + k, rows[1000 + k], false)),
          kline(1005, rows[1004], true),
        ]);
      }
      return prevFetch(u, init);
    };
    await s.refresh('1h');
    assert.equal(s.count('1h'), 1005);
    assert.equal(s.size('1h'), 1006);

    // 1a. Hỏi lại nến 1004 (đã đóng) nhưng đồng hồ tạm lệch khiến cả 1004 lẫn 1005 đều !closed (closeTime + 1000 >= now):
    //     1004 phải cập nhật tại chỗ, t.form phải là 1005, tuyệt đối không nhân đôi 1004.
    const revised1004 = [6100000, 6150000, 6080000, 6120000];
    const forming1005 = [6120000, 6160000, 6110000, 6140000];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json([kline(1004, revised1004, true), kline(1005, forming1005, true)]);
      }
      return prevFetch(u, init);
    };
    await s.refresh('1h');
    assert.equal(s.count('1h'), 1005, 'số nến đã đóng không được tăng hay giảm');
    assert.equal(s.size('1h'), 1006, 'chỉ có đúng 1 nến đang chạy ở vị trí 1005');
    assert.equal(s.slot('1h', s.tail['1h'].form.t), 1005, 't.form phải nằm đúng slot count(tf), không được là slot 1004');
    assert.deepEqual([...(await s.range('1h', 1004, 2)).px], [...revised1004, ...forming1005]);

    // 1b. Chỉ có mỗi nến 1004 trả về với !closed (chưa mở 1005): cập nhật 1004 tại chỗ, t.form = null, không tạo ô ma 1005.
    const revised1004b = [6100000, 6170000, 6070000, 6130000];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json([kline(1004, revised1004b, true)]);
      }
      return prevFetch(u, init);
    };
    await s.refresh('1h');
    assert.equal(s.count('1h'), 1005);
    assert.equal(s.size('1h'), 1005, 'không được tạo ô ma bằng cách ghi đúp 1004 vào t.form');
    assert.equal(s.tail['1h'].form, null);
    assert.deepEqual([...(await s.range('1h', 1004, 2)).px], revised1004b);

    // 2. Trang vừa đúng 1000 nến (999 nến đã đóng [500..1498] + nến thứ 1000 đang chạy [1499]): dừng ngay sau 1 lượt gọi API.
    const rows2 = candles(1550, 6e6), s2 = await visit(rows2, 500);
    let klineCalls = 0;
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        klineCalls++;
        if (klineCalls > 3) throw new Error('vòng lặp gọi klines dư thừa');
        const batch = Array.from({ length: 1000 }, (_, idx) => kline(500 + idx, rows2[500 + idx], idx === 999));
        return Response.json(batch);
      }
      return prevFetch(u, init);
    };
    await s2.refresh('1h');
    assert.equal(klineCalls, 1, 'đã gặp nến đang chạy ở cuối trang 1000 dòng thì phải dừng ngay, không gọi thêm');
    assert.equal(s2.count('1h'), 1499);
    assert.equal(s2.size('1h'), 1500);
    assert.equal(s2.slot('1h', s2.tail['1h'].form.t), 1499);

    // 3. Trang 1000 nến cũ hơn mốc from (proxy cache cũ): không được rơi vào vòng lặp vô hạn.
    klineCalls = 0;
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        klineCalls++;
        if (klineCalls > 3) throw new Error('vòng lặp vô hạn khi trang 1000 nến không tiến tới');
        return Response.json(Array.from({ length: 1000 }, (_, idx) => kline(idx, rows2[idx], false)));
      }
      return prevFetch(u, init);
    };
    await s2.refresh('1h');
    assert.equal(klineCalls, 1, 'trang 1000 nến cũ không làm tiến mốc from phải dừng ngay');
    assert.equal(s2.count('1h'), 1499);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('máy hết chỗ: không nhận là đã có sẵn, dọn khối không dùng tới để giữ khối đang cần', async () => {
  const rows = candles(3000, 6e6), s = await visit(rows, 3000), all = s.tf['1h'].blocks.map((b, k) => ({ url: s.url('1h', k), bytes: b.bytes })), sum = l => l.reduce((n, b) => n + b.bytes, 0);
  const find = before => search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {}, undefined, { before }), held = () => sum(all.filter(b => shelf.has(b.url)));
  disk.quota = sum(all.slice(0, 2)) + 10; // chỉ đủ chỗ cho hai khối trong sáu
  await find();
  assert.equal(shelf.size, 2); assert.equal(s.left(['1h']), sum(all) - held(), 'còn phải tải đúng phần chưa giữ được'); assert.equal(s.shelf.full, true);
  await find(); assert.equal(shelf.size, 2, 'mọi khối đều cần thì không bỏ khối đang giữ để giữ khối khác');
  // Kho khác trên cùng máy chủ (ví dụ bản thử của trang) không bị động tới; khối thừa của kho này thì được dọn.
  shelf.clear(); disk.quota = Infinity; await s.shelf.look(); await find(); assert.equal(s.left(['1h']), 0); assert.equal(s.shelf.full, false);
  assert.equal(s.shelf.used, sum(all)); await s.shelf.clear(); assert.equal(shelf.size, 0); assert.equal(s.left(['1h']), sum(all));
});

test('thiếu chỗ thì bỏ khối của khung khác trước, và chỉ bỏ vừa đủ', async () => {
  const rows = candles(3000, 6e6), e = edition(rows), t = e.manifest.assets.BTC.tf;
  t['2h'] = { ...t['1h'], step: 2 * HOUR, end: START + t['1h'].count * 2 * HOUR, blocks: t['1h'].blocks.map((b, k) => ({ ...b, file: `btc/2h-0${k}.bin` })) };
  for (const f of Object.keys(e.files)) e.files[f.replace('1h', '2h')] = e.files[f];
  serve(e); shelf.clear(); boxes.tail?.clear(); env.how = body => new Response(body); env.sea = new FakeBinance(e.manifest, () => START); env.sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC, of = tf => s.tf[tf].blocks.filter((_, k) => shelf.has(s.url(tf, k))).length, find = tf => search([{ store: s, tf }], pool, flat(rows, 700, 730), () => {});
  disk.quota = Infinity; await find('1h'); assert.equal(of('1h'), 6);
  disk.quota = Math.round(s.bytes('1h') * 1.5); await find('2h'); // còn chỗ cho nửa số khối
  assert.equal(of('2h'), 6); assert.equal(s.left(['2h']), 0); assert.ok(of('1h') >= 2 && of('1h') < 6, `giữ lại ${of('1h')} khối của khung kia`);
  disk.quota = Infinity;
});

test('danh mục hỏng hay thiếu: nói rõ bằng tiếng Việt, không mở kho', async () => {
  const { manifest } = edition(candles(900, 6e6)), open = () => Store.open(new URL(`http://kho${env.name++}.test/data/`), ['1h']), t = () => structuredClone(manifest), edit = f => { const m = t(); f(m.assets.BTC.tf['1h'], m); return m; };
  env.how = body => new Response(body); env.files = {};
  const wrongs = { 'trang báo lỗi thay cho danh mục': '<html>404</html>', 'rỗng': '', 'chữ null': 'null', 'thiếu đồng': { ...t(), assets: {} }, 'đồng trống': { ...t(), assets: { BTC: {} } }, 'thiếu khung': edit((x, m) => { m.assets.BTC.tf = { '2h': x }; }),
    'thiếu một khối': edit(x => { x.blocks.pop(); }), 'số nến lẻ': edit(x => { x.count = 900.5; }), 'giá đóng bằng 0': edit(x => { x.close = 0; }), 'tệp trỏ ra ngoài': edit(x => { x.blocks[0].file = '//la.example/x.bin'; }), 'mã băm lạ': edit(x => { x.blocks[1].hash = 'zz'; }), 'tên đồng là một đoạn HTML': edit((_, m) => { m.assets['<img src=x onerror=alert(1)>'] = m.assets.BTC; }), 'tên đồng trùng tên có sẵn của JavaScript': edit((_, m) => { m.assets.constructor = m.assets.BTC; }), 'tên khung lạ': edit((x, m) => { m.assets.BTC.tf['1h<script>'] = x; }), 'thiếu cỡ khối': edit((_, m) => { delete m.block; }),
    'thiếu format': edit((_, m) => { delete m.format; }), 'idle âm': edit(x => { x.idle = -1; }), 'idle lớn hơn count': edit(x => { x.idle = x.count + 1; }), 'end sai': edit(x => { x.end += 1; }), 'trùng tên tệp khối': edit(x => { x.blocks[1].file = x.blocks[0].file; }), 'step bằng 0 ở 1h': edit(x => { x.step = 0; }), 'step khác 0 ở 1M': edit((x, m) => { m.assets.BTC.tf['1M'] = { ...x }; }), 'seam khi binanceFrom bằng 0': edit((x, m) => { m.assets.ETH = { digits: 2, tf: { '1h': { ...x, binanceFrom: 0, seam: [10, 12, 9, 11], blocks: x.blocks.map(b => ({ ...b, file: b.file.replace('btc/', 'eth/') })) } } }; }) };
  for (const [what, m] of Object.entries(wrongs)) {
    const text = typeof m === 'string' ? m : JSON.stringify(m);
    env.how = body => new Response(typeof body === 'string' ? text : body); env.menu = {};
    await assert.rejects(open(), /^Error: Danh mục dữ liệu nến không hợp lệ/, what);
  }
  // seam không còn gán cứng cho BTC: đồng khác BTC có binanceFrom > 0 vẫn hợp lệ; trường JSON thừa ngoài lược đồ phát cảnh báo vào journal.js.
  const withSeamAndExtra = edit((x, m) => {
    m.extraRoot = 1;
    m.assets.ETH = { digits: 2, extraAsset: true, tf: { '1h': { ...x, binanceFrom: 1, seam: [10, 12, 9, 11], blocks: x.blocks.map(b => ({ ...b, file: b.file.replace('btc/', 'eth/') })) } } };
  });
  env.how = body => new Response(typeof body === 'string' ? JSON.stringify(withSeamAndExtra) : body); env.menu = {};
  const opened = await open();
  assert.ok(opened.ETH, 'seam trên đồng khác BTC có binanceFrom > 0 phải được chấp nhận');
  assert.ok(notes().some(l => l.bad && l.text.includes('extraRoot')), 'trường JSON thừa ngoài lược đồ phải ghi cảnh báo vào journal.js');
  env.how = body => new Response(body); env.menu = manifest; await open();
});

test('không lấy được danh mục thì mở kho bằng danh mục lần trước: đúng từng nến, và không phải chờ; máy chủ đổi cách ghi thì nói rõ', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900); await s.range('1h', 0, 900); await new Promise(ok => setTimeout(ok, 20));
  const reopen = async () => { env.asked = []; env.visits++; return (await Store.open(new URL(s.base))).BTC; }, text = JSON.stringify(env.menu);
  for (const [what, answer] of Object.entries({ 'mất mạng': () => { throw new TypeError('Failed to fetch'); }, 'máy chủ trả trang lỗi': () => new Response('<html>502</html>'), 'lỗi 503': () => new Response('', { status: 503 }) })) {
    env.how = answer; const t = tick(), off = await reopen();
    assert.equal(off.count('1h'), 900, what); assert.ok(tick() - t < 500, `${what}: mở mất ${Math.round(tick() - t)} ms`); assert.equal(env.asked.length, 1, what);
    assert.deepEqual([...(await off.range('1h', 700, 200)).px], flat(rows, 700, 900), what); assert.deepEqual(env.asked.filter(p => p.endsWith('.bin')), [], `${what}: nến lấy từ máy`);
  }
  env.how = () => new Promise(() => {}); mock.timers.enable({ apis: ['setTimeout'] }); // mạng treo: chờ 6 giây rồi thôi
  try { let got = null; const job = reopen().then(x => { got = x; }); for (let k = 0; k < 6; k++) { await new Promise(ok => setImmediate(ok)); await new Promise(ok => setImmediate(ok)); assert.ok(!got, `bỏ cuộc sau ${k} giây`); mock.timers.tick(1000); } await job; assert.equal(got.count('1h'), 900); } finally { mock.timers.reset(); }
  env.how = () => new Response(text.replace('"format":2', '"format":3')); await assert.rejects(reopen(), { code: 'old', message: /đổi cách ghi.*Hãy tải lại trang/ });
  env.how = body => new Response(body); assert.equal((await reopen()).count('1h'), 900);
});

test('phần nến nối từ sàn được giữ trên máy: mở lại chỉ hỏi phần mới, mất mạng vẫn có, hỏng hay không liền thì bỏ', async () => {
  const rows = candles(4600, 6e6), reopen = async () => { env.asked = []; return (await Store.open(new URL(env.menu.base))).BTC; }, asks = () => env.asked.filter(p => p.endsWith('/klines')).length;
  const s = await visit(rows, 1000); env.menu.base = `http://kho${env.name - 1}.test/data/`;
  await s.refresh('1h'); assert.equal(asks(), 4, 'lần đầu: 3.600 nến là 4 lần hỏi');
  await new Promise(ok => setTimeout(ok, 20)); // ghi xuống máy là việc chạy ngầm
  const again = await reopen(); await again.refresh('1h');
  assert.equal(asks(), 1); assert.deepEqual([...(await again.range('1h', 900, 3700)).px], flat(rows, 900, 4600));
  env.sea.status = 500; const off = await reopen(); await off.refresh('1h').catch(() => {});
  assert.equal(off.count('1h'), 4600); assert.deepEqual([...(await off.range('1h', 4590, 10)).px], flat(rows, 4590, 4600)); env.sea.status = 200;
  // Kho có bản dài hơn: phần đã nằm trong tệp thì thôi.
  const { base } = env.menu; serve(edition(rows.slice(0, 3000))); env.menu.base = base;
  const longer = await reopen(); await longer.refresh('1h'); assert.equal(asks(), 1); assert.deepEqual([...(await longer.range('1h', 2990, 1610)).px], flat(rows, 2990, 4600));
  const [[key, good]] = boxes.tail;
  for (const [what, bad] of Object.entries({
    'giá hỏng': { ...good, px: good.px.with(5, 0) },
    'thừa giá': { ...good, px: Int32Array.from([...good.px, 1, 2, 3, 4]) },
    'thiếu giá': { ...good, px: good.px.subarray(0, -4) },
    'cờ đứng giá hỏng': { ...good, idle: good.idle.with(0, 2) },
    'khác bước giá': { ...good, digits: 4 },
    'cách tệp một quãng': { ...good, t: START + 3500 * HOUR },
    'giờ mở lệch khung': { ...good, t: good.t + 5 },
  })) {
    boxes.tail.set(key, bad);
    const x = await reopen(); await x.refresh('1h');
    assert.equal(x.tail['1h'].px.length, 4 * x.tail['1h'].idle.length, `${what}: px và idle phải khớp độ dài 4:1`);
    assert.deepEqual([...(await x.range('1h', 2990, 1610)).px], flat(rows, 2990, 4600), what); assert.equal(asks(), 2, `${what}: hỏi lại sàn từ đầu`);
    const scanned = await search([{ store: x, tf: '1h' }], pool, flat(rows, 3500, 3530), () => {});
    assert.equal(scanned.hits[0].i, 3500, `${what}: quét tìm không được nổ RangeError vì tail lệch độ dài`);
    await new Promise(ok => setTimeout(ok, 20));
  }
});

test('giờ sàn đo được chậm hơn nến sàn trả về: dừng ở nến đang chạy, không hỏi mãi một trang', async () => {
  const rows = candles(4600, 6e6), s = await visit(rows, 1000), reply = env.sea.reply.bind(env.sea);
  env.sea.reply = u => u.pathname.endsWith('/time') ? { status: 200, body: { serverTime: START + 1200 * HOUR + 5000 } } : env.asked.length > 50 ? assert.fail('hỏi mãi') : reply(u);
  await s.refresh('1h');
  assert.equal(s.count('1h'), 1200); assert.equal(s.size('1h'), 1201);
});

test('mỗi lượt tìm ghi lại từng chặng: chờ sàn, quét; và trong lúc quét thì tải, mở nén, gộp, so mỗi thứ bao lâu', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), watch = stopwatch('Tìm');
  let turn = Promise.resolve();
  const line = { run: (op, args) => turn = turn.then(() => run({ op, args: args() })), stop() {} }; // đúng một luồng: việc này xong mới tới việc kia
  const { spent, fast } = await search([{ store: s, tf: '1h' }], line, flat(rows, 700, 730), () => {}, undefined, { watch });
  watch.done('xong'); assert.deepEqual(notes()[0].laps.map(l => l[0]), ['chờ sàn', 'quét']);
  assert.deepEqual(Object.keys(spent), ['tải', 'mở nén', 'gộp', 'so']); const all = Object.values(spent); assert.ok(all.every(v => v >= 0) && spent.so > 0, JSON.stringify(spent));
  assert.ok(all.reduce((a, b) => a + b, 0) <= notes()[0].laps[1][1] + 1, 'một luồng thì các việc cộng lại không thể lâu hơn cả lượt quét'); assert.equal(fast, true);
});

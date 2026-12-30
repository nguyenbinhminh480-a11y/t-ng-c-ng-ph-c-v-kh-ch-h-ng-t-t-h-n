// Kiểm thử vòng đời kho nến: bản mới, lùi bản, checksum, mạng nghẽn, giá > Float32, ranh giới khối 20 đoạn và fallback không worker.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance, candles, edition, pack, START, HOUR, allScores, best, shelf, boxes, env, Store, decode, contextMeta, Pool, search, run, pull, pool, serve, flat, visit } from './helpers/store-harness.js';

test('kho có bản mới trong lúc trang đang mở: đọc tiếp vẫn đúng từng nến, tìm vẫn đúng chỗ', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000);
  await s.refresh('1h'); assert.equal(s.count('1h'), 1600);
  serve(edition(rows.slice(0, 1500)));
  for (const at of [1200, 700]) { // một đoạn trong phần nến mới nối, một đoạn trong tệp
    const { hits } = await search([{ store: s, tf: '1h' }], pool, flat(rows, at, at + 30), () => {});
    assert.equal(hits[0].i, at, 'đoạn giống phải nằm đúng ngày');
    assert.ok(hits[0].score > 0.999999 && hits[1].score < 0.99, 'không được lặp lại đoạn đó ở chỗ khác');
  }
  assert.equal(s.count('1h'), 1600); assert.equal(s.tf['1h'].count, 1500);
  assert.deepEqual([...(await s.range('1h', 985, 30)).px], flat(rows, 985, 1015));
  assert.deepEqual([...(await s.range('1h', 1490, 110)).px], flat(rows, 1490, 1600));
});

test('mỗi lần tìm kèm mốc để so: mọi đoạn khác trong cùng dãy nến thường tăng hay giảm', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), close = rows.map(r => r[3]), count = (n, ahead) => {
    let up = 0, down = 0;
    for (let i = 0; i + ahead < n; i++) if (close[i + ahead] > close[i]) up++; else if (close[i + ahead] < close[i]) down++;
    return [up, down];
  };
  const { rise } = await search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {}, undefined, { aheads: [30, 10] });
  assert.deepEqual(rise(s, '1h', 30), count(1600, 30)); // không tính nến đang chạy
  assert.deepEqual(rise(s, '1h', 10), count(1600, 10));
  assert.equal(rise(s, '1h', 99), undefined);
});

test('kho có bản mới đúng lúc đang nối nến từ sàn: không ghi nến vào nhầm chỗ', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), pulling = s.refresh('1h');
  serve(edition(rows.slice(0, 1500)));
  const got = await s.range('1h', 980, 20); await pulling; await s.refresh('1h');
  assert.deepEqual([...got.px], flat(rows, 980, 1000));
  assert.equal(s.count('1h'), 1600);
  assert.deepEqual([...(await s.range('1h', 1480, 120)).px], flat(rows, 1480, 1600));
});

test('hai việc cùng gặp bản mới: việc xong sau không bị báo lỗi oan', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000);
  serve(edition(rows.slice(0, 1500)));
  let open, slow = 2; // hai tệp đầu tiên, của lượt tìm, về sau cùng
  const gate = new Promise(ok => { open = ok; });
  env.how = async body => { if (slow-- > 0) await gate; return new Response(body); };
  const finding = search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {});
  while (slow > 0) await new Promise(setImmediate);
  assert.deepEqual([...(await s.range('1h', 985, 10)).px], flat(rows, 985, 995));
  open();
  assert.equal((await finding).hits[0].i, 700);
});

test('kho bị lùi về bản ngắn hơn: phần nến đã nối được lấy lại từ đầu', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1500);
  await s.refresh('1h');
  serve(edition(rows.slice(0, 1000)));
  await s.range('1h', 1000, 10).catch(() => {}); // phần này chỉ còn lấy được từ sàn
  assert.equal(s.tf['1h'].count, 1000);
  await s.refresh('1h');
  assert.deepEqual([...(await s.range('1h', 990, 610)).px], flat(rows, 990, 1600));
});

test('kho lùi bản đúng lúc đang nối nến từ sàn không điền nến phẳng giả, và sau khi kho dài ra vẫn lưu phần nối mới vào IndexedDB', async () => {
  // Trường hợp 1: danh mục lùi từ 1500 về 1000 trong lúc lệnh /klines từ mốc 1500 đang đi đường.
  const rows = candles(1600, 6e6), s = await visit(rows, 1500), prevFetch = globalThis.fetch;
  let release, entered, paused = false;
  const gate = new Promise(ok => { release = ok; }), inFlight = new Promise(ok => { entered = ok; });
  globalThis.fetch = async (u, init) => {
    const url = new URL(u);
    if (!paused && url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
      paused = true;
      entered();
      await gate;
    }
    return prevFetch(u, init);
  };
  try {
    const pulling = s.refresh('1h');
    await inFlight;
    serve(edition(rows.slice(0, 1000)));
    await s.range('1h', 1000, 10).catch(() => {});
    assert.equal(s.tf['1h'].count, 1000, 'danh mục phải đã lùi về 1000 trong lúc chờ sàn');
    release();
    await pulling;
  } finally {
    globalThis.fetch = prevFetch;
  }
  assert.equal(s.count('1h'), 1600);
  const got = await s.range('1h', 1000, 600);
  assert.deepEqual([...got.px], flat(rows, 1000, 1600), 'không được bịa 500 nến phẳng giả cho đoạn 1000..1499');
  assert.ok(got.idle.every(v => v === 0), 'nến thật từ sàn không được đánh dấu ngừng giao dịch');
  await new Promise(ok => setTimeout(ok, 20));
  const saved = boxes.tail.get('BTC/1h');
  assert.equal(saved?.t, s.timeOf('1h', 1000), 'IndexedDB phải lưu từ mốc 1000 mới');
  assert.deepEqual([...saved.px], flat(rows, 1000, 1600), 'IndexedDB không được lưu nến phẳng giả');

  // Trường hợp 2: danh mục dài từ 1000 lên 1100 khi đang giữ 200 nến nối (1000..1199), sau đó sàn thêm 100 nến (1200..1299) làm độ dài phần nối trở lại đúng 200.
  const rows2 = candles(1400, 6e6), s2 = await visit(rows2, 1000);
  env.sea.now = () => START + 1200 * HOUR + 5000;
  await s2.refresh('1h');
  assert.equal(s2.count('1h'), 1200);
  await new Promise(ok => setTimeout(ok, 20));
  serve(edition(rows2.slice(0, 1100)));
  await s2.range('1h', 990, 20);
  assert.equal(s2.tf['1h'].count, 1100, 'danh mục phải đã dài lên 1100');
  env.sea.now = () => START + 1300 * HOUR + 5000;
  env.visits++; // sang mốc giờ mới để đo lại giờ sàn
  await s2.refresh('1h');
  assert.equal(s2.count('1h'), 1300);
  await new Promise(ok => setTimeout(ok, 20));
  const saved2 = boxes.tail.get('BTC/1h');
  assert.equal(saved2?.t, s2.timeOf('1h', 1100), 'IndexedDB phải cập nhật mốc đầu sang 1100 dù độ dài phần nối vẫn là 200');
  assert.deepEqual([...saved2.px], flat(rows2, 1100, 1300), 'IndexedDB phải chứa đủ 100 nến mới 1200..1299');
  // Mở lại khi mất mạng: 100 nến mới 1200..1299 phải còn nguyên.
  env.sea.status = 500;
  const off = (await Store.open(new URL(s2.base))).BTC;
  await off.refresh('1h').catch(() => {});
  assert.equal(off.count('1h'), 1300);
  assert.deepEqual([...(await off.range('1h', 1200, 100)).px], flat(rows2, 1200, 1300));
});

test('danh mục mới nhưng máy chủ còn trả tệp cũ: báo đang cập nhật, không bao giờ hiện nến giá 0', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1500);
  serve(edition(rows.slice(0, 1500)), edition(rows.slice(0, 1000)));
  await assert.rejects(s.range('1h', 990, 20), /đang được cập nhật/); // tệp ngắn hơn danh mục
  await assert.rejects(s.range('1h', 1100, 20), /đang được cập nhật/); // tệp chưa có
  await assert.rejects(search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {}), /đang được cập nhật/);
  serve(edition(rows.slice(0, 1500)));
  assert.deepEqual([...(await s.range('1h', 990, 20)).px], flat(rows, 990, 1010), 'máy chủ xong thì đọc được ngay');
});

test('tệp cùng độ dài nhưng khác nội dung cũng bị phát hiện', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900), wrong = edition(candles(900, 6e6, 77));
  env.files = wrong.files;
  await assert.rejects(s.range('1h', 10, 5), /đang được cập nhật/);
});

test('bản lưu trong máy bị cụt hoặc hỏng thì tải lại', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900), [a, b] = [0, 1].map(k => s.url('1h', k));
  shelf.set(a, pack(rows.slice(0, 300))); shelf.set(b, Buffer.from('không phải tệp nến'));
  assert.deepEqual([...(await s.range('1h', 480, 40)).px], flat(rows, 480, 520));
  await new Promise(ok => setTimeout(ok, 20)); // ghi bản lưu là việc chạy ngầm
  assert.deepEqual([shelf.get(a), shelf.get(b)], Object.values(env.files), 'bản lưu được thay bằng bản đúng');
});

test('đang tải thì mạng nghẽn: bỏ sau 20 giây im lặng rồi thử lại, vẫn nghẽn thì nói rõ', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const rest = async () => { for (let i = 0; i < 40; i++) await new Promise(setImmediate); };
  const rows = candles(900, 6e6), s = await visit(rows, 900);
  const hang = (body, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 100)); signal.addEventListener('abort', () => c.error(signal.reason)); } }));
  let tries = 0, ended = null;
  env.how = (body, init) => tries++ ? new Response(body) : hang(body, init);
  let job = s.range('1h', 100, 20).then(r => { ended = r; });
  await rest(); mock.timers.tick(19000); await rest(); assert.equal(tries, 1, 'chưa tới 20 giây thì cứ chờ');
  for (let k = 0; k < 4; k++) { mock.timers.tick(1500); await rest(); }
  await job; assert.equal(tries, 2); assert.deepEqual([...ended.px], flat(rows, 100, 120));
  env.how = hang; ended = null;
  job = s.range('1h', 600, 20).catch(e => { ended = e; });
  for (let k = 0; k < 60 && !ended; k++) { mock.timers.tick(1500); await rest(); }
  await job;
  assert.match(ended?.message ?? 'vẫn chờ', /mạng/i);
  mock.timers.reset();
});

test('giá cao (BTC trên 167.772 USD, quá sức chứa của số thực 32 bit): đúng từng cent trong tệp, phần nối và lúc tìm', async () => {
  const rows = candles(1100, 17_000_001), s = await visit(rows, 1000);
  assert.ok(rows.flat().some(v => v > 2 ** 24 && v % 2), 'dữ liệu thử phải có giá lẻ trên 2^24');
  assert.deepEqual([...decode(pack(rows)).px], rows.flat());
  await s.refresh('1h');
  assert.deepEqual([...(await s.range('1h', 0, 1100)).px], rows.flat());
  const { hits } = await search([{ store: s, tf: '1h' }], pool, flat(rows, 990, 1010), () => {});
  assert.equal(hits[0].i, 990); assert.ok(hits[0].score > 0.999999999);
});

test('nhiều đoạn giống nằm hai bên ranh giới khối: vẫn đúng 20 đoạn như vét cạn trên cả dãy', async () => {
  // Giá đi thành sóng mượt nên các đoạn kề nhau có điểm gần bằng nhau, và khối nhỏ nên có 30 ranh giới.
  let seed = 7919, p = 0, v = 0;
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647, at = () => Math.round(5e6 + p * 4e4);
  const rows = Array.from({ length: 3000 }, () => { v = v * 0.93 + (r() - 0.5); const o = at(); p = p * 0.995 + v; const c = at(); return [o, Math.max(o, c) + 9000, Math.min(o, c) - 9000, c]; });
  const e = edition(rows, { block: 100, overlap: 60 }), all = { px: rows.flat(), idle: new Uint8Array(rows.length), n: rows.length };
  serve(e); shelf.clear(); env.how = body => new Response(body); env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); env.sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC, wrong = [], range = s.range.bind(s), again = new Set(); let n = 0;
  s.range = (...a) => { again.add(n); return range(...a); };
  for (n of [1, 20, 40, 60, 90, 180]) for (let i = 37; i < rows.length - n; i += 353) {
    const sample = flat(rows, i, i + n), { hits } = await search([{ store: s, tf: '1h' }], pool, sample, () => {});
    const want = best(allScores(sample, all), n, 20);
    if (n === 1) {
      if (hits.length !== want.length || hits.some((h, k) => Math.abs(h.score - want[k].score) > 1e-9)) wrong.push(`1 nến từ ${i}`);
    } else if (String(hits.map(h => h.i)) !== String(want.map(h => h.i))) wrong.push(`${n} nến từ ${i}`);
  }
  assert.deepEqual(wrong, []); assert.deepEqual([...again], [180], 'chỉ mẫu dài hơn cả một khối mới phải đọc lại từ kho; ngắn hơn thì chỗ nối ghép từ nến mà hai khối vừa quét gửi về');
});

test('mẫu dài hơn phần chồng, khối cuối ngắn và có nến mới nối sau kho: chỗ nối các khối vẫn đúng như vét cạn, và mỗi tệp chỉ mở một lần', async () => {
  const rows = candles(700, 6e6, 9), all = { px: rows.flat(), idle: new Uint8Array(rows.length), n: rows.length }, wrong = [];
  for (const kept of [610, 590, 655]) { // khối cuối còn 10, 90 và 55 nến; những nến sau đó lấy từ sàn
    const e = edition(rows.slice(0, kept), { block: 100, overlap: 60 }), reads = [];
    serve(e); shelf.clear(); boxes.tail?.clear(); env.visits++; env.how = body => new Response(body);
    env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR + 5000); env.sea.paint['BTC/1h'] = { from: 0, px: rows.flat().map(v => v / 100) };
    const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC, range = s.range.bind(s);
    s.range = (...a) => { reads.push(a); return range(...a); };
    for (const n of [62, 80, 100, 160]) for (const i of [5, 333, 700 - n]) {
      const sample = flat(rows, i, i + n), { hits } = await search([{ store: s, tf: '1h' }], pool, sample, () => {});
      if (String(hits.map(h => h.i)) !== String(best(allScores(sample, all), n, 20).map(h => h.i))) wrong.push(`kho ${kept} nến, mẫu ${n} nến từ ${i}`);
    }
    // Khối cuối mà ngắn hơn phần chồng thì phần nối gắn luôn vào khối trước nó, nên chỗ nối nào cũng đủ nến hai bên.
    assert.deepEqual(reads, [], `kho ${kept} nến: không đọc lại từ kho`);
  }
  assert.deepEqual(wrong, []);
});

test('lấy cả trăm đoạn thì ranh giới khối nào cũng có mặt: đoạn ở khối trước loại đoạn ở khối sau và ngược lại, danh sách vẫn đúng', async () => {
  let seed = 4711, p = 5e6;
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const rows = Array.from({ length: 1500 }, () => { const o = p, c = p = Math.round(o + (r() - 0.5) * 40000); return [o, Math.max(o, c) + Math.round(r() * 9000), Math.min(o, c) - Math.round(r() * 9000), c]; });
  const e = edition(rows, { block: 30, overlap: 20 }), all = { px: rows.flat(), idle: new Uint8Array(rows.length), n: rows.length };
  serve(e); shelf.clear(); env.how = body => new Response(body); env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); env.sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC, wrong = [];
  for (const n of [5, 8, 13, 21]) for (let i = 11; i < rows.length - n; i += 311) {
    const sample = flat(rows, i, i + n), { hits } = await search([{ store: s, tf: '1h' }], pool, sample, () => {}, undefined, { keep: 400 });
    if (String(hits.map(h => h.i)) !== String(best(allScores(sample, all), n, 400).map(h => h.i))) wrong.push(`${n} nến từ ${i}`);
  }
  assert.deepEqual(wrong, []);
});

test('mẫu 1–4 nến kèm siêu dữ liệu bối cảnh qua nhiều ranh giới khối (overlap lớn lẫn overlap nhỏ): khớp tuyệt đối vét cạn và không đếm trùng rise()', async () => {
  // Đặt ứng viên giống hệt mẫu ngay tại biên khối i=500 (local 0 của khối 5) sau 14 nến biên độ lớn gấp 10 lần.
  let seed = 7919, p = 5e6;
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const rows = Array.from({ length: 1000 }, (_, idx) => {
    const step = idx >= 486 && idx < 500 ? 120000 : 12000;
    const o = p, c = Math.round(o + (r() - 0.5) * step);
    p = Math.max(1e6, c);
    return [o, Math.max(o, c) + Math.round(step * 0.3), Math.min(o, c) - Math.round(step * 0.3), c];
  });
  rows[250] = [5000000, 5003000, 4991000, 4994000];
  rows[500] = [5000000, 5003000, 4991000, 4994000];
  const all = { px: rows.flat(), idle: new Uint8Array(rows.length), n: rows.length };
  const close = rows.map(x => x[3]), riseWant = ahead => {
    let up = 0, down = 0;
    for (let i = 0; i + ahead < rows.length; i++) if (close[i + ahead] > close[i]) up++; else if (close[i + ahead] < close[i]) down++;
    return [up, down];
  };

  for (const overlap of [60, 8]) { // 60: tận dụng phần chồng sẵn (0 slice phụ); 8: tự cắt slice bối cảnh ở ranh giới
    const e = edition(rows, { block: 100, overlap });
    serve(e); shelf.clear(); boxes.tail?.clear(); env.how = body => new Response(body); env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); env.sea.status = 500;
    const s = (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC;

    for (const n of [1, 2, 3, 4]) {
      const sample = flat(rows, 250, 250 + n);
      const meta = contextMeta(sample, flat(rows, 236, 250), true);
      const { hits, rise } = await search([{ store: s, tf: '1h' }], pool, sample, () => {}, undefined, { meta, aheads: [1, 5] });
      const want = best(allScores(sample, all, meta), n, 20);
      assert.equal(hits.length, want.length, `overlap=${overlap}, n=${n}`);
      hits.forEach((h, k) => {
        assert.equal(h.i, want[k].i, `overlap=${overlap}, n=${n}, hạng ${k}: ${h.i} vs ${want[k].i}`);
        assert.ok(Math.abs(h.score - want[k].score) < 1e-9, `overlap=${overlap}, n=${n}, hạng ${k}: ${h.score} vs ${want[k].score}`);
      });
      if (n === 1) {
        // Đặc biệt khẳng định nến tại biên khối i=500 không bị thổi thành 100% do mất 14 nến bối cảnh.
        const h500 = hits.find(h => h.i === 500);
        assert.ok(!h500 || h500.score < 0.75, `i=500 phải bị phạt theo ATR khối trước, thực tế ${h500?.score}`);
        assert.deepEqual(rise(s, '1h', 1), riseWant(1), 'dịch ranh giới quét không được đếm trùng rise()');
        assert.deepEqual(rise(s, '1h', 5), riseWant(5), 'dịch ranh giới quét không được đếm trùng rise()');
      }
    }

    // Mốc before cắt ngang ngay bên trong vùng đệm ranh giới (505): vẫn khớp vét cạn tuyệt đối.
    const sample1 = flat(rows, 250, 251), meta1 = contextMeta(sample1, flat(rows, 236, 250), true);
    const { hits: cutHits } = await search([{ store: s, tf: '1h' }], pool, sample1, () => {}, undefined, { meta: meta1, before: START + 505 * HOUR });
    const cutWant = best(allScores(sample1, all, meta1).slice(0, 505), 1, 20);
    assert.deepEqual(cutHits.map(h => h.i), cutWant.map(h => h.i), `before giữa ranh giới với overlap=${overlap}`);
    cutHits.forEach((h, k) => assert.ok(Math.abs(h.score - cutWant[k].score) < 1e-9));
  }
});

test('bấm Dừng đúng lúc trang đang lấy danh mục mới: dừng ngay, không tìm tiếp', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), stop = new AbortController();
  let open, waiting = false, scans = 0;
  const gate = new Promise(ok => { open = ok; }), slow = { stop() {}, run: (...a) => { scans++; return pool.run(...a); } };
  serve(edition(rows.slice(0, 1500)));
  env.how = async body => { if (typeof body === 'string') { waiting = true; await gate; } return new Response(body); }; // danh mục về chậm
  const job = search([{ store: s, tf: '1h' }], slow, flat(rows, 700, 730), () => {}, stop.signal);
  while (!waiting) await new Promise(setImmediate);
  const before = scans;
  stop.abort();
  await assert.rejects(Promise.race([job, new Promise(ok => setTimeout(ok, 500))]), { name: 'AbortError' }, 'phải dừng ngay, không chờ danh mục');
  open(); for (let k = 0; k < 20; k++) await new Promise(setImmediate);
  assert.equal(scans, before);
  // Và ở lượt làm lại sau khi đã có danh mục mới, nút Dừng vẫn phải ăn.
  serve(edition(rows)); const again = new AbortController();
  await assert.rejects(search([{ store: s, tf: '1h' }], slow, flat(rows, 700, 730), done => { if (s.tf['1h'].count === 1600 && done) again.abort(); }, again.signal), { name: 'AbortError' });
});

test('không tạo được worker: làm lần lượt từng khối để trang vẫn bấm được, dừng là thôi, lượt sau thử worker lại', async () => {
  const rows = candles(3000, 6e6), s = await visit(rows, 3000), here = new Pool(3, { url: 'worker.js', here: async () => run }), list = [{ store: s, tf: '1h' }], sample = flat(rows, 700, 730);
  const want = (await search(list, pool, sample, () => {})).hits.map(h => h.i);
  let now = 0, most = 0, loads = 0;
  env.how = async body => { if (typeof body !== 'string') { loads++; most = Math.max(most, ++now); await new Promise(setImmediate); now--; } return new Response(body); };
  const fresh = () => { shelf.clear(); most = loads = 0; };
  fresh(); assert.deepEqual((await search(list, here, sample, () => {})).hits.map(h => h.i), want); // Node không có Worker nên việc chạy ngay tại chỗ
  assert.deepEqual([most, loads], [1, 6], 'mỗi lúc một khối');
  fresh(); const stop = new AbortController(), job = search(list, here, sample, done => { if (done) stop.abort(); }, stop.signal);
  await assert.rejects(job, { name: 'AbortError' });
  await new Promise(ok => setTimeout(ok, 50)); assert.ok(loads <= 2, `dừng rồi mà vẫn tải ${loads} khối`);
  let made = 0;
  const lively = class { constructor() { made++; } terminate() {} postMessage({ id, op, args }) { run({ op, args }).then(ok => this.onmessage({ data: { id, ok } })); } };
  const dead = class { constructor() { made++; setImmediate(() => this.onerror({})); } terminate() {} postMessage() {} }; // tệp worker tải hỏng: trình duyệt báo sau khi đã giao việc
  try {
    for (const kind of [dead, lively]) {
      globalThis.Worker = kind; made = 0; fresh();
      assert.deepEqual((await search(list, here, sample, () => {})).hits.map(h => h.i), want);
      assert.deepEqual([made, most], [3, kind === dead ? 1 : 6]); // mỗi worker tải sẵn việc kế tiếp
    }
  } finally { delete globalThis.Worker; }
});

test('hủy Store.range() và pull() bằng AbortSignal: dừng ngay, không làm hỏng bộ nhớ đệm dùng chung', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900);
  let release, waiting = false;
  const gate = new Promise(ok => { release = ok; });
  env.how = async body => { waiting = true; await gate; return new Response(body); };

  const stop = new AbortController();
  const canceled = s.range('1h', 100, 20, stop.signal);
  const sibling = s.range('1h', 100, 20);
  while (!waiting) await new Promise(setImmediate);
  stop.abort();
  await assert.rejects(canceled, { name: 'AbortError' }, 'lượt bị hủy phải dừng ngay');
  release();
  const got = await sibling;
  assert.deepEqual([...got.px], flat(rows, 100, 120), 'lượt dùng chung cùng khối vẫn đọc đủ dữ liệu');

  // pull() bị hủy giữa chừng không được thử lại lần hai.
  let tries = 0;
  env.how = (body, { signal }) => {
    tries++;
    return new Response(new ReadableStream({
      start(c) { signal.addEventListener('abort', () => c.error(signal.reason)); },
    }));
  };
  const stopNet = new AbortController();
  const netJob = pull(s.url('1h', 1), { signal: stopNet.signal });
  await new Promise(setImmediate);
  stopNet.abort();
  await assert.rejects(netJob, { name: 'AbortError' });
  assert.equal(tries, 1, 'pull() bị AbortSignal hủy không được retry');
});

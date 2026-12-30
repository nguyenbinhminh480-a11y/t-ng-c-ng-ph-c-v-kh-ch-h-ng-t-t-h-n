// Kho nến khi mọi thứ không suôn sẻ: máy chủ vừa có bản mới, tệp và danh mục lệch nhau, mạng nghẽn, giá rất lớn.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance } from './fake-binance.js';
import { candles, edition, pack, START, HOUR } from './fake-store.js';
import { allScores, best } from './oracle.js';
import { shelf, boxes, disk, other } from './fake-browser.js';

// Máy chủ mà bài kiểm thử đổi được từng phần.
let menu, files, sea, asked = [], how = body => new Response(body), visits = 0;
const tick = performance.now.bind(performance);
performance.now = () => tick() + visits * 36e5; // mỗi lần mở trang cách nhau một giờ, để trang hỏi lại giờ sàn của bài đó
globalThis.fetch = async (u, init = {}) => {
  u = new URL(u); asked.push(u.pathname);
  if (u.hostname === 'data-api.binance.vision') { const { status, body } = sea.reply(u); return Response.json(body, { status }); }
  if (u.pathname.endsWith('manifest.json')) return how(JSON.stringify(menu), init);
  const f = files[u.pathname.replace('/data/', '')];
  return f ? how(f, init) : new Response('', { status: 404 });
};
const { Store } = await import('../web/js/service/store.js');
const { decode } = await import('../web/js/core/codec.js');
const { contextMeta } = await import('../web/js/core/score.js');
const { Pool } = await import('../web/js/service/pool.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const { pull } = await import('../web/js/io/net.js');
const { now: exchangeNow } = await import('../web/js/io/binance.js');
const { stopwatch, notes } = await import('../web/js/service/journal.js');
const pool = { run: async (op, args) => run({ op, args: args() }), stop() {} };

let name = 0;
// Trang vừa mở khi máy chủ đang có bản dài opened; sàn đang ở nến thứ rows.length.
async function visit(rows, opened) {
  const e = edition(rows.slice(0, opened)); serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; asked = []; visits++; how = body => new Response(body);
  sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR + 5000);
  sea.paint['BTC/1h'] = { from: 0, px: rows.flat().map(v => v / 100) };
  return (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC;
}
const serve = (menuOf, filesOf = menuOf) => { menu = menuOf.manifest; files = filesOf.files; };
const flat = (rows, a, b) => rows.slice(a, b).flat();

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
  how = async body => { if (slow-- > 0) await gate; return new Response(body); };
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
  sea.now = () => START + 1200 * HOUR + 5000;
  await s2.refresh('1h');
  assert.equal(s2.count('1h'), 1200);
  await new Promise(ok => setTimeout(ok, 20));
  serve(edition(rows2.slice(0, 1100)));
  await s2.range('1h', 990, 20);
  assert.equal(s2.tf['1h'].count, 1100, 'danh mục phải đã dài lên 1100');
  sea.now = () => START + 1300 * HOUR + 5000;
  visits++; // sang mốc giờ mới để đo lại giờ sàn
  await s2.refresh('1h');
  assert.equal(s2.count('1h'), 1300);
  await new Promise(ok => setTimeout(ok, 20));
  const saved2 = boxes.tail.get('BTC/1h');
  assert.equal(saved2?.t, s2.timeOf('1h', 1100), 'IndexedDB phải cập nhật mốc đầu sang 1100 dù độ dài phần nối vẫn là 200');
  assert.deepEqual([...saved2.px], flat(rows2, 1100, 1300), 'IndexedDB phải chứa đủ 100 nến mới 1200..1299');
  // Mở lại khi mất mạng: 100 nến mới 1200..1299 phải còn nguyên.
  sea.status = 500;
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
  files = wrong.files;
  await assert.rejects(s.range('1h', 10, 5), /đang được cập nhật/);
});

test('bản lưu trong máy bị cụt hoặc hỏng thì tải lại', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900), [a, b] = [0, 1].map(k => s.url('1h', k));
  shelf.set(a, pack(rows.slice(0, 300))); shelf.set(b, Buffer.from('không phải tệp nến'));
  assert.deepEqual([...(await s.range('1h', 480, 40)).px], flat(rows, 480, 520));
  await new Promise(ok => setTimeout(ok, 20)); // ghi bản lưu là việc chạy ngầm
  assert.deepEqual([shelf.get(a), shelf.get(b)], Object.values(files), 'bản lưu được thay bằng bản đúng');
});

test('đang tải thì mạng nghẽn: bỏ sau 20 giây im lặng rồi thử lại, vẫn nghẽn thì nói rõ', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const rest = async () => { for (let i = 0; i < 40; i++) await new Promise(setImmediate); };
  const rows = candles(900, 6e6), s = await visit(rows, 900);
  const hang = (body, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 100)); signal.addEventListener('abort', () => c.error(signal.reason)); } }));
  let tries = 0, ended = null;
  how = (body, init) => tries++ ? new Response(body) : hang(body, init);
  let job = s.range('1h', 100, 20).then(r => { ended = r; });
  await rest(); mock.timers.tick(19000); await rest(); assert.equal(tries, 1, 'chưa tới 20 giây thì cứ chờ');
  for (let k = 0; k < 4; k++) { mock.timers.tick(1500); await rest(); }
  await job; assert.equal(tries, 2); assert.deepEqual([...ended.px], flat(rows, 100, 120));
  how = hang; ended = null;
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
  serve(e); shelf.clear(); how = body => new Response(body); sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, wrong = [], range = s.range.bind(s), again = new Set(); let n = 0;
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
    serve(e); shelf.clear(); boxes.tail?.clear(); visits++; how = body => new Response(body);
    sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR + 5000); sea.paint['BTC/1h'] = { from: 0, px: rows.flat().map(v => v / 100) };
    const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, range = s.range.bind(s);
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
  serve(e); shelf.clear(); how = body => new Response(body); sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, wrong = [];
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
    serve(e); shelf.clear(); boxes.tail?.clear(); how = body => new Response(body); sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); sea.status = 500;
    const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC;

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
  how = async body => { if (typeof body === 'string') { waiting = true; await gate; } return new Response(body); }; // danh mục về chậm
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
  how = async body => { if (typeof body !== 'string') { loads++; most = Math.max(most, ++now); await new Promise(setImmediate); now--; } return new Response(body); };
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
  how = async body => { waiting = true; await gate; return new Response(body); };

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
  how = (body, { signal }) => {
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
  how = () => {
    tries++;
    // Phản hồi hợp lệ nhưng body là null (chẳng hạn Response giả lập / proxy không trả ReadableStream).
    return { ok: true, status: 200, body: null, arrayBuffer: async () => payload.buffer.slice(0) };
  };
  const got = await pull(s.url('1h', 0));
  assert.deepEqual([...got], [...payload], 'phải đọc đủ byte qua arrayBuffer() khi res.body=null');
  assert.equal(tries, 1, 'không được thất bại giả và thử lại khi res.body=null');

  // HTTP 204 No Content có res.body === null: phải trả về mảng rỗng ngay ở lượt đầu, không văng TypeError.
  tries = 0;
  how = () => { tries++; return new Response(null, { status: 204 }); };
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
    how = makeRes;
    await assert.rejects(
      Store.open(new URL(`http://kho${name++}.test/data/`)),
      err => err instanceof Error && !(err instanceof SyntaxError) && !(err instanceof TypeError) && /Danh mục dữ liệu nến không hợp lệ/.test(err.message),
      'Store.open() không được để lọt SyntaxError/TypeError thô hay chấp nhận danh mục rỗng/hỏng',
    );
  }

  // Khi đang chạy bình thường mà gặp stale rồi tải phải manifest.json hỏng: báo lỗi rõ và giữ nguyên trạng thái Store cũ.
  const prevBuilt = s.built, prevCount = s.tf['1h'].count;
  files = {}; // kích hoạt 404 -> stale -> renew()
  how = () => new Response('<html>502 Bad Gateway</html>', { status: 200 });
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
  serve(e); shelf.clear(); boxes.tail?.clear(); how = body => new Response(body); sea = new FakeBinance(e.manifest, () => START); sea.status = 500;
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, of = tf => s.tf[tf].blocks.filter((_, k) => shelf.has(s.url(tf, k))).length, find = tf => search([{ store: s, tf }], pool, flat(rows, 700, 730), () => {});
  disk.quota = Infinity; await find('1h'); assert.equal(of('1h'), 6);
  disk.quota = Math.round(s.bytes('1h') * 1.5); await find('2h'); // còn chỗ cho nửa số khối
  assert.equal(of('2h'), 6); assert.equal(s.left(['2h']), 0); assert.ok(of('1h') >= 2 && of('1h') < 6, `giữ lại ${of('1h')} khối của khung kia`);
  disk.quota = Infinity;
});

test('danh mục hỏng hay thiếu: nói rõ bằng tiếng Việt, không mở kho', async () => {
  const { manifest } = edition(candles(900, 6e6)), open = () => Store.open(new URL(`http://kho${name++}.test/data/`), ['1h']), t = () => structuredClone(manifest), edit = f => { const m = t(); f(m.assets.BTC.tf['1h'], m); return m; };
  how = body => new Response(body); files = {};
  const wrongs = { 'trang báo lỗi thay cho danh mục': '<html>404</html>', 'rỗng': '', 'chữ null': 'null', 'thiếu đồng': { ...t(), assets: {} }, 'đồng trống': { ...t(), assets: { BTC: {} } }, 'thiếu khung': edit((x, m) => { m.assets.BTC.tf = { '2h': x }; }),
    'thiếu một khối': edit(x => { x.blocks.pop(); }), 'số nến lẻ': edit(x => { x.count = 900.5; }), 'giá đóng bằng 0': edit(x => { x.close = 0; }), 'tệp trỏ ra ngoài': edit(x => { x.blocks[0].file = '//la.example/x.bin'; }), 'mã băm lạ': edit(x => { x.blocks[1].hash = 'zz'; }), 'tên đồng là một đoạn HTML': edit((_, m) => { m.assets['<img src=x onerror=alert(1)>'] = m.assets.BTC; }), 'tên đồng trùng tên có sẵn của JavaScript': edit((_, m) => { m.assets.constructor = m.assets.BTC; }), 'tên khung lạ': edit((x, m) => { m.assets.BTC.tf['1h<script>'] = x; }), 'thiếu cỡ khối': edit((_, m) => { delete m.block; }),
    'thiếu format': edit((_, m) => { delete m.format; }), 'idle âm': edit(x => { x.idle = -1; }), 'idle lớn hơn count': edit(x => { x.idle = x.count + 1; }), 'end sai': edit(x => { x.end += 1; }), 'trùng tên tệp khối': edit(x => { x.blocks[1].file = x.blocks[0].file; }), 'step bằng 0 ở 1h': edit(x => { x.step = 0; }), 'step khác 0 ở 1M': edit((x, m) => { m.assets.BTC.tf['1M'] = { ...x }; }), 'seam khi binanceFrom bằng 0': edit((x, m) => { m.assets.ETH = { digits: 2, tf: { '1h': { ...x, binanceFrom: 0, seam: [10, 12, 9, 11], blocks: x.blocks.map(b => ({ ...b, file: b.file.replace('btc/', 'eth/') })) } } }; }) };
  for (const [what, m] of Object.entries(wrongs)) {
    const text = typeof m === 'string' ? m : JSON.stringify(m);
    how = body => new Response(typeof body === 'string' ? text : body); menu = {};
    await assert.rejects(open(), /^Error: Danh mục dữ liệu nến không hợp lệ/, what);
  }
  // seam không còn gán cứng cho BTC: đồng khác BTC có binanceFrom > 0 vẫn hợp lệ; trường JSON thừa ngoài lược đồ phát cảnh báo vào journal.js.
  const withSeamAndExtra = edit((x, m) => {
    m.extraRoot = 1;
    m.assets.ETH = { digits: 2, extraAsset: true, tf: { '1h': { ...x, binanceFrom: 1, seam: [10, 12, 9, 11], blocks: x.blocks.map(b => ({ ...b, file: b.file.replace('btc/', 'eth/') })) } } };
  });
  how = body => new Response(typeof body === 'string' ? JSON.stringify(withSeamAndExtra) : body); menu = {};
  const opened = await open();
  assert.ok(opened.ETH, 'seam trên đồng khác BTC có binanceFrom > 0 phải được chấp nhận');
  assert.ok(notes().some(l => l.bad && l.text.includes('extraRoot')), 'trường JSON thừa ngoài lược đồ phải ghi cảnh báo vào journal.js');
  how = body => new Response(body); menu = manifest; await open();
});

test('không lấy được danh mục thì mở kho bằng danh mục lần trước: đúng từng nến, và không phải chờ; máy chủ đổi cách ghi thì nói rõ', async () => {
  const rows = candles(900, 6e6), s = await visit(rows, 900); await s.range('1h', 0, 900); await new Promise(ok => setTimeout(ok, 20));
  const reopen = async () => { asked = []; visits++; return (await Store.open(new URL(s.base))).BTC; }, text = JSON.stringify(menu);
  for (const [what, answer] of Object.entries({ 'mất mạng': () => { throw new TypeError('Failed to fetch'); }, 'máy chủ trả trang lỗi': () => new Response('<html>502</html>'), 'lỗi 503': () => new Response('', { status: 503 }) })) {
    how = answer; const t = tick(), off = await reopen();
    assert.equal(off.count('1h'), 900, what); assert.ok(tick() - t < 500, `${what}: mở mất ${Math.round(tick() - t)} ms`); assert.equal(asked.length, 1, what);
    assert.deepEqual([...(await off.range('1h', 700, 200)).px], flat(rows, 700, 900), what); assert.deepEqual(asked.filter(p => p.endsWith('.bin')), [], `${what}: nến lấy từ máy`);
  }
  how = () => new Promise(() => {}); mock.timers.enable({ apis: ['setTimeout'] }); // mạng treo: chờ 6 giây rồi thôi
  try { let got = null; const job = reopen().then(x => { got = x; }); for (let k = 0; k < 6; k++) { await new Promise(ok => setImmediate(ok)); await new Promise(ok => setImmediate(ok)); assert.ok(!got, `bỏ cuộc sau ${k} giây`); mock.timers.tick(1000); } await job; assert.equal(got.count('1h'), 900); } finally { mock.timers.reset(); }
  how = () => new Response(text.replace('"format":2', '"format":3')); await assert.rejects(reopen(), { code: 'old', message: /đổi cách ghi.*Hãy tải lại trang/ });
  how = body => new Response(body); assert.equal((await reopen()).count('1h'), 900);
});

test('phần nến nối từ sàn được giữ trên máy: mở lại chỉ hỏi phần mới, mất mạng vẫn có, hỏng hay không liền thì bỏ', async () => {
  const rows = candles(4600, 6e6), reopen = async () => { asked = []; return (await Store.open(new URL(menu.base))).BTC; }, asks = () => asked.filter(p => p.endsWith('/klines')).length;
  const s = await visit(rows, 1000); menu.base = `http://kho${name - 1}.test/data/`;
  await s.refresh('1h'); assert.equal(asks(), 4, 'lần đầu: 3.600 nến là 4 lần hỏi');
  await new Promise(ok => setTimeout(ok, 20)); // ghi xuống máy là việc chạy ngầm
  const again = await reopen(); await again.refresh('1h');
  assert.equal(asks(), 1); assert.deepEqual([...(await again.range('1h', 900, 3700)).px], flat(rows, 900, 4600));
  sea.status = 500; const off = await reopen(); await off.refresh('1h').catch(() => {});
  assert.equal(off.count('1h'), 4600); assert.deepEqual([...(await off.range('1h', 4590, 10)).px], flat(rows, 4590, 4600)); sea.status = 200;
  // Kho có bản dài hơn: phần đã nằm trong tệp thì thôi.
  const { base } = menu; serve(edition(rows.slice(0, 3000))); menu.base = base;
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
  const rows = candles(4600, 6e6), s = await visit(rows, 1000), reply = sea.reply.bind(sea);
  sea.reply = u => u.pathname.endsWith('/time') ? { status: 200, body: { serverTime: START + 1200 * HOUR + 5000 } } : asked.length > 50 ? assert.fail('hỏi mãi') : reply(u);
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

test('Store: chặn khoảng trống vượt trần MAX_GAP (C-2), giữ tín hiệu full từ load() (M-2) và bỏ tail có nến idle không phẳng (L-2)', async () => {
  // 1. C-2: sàn trả 1 nến cách xa 100.000 ô -> từ chối trước khi điền nến phẳng giả hay ghi IndexedDB.
  const rows = candles(600, 6e6), s = await visit(rows, 500), prevFetch = globalThis.fetch;
  const farSlot = 100_500, farTime = START + farSlot * HOUR;
  try {
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json([[farTime, '60000.00', '60100.00', '59900.00', '60050.00', '1', farTime + HOUR - 1]]);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s.refresh('1h'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(s.count('1h'), 500, 'không được ghi thêm nến phẳng giả vào bộ nhớ');
    assert.equal(boxes.tail?.get('BTC/1h'), undefined, 'không được ghi tail hỏng xuống IndexedDB');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 2. M-2: Store.load() truyền nguyên giá trị kept='full' sang Shelf.note().
  const noted = [];
  s.open = async () => ({ kept: 'full', runs: [{ px: new Int32Array(0), idle: new Uint8Array(0) }] });
  s.shelf = { has: () => false, near: () => false, note: (u, kept) => noted.push([u, kept]) };
  await s.load('1h', 0, 0, 0);
  await new Promise(ok => setImmediate(ok));
  assert.equal(noted.length, 1);
  assert.equal(noted[0][1], 'full');

  // 3. L-2: tail trong IndexedDB có nến đánh dấu idle=1 nhưng OHLC không phẳng ở giá đóng trước -> bị bỏ qua.
  const reopened = await visit(rows, 500);
  const prevClose = reopened.tf['1h'].close;
  boxes.tail.set('BTC/1h', {
    t: reopened.timeOf('1h', 500), digits: 2,
    px: Int32Array.of(prevClose, prevClose + 100, prevClose, prevClose),
    idle: Uint8Array.of(1),
  });
  await reopened.recall('1h');
  assert.equal(reopened.tail['1h'].idle.length, 0);
});

test('Store.#pull(): chặn 50 nến 1m cách nhau đúng 10.000 ô (MAX_GAP cộng dồn), không ghi IndexedDB và giữ nguyên count', async () => {
  const MIN = 60_000, START_1M = Date.UTC(2017, 7, 17, 4, 0, 0), rows = candles(500, 6e6);
  const e = edition(rows);
  const tf1m = e.manifest.assets.BTC.tf['1h'];
  e.manifest.assets.BTC.tf = { '1m': { ...tf1m, start: START_1M, step: MIN, end: START_1M + tf1m.count * MIN, blocks: tf1m.blocks.map(b => ({ ...b, file: b.file.replace('1h', '1m') })) } };
  for (const k of Object.keys(e.files)) { e.files[k.replace('1h', '1m')] = e.files[k]; delete e.files[k]; }
  serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; asked = []; visits++; how = body => new Response(body);
  sea = new FakeBinance(e.manifest, () => START_1M + 1_000_000 * MIN);
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`), ['1m'])).BTC;
  const origSet = boxes.tail.set.bind(boxes.tail), writes = [];
  boxes.tail.set = (k, v) => { writes.push(k); return origSet(k, v); };
  const prevFetch = globalThis.fetch;
  try {
    const spaced = Array.from({ length: 50 }, (_, idx) => {
      const t = START_1M + (500 + (idx + 1) * 10_000) * MIN;
      return [t, '60000.00', '60100.00', '59900.00', '60050.00', '1', t + MIN - 1];
    });
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) return Response.json(spaced);
      return prevFetch(u, init);
    };
    await assert.rejects(s.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(s.count('1m'), 500, 'không được chèn nến phẳng giả khi tổng gap vượt MAX_GAP');
    assert.equal(writes.length, 0, 'không được ghi IndexedDB khi bị từ chối');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet;
  }
});

test('Store.#pull(): lỗi vượt MAX_GAP ở trang 2 hoàn nguyên nguyên tử t.px/t.idle/t.form và không ghi IndexedDB', async () => {
  const MIN = 60_000, START_1M = Date.UTC(2017, 7, 17, 4, 0, 0), rows = candles(500, 6e6);
  const row = slotIdx => { const t = START_1M + slotIdx * MIN; return [t, '60000.00', '60100.00', '59900.00', '60050.00', '1', t + MIN - 1]; };
  const open1m = async () => {
    const e = edition(rows);
    const tf1m = e.manifest.assets.BTC.tf['1h'];
    e.manifest.assets.BTC.tf = { '1m': { ...tf1m, start: START_1M, step: MIN, end: START_1M + tf1m.count * MIN, blocks: tf1m.blocks.map(b => ({ ...b, file: b.file.replace('1h', '1m') })) } };
    for (const k of Object.keys(e.files)) { e.files[k.replace('1h', '1m')] = e.files[k]; delete e.files[k]; }
    serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; asked = []; visits++; how = body => new Response(body);
    sea = new FakeBinance(e.manifest, () => START_1M + 1_000_000 * MIN);
    return (await Store.open(new URL(`http://kho${name++}.test/data/`), ['1m'])).BTC;
  };

  // Kịch bản A: page 1 (999 nến liên tiếp + khoảng trống 10.000 = MAX_GAP), page 2 (khoảng trống 1 -> tổng 10.001).
  const s1 = await open1m();
  const origSet1 = boxes.tail.set.bind(boxes.tail), writes1 = [], starts1 = [];
  boxes.tail.set = (k, v) => { writes1.push(k); return origSet1(k, v); };
  const prevFetch = globalThis.fetch;
  try {
    let call = 0;
    const page1 = [...Array.from({ length: 999 }, (_, idx) => row(500 + idx)), row(500 + 999 + 10_000)];
    const page2 = [row(500 + 999 + 10_000 + 2)];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        starts1.push(Number(url.searchParams.get('startTime')));
        call++;
        if (call === 1 || call === 3) return Response.json(page1);
        return Response.json(page2);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s1.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(writes1.length, 0, 'lượt 1: không được ghi IndexedDB');
    assert.equal(s1.count('1m'), 500, 'lượt 1: phải hoàn nguyên count về đúng 500');
    assert.equal(s1.tail['1m'].px.length, 0, 'lượt 1: t.px phải rỗng');
    assert.equal(s1.tail['1m'].idle.length, 0, 'lượt 1: t.idle phải rỗng');
    assert.equal(s1.tail['1m'].form, null, 'lượt 1: t.form phải null');

    // Gọi refresh() lần 2 phải bắt đầu lại đúng từ mốc 500, không cộng dồn tiếp.
    await assert.rejects(s1.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(starts1[2], START_1M + 500 * MIN, 'lượt 2: phải hỏi lại từ nến 500');
    assert.equal(writes1.length, 0, 'lượt 2: vẫn không được ghi IndexedDB');
    assert.equal(s1.count('1m'), 500, 'lượt 2: vẫn giữ nguyên count = 500');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet1;
  }

  // Kịch bản B: page 1 (khoảng trống 6.000), page 2 (khoảng trống 4.001 -> tổng 10.001).
  const s2 = await open1m();
  const origSet2 = boxes.tail.set.bind(boxes.tail), writes2 = [];
  boxes.tail.set = (k, v) => { writes2.push(k); return origSet2(k, v); };
  try {
    let call = 0;
    const page1 = [...Array.from({ length: 999 }, (_, idx) => row(500 + idx)), row(500 + 999 + 6_000)];
    const page2 = [row(500 + 999 + 6_000 + 1 + 4_001)];
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && url.pathname.endsWith('/klines')) {
        return Response.json(++call === 1 ? page1 : page2);
      }
      return prevFetch(u, init);
    };
    await assert.rejects(s2.refresh('1m'), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.equal(writes2.length, 0, '6000+4001: không được ghi IndexedDB');
    assert.equal(s2.count('1m'), 500, '6000+4001: phải hoàn nguyên count về đúng 500');
    assert.equal(s2.tail['1m'].px.length, 0, '6000+4001: t.px phải rỗng');
    assert.equal(s2.tail['1m'].idle.length, 0, '6000+4001: t.idle phải rỗng');
    assert.equal(s2.tail['1m'].form, null, '6000+4001: t.form phải null');
  } finally {
    globalThis.fetch = prevFetch;
    boxes.tail.set = origSet2;
  }
});

test('tầng mạng và lưu trữ cục bộ: huỷ luồng đọc an toàn, tự phục hồi khi lỗi đọc Cache/IndexedDB và không đóng băng prefs sau lỗi quota', async () => {
  const { pull } = await import('../web/js/io/net.js');
  const prefs = await import('../web/js/io/prefs.js');

  // 1. net.pull(): hủy tín hiệu giữa lúc đọc stream phải hủy ngay body.cancel() và ném đúng abort reason.
  let canceled = false;
  const ac = new AbortController();
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(new ReadableStream({
      start() {},
      cancel() { canceled = true; },
    }), { status: 200 });
    const job = pull('http://kho-abort.test/stream.bin', { signal: ac.signal }, false);
    await new Promise(ok => setImmediate(ok));
    const reason = new Error('người dùng huỷ');
    ac.abort(reason);
    await assert.rejects(job, err => err === reason);
    assert.equal(canceled, true, 'huỷ luồng phải gọi body.cancel() để giải phóng kết nối');

    // Tín hiệu đã bị huỷ sẵn từ trước: không gọi fetch và ném đúng abort reason.
    let fetchCalled = 0;
    globalThis.fetch = async () => { fetchCalled++; return new Response('ok', { status: 200 }); };
    const preReason = new Error('đã huỷ sẵn');
    await assert.rejects(pull('http://kho-abort.test/pre.bin', { signal: AbortSignal.abort(preReason) }, true), err => err === preReason);
    assert.equal(fetchCalled, 0, 'tín hiệu đã huỷ sẵn không được gọi fetch');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // 2. blocks.kept(): bản lưu trong Cache Storage lỗi đọc đĩa (arrayBuffer ném lỗi) phải tự xóa và tải lại sạch.
  const rows = candles(600, 6e6), s = await visit(rows, 500);
  await s.range('1h', 0, 50); // nạp khối 0 vào Cache Storage
  const blkUrl = s.url('1h', 0);
  assert.ok(shelf.has(blkUrl), 'khối 0 phải đã có trong Cache Storage');
  const origArrBuf = Response.prototype.arrayBuffer;
  let diskFaults = 0;
  try {
    Response.prototype.arrayBuffer = function (...args) {
      if (diskFaults++ === 0) return Promise.reject(new DOMException('Disk read error', 'UnknownError'));
      return origArrBuf.apply(this, args);
    };
    const askedBefore = asked.length;
    const recovered = await s.range('1h', 0, 50);
    assert.deepEqual([...recovered.px], flat(rows, 0, 50), 'lỗi đọc đĩa Cache phải tự tải lại đúng nến');
    assert.ok(asked.length > askedBefore, 'lỗi đọc đĩa Cache phải gọi lại mạng thay vì văng lỗi');
  } finally {
    Response.prototype.arrayBuffer = origArrBuf;
  }

  // 3. prefs.set(): mặc định fail-closed khi chưa unlock; sau khi unlock bỏ qua undefined và không đầu độc cache khi localStorage báo hết chỗ tạm thời.
  const prevStorage = globalThis.localStorage;
  const saved = new Map();
  let failOnce = true;
  try {
    globalThis.localStorage = {
      get length() { return saved.size; },
      key: i => [...saved.keys()][i] ?? null,
      getItem: k => saved.get(k) ?? null,
      removeItem: k => { saved.delete(k); },
      setItem: (k, v) => {
        if (failOnce) { failOnce = false; throw new DOMException('Quota exceeded', 'QuotaExceededError'); }
        saved.set(k, String(v));
      },
    };
    prefs.lock();
    prefs.set('test_locked', 99);
    assert.equal(saved.size, 0, 'khi chưa mở khoá (fail-closed) không được ghi bản rõ xuống localStorage');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await prefs.unlock(key);
    prefs.set('test_undef', undefined);
    await prefs.flush();
    assert.equal(saved.size, 0, 'undefined không được ghi thành chuỗi "undefined"');
    prefs.set('test_retry', 42);
    await prefs.flush();
    assert.equal(saved.has('nen.test_retry'), false, 'lần đầu lỗi quota chưa ghi được');
    prefs.set('test_retry', 42);
    await prefs.flush();
    assert.ok(saved.get('nen.test_retry')?.startsWith('v1:'), 'lần sau cùng giá trị phải thử ghi mã hoá lại và thành công');
  } finally {
    prefs.lock();
    globalThis.localStorage = prevStorage;
  }

  // 4. Store.#remember(): khi db.put thất bại tạm thời, t.kept phải hoàn nguyên để lần sau ghi lại được.
  const s2 = await visit(rows, 500);
  const origSet = boxes.tail.set.bind(boxes.tail);
  let putAttempts = 0;
  try {
    boxes.tail.set = (k, v) => {
      if (putAttempts++ === 0) throw new DOMException('Transient IDB error', 'AbortError');
      return origSet(k, v);
    };
    await s2.refresh('1h');
    await new Promise(ok => setTimeout(ok, 20));
    assert.equal(boxes.tail.get('BTC/1h'), undefined, 'lần ghi 1 thất bại nên chưa có trong IndexedDB');
    assert.equal(s2.tail['1h'].kept, 0, 't.kept phải hoàn nguyên sau lỗi db.put');
    await s2.refresh('1h');
    await new Promise(ok => setTimeout(ok, 20));
    assert.ok(boxes.tail.get('BTC/1h'), 'lần gọi kế tiếp phải thử ghi lại và lưu thành công vào IndexedDB');
  } finally {
    boxes.tail.set = origSet;
  }
});

test('Shelf.destroy() tháo listener BroadcastChannel shelf để kệ cũ không xoá nhầm khối .bin mới của bản hiện hành', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const base = 'https://shelf-test.local/data/';
  const urlV1 = `${base}btc/1h-00.bin?h=hashv1`;
  const urlV2 = `${base}btc/1h-00.bin?h=hashv2`;

  shelf.clear();
  const shelfV1 = new Shelf(base);
  const shelfV2 = new Shelf(base);
  let v1Changes = 0;
  let v2Changes = 0;
  shelfV1.onChange = () => { v1Changes++; };
  shelfV2.onChange = () => { v2Changes++; };

  await shelfV1.look(new Map([[urlV1, 1024]]));
  await shelfV2.look(new Map([[urlV2, 2048]]));
  assert.equal(typeof shelfV1.destroy, 'function', 'Shelf phải có destroy() để huỷ listener BroadcastChannel');

  // Huỷ kệ V1 (lũy đẳng) sau khi chuyển sang kho V2, rồi nạp khối V2 vào CacheStorage và phát tín hiệu từ tab khác.
  shelfV1.destroy();
  shelfV1.destroy();
  shelf.set(urlV2, Buffer.from([1, 2, 3, 4]));

  other('shelf');
  for (let i = 0; i < 6; i++) await new Promise(ok => setImmediate(ok));

  assert.equal(shelf.has(urlV2), true, 'Shelf V1 đã destroy() không được chạy prune() xoá mất khối .bin mới của V2 trong CacheStorage');
  assert.equal(v1Changes, 0, 'Shelf V1 đã destroy() không được gọi lại onChange');
  assert.equal(v2Changes, 1, 'Shelf V2 đang hoạt động vẫn phải cập nhật đúng 1 lần');
  assert.equal(shelfV2.has(urlV2), true);

  shelfV2.destroy();
});

test('Store.load(): cô lập hàng đợi gộp microtask giữa các thực thể Store khác nhau và giữ nguyên gộp trong cùng một Store', async () => {
  const rows = candles(600, 6e6);
  const storeA = await visit(rows, 500);
  const storeB = (await Store.open(new URL(storeA.base))).BTC;
  const blockUrl = storeA.url('1h', 0);
  assert.equal(storeB.url('1h', 0), blockUrl, 'hai thực thể Store phải trỏ tới cùng một URL khối');

  const makeRun = ({ a, z, first }) => ({
    first,
    px: Int32Array.from(flat(rows, a, z)),
    idle: new Uint8Array(z - a),
  });

  // 1. storeA thuộc phiên cũ có worker bị dừng (AbortError) không được làm hỏng storeB đang mở song song cùng tick.
  let openACalls = 0, openBCalls = 0;
  const notedA = [], notedB = [];
  storeA.open = async () => { openACalls++; throw new DOMException('Đã dừng', 'AbortError'); };
  storeA.shelf = { has: () => false, near: () => false, note: (u, kept) => notedA.push([u, kept]) };
  storeB.open = async (_part, spans) => { openBCalls++; return { kept: 'full', runs: spans.map(makeRun) }; };
  storeB.shelf = { has: () => false, near: () => false, note: (u, kept) => notedB.push([u, kept]) };

  const [resA, resB] = await Promise.allSettled([
    storeA.load('1h', 0, 0, 10),
    storeB.load('1h', 0, 20, 30),
  ]);
  await new Promise(ok => setImmediate(ok));

  assert.equal(resA.status, 'rejected', 'storeA phải bị từ chối bởi AbortError của chính nó');
  assert.equal(resA.reason?.name, 'AbortError');
  assert.equal(resB.status, 'fulfilled', 'storeB không được bị kéo chết theo storeA cùng URL');
  assert.deepEqual([...resB.value.px], flat(rows, 20, 30));
  assert.equal(openACalls, 1);
  assert.equal(openBCalls, 1, 'storeB phải gọi đúng hàm open() của chính nó');
  assert.deepEqual(notedA, []);
  assert.deepEqual(notedB, [[blockUrl, 'full']], 'storeB.shelf.note() phải nhận đúng kết quả kept của storeB');

  // 2. Hai Store cùng thành công trong cùng tick: mỗi Store phải tự cập nhật Shelf của riêng mình.
  notedA.length = 0; notedB.length = 0;
  openACalls = 0; openBCalls = 0;
  storeA.open = async (_part, spans) => { openACalls++; return { kept: true, runs: spans.map(makeRun) }; };
  storeB.open = async (_part, spans) => { openBCalls++; return { kept: 'full', runs: spans.map(makeRun) }; };

  const [okA, okB] = await Promise.all([
    storeA.load('1h', 0, 5, 15),
    storeB.load('1h', 0, 25, 35),
  ]);
  await new Promise(ok => setImmediate(ok));

  assert.deepEqual([...okA.px], flat(rows, 5, 15));
  assert.deepEqual([...okB.px], flat(rows, 25, 35));
  assert.equal(openACalls, 1);
  assert.equal(openBCalls, 1);
  assert.deepEqual(notedA, [[blockUrl, true]]);
  assert.deepEqual(notedB, [[blockUrl, 'full']]);

  // 3. Gộp nhiều lệnh load() trong cùng microtask trên CÙNG một thực thể Store vẫn chỉ gọi open() đúng 1 lần.
  let batchSpans = 0;
  openBCalls = 0;
  storeB.open = async (_part, spans) => {
    openBCalls++;
    batchSpans = spans.length;
    return { kept: true, runs: spans.map(makeRun) };
  };
  const [same1, same2] = await Promise.all([
    storeB.load('1h', 0, 0, 10),
    storeB.load('1h', 0, 40, 55),
  ]);
  assert.equal(openBCalls, 1, 'các lệnh load() cùng khối trên cùng một Store vẫn phải gộp vào 1 lần open()');
  assert.equal(batchSpans, 2);
  assert.deepEqual([...same1.px], flat(rows, 0, 10));
  assert.deepEqual([...same2.px], flat(rows, 40, 55));
});

test('blocks.js: ưu tiên OPFS (FileSystemSyncAccessHandle), tự sửa bản hỏng, dọn tệp dở khi hết chỗ và tự lùi về Cache Storage ở Safari ẩn danh', async () => {
  const { fetched, prune, drop } = await import('../web/js/io/blocks.js');
  const rows = candles(200, 6e6), e = edition(rows, { block: 200, overlap: 20 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const rawBytes = e.files[blk.file];
  const baseUrl = `http://opfs${name++}.test/data/`;
  const url = `${baseUrl}${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: 200 };

  const prevFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async u => {
    if (String(u) === url) { fetchCount++; return new Response(rawBytes); }
    return prevFetch(u);
  };

  /** Tạo cây OPFS giả lập trong bộ nhớ hỗ trợ cả FileSystemSyncAccessHandle lẫn getFile/createWritable. */
  const makeOpfs = ({ quota = Infinity, sync = true, failGetDir = null } = {}) => {
    const storeMap = new Map();
    let syncReads = 0, syncWrites = 0;
    const totalBytes = () => [...storeMap.values()].reduce((s, b) => s + b.byteLength, 0);
    const makeHandle = key => ({
      async getFile() {
        const cur = storeMap.get(key);
        if (!cur) throw new DOMException('Not found', 'NotFoundError');
        return { async arrayBuffer() { return cur.buffer.slice(cur.byteOffset, cur.byteOffset + cur.byteLength); } };
      },
      ...(sync ? {
        async createSyncAccessHandle() {
          let buf = storeMap.get(key) ? new Uint8Array(storeMap.get(key)) : new Uint8Array(0);
          return {
            getSize() { return buf.byteLength; },
            read(dst, opts = {}) {
              syncReads++;
              const at = opts.at ?? 0;
              const slice = buf.subarray(at, at + dst.byteLength);
              dst.set(slice);
              return slice.byteLength;
            },
            truncate(sz) { buf = buf.slice(0, sz); },
            write(src, opts = {}) {
              syncWrites++;
              const at = opts.at ?? 0;
              const prevLen = storeMap.get(key)?.byteLength ?? 0;
              const nextLen = Math.max(buf.byteLength, at + src.byteLength);
              if (totalBytes() - prevLen + nextLen > quota) throw new DOMException('Quota exceeded', 'QuotaExceededError');
              const out = new Uint8Array(nextLen);
              out.set(buf);
              out.set(src, at);
              buf = out;
              return src.byteLength;
            },
            flush() { storeMap.set(key, buf); },
            close() {},
          };
        },
      } : {
        async createWritable() {
          let pending = new Uint8Array(0);
          return {
            async write(src) {
              const prevLen = storeMap.get(key)?.byteLength ?? 0;
              if (totalBytes() - prevLen + src.byteLength > quota) throw new DOMException('Quota exceeded', 'QuotaExceededError');
              pending = new Uint8Array(src);
            },
            async close() { storeMap.set(key, pending); },
            async abort() { pending = new Uint8Array(0); },
          };
        },
      }),
    });
    const dir = {
      async getDirectoryHandle() { return dir; },
      async getFileHandle(key, opts) {
        if (!storeMap.has(key)) {
          if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
          storeMap.set(key, new Uint8Array(0));
        }
        return makeHandle(key);
      },
      async removeEntry(key) { storeMap.delete(key); },
      async *keys() { yield* storeMap.keys(); },
    };
    return {
      storeMap,
      stats: () => ({ syncReads, syncWrites }),
      getDirectory: async () => { if (failGetDir) throw failGetDir; return dir; },
    };
  };

  try {
    // 1. Ghi và đọc lại qua OPFS FileSystemSyncAccessHandle, không chạm Cache Storage.
    shelf.clear();
    const opfs = makeOpfs({ sync: true });
    globalThis.navigator.storage.getDirectory = opfs.getDirectory;
    const first = await fetched(part);
    assert.equal(first.kept, true);
    assert.equal(fetchCount, 1);
    assert.equal(opfs.storeMap.size, 1);
    assert.equal(shelf.size, 0, 'khi OPFS ghi được thì không ghi trùng sang Cache Storage');
    assert.equal(opfs.stats().syncWrites, 1);

    const second = await fetched(part);
    assert.equal(second.kept, true);
    assert.equal(fetchCount, 1, 'lần hai phải đọc thẳng từ OPFS');
    assert.equal(opfs.stats().syncReads, 1);

    // 2. Bản trên OPFS bị hỏng 1 byte -> tự xoá và tải lại bản nguyên vẹn.
    const [storedKey] = opfs.storeMap.keys();
    const broken = new Uint8Array(opfs.storeMap.get(storedKey));
    broken[20] ^= 0xff;
    opfs.storeMap.set(storedKey, broken);
    const repaired = await fetched(part);
    assert.equal(repaired.kept, true);
    assert.equal(fetchCount, 2, 'tệp hỏng trên OPFS phải bị xoá và tải lại');

    // 3. prune() giữ đúng tệp hợp lệ và xoá tệp cũ cùng base; drop() xoá sạch trên OPFS.
    const staleUrl = `${baseUrl}btc/1h-99.bin?h=0000000000000000`;
    opfs.storeMap.set(encodeURIComponent(staleUrl), new Uint8Array([1, 2, 3]));
    const have = await prune([url], baseUrl);
    assert.deepEqual([...have], [url]);
    assert.equal(opfs.storeMap.size, 1, 'prune() phải dọn tệp .bin cũ trên OPFS');
    await drop([url]);
    assert.equal(opfs.storeMap.size, 0, 'drop() phải xoá tệp trên OPFS');

    // 4. Hết chỗ trên OPFS (QuotaExceededError) -> dọn tệp dở và trả kept = 'full'.
    const tight = makeOpfs({ quota: 16, sync: true });
    globalThis.navigator.storage.getDirectory = tight.getDirectory;
    const fullRes = await fetched(part);
    assert.equal(fullRes.kept, 'full');
    assert.equal(tight.storeMap.size, 0, 'ghi dở bị QuotaExceededError phải được xoá sạch');

    // 5. Safari ẩn danh (getDirectory ném SecurityError) -> tự lùi sang Cache Storage 'nen'.
    shelf.clear();
    const privateMode = makeOpfs({ failGetDir: new DOMException('Blocked', 'SecurityError') });
    globalThis.navigator.storage.getDirectory = privateMode.getDirectory;
    const fb1 = await fetched(part);
    assert.equal(fb1.kept, true);
    assert.equal(shelf.has(url), true, 'khi OPFS bị chặn phải tự lùi sang Cache Storage');
    const prevCount = fetchCount;
    const fb2 = await fetched(part);
    assert.equal(fb2.kept, true);
    assert.equal(fetchCount, prevCount, 'đọc lại từ Cache Storage dự phòng không phải tải mạng');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

test('Shelf: khi thiếu chỗ ưu tiên bảo vệ khối nền nhẹ (1h > 5m > 1m) và dọn theo ít dùng / lâu nhất (LFU/LRU)', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const base = `http://tier${name++}.test/data/`;
  const u1h = `${base}btc/1h-00.bin?h=aaaaaaaaaaaaaaaa`;
  const u5m = `${base}btc/5m-00.bin?h=bbbbbbbbbbbbbbbb`;
  const u1mCold = `${base}btc/1m-00.bin?h=cccccccccccccccc`;
  const u1mHot = `${base}btc/1m-01.bin?h=dddddddddddddddd`;
  const uNew = `${base}eth/5m-00.bin?h=eeeeeeeeeeeeeeee`;

  shelf.clear();
  const sizes = new Map([[u1h, 500], [u5m, 500], [u1mCold, 500], [u1mHot, 500], [uNew, 500]]);
  for (const u of [u1h, u5m, u1mCold, u1mHot]) shelf.set(u, Buffer.alloc(500));

  const s = new Shelf(base);
  try {
    await s.look(sizes);
    // Đánh dấu u1mHot được dùng nhiều lần hơn u1mCold (cùng tầng 1m).
    s.ready([u1mHot]);
    s.ready([u1mHot]);
    s.ready([u1mCold]);

    // Chỉ còn chỗ cho ~3 khối + khối mới cần 1.500 byte (đặt quota vừa khít để phải dọn đúng 1 khối).
    disk.quota = 2200;
    await s.ready([uNew]);
    assert.equal(shelf.has(u1mCold), false, 'phải dọn khối 1m ít dùng nhất trước tiên');
    assert.equal(shelf.has(u1mHot), true, 'khối 1m vừa được dùng nhiều hơn phải được giữ lại');
    assert.equal(shelf.has(u5m), true, 'khối nền 5m phải được bảo vệ trước khối 1m');
    assert.equal(shelf.has(u1h), true, 'khối nền 1h phải được bảo vệ cao nhất');

    // Tiếp tục siết chỗ để phải dọn thêm 1 khối nữa -> dọn nốt u1mHot trước 5m và 1h.
    disk.quota = 1700;
    await s.ready([uNew]);
    assert.equal(shelf.has(u1mHot), false, 'dọn hết tầng 1m trước khi đụng tới 5m/1h');
    assert.equal(shelf.has(u5m), true, 'tầng 5m vẫn còn nguyên');
    assert.equal(shelf.has(u1h), true, 'tầng 1h vẫn còn nguyên');

    // Siết chỗ nữa -> dọn 5m trước 1h.
    disk.quota = 1200;
    await s.ready([uNew]);
    assert.equal(shelf.has(u5m), false, 'tầng 5m bị dọn trước tầng 1h');
    assert.equal(shelf.has(u1h), true, 'tầng 1h nhẹ nhất và quan trọng nhất vẫn được giữ lại');
  } finally {
    s.destroy();
    disk.quota = Infinity;
    shelf.clear();
  }
});

test('OPFS: hai tab cùng tải một khối không xoá nhầm tệp đang ghi dở và chỉ tải mạng đúng một lần', async () => {
  const { fetched } = await import('../web/js/io/blocks.js');
  const rows = candles(64, 6e6, 29), e = edition(rows, { block: 64, overlap: 10 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const bin = e.files[blk.file];
  const url = `http://opfs-race-${name++}.test/data/${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: rows.length };
  const storeMap = new Map();
  let removedWhileWriting = 0;
  let writing = false;
  let fetchCount = 0;
  let releaseWrite = () => {};
  let writerStarted = () => {};
  const writerAtZeroByte = new Promise(ok => { writerStarted = ok; });
  const writeGate = new Promise(ok => { releaseWrite = ok; });

  const prevFetch = globalThis.fetch;
  const prevLocksDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
  const queues = new Map();
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      async request(lockName, _opts, fn) {
        const cb = typeof _opts === 'function' ? _opts : fn;
        const tail = queues.get(lockName) ?? Promise.resolve();
        let release = () => {};
        const next = new Promise(ok => { release = ok; });
        queues.set(lockName, tail.then(() => next));
        await tail;
        try { return await cb({}); } finally { release(); }
      },
    },
  });
  globalThis.fetch = async req => {
    if (String(req) === url) {
      fetchCount++;
      return new Response(bin);
    }
    return prevFetch(req);
  };
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(key, opts) {
      if (!storeMap.has(key)) {
        if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
        storeMap.set(key, new Uint8Array(0));
        writing = true;
        writerStarted();
        await writeGate;
      }
      return {
        async getFile() {
          const cur = storeMap.get(key) ?? new Uint8Array(0);
          return { arrayBuffer: async () => cur.slice().buffer };
        },
        async createSyncAccessHandle(openOpts) {
          if (openOpts?.mode === 'read-only' && writing) throw new DOMException('Busy', 'NoModificationAllowedError');
          return {
            getSize: () => (storeMap.get(key) ?? new Uint8Array(0)).byteLength,
            read(out, { at = 0 } = {}) {
              const cur = storeMap.get(key) ?? new Uint8Array(0);
              const slice = cur.subarray(at, at + out.byteLength);
              out.set(slice);
              return slice.byteLength;
            },
            truncate(sz) { storeMap.set(key, (storeMap.get(key) ?? new Uint8Array(0)).slice(0, sz)); },
            write(buf, { at = 0 } = {}) {
              const cur = storeMap.get(key) ?? new Uint8Array(0);
              const next = new Uint8Array(Math.max(cur.byteLength, at + buf.byteLength));
              next.set(cur);
              next.set(buf, at);
              storeMap.set(key, next);
              return buf.byteLength;
            },
            flush() {},
            close() { writing = false; },
          };
        },
      };
    },
    async removeEntry(key) {
      if (writing) removedWhileWriting++;
      storeMap.delete(key);
    },
    async *keys() { yield* storeMap.keys(); },
  };
  globalThis.navigator.storage.getDirectory = async () => dir;

  try {
    shelf.clear();
    const tab1 = fetched(part);
    await writerAtZeroByte;
    // Lúc này tab 1 đã tạo tệp 0 byte trên OPFS nhưng chưa kịp ghi xong; tab 2 gọi fetched() đồng thời.
    const tab2 = fetched(part);
    await new Promise(ok => setTimeout(ok, 25));
    releaseWrite();
    const [r1, r2] = await Promise.all([tab1, tab2]);
    assert.equal(r1.kept, true);
    assert.equal(r2.kept, true);
    assert.equal(removedWhileWriting, 0, 'tab 2 đọc ngoài khoá tuyệt đối không được xoá tệp đang ghi dở');
    assert.equal(fetchCount, 1, 'chỉ được tải mạng đúng một lần cho cả hai tab');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    if (prevLocksDesc) Object.defineProperty(globalThis.navigator, 'locks', prevLocksDesc);
    else delete globalThis.navigator.locks;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

test('Feed.ensure(): nạp đuôi nến đã cất trong IndexedDB trước khi bỏ cuộc (ngoại tuyến/429) hay gọi thừa Binance', async () => {
  const { Feed } = await import('../web/js/service/live.js');
  const db = await import('../web/js/io/db.js');
  const rows = candles(1000, 6e6);

  // Tạo sẵn tail [500..900) hợp lệ trong IndexedDB (như phiên làm việc trước đã đồng bộ).
  const seedTail = async store => {
    const tailRows = rows.slice(500, 900);
    await db.put('tail', {
      t: store.timeOf('1h', 500),
      digits: store.digits,
      px: Int32Array.from(tailRows.flatMap(r => r.slice(0, 4))),
      idle: Uint8Array.from(tailRows, r => r[4] ?? 0),
    }, 'BTC/1h');
  };

  // Ca 1: Ngoại tuyến hoặc đang nghỉ 429 (refresh: false) — tab mới chỉ có 320 nến trực tiếp [680..1000),
  // tail [500..900) đã có trong IndexedDB nhưng chưa nạp vào RAM (count === 500).
  const offlineStore = await visit(rows, 500);
  await seedTail(offlineStore);
  const offlineFeed = new Feed(offlineStore, '1h');
  await offlineFeed.poll();
  assert.equal(offlineFeed.rows.length, 320);
  assert.equal(offlineStore.count('1h'), 500, 'tab mới mở chưa nạp đuôi nến từ IndexedDB vào RAM');

  const klinesBeforeOffline = asked.filter(p => p.endsWith('/klines')).length;
  const offlineGrew = await offlineFeed.ensure(500, { refresh: false });
  assert.equal(offlineGrew, true, 'ngoại tuyến/429 vẫn phải mở rộng được từ đuôi nến đã cất trong IndexedDB');
  assert.equal(offlineFeed.rows.length, 500);
  assert.equal(asked.filter(p => p.endsWith('/klines')).length, klinesBeforeOffline, 'không được hỏi Binance khi refresh: false');
  for (let k = 1; k < offlineFeed.rows.length; k++) {
    assert.equal(offlineFeed.rows[k].t - offlineFeed.rows[k - 1].t, HOUR, `nến phải liền mạch tại vị trí ${k}`);
  }

  // Ca 2: Trực tuyến (refresh: true) — khi IndexedDB đã phủ quá mốc head thì không được gọi thừa store.refresh() lên Binance.
  const onlineStore = await visit(rows, 500);
  await seedTail(onlineStore);
  const onlineFeed = new Feed(onlineStore, '1h');
  await onlineFeed.poll();
  const klinesBeforeOnline = asked.filter(p => p.endsWith('/klines')).length;
  const onlineGrew = await onlineFeed.ensure(500, { refresh: true });
  assert.equal(onlineGrew, true, 'trực tuyến phải mở rộng đủ 500 nến từ kho + IndexedDB');
  assert.equal(onlineFeed.rows.length, 500);
  assert.equal(asked.filter(p => p.endsWith('/klines')).length, klinesBeforeOnline, 'IndexedDB đã đủ tới head thì cấm gọi thừa Binance');

  // Ca 3: Huỷ AbortSignal giữa lúc chờ store.recall() thì dừng ngay, không gọi tiếp store.refresh().
  const abortStore = await visit(rows, 500);
  const abortFeed = new Feed(abortStore, '1h');
  await abortFeed.poll();
  const ac = new AbortController();
  let refreshedAfterAbort = 0;
  abortStore.recall = async () => { ac.abort(new DOMException('Đã huỷ', 'AbortError')); };
  abortStore.refresh = async () => { refreshedAfterAbort++; };
  const abortedGrew = await abortFeed.ensure(500, { refresh: true, signal: ac.signal });
  assert.equal(abortedGrew, false);
  assert.equal(refreshedAfterAbort, 0, 'đã huỷ trong lúc recall() thì không được gọi tiếp store.refresh()');
});

test('OPFS: ghi thiếu byte khi chạm hạn mức phải đóng SyncAccessHandle trước khi removeEntry để không để lại tệp hỏng', async () => {
  const { fetched, prune } = await import('../web/js/io/blocks.js');
  const rows = candles(64, 6e6, 31), e = edition(rows, { block: 64, overlap: 10 });
  const blk = e.manifest.assets.BTC.tf['1h'].blocks[0];
  const bin = e.files[blk.file];
  const baseUrl = `http://opfs-short-${name++}.test/data/`;
  const url = `${baseUrl}${blk.file}?h=${blk.hash}`;
  const part = { url, hash: blk.hash, n: rows.length };

  const storeMap = new Map();
  const locked = new Set();
  let removeWhileOpen = 0;
  let closedCount = 0;

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async req => (String(req) === url ? new Response(bin) : prevFetch(req));

  // Mô phỏng đúng chuẩn WHATWG File System: removeEntry() ném NoModificationAllowedError khi SyncAccessHandle đang mở,
  // còn write() ghi dở một phần dữ liệu rồi trả số byte thực ghi nhỏ hơn buf.byteLength khi hết chỗ.
  const dir = {
    async getDirectoryHandle() { return dir; },
    async getFileHandle(key, opts) {
      if (!storeMap.has(key)) {
        if (!opts?.create) throw new DOMException('Not found', 'NotFoundError');
        storeMap.set(key, new Uint8Array(0));
      }
      return {
        async getFile() {
          const cur = storeMap.get(key) ?? new Uint8Array(0);
          return { arrayBuffer: async () => cur.slice().buffer };
        },
        async createSyncAccessHandle() {
          if (locked.has(key)) throw new DOMException('Busy', 'NoModificationAllowedError');
          locked.add(key);
          let closed = false;
          return {
            getSize: () => (storeMap.get(key) ?? new Uint8Array(0)).byteLength,
            read() { return 0; },
            truncate(sz) {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
              storeMap.set(key, (storeMap.get(key) ?? new Uint8Array(0)).slice(0, sz));
            },
            write(src) {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
              const half = Math.max(1, src.byteLength >> 1);
              storeMap.set(key, new Uint8Array(src.subarray(0, half)));
              return half;
            },
            flush() {
              if (closed) throw new DOMException('Closed', 'InvalidStateError');
            },
            close() {
              if (closed) return;
              closed = true;
              closedCount++;
              locked.delete(key);
            },
          };
        },
      };
    },
    async removeEntry(key) {
      if (locked.has(key)) {
        removeWhileOpen++;
        throw new DOMException('File has an open SyncAccessHandle', 'NoModificationAllowedError');
      }
      storeMap.delete(key);
    },
    async *keys() { yield* storeMap.keys(); },
  };
  globalThis.navigator.storage.getDirectory = async () => dir;

  try {
    shelf.clear();
    const res = await fetched(part);
    assert.equal(res.kept, 'full', 'ghi thiếu byte phải trả kept = full để Shelf biết máy đầy');
    assert.equal(removeWhileOpen, 0, 'cấm gọi removeEntry() khi FileSystemSyncAccessHandle vẫn đang giữ khoá');
    assert.equal(closedCount, 1, 'SyncAccessHandle phải được đóng sạch đúng một lần');
    assert.equal(storeMap.size, 0, 'tệp .bin ghi dở phải bị xoá khỏi OPFS, không rò rỉ hạn mức');
    const have = await prune([url], baseUrl);
    assert.equal(have.size, 0, 'prune() không được nhận nhầm tệp hỏng làm khối đã lưu cục bộ');
  } finally {
    delete globalThis.navigator.storage.getDirectory;
    globalThis.fetch = prevFetch;
    shelf.clear();
  }
});

test('Store.load(): khi hết chỗ (kept=full) phải truyền [url] sang Shelf.note() để dọn khối lạnh thay vì khoá cờ full mà không giải phóng byte nào', async () => {
  const { Shelf } = await import('../web/js/service/shelf.js');
  const rows = candles(600, 6e6), e = edition(rows, { block: 500, overlap: 20 });
  const t = e.manifest.assets.BTC.tf;
  t['1m'] = { ...t['1h'], step: 60_000, end: START + t['1h'].count * 60_000, blocks: t['1h'].blocks.map((b, k) => ({ ...b, file: `btc/1m-0${k}.bin` })) };
  for (const k of Object.keys(e.files)) e.files[k.replace('1h', '1m')] = e.files[k];
  serve(e); shelf.clear(); boxes.tail?.clear(); disk.quota = Infinity; asked = []; visits++; how = body => new Response(body);
  sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); sea.status = 500;
  const s = (await Store.open(new URL(`http://kho-evict-${name++}.test/data/`), ['1h', '1m'])).BTC;
  const u1mCold = s.url('1m', 0);
  const u1hNeed = s.url('1h', 0);
  const sizes = new Map([
    [u1mCold, t['1m'].blocks[0].bytes],
    [u1hNeed, t['1h'].blocks[0].bytes],
  ]);
  const realShelf = new Shelf(s.base);
  try {
    shelf.set(u1mCold, Buffer.alloc(sizes.get(u1mCold)));
    await realShelf.look(sizes);
    assert.equal(realShelf.has(u1mCold), true, 'ban đầu khối 1m lạnh đang nằm trên kệ');
    assert.equal(realShelf.has(u1hNeed), false, 'khối 1h cần tải chưa có trên kệ');

    s.shelf = realShelf;
    s.open = async () => ({ kept: 'full', runs: [{ first: 0, px: Int32Array.from(flat(rows, 0, 10)), idle: new Uint8Array(10) }] });
    await s.load('1h', 0, 0, 10);
    await new Promise(ok => setImmediate(ok));
    await new Promise(ok => setTimeout(ok, 10));

    assert.equal(realShelf.full, true, 'cờ full vẫn phải bật để báo máy hết chỗ (SCAR-STORE-03)');
    assert.equal(realShelf.has(u1mCold), false, 'phải dọn khối 1m lạnh để nhường chỗ cho khối 1h vừa gặp kept=full');
    assert.equal(shelf.has(u1mCold), false, 'khối 1m lạnh phải thực sự bị xoá khỏi Cache Storage');
  } finally {
    realShelf.destroy();
    shelf.clear();
  }
});

test('search() gặp lỗi không phải STALE phải dừng ngay worker pool ("scan") và không để tác vụ nền chạy tiếp', async () => {
  const rows = candles(1200, 6e6), s = await visit(rows, 1200);
  const sample = flat(rows, 10, 20);
  /** @type {string[]} */
  const stoppedOps = [];
  /** @type {Array<(v: unknown) => void>} */
  const pendingResolvers = [];
  let runCalls = 0;
  const fakePool = {
    /** @param {string} op @param {() => unknown[]} inputs */
    run(op, inputs) {
      runCalls++;
      inputs();
      if (runCalls === 1) return Promise.reject(new Error('mất kết nối khối đầu'));
      return new Promise(resolve => { pendingResolvers.push(resolve); });
    },
    /** @param {string} [op] */
    stop(op) { stoppedOps.push(op ?? ''); },
  };
  await assert.rejects(
    () => search([{ store: s, tf: '1h' }], fakePool, sample, () => {}, null),
    /mất kết nối khối đầu/,
  );
  assert.ok(runCalls >= 2, 'lượt tìm phải có ít nhất 2 khối gốc chạy song song');
  assert.deepEqual(stoppedOps, ['scan'], 'lỗi không phải STALE vẫn phải gọi pool.stop("scan") để dừng toàn bộ worker nền');
  // Giải phóng promise treo của mock để test sạch.
  for (const r of pendingResolvers) r({ hits: [], rise: [], cuts: [], folds: {}, spent: [0, 0, 0, 0], kept: 'hit' });
});




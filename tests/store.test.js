// Kho nến khi mọi thứ không suôn sẻ: máy chủ vừa có bản mới, tệp và danh mục lệch nhau, mạng nghẽn, giá rất lớn.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance } from './fake-binance.js';
import { candles, edition, pack, START, HOUR } from './fake-store.js';
import { allScores, best } from './oracle.js';

// Trình duyệt giả: nơi lưu tệp đã tải, và máy chủ mà bài kiểm thử đổi được từng phần.
const shelf = new Map();
let putHook = null;
globalThis.caches = { open: async () => ({
  match: async u => shelf.has(u) ? new Response(shelf.get(u)) : undefined, delete: async u => shelf.delete(u.url ?? u),
  put: async (u, res) => { if (putHook) putHook(u); shelf.set(u, Buffer.from(await res.arrayBuffer())); }, keys: async () => [...shelf.keys()].map(url => ({ url })),
}) };
let menu, files, sea, asked = [], how = body => new Response(body);
globalThis.fetch = async (u, init = {}) => {
  u = new URL(u); asked.push(u.pathname);
  if (u.hostname === 'data-api.binance.vision') { const { status, body } = sea.reply(u); return Response.json(body, { status }); }
  if (u.pathname.endsWith('manifest.json')) return how(JSON.stringify(menu), init);
  const f = files[u.pathname.replace('/data/', '')];
  return f ? how(f, init) : new Response('', { status: 404 });
};
const { Store } = await import('../web/js/store.js');
const { decode } = await import('../web/js/codec.js');
const { Pool } = await import('../web/js/pool.js');
const { search } = await import('../web/js/search.js');
const { run } = await import('../web/js/worker.js');
const pool = { run: async (op, args) => run({ op, args: args() }), stop() {} };

let name = 0;
// Trang vừa mở khi máy chủ đang có bản dài opened; sàn đang ở nến thứ rows.length.
async function visit(rows, opened) {
  const e = edition(rows.slice(0, opened)); serve(e); shelf.clear(); asked = []; how = body => new Response(body);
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
  assert.match(ended?.message ?? 'vẫn chờ', /mạng/i);
  mock.timers.reset();
});

test('giá vượt sức chứa của Float32 (BTC trên 167.772 USD): đúng từng cent trong tệp, phần nối và lúc tìm', async () => {
  const rows = candles(1100, 17_000_001), s = await visit(rows, 1000);
  assert.ok(rows.flat().some(v => v > 2 ** 24 && v % 2), 'dữ liệu thử phải có giá lẻ trên 2^24');
  assert.deepEqual([...decode(pack(rows)).px], rows.flat());
  assert.ok(decode(pack(candles(100, 6e6))).px instanceof Float32Array, 'giá vừa thì vẫn dùng loại gọn');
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
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, wrong = [];
  for (const n of [1, 20, 40, 60, 90, 180]) for (let i = 37; i < rows.length - n; i += 353) {
    const sample = flat(rows, i, i + n), { hits } = await search([{ store: s, tf: '1h' }], pool, sample, () => {});
    const want = best(allScores(sample, all), n, 20);
    if (n === 1) {
      if (hits.length !== want.length || hits.some((h, k) => Math.abs(h.score - want[k].score) > 1e-9)) wrong.push(`1 nến từ ${i}`);
    } else if (String(hits.map(h => h.i)) !== String(want.map(h => h.i))) wrong.push(`${n} nến từ ${i}`);
  }
  assert.deepEqual(wrong, []);
});

test('mẫu 1–4 nến kèm siêu dữ liệu bối cảnh qua nhiều ranh giới khối (overlap lớn lẫn overlap nhỏ): khớp tuyệt đối vét cạn và không đếm trùng rise()', async () => {
  const { contextMeta } = await import('../web/js/match.js');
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
    serve(e); shelf.clear(); how = body => new Response(body); sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR); sea.status = 500;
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
  const rows = candles(3000, 6e6), s = await visit(rows, 3000), here = new Pool(3), list = [{ store: s, tf: '1h' }], sample = flat(rows, 700, 730);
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
      assert.deepEqual([made, most], [3, kind === dead ? 1 : 3]);
    }
  } finally { delete globalThis.Worker; }
});

test('hủy Store.range() và pull() bằng AbortSignal: dừng ngay, không làm hỏng bộ nhớ đệm dùng chung', async () => {
  const { pull } = await import('../web/js/net.js');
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
  const quotaErr = () => new DOMException('Quota exceeded', 'QuotaExceededError');
  const rows = candles(900, 6e6); // 2 khối (500 + 400)
  const s1 = await visit(rows, 900);
  const fullBytes = s1.bytes('1h');
  assert.equal(s1.left(['1h']), fullBytes);

  try {
    // 1. Nơi lưu đầy hoàn toàn khi search(): vẫn tìm đúng kết quả nhưng left() phải giữ nguyên 100% vì lưu được 0/2 khối.
    putHook = () => { throw quotaErr(); };
    const { hits } = await search([{ store: s1, tf: '1h' }], pool, flat(rows, 100, 130), () => {});
    assert.equal(hits[0].i, 100);
    assert.equal(shelf.size, 0);
    assert.equal(s1.left(['1h']), fullBytes, 'lưu 0/2 khối thì không được báo còn 0 byte');

    // 2. Nơi lưu đầy một nửa (chỉ lưu được khối 0, khối 1 báo đầy) qua Store.range(): left() phải đúng bằng dung lượng khối 1.
    const s2 = await visit(rows, 900);
    const [u0, u1] = [s2.url('1h', 0), s2.url('1h', 1)];
    putHook = u => { if (u === u1) throw quotaErr(); };
    assert.deepEqual([...(await s2.range('1h', 480, 40)).px], flat(rows, 480, 520));
    assert.equal(shelf.has(u0), true);
    assert.equal(shelf.has(u1), false);
    assert.equal(s2.left(['1h']), s2.tf['1h'].blocks[1].bytes, 'chỉ khối 0 lưu được nên left() phải đúng bằng khối 1');

    // 3. Bản lưu cũ bị hỏng bị xóa khỏi Cache Storage, sau đó ghi lại gặp đầy chỗ: phải bỏ khỏi saved.
    const s3 = await visit(rows, 900);
    const b0 = s3.url('1h', 0);
    shelf.set(b0, Buffer.from('bản lưu hỏng'));
    s3.saved.add(b0);
    assert.equal(s3.left(['1h']), s3.tf['1h'].blocks[1].bytes);
    putHook = () => { throw quotaErr(); };
    assert.deepEqual([...(await s3.range('1h', 10, 20)).px], flat(rows, 10, 30));
    assert.equal(shelf.has(b0), false);
    assert.equal(s3.left(['1h']), s3.bytes('1h'), 'bản hỏng đã bị xóa và không ghi lại được thì phải bỏ khỏi saved');
  } finally {
    putHook = null;
  }
});

test('pull() xử lý sạch Response không có luồng res.body (body=null, HTTP 204) thay vì lỗi TypeError', async () => {
  const { pull } = await import('../web/js/net.js');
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
      assets: { BTC: { digits: 2, tf: { '1h': { start: START, step: HOUR, count: 10, seam: [1, 2, NaN, 4], blocks: [{ file: 'btc/1h-00.bin', hash: '0123456789abcdef', bytes: 1 }] } } } },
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
  const { now: binanceNow } = await import('../web/js/binance.js');
  const rows = candles(1005, 6e6), s = await visit(rows, 1000);
  const kline = (slotIdx, px, open = false) => {
    const t = START + slotIdx * HOUR;
    const closeTime = open ? Math.max(t + HOUR - 1, Math.ceil(binanceNow()) + 60_000) : t + HOUR - 1;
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


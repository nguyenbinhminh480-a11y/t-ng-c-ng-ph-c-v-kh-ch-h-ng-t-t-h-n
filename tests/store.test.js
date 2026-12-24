// Kho nến khi mọi thứ không suôn sẻ: máy chủ vừa có bản mới, tệp và danh mục lệch nhau, mạng nghẽn, giá rất lớn.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { FakeBinance } from './fake-binance.js';
import { candles, edition, pack, START, HOUR } from './fake-store.js';
import { allScores, best } from './oracle.js';
import { shelf, boxes, disk } from './fake-browser.js';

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
const { Pool } = await import('../web/js/service/pool.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const device = await import('../web/js/service/device.js');
const { Library } = await import('../web/js/service/library.js');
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
  t['2h'] = { ...t['1h'], step: 2 * HOUR, blocks: t['1h'].blocks.map((b, k) => ({ ...b, file: `btc/2h-0${k}.bin` })) };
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
    'thiếu một khối': edit(x => { x.blocks.pop(); }), 'số nến lẻ': edit(x => { x.count = 900.5; }), 'giá đóng bằng 0': edit(x => { x.close = 0; }), 'tệp trỏ ra ngoài': edit(x => { x.blocks[0].file = '//la.example/x.bin'; }), 'mã băm lạ': edit(x => { x.blocks[1].hash = 'zz'; }), 'thiếu cỡ khối': edit((_, m) => { delete m.block; }) };
  for (const [what, m] of Object.entries(wrongs)) {
    const text = typeof m === 'string' ? m : JSON.stringify(m);
    how = body => new Response(typeof body === 'string' ? text : body); menu = {};
    await assert.rejects(open(), /^Error: Danh mục nến trên máy chủ bị hỏng/, what);
  }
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
  how = () => new Response(text.replace('{', '{"format":2,')); await assert.rejects(reopen(), { code: 'old', message: /đổi cách ghi.*Hãy tải lại trang/ });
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
  for (const [what, bad] of Object.entries({ 'giá hỏng': { ...good, px: good.px.with(5, 0) }, 'khác bước giá': { ...good, digits: 4 }, 'cách tệp một quãng': { ...good, t: START + 3500 * HOUR }, 'giờ mở lệch khung': { ...good, t: good.t + 5 } })) {
    boxes.tail.set(key, bad);
    const x = await reopen(); await x.refresh('1h');
    assert.deepEqual([...(await x.range('1h', 2990, 1610)).px], flat(rows, 2990, 4600), what); assert.equal(asks(), 2, `${what}: hỏi lại sàn từ đầu`);
    await new Promise(ok => setTimeout(ok, 20));
  }
});

test('giờ sàn đo được chậm hơn nến sàn trả về: dừng ở nến đang chạy, không hỏi mãi một trang', async () => {
  const rows = candles(4600, 6e6), s = await visit(rows, 1000), reply = sea.reply.bind(sea);
  sea.reply = u => u.pathname.endsWith('/time') ? { status: 200, body: { serverTime: START + 1200 * HOUR + 5000 } } : asked.length > 50 ? assert.fail('hỏi mãi') : reply(u);
  await s.refresh('1h');
  assert.equal(s.count('1h'), 1200); assert.equal(s.size('1h'), 1201);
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
  const s = (await Store.open(new URL(`http://kho${name++}.test/data/`))).BTC, wrong = [];
  for (const n of [20, 40, 60]) for (let i = 37; i < rows.length - n; i += 353) {
    const sample = flat(rows, i, i + n), { hits } = await search([{ store: s, tf: '1h' }], pool, sample, () => {});
    if (String(hits.map(h => h.i)) !== String(best(allScores(sample, all), n, 20).map(h => h.i))) wrong.push(`${n} nến từ ${i}`);
  }
  assert.deepEqual(wrong, []);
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

test('mỗi lượt tìm ghi lại từng chặng: chờ sàn, quét; và trong lúc quét thì tải, mở nén, gộp, so mỗi thứ bao lâu', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), watch = stopwatch('Tìm');
  const { spent, fast } = await search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {}, undefined, { watch });
  watch.done('xong'); assert.deepEqual(notes()[0].laps.map(l => l[0]), ['chờ sàn', 'quét']);
  assert.deepEqual(Object.keys(spent), ['tải', 'mở nén', 'gộp', 'so']); const all = Object.values(spent); assert.ok(all.every(v => v >= 0) && spent.so > 0, JSON.stringify(spent));
  assert.ok(all.reduce((a, b) => a + b, 0) <= notes()[0].laps[1][1] + 1, 'một luồng thì các việc cộng lại không thể lâu hơn cả lượt quét'); assert.equal(fast, true);
});

test('màn Trên máy: nói đúng đang giữ bao nhiêu, xoá nến thì cả nến đã nối cũng đi, còn mẫu đã lưu ở lại', async () => {
  const rows = candles(1600, 6e6), s = await visit(rows, 1000), library = new Library(); boxes.sample.clear(); await library.add('Giữ lại', flat(rows, 10, 40));
  const stores = { BTC: s }, look = () => device.look(stores, library);
  assert.equal((await look()).held, 0);
  await search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {}); await new Promise(ok => setTimeout(ok, 10));
  const full = s.tf['1h'].blocks.reduce((t, b) => t + b.bytes, 0), a = await look(); assert.equal(a.held, full); assert.equal(a.samples, 1); assert.ok(boxes.tail.size > 0);
  disk.quota = 1e9; assert.ok(Math.abs((await look()).room - (1e9 - full)) < 5000);
  await device.wipe(stores); assert.equal((await look()).held, 0); assert.equal(boxes.tail.size, 0); assert.equal((await library.list()).length, 1);
  assert.equal([...shelf.keys()].filter(u => u.includes('.bin?')).length, 0); assert.equal(s.left(['1h']), full, 'nút Tìm phải nói lại là cần tải');
  assert.equal((await search([{ store: s, tf: '1h' }], pool, flat(rows, 700, 730), () => {})).hits[0].i, 700, 'xoá xong tìm vẫn đúng');
});

test('màn Trên máy vẫn nói được tình trạng khi không mở được kho nến và trình duyệt không cho lưu gì', async () => {
  const x = await device.look(null, { list: async () => { throw new Error('không cho'); } });
  assert.equal(x.held, null); assert.equal(x.samples, null); await device.wipe(null);
});

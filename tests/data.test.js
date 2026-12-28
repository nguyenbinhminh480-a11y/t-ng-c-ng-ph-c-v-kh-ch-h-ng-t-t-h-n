// Kiểm tra kho nến thật qua đúng mã mà trình duyệt dùng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import './fake-browser.js';
import { allScores, best, signals, unlike } from './oracle.js';

// Trình duyệt cấm lưu trữ, như trong khung nhúng: cả tệp này chạy như thế, vì chỉ đọc kho thật.
globalThis.caches = { open: async () => { throw new DOMException('Bị chặn', 'SecurityError'); } };
const { Store } = await import('../web/js/service/store.js');
const { decode } = await import('../web/js/core/codec.js');
const { weave } = await import('../web/js/core/frame.js');
const { Best, scan } = await import('../web/js/core/match.js');
const { contextMeta, prepare } = await import('../web/js/core/score.js');
const { LEAD } = await import('../web/js/core/context.js');
const { search, aftermath } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');

const dir = path.resolve(import.meta.dirname, '../web/data') + '/';
const real = globalThis.fetch;
let binance = null, asked = []; // giả lập API; những tệp nến đã đọc
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.startsWith('file:')) { asked.push(u.split('/data/')[1].split('?')[0]); return new Response(await readFile(new URL(u.split('?')[0]))); }
  if (u.startsWith('https://data-api.binance.vision')) return binance(new URL(u));
  return real(u, o);
};
const open = () => Store.open(pathToFileURL(dir)), store = async (a = 'BTC') => (await open())[a];

// Lấy thẳng từ API của Binance ngày 23/12/2026, không qua kho nến.
const KNOWN = {
  first: [['ETH', '2017-08-17T04:00:00.000Z', [301.13, 312.18, 298.0, 302.0]], ['BNB', '2017-11-06T03:54:00.000Z', [1.5, 1.799, 0.5, 1.571]], ['SOL', '2020-08-11T06:00:00.000Z', [2.85, 3.5208, 2.8433, 3.2985]], ['LINK', '2019-01-16T10:00:00.000Z', [0.5355, 0.5355, 0.4668, 0.4895]]],
  minute: [['SOL', '2025-01-19T08:00:00.000Z', [271.52, 272.74, 271.24, 271.52]], ['BNB', '2024-03-14T10:00:00.000Z', [610.5, 610.9, 610.1, 610.3]], ['LINK', '2024-12-13T15:00:00.000Z', [28.1, 28.19, 28.1, 28.19]]],
  high: [['ETH', '2025-08-24', 4956.78], ['BNB', '2025-10-13', 1375.11], ['SOL', '2025-01-19', 295.83], ['LINK', '2021-05-10', 53.0]],
};

test('mốc thời gian và nến đầu tiên của kho', async () => {
  const all = await open(), s = all.BTC, [, listed] = (await readFile(path.join(dir, '../../tools/fetch.py'), 'utf8')).match(/^ASSETS = (\{.*\})$/m);
  assert.deepEqual(Object.fromEntries(Object.values(all).map(x => [x.asset, x.digits])), JSON.parse(listed), 'kho phải có đúng những đồng khai báo trong tools/fetch.py');
  for (const x of Object.values(all)) assert.equal(Object.keys(x.tf).length, 15);
  assert.equal(new Date(s.timeOf('1m', 0)).toISOString(), '2011-08-18T12:37:00.000Z');
  assert.deepEqual([...(await s.range('1m', 0, 1)).px], [1090, 1090, 1090, 1090]);
});

test('nến đã biết: ngày 17/08/2017 trở đi và tháng 09/2017 trên Binance', async () => {
  const s = await store();
  const day = await s.range('1d', s.slot('1d', Date.UTC(2017, 7, 18)), 1);
  assert.equal(s.source('1d', day.i), 'Binance BTC/USDT');
  assert.equal(new Date(s.timeOf('1M', s.tf['1M'].binanceFrom)).toISOString(), '2017-09-01T00:00:00.000Z');
  assert.equal(s.source('1M', s.tf['1M'].binanceFrom - 1), 'Bitstamp BTC/USD');
  for (const tf of Object.keys(s.tf)) for (const i of [0, 7, s.tf[tf].count - 1]) assert.equal(s.slot(tf, s.timeOf(tf, i)), i);
});

test('nến đã biết của từng đồng: ngày niêm yết và đỉnh lịch sử trên Binance', async () => {
  const all = await open(), at = async (a, tf, iso) => { const s = all[a], r = await s.range(tf, s.slot(tf, Date.parse(iso)), 1); return [...r.px].map(v => +(v / 10 ** s.digits).toFixed(4)); };
  for (const [a, first, px] of KNOWN.first) {
    assert.equal(new Date(all[a].timeOf('1m', 0)).toISOString(), first); assert.equal(all[a].source('1m', 0), `Binance ${a}/USDT`);
    assert.deepEqual(await at(a, '1d', first), px);
  }
  for (const [a, day, high] of KNOWN.high) assert.equal((await at(a, '1d', day))[1], high);
  for (const [a, t, px] of KNOWN.minute) assert.deepEqual(await at(a, '1m', t), px); // sau khi sàn đổi bước giá
  // Lưới 3 ngày tính từ ngày niêm yết, nên SOL và LINK lệch pha với BTC.
  for (const a of Object.keys(all)) for (const tf of Object.keys(all[a].tf)) for (const i of [0, 7, all[a].tf[tf].count - 1]) assert.equal(all[a].slot(tf, all[a].timeOf(tf, i)), i, `${a} ${tf}`);
  assert.equal(new Date(all.SOL.timeOf('3d', 0)).toISOString(), '2020-08-11T00:00:00.000Z');
});

test('đọc vắt qua hai khối liền mạch', async () => {
  const s = await store(), B = s.block;
  const a = await s.range('5m', B - 3, 6), b = await s.range('5m', B, 3);
  assert.equal(a.n, 6);
  assert.deepEqual([...a.px.subarray(12)], [...b.px]);
});

test('cả kho: khung lớn gộp từ nến 1 phút y hệt tệp của chính khung đó, từng khối, từng nến', async () => {
  const sample = [1, 2, 1, 2, 2, 3, 2, 3, 3, 4, 3, 4, 4, 5, 4, 5, 5, 6, 5, 6];
  for (const s of Object.values(await open())) {
    const tfs = Object.keys(s.tf), folds = []; let seen = 0;
    assert.deepEqual(s.needs(tfs), ['1m'], s.asset);
    for (const { store: _, ...j } of s.jobs('1m', tfs)) folds.push((await run({ op: 'scan', args: [{ ...j, sample, starts: 0, keep: 1, floor: 0, aheads: [] }] })).folds); // starts 0: chỉ gộp, không quét
    for (const tf of tfs.slice(1)) {
      const stored = s.tf[tf].blocks.length > 0;
      for (const [b, { under, first, n, seam }] of s.jobs(tf, tfs).entries()) {
        const got = weave(under.map(k => folds[k][tf]), first, n, seam);
        if (!stored && s.tf[tf].derivedFrom === '1m') {
          const head = await s.range(tf, first, Math.min(200, n));
          assert.deepEqual([...head.px], [...got.px.subarray(0, head.px.length)], `${s.asset} ${tf} đầu khối ${b}`);
          assert.deepEqual([...head.idle], [...got.idle.subarray(0, head.idle.length)], `${s.asset} ${tf} idle khối ${b}`);
          seen += n;
          continue;
        }
        const want = stored ? decode(await readFile(new URL(s.url(tf, b).split('?')[0]))) : await s.range(tf, first, n);
        let i = 0; while (i < 4 * n && got.px[i] === want.px[i] && got.idle[i >> 2] === want.idle[i >> 2]) i++;
        assert.ok(want.n === n && i === 4 * n, `${s.asset} ${tf}: nến ${new Date(s.timeOf(tf, first + (i >> 2))).toISOString()} gộp lại ra ${got.px.slice(i & ~3, (i & ~3) + 4)}, đối chiếu là ${want.px.slice(i & ~3, (i & ~3) + 4)}`); seen += n;
      }
    }
    assert.ok(seen > 1e6);
  }
});

test('nối nến mới từ Binance: tách nến đang chạy, điền chỗ hổng ngay sau kho', async () => {
  const s = await store('ETH'), n = s.tf['1h'].count, H = 36e5, t = i => s.timeOf('1h', i), old = s.tf['1h'].close;
  const row = (i, o, h, l, c) => [t(i), String(o), String(h), String(l), String(c), '1', t(i) + H - 1];
  binance = async u => Response.json(u.pathname.endsWith('/time') ? { serverTime: t(n + 3) + 5000 } : [row(n + 1, 100, 130, 90, 120.55), row(n + 2, 121, 122, 120, 121.5), row(n + 3, 1, 3, 1, 2)]);
  await s.refresh('1h');
  assert.equal(s.count('1h'), n + 3); assert.equal(s.size('1h'), n + 4);
  const r = await s.range('1h', n - 1, 10);
  assert.equal(r.n, 5);
  assert.deepEqual([...r.px.subarray(4)], [old, old, old, old, 10000, 13000, 9000, 12055, 12100, 12200, 12000, 12150, 100, 300, 100, 200]);
  assert.deepEqual([...r.idle.subarray(1)], [1, 0, 0, 0]);
  assert.equal(s.jobs('1h').at(-1).tail.idle.length, 4);
});

test('mất mạng: báo lỗi nhưng kho tĩnh vẫn dùng được', async () => {
  const s = await store();
  binance = async () => { throw new TypeError('offline'); };
  await assert.rejects(s.refresh('1d'));
  assert.equal((await s.range('1d', 100, 5)).n, 5);
});

test('trình duyệt cấm lưu trữ: tìm xong thì xem các đoạn cũng chỉ đọc lại tệp đã tải, không tải thêm khung lớn', async () => {
  const s = await store('SOL'), list = ['15m', '1h', '4h', '1d'].map(tf => ({ store: s, tf })), { px } = await s.range('15m', 9000, 40); binance = async () => { throw new TypeError('offline'); };
  const { hits } = await search(list, { run: async (op, args) => run({ op, args: args() }), stop() {} }, px, () => {}); asked = [];
  for (const h of [...hits, { tf: '4h', i: 5000 }, { tf: '1d', i: 700 }]) await s.range(h.tf, h.i, 80);
  assert.ok(asked.every(f => f.startsWith('sol/5m-')), asked.join(' '));
});

test('tìm xong là có sẵn nến của từng đoạn, đúng như trong kho, nên vẽ ra hay rút ngắn phần xem tiếp thì không phải mở lại tệp nào', async () => {
  const all = await open(), list = [['BNB', '1h'], ['BNB', '4h'], ['BNB', '1d'], ['LINK', '30m']].map(([a, tf]) => ({ store: all[a], tf })), here = { run: async (op, args) => run({ op, args: args() }), stop() {} }; binance = async () => { throw new TypeError('offline'); };
  for (const [n, ahead] of [[1, 1], [5, 20], [40, 40], [300, 250]]) {
    const { px } = await all.BNB.range('1h', 21000, n), { hits } = await search(list, here, px, () => {}, undefined, { ahead }); asked = [];
    const rows = await aftermath(hits, n, ahead), fewer = await aftermath(rows, n, 1); assert.equal(rows.length, 20); assert.deepEqual(asked, [], `${n} nến: phải mở lại tệp`); const more = await aftermath(rows, n, ahead + 30);
    for (const [k, { store: s, tf, i, px, after, then }] of rows.entries()) {
      const want = [...(await s.range(tf, i, n + Math.max(0, Math.min(ahead, s.count(tf) - i - n)))).px]; assert.deepEqual([[...px], [...after]], [want.slice(0, 4 * n), want.slice(4 * n)], `${n} nến, ${s.asset} ${tf} ${i}`);
      assert.equal(then?.bars ?? 0, want.length / 4 - n); assert.deepEqual([...fewer[k].after], want.slice(4 * n, 4 * n + 4));
      assert.deepEqual([...more[k].after], [...(await s.range(tf, i + n, Math.max(0, Math.min(ahead + 30, s.count(tf) - i - n)))).px], 'xem tiếp dài hơn phần kèm sẵn thì phải lấy thêm');
    }
  }
});

test('nến kèm theo đoạn giống chỉ giữ cho những đoạn còn cơ vào danh sách, không giữ cho hàng nghìn đoạn mà các khối gửi về', async t => {
  const { LINK } = await open(), list = Object.keys(LINK.tf).map(tf => ({ store: LINK, tf })), { px } = await LINK.range('1h', 21000, 300), seen = []; let came = 0; binance = async () => { throw new TypeError('offline'); };
  const { add } = Best.prototype; t.mock.method(Best.prototype, 'add', function (hits) { seen.push(this); came += hits.filter(h => h.near).length; return add.call(this, hits); });
  const { hits } = await search(list, { run: async (op, args) => run({ op, args: args() }), stop() {} }, px, () => {}, undefined, { ahead: 300 });
  assert.ok(came > 400 && hits.every(h => h.near), `${came} đoạn gửi về`); assert.ok(seen.at(-1).all.filter(h => h.near).length <= 40, `còn giữ nến của ${seen.at(-1).all.filter(h => h.near).length} đoạn`);
});

test('nến kèm theo đoạn giống không gồm nến đang chạy: nến ấy đóng ở giá khác thì phần xem tiếp phải theo giá đã đóng', async () => {
  const s = await store('LINK'), at = s.count('1w'), t = s.tail['1w'], list = [{ store: s, tf: '1w' }], here = { run: async (op, args) => run({ op, args: args() }), stop() {} }, { px } = await s.range('1w', at - 5, 5); binance = async () => { throw new TypeError('offline'); };
  t.form = { t: s.timeOf('1w', at), px: [2000, 3000, 1000, 2500], idle: 0 }; const { hits } = await search(list, here, px, () => {}, undefined, { ahead: 3 }), me = rows => rows.find(h => h.i === at - 5);
  assert.deepEqual([...me(hits).near], [...px]); t.px.push(2000, 4000, 1000, 1100); t.idle.push(0); t.form = null; assert.deepEqual([...me(await aftermath(hits, 5, 3)).after], [2000, 4000, 1000, 1100]);
  // Không cần xem tiếp, hay cần xem dài quá, thì không gửi kèm: khối nào cũng trả về tới 40 đoạn.
  const baseJob = s.jobs('1h', ['1w'])[0], folded = (await run({ op: 'scan', args: [{ ...baseJob, sample: px, meta: null, keep: 1, aheads: [] }] })).folds['1w'];
  for (const [ahead, sent] of [[undefined, false], [595, true], [596, false]]) assert.equal((await run({ op: 'scan', args: [{ ...s.jobs('1w', ['1w'])[0], parts: [folded], sample: px, meta: null, keep: 40, aheads: [], ahead }] })).hits.some(h => h.near), sent, `xem tiếp ${ahead}`);
});

test('bấm Dừng thì lượt tìm chỉ bỏ việc quét của nó, không động tới việc đọc nến mà chỗ khác đang chờ', async () => {
  const s = await store('LINK'), { px } = await s.range('1w', 100, 5), stops = [], began = Promise.withResolvers(), gate = new AbortController(); binance = async () => { throw new TypeError('offline'); };
  const job = search([{ store: s, tf: '1w' }], { run: () => { began.resolve(); return new Promise(() => {}); }, stop: (...a) => stops.push(a) }, px, () => {}, gate.signal);
  await began.promise; gate.abort(); await assert.rejects(job, { name: 'AbortError' }); assert.deepEqual(stops, [['scan']]);
});

test('đọc nến thì việc mở tệp giao hết cho bên ngoài (trang giao cho worker), mỗi tệp chỉ mở một lần dù nhiều đoạn cùng cần, và ra đúng từng nến', async () => {
  const jobs = [], cut = async (part, spans) => { jobs.push(part.url.split('/data/')[1].split('?')[0]); return run({ op: 'cut', args: [part, spans] }); }, plain = (await open()).BTC, { BTC: s } = await Store.open(pathToFileURL(dir), undefined, cut);
  const wants = [['15m', 100, 50], ['15m', 262100, 100], ['15m', 5000, 1], ['4h', 9000, 128], ['1w', 100, 40]], got = await Promise.all(wants.map(w => s.range(...w)));
  assert.deepEqual([...jobs].sort(), [...new Set(jobs)].sort(), 'có tệp phải mở hai lần'); assert.equal(jobs.length, 4); // 5m: ba khối (0 và 2-3 vì đoạn 15m vắt qua chỗ nối); 1h dùng chung cho 4h và 1w
  for (const [k, w] of wants.entries()) assert.deepEqual(got[k], await plain.range(...w), w.join(' '));
});

test('mẫu cắt từ kho thật tìm lại đúng chỗ, hạng 1', async () => {
  const s = await store(), here = { run: async (op, args) => run({ op, args: args() }), stop() {} }; binance = async () => { throw new TypeError('offline'); };
  for (const [tf, day] of [['4h', Date.UTC(2021, 3, 14)], ['1d', Date.UTC(2013, 10, 1)], ['1h', Date.UTC(2024, 2, 5)]]) {
    const i = s.slot(tf, day), q = await s.range(tf, i, 30);
    const { hits: [hit] } = await search([{ store: s, tf }], here, q.px, () => {});
    assert.equal(hit.i, i);
    assert.ok(hit.score > 0.999999);
  }
});

test('chỉ chọn một đồng, một khung: đúng 20 đoạn giống nhất, không sót hạng nào', async () => {
  const all = await open();
  for (const [a, tf] of [['BNB', '1M'], ['ETH', '1w'], ['LINK', '3d'], ['SOL', '1d']]) {
    const s = all[a], blk = await s.range(tf, 0, s.count(tf));
    for (const n of [10, 30]) {
      const sample = [...(await s.range(tf, Math.floor((blk.n - n) * 0.95), n)).px];
      assert.deepEqual(scan(prepare(sample), blk, blk.n).slice(0, 20).map(h => h.i), best(allScores(sample, blk), n, 20).map(h => h.i), `${a} ${tf} ${n} nến`);
    }
  }
});

test('mẫu trực tiếp trên nến thật: so cả mười ba tín hiệu vẫn đúng 20 đoạn như vét cạn, đúng điểm và đúng tên tín hiệu bị lệch', async () => {
  const all = await open(), here = { run: async (op, args) => run({ op, args: args() }), stop() {} }, frames = [['SOL', '4h'], ['LINK', '1d'], ['BTC', '1w']]; binance = async () => { throw new TypeError('offline'); };
  // Dãy nến [from, hết kho) nhìn bằng mắt trọng tài, kèm các phiên 8 giờ của đồng đó.
  const land = async (a, tf, from = 0) => {
    const s = all[a], series = await s.range(tf, from, s.count(tf) - from), eight = await s.range('8h', 0, s.count('8h'));
    return { series, world: { tf, time: i => s.timeOf(tf, from + i), sessions: Array.from({ length: eight.n }, (_, k) => ({ t: s.timeOf('8h', k), h: eight.px[4 * k + 1], l: eight.px[4 * k + 2] })) } };
  };
  const lands = await Promise.all(frames.map(f => land(...f)));
  // Mẫu là những nến cuối cùng của kho, như lúc trang vừa mở mà chưa gọi được sàn. Đồng làm mẫu không nằm trong những đồng đem tìm.
  for (const [tf, n] of [['5m', 1], ['15m', 5], ['1h', 30]]) {
    const first = all.ETH.count(tf) - LEAD - 1, { series, world } = await land('ETH', tf, first), px = [...series.px], sample = px.slice(-4 * n), meta = n < 5 ? contextMeta(sample, px.slice(-4 * (n + 14), -4 * n), true) : null, want = signals(series, LEAD, world);
    assert.ok(Object.values(want).every(v => v !== null), `mẫu ${tf} phải đủ mười ba tín hiệu`);
    const truth = lands.flatMap(({ series, world }, k) => best(allScores(sample, series, meta, { want, world }), n, 20).map(h => ({ ...h, k }))).sort((a, b) => b.score - a.score).slice(0, 20);
    const { hits } = await search(frames.map(([a, tf]) => ({ store: all[a], tf })), here, sample, () => {}, undefined, { meta, around: { store: all.ETH, tf, first, px } });
    assert.deepEqual(hits.map(h => [`${h.store.asset} ${h.tf} ${h.i}`, h.score.toFixed(9), h.miss.toSorted()]), truth.map(h => [`${frames[h.k].join(' ')} ${h.i}`, h.score.toFixed(9), unlike(want, signals(lands[h.k].series, h.i + n - 1, lands[h.k].world)).sort()]), `mẫu ${n} nến ${tf}`);
  }
});

test('tìm trực tiếp có mốc before không bật nhầm quét biên phải (RIGHT) trên khối cuối hoặc khối đã dừng trước ranh giới', async () => {
  const all = await open(), s = all.BTC, { px } = await s.range('1h', s.count('1h') - 40, 40), before = s.timeOf('1h', s.count('1h') - 40);
  binance = async () => { throw new TypeError('offline'); };
  const seen = [];
  const spy = { run: async (op, args) => { const a = args(); if (op === 'scan') seen.push({ first: a[0].first, starts: a[0].starts, open: a[0].open, raw: !!a[0].raw, feedOnly: !!a[0].feedOnly }); return run({ op, args: a }); }, stop() {} };
  // Khung 1 khối (1h): dù có before làm starts thành số hữu hạn, open vẫn phải là 0 (không bật RIGHT).
  const single = await search([{ store: s, tf: '1h' }], spy, px, () => {}, undefined, { before });
  assert.deepEqual(seen, [{ first: 0, starts: s.slot('1h', before) - 39, open: 0, raw: false, feedOnly: false }]);
  assert.equal(single.hits.length, 20);
  // Khung nhiều khối (15m): khối đầu bật RIGHT khi before vượt sang khối sau, khối cuối luôn chỉ có LEFT (không RIGHT).
  seen.length = 0;
  const last15 = s.count('15m'), before15 = s.timeOf('15m', last15 - 40);
  const multi = await search([{ store: s, tf: '15m' }], spy, (await s.range('15m', last15 - 40, 40)).px, () => {}, undefined, { before: before15 });
  const blockJobs = seen.filter(x => !x.raw && !x.feedOnly).sort((a, b) => a.first - b.first);
  assert.ok(blockJobs.length >= 2, '15m của BTC phải có nhiều hơn 1 khối');
  assert.equal(blockJobs[0].open, 2, 'khối đầu khi before còn đi tiếp phải chỉ mở biên phải (RIGHT=2)');
  assert.equal(blockJobs.at(-1).open, 1, 'khối cuối dù có before chỉ được mở biên trái (LEFT=1), không mở biên phải');
  assert.equal(multi.hits.length, 20);
  // Khi before dừng trước ranh giới khối 0 -> khối 1, khối 0 phải tắt luôn RIGHT để khỏi trả cạnh biên thừa.
  seen.length = 0;
  const earlyBefore = s.timeOf('15m', s.block - 10);
  await search([{ store: s, tf: '15m' }], spy, (await s.range('15m', 100, 40)).px, () => {}, undefined, { before: earlyBefore });
  assert.equal(seen.find(x => !x.raw && !x.feedOnly && x.first === 0)?.open, 0, 'before dừng trong khối 0 thì khối 0 không có hàng xóm bên phải');
});

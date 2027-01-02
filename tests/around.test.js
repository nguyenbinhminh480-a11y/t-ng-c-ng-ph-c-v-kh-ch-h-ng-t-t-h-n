// Lượt tìm có tín hiệu bối cảnh, trên kho chia nhiều khối và nhiều khung: vẫn đúng như vét cạn trên cả dãy. Thiếu dữ liệu cho tín hiệu nào thì
// bỏ hẳn tín hiệu đó cho cả lượt và nói ra, chứ không coi là lệch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boxes, shelf } from './fake-browser.js';
import { cpu } from './cpu.js';
import { FakeBinance } from './fake-binance.js';
import { candles, coarser, edition, halt, START, HOUR } from './fake-store.js';
import { allScores, best, signals, unlike } from './oracle.js';

let menu, files, sea = null, asked = [];
globalThis.fetch = async u => {
  u = new URL(u); asked.push(u.hostname === 'data-api.binance.vision' ? u.search : u.pathname);
  if (u.hostname === 'data-api.binance.vision') { if (!sea) throw new TypeError('offline'); const { status, body } = sea.reply(u); return Response.json(body, { status }); }
  if (u.pathname.endsWith('manifest.json')) return new Response(JSON.stringify(menu));
  const f = files[u.pathname.replace('/data/', '')];
  return f ? new Response(f) : new Response('', { status: 500 });
};
const { Store } = await import('../web/js/service/store.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const { contextMeta } = await import('../web/js/core/score.js');
const { LEAD, NAMES } = await import('../web/js/core/context.js');
const pool = { run: async (op, args) => run({ op, args: args() }), stop() {} };

let name = 0;
const open = e => { menu = e.manifest; files = e.files; shelf.clear(); boxes.tail?.clear(); asked = []; sea = null; return Store.open(new URL(`http://boi-canh${name++}.test/data/`)); }, visit = async e => (await open(e)).BTC;
const flat = rows => rows.flatMap(r => r.slice(0, 4)), N = 1700, FRAMES = ['4h', '8h', '1d', '1w'];
const ROWS = halt(candles(N, 6e6, 11), [400, 402], [900, 930]), MORE = coarser(ROWS, START, FRAMES), ALL = { '1h': { rows: ROWS, start: START, step: HOUR }, ...MORE };
// Cả kho nhìn bằng mắt trọng tài: dãy nến, giờ mở từng nến, các phiên 8 giờ.
const sessions = MORE['8h'].rows.map(([, h, l], k) => ({ t: MORE['8h'].start + 8 * HOUR * k, h, l }));
const LANDS = Object.fromEntries(Object.entries(ALL).map(([tf, { rows, start, step }]) => [tf, { series: { n: rows.length, px: flat(rows), idle: Uint8Array.from(rows, r => r[4] ?? 0) }, world: { tf, time: i => start + i * step, sessions } }]));
// Mẫu n nến kết thúc ở nến e của khung tf, kèm chỗ đứng như trang gửi đi; cut: bớt tín hiệu nào của mẫu.
function sampleAt(s, tf, e, n) {
  const { rows } = ALL[tf], first = Math.max(0, e - LEAD), px = flat(rows.slice(e - n + 1, e + 1)), meta = contextMeta(px, flat(rows.slice(Math.max(0, e - n - 13), e - n + 1)), true);
  return { px, n, meta, around: { store: s, tf, first, px: flat(rows.slice(first, e + 1)) }, want: signals(LANDS[tf].series, e, LANDS[tf].world) };
}
// Danh sách đúng: vét cạn từng khung rồi xếp chung. upto: chỉ những đoạn kết thúc trước mốc này.
function truth({ px, n, meta }, want, tfs, upto = Infinity) {
  const all = tfs.flatMap(tf => {
    const { series, world } = LANDS[tf], scores = allScores(px, series, meta, { want, world }).map((s, i) => i + n <= series.n && ALL[tf].start + (i + n) * ALL[tf].step <= upto ? s : -Infinity);
    return best(scores, n, 20).map(h => ({ tf, ...h, scores }));
  });
  return all.sort((a, b) => b.score - a.score).slice(0, 20);
}
function agree(hits, list, sample, want, why) {
  assert.deepEqual(hits.map(h => h.score.toFixed(9)), list.map(h => h.score.toFixed(9)), why);
  hits.forEach((h, k) => {
    assert.equal(`${h.tf} ${h.i}`, `${list[k].tf} ${list[k].i}`, `${why}, hạng ${k}`);
    assert.deepEqual([...h.miss].sort(), unlike(want, signals(LANDS[h.tf].series, h.i + sample.n - 1, LANDS[h.tf].world)).sort(), `${why}, hạng ${k}: tín hiệu bị ghi là lệch`);
  });
}

for (const [block, overlap, how] of [[300, 140, 'phần chồng đủ dài'], [300, 30, 'phần chồng ngắn hơn số nến phải nhìn lại'], [110, 105, 'khối nhỏ nên nhiều đoạn nằm sát mép']]) test(`tín hiệu bối cảnh qua nhiều khối và khung gộp vẫn đúng như vét cạn, ${how}`, async () => {
  const s = await visit(edition(ROWS, { block, overlap, more: MORE })), tfs = ['1h', '4h', '8h', '1d'], list = tfs.map(tf => ({ store: s, tf }));
  for (const [tf, e, n] of [['1h', 1100, 1], ['1h', 601, 1], ['1h', 1333, 5], ['1h', 900, 28], ['1h', 1500, 60], ['1h', 1200, 101], ['1h', 1400, 150], ['4h', 330, 5], ['1d', 60, 3]]) {
    const sample = sampleAt(s, tf, e, n), before = ALL[tf].start + (e - n + 1) * ALL[tf].step, { want } = sample;
    for (const upto of [undefined, before]) {
      const { hits, facts } = await search(list, pool, sample.px, () => {}, undefined, { meta: sample.meta, around: sample.around, before: upto });
      assert.deepEqual(NAMES.filter(k => facts[k] === null).sort(), Object.keys(want).filter(k => want[k] === null).sort());
      agree(hits, truth(sample, want, tfs, upto), sample, want, `mẫu ${n} nến ${tf} kết thúc ở nến ${e}${upto ? ', chỉ quá khứ' : ''}`);
      if (!upto && n < 100) assert.deepEqual([hits[0].tf, hits[0].i, hits[0].miss], [tf, e - n + 1, []], 'chính nó thì phải đứng đầu và khớp hết');
    }
  }
});

test('không lấy được phiên 8 giờ: bỏ hai tín hiệu cần nó cho cả lượt, những tín hiệu còn lại vẫn đúng', async () => {
  const e = edition(ROWS, { block: 300, overlap: 140, more: { '4h': MORE['4h'], '8h': MORE['8h'] } }), lost = Object.keys(e.files).filter(f => /8h/.test(f)), s = await visit(e);
  for (const f of lost) delete e.files[f];
  const sample = sampleAt(s, '1h', 1100, 5), want = { ...sample.want, day: null, session: null };
  assert.ok(lost.length && sample.want.day !== null && sample.want.session !== null);
  mockWait(); const { hits, facts } = await search([{ store: s, tf: '1h' }], pool, sample.px, () => {}, undefined, sample);
  assert.deepEqual([facts.day, facts.session], [null, null]); assert.notEqual(facts.up1, null);
  agree(hits, truth(sample, want, ['1h']), sample, want, 'thiếu phiên 8 giờ');
});

test('một đồng thiếu phiên 8 giờ thì cả lượt thôi xét hai tín hiệu đó, để đồng ấy không bị xếp thấp oan', async () => {
  mockWait();
  for (const [have, why] of [[MORE['8h'].rows.length, 'mất hẳn tệp'], [120, 'tệp dừng sớm mà sàn không trả lời']]) {
    // Đồng thứ hai y hệt đồng thứ nhất, nằm ở tệp khác, chỉ hỏng khung 8 giờ.
    const { rows, start, step } = MORE['8h'], build = k => edition(ROWS, { block: 300, overlap: 140, more: { '8h': { rows: rows.slice(0, k), start, step, end: start + k * step } } }), a = build(rows.length), b = build(have);
    const eth = JSON.parse(JSON.stringify(b.manifest.assets.BTC).replaceAll('btc/', 'eth/')), moved = Object.fromEntries(Object.entries(b.files).filter(([f]) => have < rows.length || !/8h/.test(f)).map(([f, x]) => [f.replace('btc/', 'eth/'), x]));
    const { BTC, ETH } = await open({ manifest: { ...a.manifest, assets: { ...a.manifest.assets, ETH: eth } }, files: { ...a.files, ...moved } }), sample = sampleAt(BTC, '1h', 1100, 5), want = { ...sample.want, day: null, session: null };
    const { hits, facts } = await search([BTC, ETH].map(store => ({ store, tf: '1h' })), pool, sample.px, () => {}, undefined, sample);
    assert.deepEqual([facts.day, facts.session], [null, null], why);
    for (const store of [BTC, ETH]) agree(hits.filter(h => h.store === store), truth(sample, want, ['1h']).slice(0, 10), sample, want, `${why}, ${store.asset}`); // hai đồng y hệt nhau nên phải chia đôi danh sách
  }
});

test('nến mới hơn kho: hỏi sàn thêm phiên 8 giờ rồi mới so; sàn không trả lời thì bỏ hai tín hiệu đó chứ không so với phiên cũ', async () => {
  const old = 1500, some = Object.fromEntries(FRAMES.map(tf => { const m = coarser(ROWS.slice(0, old), START, [tf])[tf]; return [tf, m]; })), build = () => edition(ROWS.slice(0, old), { block: 300, overlap: 140, more: some });
  for (const down of [false, true]) {
    const s = await visit(build()), at = N - 1, sample = sampleAt(s, '1h', at, 5), want = down ? { ...sample.want, day: null, session: null } : sample.want;
    sea = new FakeBinance(menu, () => START + N * HOUR + 5000);
    for (const tf of Object.keys(ALL)) sea.paint[`BTC/${tf}`] = { from: 0, px: flat(ALL[tf].rows).map(v => v / 100) };
    const reply = sea.reply.bind(sea); if (down) sea.reply = u => /interval=8h/.test(u.search) ? { status: 500, body: {} } : reply(u);
    const before = START + (at - 4) * HOUR, { hits, facts } = await search([{ store: s, tf: '1h' }], pool, sample.px, () => {}, undefined, { ...sample, before });
    assert.equal(s.count('1h'), N); assert.equal(facts.day === null, down); assert.equal(facts.session === null, down);
    agree(hits, truth(sample, want, ['1h'], before), sample, want, down ? 'sàn không trả lời' : 'phiên mới lấy từ sàn');
  }
});

test('ảnh không có tín hiệu bối cảnh: chỉ so hình như trước, không đụng tới phiên 8 giờ', async () => {
  const s = await visit(edition(ROWS, { block: 300, overlap: 140, more: MORE })), sample = sampleAt(s, '1h', 1100, 5);
  const { hits, facts } = await search([{ store: s, tf: '1h' }], pool, sample.px, () => {}, undefined, { meta: sample.meta });
  assert.equal(facts, null); assert.ok(hits.every(h => !('miss' in h))); assert.deepEqual(asked.filter(u => /8h/.test(u)), []);
  assert.deepEqual(hits.map(h => h.i), best(allScores(sample.px, LANDS['1h'].series, sample.meta), 5, 20).map(h => h.i));
});

test('số byte phải tải kể cả tệp phiên 8 giờ, và đã có trên máy thì không kể nữa', async () => {
  const e = edition(ROWS, { block: 300, overlap: 140, more: MORE }), size = tf => e.manifest.assets.BTC.tf[tf].blocks.reduce((t, b) => t + b.bytes, 0);
  const s = await visit(e), sample = sampleAt(s, '1h', 1100, 5);
  assert.equal(s.left(['1h']), size('1h')); assert.equal(s.left(['1h'], true), size('1h') + size('8h')); assert.equal(s.left(['8h'], true), size('8h'), 'không đếm hai lần');
  await search([{ store: s, tf: '1h' }], pool, sample.px, () => {}, undefined, sample);
  assert.equal(s.left(['1h'], true), 0); assert.equal(asked.filter(u => /8h/.test(u) && /bin/.test(u)).length, e.manifest.assets.BTC.tf['8h'].blocks.length, 'mỗi tệp chỉ tải một lần');
  // Khung nhỏ hơn đã nằm trên máy thì gộp ra phiên 8 giờ, khỏi tải.
  const t = await visit(e); await search([{ store: t, tf: '4h' }], pool, sample.px, () => {}); asked = [];
  assert.equal(t.left(['4h'], true), 0); await search([{ store: t, tf: '4h' }], pool, sample.px, () => {}, undefined, { ...sample, around: { ...sample.around, store: t } });
  assert.deepEqual(asked.filter(u => /bin/.test(u)), []);
});

test('mở lại trang khi IndexedDB đã có đuôi phiên 8 giờ: không hỏi thừa Binance, không treo 9 giây khi mạng 8h đứt, và dừng ngay nếu bị huỷ', async () => {
  const old = 1500, some = Object.fromEntries(FRAMES.map(tf => { const m = coarser(ROWS.slice(0, old), START, [tf])[tf]; return [tf, m]; }));
  const e = edition(ROWS.slice(0, old), { block: 300, overlap: 140, more: some });
  const s1 = await visit(e), at = N - 1, sample1 = sampleAt(s1, '1h', at, 5), before = START + (at - 4) * HOUR;
  sea = new FakeBinance(menu, () => START + N * HOUR + 5000);
  for (const tf of Object.keys(ALL)) sea.paint[`BTC/${tf}`] = { from: 0, px: flat(ALL[tf].rows).map(v => v / 100) };
  await search([{ store: s1, tf: '1h' }], pool, sample1.px, () => {}, undefined, { ...sample1, before });
  await new Promise(ok => setTimeout(ok, 20)); // chờ ghi ngầm đuôi 8h xuống IndexedDB
  assert.ok(boxes.tail.has('BTC/8h'), 'lượt đầu phải đã cất đuôi 8h xuống IndexedDB');

  // Ca 1: Mở lại tab mới (giữ nguyên IndexedDB boxes.tail, chưa nạp 8h vào RAM), tìm khung 1h -> cấm hỏi thừa Binance interval=8h.
  asked = [];
  const s2 = (await Store.open(new URL(s1.base))).BTC;
  assert.equal(s2.count('8h'), some['8h'].rows.length, 'tab mới mở chưa nạp đuôi 8h vào RAM');
  const sample2 = sampleAt(s2, '1h', at, 5);
  const { hits, facts } = await search([{ store: s2, tf: '1h' }], pool, sample2.px, () => {}, undefined, { ...sample2, before });
  assert.deepEqual(asked.filter(u => /interval=8h/.test(u)), [], 'IndexedDB đã đủ phiên 8h thì cấm hỏi thừa Binance');
  assert.notEqual(facts.day, null); assert.notEqual(facts.session, null);
  agree(hits, truth(sample2, sample2.want, ['1h'], before), sample2, sample2.want, 'phiên 8h lấy từ IndexedDB');

  // Ca 2: Mạng Binance interval=8h treo hẳn (blackhole) -> sessions() vẫn trả ngay lập tức từ IndexedDB, không chờ timeout 9 giây.
  asked = [];
  const s3 = (await Store.open(new URL(s1.base))).BTC;
  const prevFetch = globalThis.fetch;
  let hung8h = 0;
  try {
    globalThis.fetch = async (u, init) => {
      const url = new URL(u);
      if (url.hostname === 'data-api.binance.vision' && /interval=8h/.test(url.search)) {
        hung8h++;
        return new Promise(() => {});
      }
      return prevFetch(u, init);
    };
    const t0 = cpu();
    const got = await Promise.race([
      s3.sessions(START + at * HOUR),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Store.sessions() bị treo vì gọi mạng 8h thay vì đọc IndexedDB')), 4000)),
    ]);
    assert.ok(got && got.px.length > 0, 'phải trả đầy đủ phiên 8h từ IndexedDB');
    assert.equal(hung8h, 0, 'không được gửi yêu cầu interval=8h ra mạng');
    assert.ok(cpu() - t0 < 400, 'phải trả tức thì từ IndexedDB');
  } finally {
    globalThis.fetch = prevFetch;
  }

  // Ca 3: Huỷ AbortSignal giữa lúc đang recall('8h') -> ném đúng lỗi huỷ và không gọi tiếp refresh().
  const s4 = (await Store.open(new URL(s1.base))).BTC;
  const ac = new AbortController();
  const reason = new DOMException('Đã huỷ', 'AbortError');
  let refreshed = 0;
  s4.recall = async () => { ac.abort(reason); };
  s4.refresh = async () => { refreshed++; };
  await assert.rejects(s4.sessions(START + at * HOUR, ac.signal), err => err === reason);
  assert.equal(refreshed, 0, 'đã huỷ trong lúc recall() thì không được gọi tiếp refresh()');
});

// Tải hỏng thì trang chờ một giây rồi thử lại; bài kiểm khỏi chờ.
function mockWait() { const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 1000 ? 0 : ms, ...a); }

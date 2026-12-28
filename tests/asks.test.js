// Mỗi lượt tìm hỏi sàn mấy lần: dãy nào sàn chưa thể có gì mới thì khỏi hỏi, mà mọi con số vẫn y như hỏi đủ cả 65 dãy.
// Trọng tài là cách cũ, lượt nào cũng hỏi lại mọi dãy. Hai người mở cùng một trang, cùng một sàn, cùng một lúc, thì phải thấy cùng một thứ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boxes } from './fake-browser.js';
import { FakeBinance } from './fake-binance.js';
import { candles, coarser, series } from './fake-store.js';

const MIN = 6e4, M5 = 5 * MIN, HOUR = 60 * MIN, DAY = 24 * HOUR;
const DAWN = Date.UTC(2026, 5, 1); // mồng một, thứ Hai, cũng là mốc nến 3 ngày: 0 giờ hôm nay khung nào cũng có nến đóng, nên không ngày nào phải hỏi nhiều hơn
const FROM = DAWN - 40 * DAY, ASSETS = ['BTC', 'ETH', 'BNB', 'SOL', 'LINK'], FRAMES = ['5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'];
const TRUTH = Object.fromEntries(ASSETS.map((a, k) => { const rows = candles(42 * 288, 6e6 / (k + 1), 3 + 8 * (k % 2)); return [a, { '5m': { rows, start: FROM, step: M5 }, ...coarser(rows, FROM, FRAMES.slice(1), M5) }]; }));

let now = DAWN, skew = 0, slept = 0; // giờ sàn; đồng hồ máy chạy nhanh hơn bao nhiêu; máy đã ngủ bao lâu, là lúc performance.now() đứng yên
Date.now = () => now + skew; performance.now = () => now - DAWN - slept;

// Sàn: nến đang chạy thì số còn dở, nến vừa đóng thì gần một phút sau vẫn có thể còn được sửa. behind: số nến ra chậm hơn giờ của chính sàn.
let behind = 0;
const fixing = (a, tf, i) => (i * 7919 + ASSETS.indexOf(a) * 4231 + FRAMES.indexOf(tf) * 3581) % 55_000;
class Sea extends FakeBinance {
  candle(a, tf, i) {
    const seen = this.now(), open = this.open(a, tf, i), close = this.open(a, tf, i + 1), at = t => TRUTH[a]['5m'].rows[Math.floor((Math.max(t, FROM) - FROM) / M5)][0];
    const [o, h, l, c] = seen < close ? [at(open), Math.max(at(open), at(seen)), Math.min(at(open), at(seen)), at(seen)] : TRUTH[a][tf].rows[i], late = seen >= close && seen < close + fixing(a, tf, i);
    return [open, ...[o, h, l, late ? l : c].map(v => (v / 100).toFixed(2)), '12.5', close - 1];
  }
  reply(url) { return url.pathname.endsWith('/time') ? { status: 200, body: { serverTime: now } } : super.reply(url); }
}
const sea = new Sea({ assets: Object.fromEntries(ASSETS.map(a => [a, { digits: 2, tf: TRUTH[a] }])) }, () => now - behind);

// Một bản của kho: mọi nến đã đóng trước mốc upto.
function edition(upto) {
  const files = {}, assets = {};
  for (const a of ASSETS) {
    assets[a] = { digits: 2, tf: {} };
    for (const tf of FRAMES) {
      const { rows, start, step } = TRUTH[a][tf], n = sea.slot(a, tf, upto), s = series(tf, rows.slice(0, n), { block: 4096, overlap: 200, start, step, end: sea.open(a, tf, n) }), own = f => f.replace('btc/', `${a.toLowerCase()}/`);
      for (const b of s.meta.blocks) { files[own(b.file)] = s.files[b.file]; b.file = own(b.file); }
      assets[a].tf[tf] = s.meta;
    }
  }
  return { manifest: { format: 1, block: 4096, overlap: 200, built: upto, assets }, files };
}

let site = edition(DAWN - DAY), asks = 0, down = () => false; // down(việc gì, địa chỉ): lời gọi này có rớt không
globalThis.fetch = async u => {
  u = new URL(u);
  if (u.hostname === 'data-api.binance.vision') {
    asks++; if (down(u.pathname.split('/').at(-1), u)) throw new TypeError('Failed to fetch');
    const { status, body } = sea.reply(u); sea.calls.length = 0; return Response.json(body, { status });
  }
  if (u.pathname.endsWith('manifest.json')) return new Response(JSON.stringify(site.manifest));
  const f = site.files[u.pathname.replace('/data/', '')]; return f ? new Response(f) : new Response('', { status: 404 });
};
const { Store } = await import('../web/js/service/store.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const { CTX_LEN, contextMeta } = await import('../web/js/core/score.js');
const { LEAD } = await import('../web/js/core/context.js');
await (await import('../web/js/io/db.js')).get('tail', ''); // lần mở IndexedDB đầu tiên dựng bảng trống, nên mở trước khi chia đĩa cho từng người

const scan = { stop() {}, run: async (op, args) => run({ op, args: args() }) };
const skim = { stop() {}, run: async () => ({ folds: {}, cuts: [], hits: [], rise: [], spent: [], fast: true }) }; // không so gì cả, dành cho bài chỉ đếm lời gọi
const calm = async () => { for (let k = 0; k < 10; k++) await new Promise(setImmediate); }; // chờ ghi xong xuống máy

// Một người mở trang. thorough: người hỏi đủ. disk: IndexedDB của riêng người này, đưa cái cũ vào là mở lại trang.
let homes = 0;
async function open(thorough, disk = new Map()) {
  const stores = await Store.open(new URL(`http://kho${homes++}.test/data/`));
  if (thorough) for (const s of Object.values(stores)) s.catchUp = s.refresh;
  return { stores, disk };
}
// Một lượt tìm lúc này, như trang gửi đi: mẫu là n nến BTC 5 phút vừa đóng; photo: mẫu ảnh, không biết là của lúc nào, ở đây chụp cả nến đang chạy. px: đưa sẵn hình của mẫu, và chỉ so hình, không so bối cảnh.
async function find({ stores, disk }, { px: own, n = own ? own.length / 4 : 40, photo = false, assets = ASSETS, frames = FRAMES, pool = scan } = {}) {
  const end = sea.slot('BTC', '5m', now) + (photo ? 1 : 0), at = end - n, flat = (a, z) => TRUTH.BTC['5m'].rows.slice(a, z).flat(), px = own ?? flat(at, end), list = assets.flatMap(a => frames.map(tf => ({ store: stores[a], tf })));
  if (photo && !own) px.splice(-4, 4, ...sea.candle('BTC', '5m', end - 1).slice(1, 5).map(v => Math.round(v * 100)));
  boxes.tail = disk; const was = asks;
  const out = await search(list, pool, px, () => {}, undefined, { ahead: n, aheads: [n], meta: contextMeta(px, flat(at - CTX_LEN, at), !photo), ...(photo ? {} : { before: FROM + at * M5, around: own ? null : { store: stores.BTC, tf: '5m', first: end - LEAD - 1, px: flat(end - LEAD - 1, end) } }) });
  await calm(); return { ...out, asks: asks - was, ups: list.map(x => out.rise(x.store, x.tf, n)) };
}
// Nến đã đóng nối sau kho. Mỗi lần hỏi chỉ đụng tới nến cuối và nến mới, nên giữa hai lượt chỉ cần so mấy nến cuối.
const held = ({ stores }, a, tf, last) => { const s = stores[a], { px, idle } = s.tail[tf]; return [s.count(tf), px.slice(-4 * last), idle.slice(-last)]; };
const same = (x, y, why, last = 3) => { for (const a of ASSETS) for (const tf of FRAMES) assert.deepEqual(held(x, a, tf, last), held(y, a, tf, last), `${why}: ${a} ${tf}`); };
// Người này đang giữ đủ mọi nến đã đóng tới giờ này, và nến nào cũng là số chốt.
const exact = ({ stores }, frames = FRAMES) => { for (const a of ASSETS) for (const tf of frames) { const s = stores[a], n = sea.slot(a, tf, now); assert.deepEqual([s.count(tf), s.tail[tf].px], [n, TRUTH[a][tf].rows.slice(s.tf[tf].count, n).flatMap(r => r.slice(0, 4))], `${a} ${tf}`); } };
const told = ({ hits, facts, total, ups }) => ({ total, facts, ups, hits: hits.map(({ store, tf, i, score, miss, near }) => [store.asset, tf, i, score, miss, near.join()]) });

// Cả hai cùng tìm vào lúc now rồi so từng con số. -> kết quả của người hỏi ít
async function both(lean, full, why, how) {
  const a = await find(lean, how), b = await find(full, how);
  same(lean, full, why); assert.deepEqual(told(a), told(b), why); assert.equal(a.hits.length, 20, why); assert.ok(a.stale <= b.stale, why);
  return a;
}

const MOMENT = (h, m = 0, ms = 1300) => DAWN + h * HOUR + m * MIN + ms;
const pair = async () => [await open(false), await open(true)];

test('một ngày ở khung 5 phút, đúng ngày nhiều nến đóng nhất: 288 lượt tìm trên 65 dãy hỏi sàn không quá mốc, mà nến giữ được y như hỏi đủ', async t => {
  const [lean, full] = await pair(), most = JSON.parse(readFileSync(new URL('moc.json', import.meta.url)))['lượt tìm']['trần lời gọi sàn trong một ngày, khung 5 phút'];
  let few = 0, many = 0;
  for (let k = 0; k < 288; k++) {
    now = DAWN + k * M5 + 1300 + k * 977 % 2400; // trang thấy nến mới rồi tự tìm, 1,3 đến 3,7 giây sau giờ đóng
    few += (await find(lean, { pool: skim })).asks; many += (await find(full, { pool: skim })).asks;
    same(lean, full, `lượt ${k}`);
  }
  same(lean, full, 'cuối ngày', Infinity);
  t.diagnostic(`${few} lời gọi, hỏi đủ thì ${many}`); assert.equal(many, 288 * 65);
  assert.ok(few <= most, `${few} lời gọi, trần là ${most}`);
});

test('sàn sửa nến vừa đóng, người xem bấm Tìm dồn dập: lượt nào cũng ra đúng 20 đoạn như hỏi đủ, và nến sửa xong thì có ngay số đúng', async () => {
  const [lean, full] = await pair();
  for (const [h, m, ms] of [[0, 0, 1300], [0, 0, 4000], [0, 0, 21_000], [0, 1, 2000], [0, 5, 1300], [0, 10, 1300], [1, 0, 1300], [1, 0, 2500], [1, 5, 1300], [1, 10, 1300], [1, 11, 2000]]) { now = MOMENT(h, m, ms); await both(lean, full, `${h}:${m} +${ms}`); }
  exact(lean);
});

test('mẫu ảnh thì luôn hỏi đủ, vì cây cuối trong ảnh có thể là nến đang chạy', async () => {
  const [lean, full] = await pair();
  for (const [m, how] of [[0], [5], [7, { photo: true }], [8, { photo: true, n: 12 }], [10], [12, { photo: true }]]) {
    now = MOMENT(3, m); const { hits: [top], asks } = await both(lean, full, `phút ${m}`, how);
    if (how) assert.deepEqual([top.store.asset, top.tf, top.i + (how.n ?? 40) - 1, asks], ['BTC', '5m', top.store.count('5m'), 65]); // đúng chỗ đang chạy của thị trường lúc chụp
  }
});

// Đoạn cuối của một dãy đúng như kho đang giữ: n - 1 nến đã đóng và nến đang chạy.
const running = (s, tf, n) => [...s.tail[tf].px.slice(-4 * (n - 1)), ...s.tail[tf].form.px];
const pastClosed = ({ hits }, n) => hits.filter(h => h.i + n > h.store.count(h.tf)).map(h => `${h.store.asset} ${h.tf} ${h.i}`);

test('dãy khỏi hỏi thì bỏ nến đang chạy cũ: ảnh tới lúc mất mạng cũng không được so với số đã lỗi thời đó', async () => {
  const lean = await open(false), btc = lean.stores.BTC; now = MOMENT(3, 5); await find(lean, { photo: true });
  const px = running(btc, '4h', 6), had = await find(lean, { px, photo: true }); assert.deepEqual([had.hits[0].tf, had.hits[0].i + 5, had.spared], ['4h', btc.count('4h'), 0]); // hỏi được thì đoạn đang chạy đứng đầu
  now = MOMENT(3, 10); assert.equal((await find(lean)).spared, 60); down = () => true; now = MOMENT(3, 12);
  const { hits, stale } = await find(lean, { px, photo: true }); down = () => false; assert.equal(stale, 65); assert.equal(hits.length, 20); assert.deepEqual(pastClosed({ hits: hits.filter(h => h.tf !== '5m') }, 6), []);
});

test('dãy hỏi hỏng đã lâu: nến đang chạy lấy từ trước đó không được đem so như một nến đã đóng', async () => {
  const lean = await open(false); now = MOMENT(4, 10); await find(lean); const eth = lean.stores.ETH, px = running(eth, '15m', 5), at = eth.count('15m');
  down = (op, u) => u.searchParams.get('symbol') === 'ETHUSDT' && u.searchParams.get('interval') === '15m';
  for (const m of [15, 25, 35, 45, 55]) { now = MOMENT(4, m); const { hits, stale } = await find(lean, { px }); assert.deepEqual([stale, eth.count('15m'), hits.length], [1, at, 20]); assert.deepEqual(pastClosed({ hits }, 5), [], `phút ${m}`); }
  down = () => false;
});

test('số nến của sàn ra chậm hơn giờ của chính nó: nến lấy lúc còn dở thì lượt sau phải hỏi lại', async () => {
  const [lean, full] = await pair();
  for (const [ms, slow] of [[1300, 0], [70_000, 80_000], [100_000, 0], [M5 + 1300, 30_000], [M5 + 90_000, 0]]) { behind = slow; now = MOMENT(2, 0, ms); await both(lean, full, `+${ms}, chậm ${slow}`); }
  behind = 0;
});

test('rớt mạng cả lượt hay rớt vài dãy: dãy hỏi hỏng thì lượt sau hỏi lại, không lượt nào khác hỏi đủ', async () => {
  const [lean, full] = await pair(); let k = 0, lost = 0;
  const some = (op, u) => op === 'klines' && (ASSETS.indexOf(u.searchParams.get('symbol').slice(0, -4)) * 5 + FRAMES.indexOf(u.searchParams.get('interval')) * 3 + k) % 4 === 0;
  for (const cut of [() => false, some, some, () => true, () => true, some, () => false, some, some, () => false]) {
    now = MOMENT(3, 45) + M5 * k++; down = cut; lost += (await both(lean, full, `lượt ${k}`)).stale;
  }
  down = () => false; assert.ok(lost > 20, `chỉ ${lost} lần hỏi hỏng`);
  assert.equal((await both(lean, full, 'có mạng lại')).stale, 0);
});

test('chưa so được giờ với sàn thì không dãy nào được coi là khỏi hỏi; máy ngủ dậy hay bị chỉnh giờ cũng không sót nến', async () => {
  const [lean, full] = await pair(), step = async (ms, why) => { now += ms; return both(lean, full, why); };
  now = MOMENT(5); await both(lean, full, 'đồng hồ đúng'); await step(M5, 'đồng hồ đúng, lượt hai');
  skew = 7 * MIN; await step(M5, 'máy bị chỉnh nhanh 7 phút'); skew = -3 * HOUR; await step(M5, 'máy bị chỉnh chậm 3 giờ');
  slept += 47 * MIN; await step(47 * MIN, 'ngủ 47 phút'); slept += 2 * HOUR; down = op => op === 'time';
  assert.equal((await step(2 * HOUR, 'ngủ 2 giờ, dậy chưa hỏi được giờ')).stale, 65); down = () => false; assert.equal((await step(MIN, 'hỏi được giờ rồi')).stale, 0); skew = 0;
});

test('kho trên trang có bản mới, dài hơn hay ngắn đi: nối tiếp đúng như hỏi đủ', async () => {
  const [lean, full] = await pair(), publish = async upto => { site = edition(upto); for (const { stores } of [lean, full]) assert.equal(await stores.BTC.renew(stores.BTC.built), true); };
  now = MOMENT(8, 0); await both(lean, full, 'bản đầu'); now = MOMENT(8, 0, 30_000); await publish(DAWN + 8 * HOUR); await both(lean, full, 'bản mới vừa tới đúng nến cuối');
  now = MOMENT(8, 5); await both(lean, full, 'lượt sau'); await publish(DAWN - 2 * DAY); now = MOMENT(8, 10); await both(lean, full, 'lùi về bản ngắn hơn'); now = MOMENT(8, 15); await both(lean, full, 'lượt sau nữa');
  site = edition(DAWN - DAY);
});

test('mở lại trang: nến cuối cất trên máy có thể còn là số chưa sửa, nên phải hỏi lại', async () => {
  let [lean, full] = await pair(); now = MOMENT(9); await both(lean, full, 'lần mở đầu');
  now = MOMENT(9, 1, 5000); lean = await open(false, lean.disk); full = await open(true, full.disk); await both(lean, full, 'mở lại');
  now = MOMENT(9, 5); await both(lean, full, 'lượt sau');
  lean = await open(false, lean.disk); down = () => true; skew = 5 * MIN; now = MOMENT(9, 6); assert.equal((await find(lean)).stale, 65); down = () => false; skew = 0; // mở lại lúc mất mạng: chưa so được giờ, chỉ còn trông vào nến cất trên máy
  exact(lean, FRAMES.slice(1));
});

test('sàn ngừng khớp lệnh rồi chạy lại: chờ nến thì cứ hỏi, có nến là nối', async () => {
  const [lean, full] = await pair(); now = MOMENT(10); await both(lean, full, 'trước lúc ngừng');
  sea.halt = DAWN + 10 * HOUR + 7 * MIN; for (const m of [5, 10, 15, 30]) { now = MOMENT(10, m); await both(lean, full, `ngừng, phút ${m}`); }
  sea.halt = Infinity; for (const m of [35, 40]) { now = MOMENT(10, m); await both(lean, full, `chạy lại, phút ${m}`); }
});

test('riêng nến 8 giờ hỏi hỏng: có so được hôm trước và phiên trước hay không cũng y như hỏi đủ', async () => {
  const [lean, full] = await pair(), few = { n: 5, assets: ['BTC', 'ETH'], frames: ['12h'] }, days = [];
  for (const [h, m, cut] of [[4, 0, false], [12, 0, true], [12, 5, true], [12, 10, true], [12, 15, false], [12, 20, true]]) { down = (op, u) => cut && u.search.includes('ETHUSDT&interval=8h'); now = MOMENT(h, m); const { facts, spared } = await both(lean, full, `${h}:${m}`, few); days.push([spared, facts.day !== null]); }
  down = () => false; assert.deepEqual(days, [[0, true], [0, false], [0, false], [2, false], [2, true], [2, true]]); // khỏi hỏi nến 12 giờ mà vẫn biết là đang thiếu nến 8 giờ
});

test('sàn chậm quá 9 giây thì tìm bằng nến đang có, lượt sau hỏi lại', async t => {
  const lean = await open(false), { fetch } = globalThis, hung = []; t.after(() => { globalThis.fetch = fetch; }); now = MOMENT(13); await find(lean);
  t.mock.timers.enable({ apis: ['setTimeout'] }); globalThis.fetch = (u, opt) => String(u).includes('ETHUSDT') ? new Promise((_, no) => { hung.push(no); }) : fetch(u, opt);
  now = MOMENT(13, 5); let out = null; const job = find(lean).then(r => { out = r; }); await calm(); assert.equal(out, null, 'chưa hết hạn thì còn chờ');
  t.mock.timers.tick(9000); await job; t.mock.timers.reset(); assert.deepEqual([hung.length, out.stale, out.hits.length], [4, 4, 20]); // 13 giờ đóng nến 5, 15, 30 phút và 1 giờ, lần này hỏi để lấy số chốt; chín khung kia khỏi hỏi
  globalThis.fetch = fetch; for (const no of hung) no(new Error('hết giờ')); await calm();
  now = MOMENT(13, 6); out = await find(lean); assert.deepEqual([out.asks, out.stale], [8, 0], 'bốn dãy vừa hỏng, và nến 5 phút của bốn đồng kia'); exact(lean);
});

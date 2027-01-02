// Nến trực tiếp — đồng bộ nâng cao: phản hồi chồng lấn/cũ, kho dự phòng storedErr, đa tab BroadcastChannel, Web Locks, phạt 429 và dọn tài nguyên.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { FakeBinance } from './fake-binance.js';
import { shelf, other } from './fake-browser.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/', man = JSON.parse(await readFile(dir + 'manifest.json'));
const M = 60000, END = Math.max(...Object.values(man.assets).map(a => a.tf['1m'].end));
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: END });
performance.now = () => Date.now() - END;
const site = new FakeBinance(man, () => Date.now());
let offline = false;
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (offline) throw new TypeError('Failed to fetch');
  const { status, body } = site.reply(new URL(u));
  return Response.json(body, { status });
};
const page = { hidden: false, on: {} };
globalThis.document = { get hidden() { return page.hidden; }, addEventListener: (k, f) => { page.on[k] = f; } };
globalThis.addEventListener = (k, f) => { page.on[k] = f; };

const { Store } = await import('../web/js/service/store.js');
const { Feed, Feeds, Live } = await import('../web/js/service/live.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const stores = await Store.open(pathToFileURL(dir));
const rest = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };
const tidy = (feed, step) => { for (let k = 1; k < feed.rows.length; k++) assert.equal(feed.rows[k].t - feed.rows[k - 1].t, step, `hổng ở nến ${k}`); };

test('poll() gặp phản hồi chồng lấn nhiều nến hoặc cũ hơn (stale cache): không tạo mốc thời gian trùng lặp hay thụt lùi', async () => {
  const btc = stores.BTC, f = new Feed(btc, '5m');
  await f.poll();
  assert.equal(f.rows.length, 320);
  const lastSlot = btc.slot('5m', f.rows.at(-1).t);
  const prevFetch = globalThis.fetch;

  try {
    // 1. Phản hồi chồng lấn 3 nến cũ + 1 nến mới vừa đóng (bắt đầu từ lastSlot - 2 đến lastSlot + 1).
    mock.timers.tick(5 * M + 2000);
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      const rows = [lastSlot - 2, lastSlot - 1, lastSlot, lastSlot + 1, lastSlot + 2].map(i => site.candle('BTC', '5m', i));
      return Response.json(rows, { status: 200 });
    };
    await f.poll();
    assert.equal(f.rows.length, 320);
    assert.equal(btc.slot('5m', f.rows.at(-1).t), lastSlot + 1);
    assert.equal(new Set(f.rows.map(r => r.t)).size, f.rows.length, 'không được có nến trùng mốc thời gian');
    tidy(f, 5 * M);

    // 2. Phản hồi cũ từ bộ nhớ đệm trung gian (chỉ đến lastSlot - 1, cũ hơn hiện tại 2 nến): giữ nguyên dãy, không thụt lùi.
    const snapshot = f.rows.map(r => r.t);
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      const rows = [lastSlot - 2, lastSlot - 1].map(i => site.candle('BTC', '5m', i));
      return Response.json(rows, { status: 200 });
    };
    await f.poll();
    assert.deepEqual(f.rows.map(r => r.t), snapshot, 'phản hồi cũ không được cắt lùi hay ghép ngược thời gian');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Feed.poll(): không nhân đôi nến biên đã đóng vào form khi đồng hồ lệch nhẹ và không lùi form về quá khứ khi gặp phản hồi cũ', async () => {
  const btc = stores.BTC, f = new Feed(btc, '5m');
  await f.poll();
  const lastSlot = btc.slot('5m', f.rows.at(-1).t);
  const liveFormSlot = btc.slot('5m', f.form.t);
  assert.equal(liveFormSlot, lastSlot + 1);
  const prevFetch = globalThis.fetch;
  const openRow = slotIdx => {
    const r = [...site.candle('BTC', '5m', slotIdx)];
    r[6] = site.now() + 60_000; // ép !closed bất kể mốc đóng của slot
    return r;
  };

  try {
    // 1a. Hỏi lại nến lastSlot (đã nằm trong f.rows) nhưng lệch đồng hồ làm cả lastSlot lẫn lastSlot + 1 đều mang !closed:
    //     f.form phải là lastSlot + 1, tuyệt đối không nhân đôi lastSlot.
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([openRow(lastSlot), openRow(lastSlot + 1)], { status: 200 });
    };
    await f.poll();
    assert.equal(btc.slot('5m', f.rows.at(-1).t), lastSlot);
    assert.ok(f.form && btc.slot('5m', f.form.t) === lastSlot + 1, 'form phải chọn nến kế tiếp (lastSlot + 1), không được trùng lastSlot');

    // 1b. Chỉ trả về mỗi lastSlot với !closed: không được nhân đôi lastSlot vào f.form.
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([openRow(lastSlot)], { status: 200 });
    };
    await f.poll();
    assert.equal(btc.slot('5m', f.rows.at(-1).t), lastSlot);
    assert.equal(f.form, null, 'chỉ có nến đã đóng trả về !closed thì form phải là null, không được nhân đôi');

    // Khôi phục form hợp lệ ở lastSlot + 1 trước khi thử proxy cũ.
    globalThis.fetch = prevFetch;
    await f.poll();
    assert.equal(btc.slot('5m', f.form.t), lastSlot + 1);

    // 2. Proxy trả phản hồi cũ chứa nến đang chạy ở quá khứ [lastSlot - 2 (closed), lastSlot - 1 (!closed)]:
    //    không được lùi f.rows cũng như không được lùi f.form về lastSlot - 1.
    const snapshot = f.rows.map(r => r.t);
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([site.candle('BTC', '5m', lastSlot - 2), openRow(lastSlot - 1)], { status: 200 });
    };
    await f.poll();
    assert.deepEqual(f.rows.map(r => r.t), snapshot);
    assert.ok(f.form && btc.slot('5m', f.form.t) === lastSlot + 1, 'phản hồi cũ không được kéo f.form lùi về quá khứ');

    // 3. Khung tháng 1M (step = 0): cùng bất biến không trùng nến biên đã đóng.
    const m = new Feed(btc, '1M');
    globalThis.fetch = prevFetch;
    await m.poll();
    const mLast = btc.slot('1M', m.rows.at(-1).t);
    const openMonth = slotIdx => {
      const r = [...site.candle('BTC', '1M', slotIdx)];
      r[6] = site.now() + 60_000;
      return r;
    };
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([openMonth(mLast), openMonth(mLast + 1)], { status: 200 });
    };
    await m.poll();
    assert.ok(m.form && btc.slot('1M', m.form.t) === mLast + 1, 'khung 1M cũng phải chọn tháng kế tiếp thay vì trùng tháng vừa đóng');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Feed.stored(): lưu lỗi storedErr khi không tải được kho dự phòng và tự xóa khi có dữ liệu trở lại', async () => {
  const f = new Feed(stores.ETH, '15m');
  assert.equal(f.storedErr, null);
  const prevFetch = globalThis.fetch;
  const failStored = async feed => {
    const job = feed.stored();
    job.catch(() => {});
    for (let k = 0; k < 5; k++) { await rest(); mock.timers.tick(1000); }
    return job;
  };
  offline = true;
  shelf.clear();
  try {
    // 1. Ngoại tuyến và tệp .bin chưa có trong cache: stored() từ chối và đánh dấu storedErr.
    globalThis.fetch = async u => {
      if (String(u).startsWith('file:')) throw new TypeError('Failed to fetch');
      return prevFetch(u);
    };
    await assert.rejects(failStored(f), /Không tải được dữ liệu nến|mạng yếu/);
    assert.ok(f.storedErr instanceof Error, 'phải ghi nhận storedErr để giao diện ngừng treo ở "Đang tải…"');
    assert.equal(f.rows.length, 0);

    // 2. Có dữ liệu kho lại (mạng nội bộ thông nhưng Binance vẫn mất): stored() nạp đủ và xóa storedErr.
    globalThis.fetch = prevFetch;
    await f.stored();
    assert.equal(f.storedErr, null, 'tải được kho dự phòng thì phải xóa storedErr');
    assert.equal(f.rows.length, 320);

    // 3. Khởi động lại lỗi nhưng Binance phục hồi (poll() thành công): poll() tự xóa storedErr.
    const f2 = new Feed(stores.LINK, '6h');
    const origRange = stores.LINK.range.bind(stores.LINK);
    stores.LINK.range = async () => { throw new Error('Không tải được dữ liệu nến, có thể do mạng yếu. Hãy thử lại.'); };
    try {
      await assert.rejects(f2.stored(), /Không tải được dữ liệu nến/);
    } finally {
      stores.LINK.range = origRange;
    }
    assert.ok(f2.storedErr instanceof Error);
    offline = false;
    globalThis.fetch = prevFetch;
    await f2.poll();
    assert.equal(f2.storedErr, null, 'poll() thành công phải xóa storedErr');
    assert.ok(f2.rows.length > 0);
  } finally {
    offline = false;
    globalThis.fetch = prevFetch;
  }
});

test('hai tab cùng cần một dãy nến: tab kia hỏi rồi thì tab này dùng luôn, tab kia thôi thì tự hỏi', async () => {
  const feeds = new Feeds(stores), f = feeds.of('ETH', '5m'), live = new Live(() => {}), polls = () => site.calls.filter(u => u.includes('/klines')).length;
  assert.equal(feeds.of('ETH', '5m'), f, 'mỗi dãy nến chỉ có một chỗ giữ');
  live.set(f); await rest(); assert.ok(f.live);
  const start = polls(), ask = (feed, limit = 2) => { // tab kia hỏi sàn rồi kể lại
    const { asset } = feed.store, { body } = site.reply(new URL(`https://x/klines?symbol=${asset}USDT&interval=${feed.tf}&limit=${limit}`)); site.calls.pop();
    other('klines', { asset, tf: feed.tf, raw: body, asked: site.now() - 1000 });
  };
  for (let s = 0; s < 20; s++) { mock.timers.tick(1000); await rest(); if (s % 2 === 0) ask(f); await rest(); }
  assert.equal(polls() - start, 0, 'không hỏi lần nào');
  assert.equal(live.ok, true); assert.equal(f.form.t, site.open('ETH', '5m', site.slot('ETH', '5m', site.now()))); tidy(f, 5 * M);
  for (let s = 0; s < 8; s++) { mock.timers.tick(1000); await rest(); }
  assert.ok(polls() - start >= 4, 'tab kia đóng thì tự hỏi');
  // Tin cũ, tin không liền với dãy đang có, tin rác, tin của đồng không có: bỏ qua.
  const was = JSON.stringify([f.rows, f.form]);
  other('klines', { asset: 'ETH', tf: '5m', raw: [], asked: site.now() }); other('klines', { asset: 'ETH', tf: '5m', raw: 'rác', asked: site.now() }); other('klines', { asset: 'XYZ', tf: '5m', raw: [], asked: 1 });
  const old = site.now; site.now = () => old() - 60 * M; ask(f); site.now = () => old() + 60 * M; ask(f); site.now = old;
  assert.equal(JSON.stringify([f.rows, f.form]), was);
  other('rest', 60000); const n = polls(); live.wake(); await rest(); mock.timers.tick(30000); await rest();
  assert.equal(polls(), n, 'sàn phạt tab kia thì tab này cũng nghỉ, vì sàn tính theo địa chỉ mạng');
  live.set(null); await rest(); mock.timers.tick(60000); await rest();
});

test('tab này đang hỏi dở thì lượt hỏi sau chờ cùng, không bỏ đi tay không như khi tab khác đang giữ khoá', async t => {
  /** Khoá như của trình duyệt: ai đang giữ thì người tới sau nhận null. */
  const taken = new Set(), locks = { request: async (name, _, work) => { if (taken.has(name)) return work(null); taken.add(name); try { return await work({ name }); } finally { taken.delete(name); } } };
  Object.defineProperty(globalThis.navigator, 'locks', { value: locks, configurable: true }); t.after(() => { delete globalThis.navigator.locks; });
  const f = new Feed(stores.SOL, '5m'), had = site.calls.length, early = f.poll(), late = f.poll(); // như lượt tải trước ở màn đăng nhập, rồi đăng nhập xong khi nó chưa về
  await late; assert.ok(f.live && f.rows.length > 300, 'lượt sau xong mà chưa có nến nào: trang tưởng không gọi được sàn, tải nến trong kho về rồi đứng ở "Đang kết nối…"');
  await early; assert.equal(site.calls.slice(had).filter(u => u.includes('/klines')).length, 1, 'hỏi sàn hai lần cho cùng một thứ');
  taken.add('nến SOL/5m'); const rows = f.rows.at(-1); await f.poll(); assert.equal(f.rows.at(-1), rows); assert.equal(site.calls.slice(had).filter(u => u.includes('/klines')).length, 1, 'tab khác đang hỏi thì vẫn phải nhường');
  taken.clear(); await f.poll(); assert.equal(site.calls.slice(had).filter(u => u.includes('/klines')).length, 2);
});

test('Feed.ensure() không gọi store.refresh() khi refresh:false và báo 418/429 về Live.pauseForRateLimit()', async () => {
  const f = new Feed(stores.BTC, '5m');
  await f.poll();
  // Nhảy qua 1200 nến để chắc chắn có khoảng hổng giữa kho tĩnh và f.rows[0].
  mock.timers.tick(5 * 1200 * M);
  await f.poll();
  assert.ok(stores.BTC.slot('5m', f.rows[0].t) > stores.BTC.count('5m'));

  const origRefresh = stores.BTC.refresh.bind(stores.BTC);
  let refreshCalls = 0;
  let rateLimits = 0;
  try {
    // 1. Khi refresh:false (đang ngoại tuyến hoặc bị 418/429): tuyệt đối không gọi store.refresh().
    stores.BTC.refresh = async () => { refreshCalls++; return origRefresh('5m'); };
    const skipped = await f.ensure(1500, { refresh: false, onRateLimit: () => rateLimits++ });
    assert.equal(skipped, false);
    assert.equal(refreshCalls, 0, 'refresh:false không được gọi store.refresh() vượt rào backoff');
    assert.equal(rateLimits, 0);

    // 2. Khi refresh:true gặp HTTP 429: phải báo onRateLimit để Live bật thời gian nghỉ 60 giây.
    stores.BTC.refresh = async () => {
      refreshCalls++;
      throw Object.assign(new Error('Binance trả lời 429'), { status: 429 });
    };
    const failed = await f.ensure(1500, { refresh: true, onRateLimit: () => rateLimits++ });
    assert.equal(failed, false);
    assert.equal(refreshCalls, 1);
    assert.equal(rateLimits, 1, 'HTTP 429 từ store.refresh() phải báo ngược về Live');

    // 3. Live.pauseForRateLimit() / Live.cooling chặn poll trong đúng 60 giây.
    const live = new Live(() => {});
    assert.equal(live.cooling, false);
    live.pauseForRateLimit();
    assert.equal(live.cooling, true);
    let polled = 0;
    live.set({ poll: async () => { polled++; } });
    await rest();
    assert.equal(polled, 0, 'đang cooling thì không được hỏi Binance');
    mock.timers.tick(59_000);
    await rest();
    assert.equal(polled, 0);
    mock.timers.tick(2_000);
    await rest();
    assert.equal(polled, 1, 'hết 60 giây nghỉ thì tự hỏi lại');
    assert.equal(live.cooling, false);
    live.set(null);
  } finally {
    stores.BTC.refresh = origRefresh;
  }
});

test('sàn bảo hỏi chậm lại thì cả trang ngừng hỏi, kể cả lượt tìm và việc so lại giờ; hết hạn nghỉ thì hỏi lại được', async () => {
  const live = new Live(() => {}), pool = { run: async (op, args) => run({ op, args: args() }), stop() {} }, S = stores.SOL, list = ['1d', '3d', '1w'].map(tf => ({ store: S, tf }));
  site.status = 429; await assert.rejects(S.refresh('12h'), { status: 429 }); site.status = 200;
  assert.equal(live.cooling, true, 'lời hỏi nào bị từ chối thì nhịp trực tiếp cũng phải biết');
  const n = site.calls.length, { px } = await S.range('1d', 100, 20);
  mock.timers.tick(50_000);
  const { hits, stale } = await search(list, pool, [...px], () => {});
  assert.ok(hits.length); assert.equal(stale, 3, 'tìm bằng nến có sẵn và nói rõ là chưa lấy được nến mới');
  assert.equal(site.calls.length, n, 'đang nghỉ mà vẫn hỏi thì bị chặn lâu hơn');
  mock.timers.tick(11_000); assert.equal(live.cooling, false);
  await S.refresh('1d'); assert.ok(site.calls.length > n);
});

test('Live.#beat(): đổi dãy hoặc sang chế độ ảnh khi poll cũ đang chạy không được ghi đè trạng thái hay gọi onBeat sai dãy, nhưng vẫn giữ phạt 429 toàn cục', async () => {
  const beats = [];
  const live = new Live(() => { beats.push({ focus: live.focus, ok: live.ok, why: live.why, fails: live.fails }); });
  const defer = () => {
    let ok, no;
    const p = new Promise((res, rej) => { ok = res; no = rej; });
    return { p, ok, no };
  };

  // 1. feedA đang poll thì người dùng đổi sang feedB chưa từng tải: feedA xong không được báo ok=true hay gọi onBeat cho feedB.
  const dA = defer(), dB = defer();
  const feedA = { live: false, shared: -Infinity, n: 0, poll() { this.n++; return dA.p.then(() => { this.live = true; }); } };
  const feedB = { live: false, shared: -Infinity, n: 0, poll() { this.n++; return dB.p.then(() => { this.live = true; }); } };
  live.set(feedA); await rest();
  assert.equal(feedA.n, 1);
  live.set(feedB);
  dA.ok(); await rest();
  assert.equal(beats.length, 0, 'kết quả của feedA đã bỏ không được gọi onBeat cho feedB');
  assert.equal(live.ok, null, 'feedA đã bỏ không được bật live.ok=true trước khi feedB trả lời');
  mock.timers.tick(0); await rest();
  assert.equal(feedB.n, 1, 'sau khi bỏ qua kết quả cũ, phải hỏi ngay feedB mới');
  dB.ok(); await rest();
  assert.equal(beats.length, 1);
  assert.equal(live.ok, true);
  assert.equal(beats[0].focus, feedB);

  // 2. feedB đang poll lỗi thì người dùng chuyển sang chế độ ảnh (live.set(null)): lỗi cũ không được làm hỏng live.ok/why/fails hay gọi onBeat.
  const dB2 = defer();
  feedB.poll = function () { this.n++; return dB2.p; };
  mock.timers.tick(2000); await rest();
  assert.equal(feedB.n, 2);
  live.set(null);
  dB2.no(Object.assign(new Error('lỗi mạng cũ'), { code: 'odd' })); await rest();
  assert.equal(beats.length, 1, 'lỗi của feed cũ sau khi set(null) không được gọi onBeat');
  assert.equal(live.ok, true, 'lỗi của feed đã rời đi không được ghi đè live.ok thành false');
  assert.equal(live.why, null);
  assert.equal(live.fails, 0);

  // 3. feedC dính 429 sau khi đã đổi sang feedD: vẫn phải bật cooling toàn cục 60s, nhưng không làm bẩn trạng thái hay gọi onBeat.
  const dC = defer();
  const feedC = { live: false, shared: -Infinity, n: 0, poll() { this.n++; return dC.p; } };
  const feedD = { live: true, shared: -Infinity, n: 0, async poll() { this.n++; } };
  live.set(feedC); await rest();
  assert.equal(feedC.n, 1);
  live.set(feedD);
  dC.no(Object.assign(new Error('429'), { status: 429 })); await rest();
  assert.equal(live.cooling, true, '429 tính theo IP nên vẫn phải bật cooling toàn cục');
  assert.equal(beats.length, 1, 'lỗi 429 từ feedC cũ không được gọi onBeat cho feedD');
  assert.equal(live.ok, true);
  assert.equal(live.fails, 0);
  mock.timers.tick(59_000); await rest();
  assert.equal(feedD.n, 0, 'đang trong thời gian nghỉ 429 thì feedD chưa được hỏi');
  mock.timers.tick(2_000); await rest();
  assert.equal(feedD.n, 1, 'hết 60 giây nghỉ thì feedD tự hỏi tiếp');
  assert.equal(beats.length, 2);
  live.set(null); await rest();
});

test('Feed.heard() trên tab lạnh không nối hàng trăm nghìn nến giả và Feed.#take() chặn khoảng trống vượt MAX_GAP nguyên tử', async () => {
  // 1. Tab lạnh vừa nạp stored() cũ từ kho tĩnh, sau đó nhiều tháng mới nhận tin BroadcastChannel từ tab đang chạy:
  //    phải chuyển mượt sang nến mới mà không nối hàng chục nghìn nến phẳng giả giữa hai thời điểm.
  const feeds = new Feeds(stores), cold = feeds.of('BNB', '1m');
  await cold.stored();
  assert.equal(cold.live, false);
  assert.equal(cold.rows.length, 320);
  const oldEnd = cold.rows.at(-1).t;
  mock.timers.tick(60 * 1440 * M); // nhảy xa 60 ngày (~86.400 nến 1m >> MAX_GAP)
  const { body } = site.reply(new URL(`https://x/klines?symbol=BNBUSDT&interval=1m&limit=${cold.keep + 1}`));
  site.calls.pop();
  other('klines', { asset: 'BNB', tf: '1m', raw: body, asked: site.now() - 1000 });
  assert.equal(cold.live, true);
  assert.equal(cold.rows.length, 320);
  assert.ok(cold.rows[0].t > oldEnd, 'tab lạnh phải thay bằng cửa sổ nến mới thay vì nối 86.400 nến phẳng');
  tidy(cold, M);

  // 2. Sàn trả 2 nến cách nhau > MAX_GAP (10.000 ô) hoặc nến đang chạy cách quá xa: phải báo lỗi và giữ nguyên rows/form cũ.
  const f = new Feed(stores.ETH, '1m');
  await f.poll();
  const prevRows = f.rows.map(r => r.t);
  const prevFormT = f.form?.t;
  const lastSlot = stores.ETH.slot('1m', f.rows.at(-1).t);
  const prevFetch = globalThis.fetch;
  try {
    // 2a. Khoảng trống > MAX_GAP giữa hai nến đã đóng (cả hai đều closed=true).
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([site.candle('ETH', '1m', lastSlot - 10_002), site.candle('ETH', '1m', lastSlot)]);
    };
    await assert.rejects(f.poll(), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.deepEqual(f.rows.map(r => r.t), prevRows, 'rows cũ phải còn nguyên khi gap giữa nến đóng vượt MAX_GAP');
    assert.equal(f.form?.t, prevFormT, 'form cũ phải còn nguyên');

    // 2b. Khoảng trống > MAX_GAP giữa nến đóng cuối và nến đang chạy (forming: end > asked nên tự động !closed).
    globalThis.fetch = async u => {
      if (!String(u).includes('/klines')) return prevFetch(u);
      return Response.json([site.candle('ETH', '1m', lastSlot), site.candle('ETH', '1m', lastSlot + 10_002)]);
    };
    await assert.rejects(f.poll(), /Khoảng trống dữ liệu từ Binance quá lớn/);
    assert.deepEqual(f.rows.map(r => r.t), prevRows, 'rows cũ phải còn nguyên khi gap tới form vượt MAX_GAP');
    assert.equal(f.form?.t, prevFormT, 'form cũ không được bị ghi đè trước khi bridge() kiểm xong');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Feeds.destroy() huỷ đăng ký BroadcastChannel klines và giải phóng toàn bộ feed cũ', () => {
  const feeds1 = new Feeds(stores);
  const feeds2 = new Feeds(stores);
  const oldFeed = feeds1.of('ETH', '5m');
  const activeFeed = feeds2.of('ETH', '5m');
  assert.equal(typeof feeds1.destroy, 'function', 'Feeds phải có phương thức destroy() để tháo listener klines');

  feeds1.destroy();
  feeds1.destroy(); // gọi lại phải lũy đẳng, không báo lỗi

  const { body } = site.reply(new URL(`https://x/klines?symbol=ETHUSDT&interval=5m&limit=${activeFeed.keep + 1}`));
  site.calls.pop();
  other('klines', { asset: 'ETH', tf: '5m', raw: body, asked: site.now() - 500 });

  assert.equal(oldFeed.rows.length, 0, 'Feeds đã destroy() không được nhận tin BroadcastChannel klines nữa');
  assert.equal(oldFeed.shared, -Infinity);
  assert.ok(activeFeed.rows.length > 0, 'Feeds còn hoạt động vẫn phải nhận tin klines bình thường');
  assert.ok(activeFeed.shared >= 0);

  feeds2.destroy();
});

// Nến trực tiếp: giờ sàn, nến đang chạy, nến vừa đóng, sàn ngừng, máy ngủ, mất mạng, bị sàn bảo chậm lại.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { FakeBinance } from './fake-binance.js';
import { shelf } from './fake-browser.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/', man = JSON.parse(await readFile(dir + 'manifest.json'));
const M = 60000, END = Math.max(...Object.values(man.assets).map(a => a.tf['1m'].end)); // giờ sàn lúc bắt đầu: ngay sau khi kho được dựng
let lead = 0, slept = 0; // đồng hồ máy chạy nhanh hơn sàn bao nhiêu; máy đã ngủ bao lâu, là lúc performance.now() đứng yên
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: END });
performance.now = () => Date.now() - lead - slept - END;
const site = new FakeBinance(man, () => Date.now() - lead);
let offline = false, slow = 0; // slow: mỗi câu trả lời đi đường mất bấy nhiêu mili giây
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (offline) throw new TypeError('Failed to fetch');
  const { status, body } = site.reply(new URL(u));
  if (slow && u.includes('/klines')) mock.timers.tick(slow);
  return Response.json(body, { status });
};
const page = { hidden: false, on: {} };
globalThis.document = { get hidden() { return page.hidden; }, addEventListener: (k, f) => { page.on[k] = f; } };
globalThis.addEventListener = (k, f) => { page.on[k] = f; };

const { Store } = await import('../web/js/service/store.js');
const { Feed, Live, isFeedStale, STALE_GRACE_MS } = await import('../web/js/service/live.js');
const { search } = await import('../web/js/service/search.js');
const { run } = await import('../web/js/service/jobs.js');
const stores = await Store.open(pathToFileURL(dir));
const rest = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); }; // chờ mọi lời hứa đang treo
const tidy = (feed, step) => { for (let k = 1; k < feed.rows.length; k++) assert.equal(feed.rows[k].t - feed.rows[k - 1].t, step, `hổng ở nến ${k}`); };

test('đồng hồ máy chạy sai vẫn phân biệt đúng nến đã đóng và nến đang chạy', async () => {
  lead = 13 * M; mock.timers.tick(2 * 36e5); // máy chạy nhanh 13 phút; quá một giờ nên trang tự so lại giờ
  const f = new Feed(stores.ETH, '5m');
  await f.poll();
  const real = site.now(), run = site.open('ETH', '5m', site.slot('ETH', '5m', real));
  assert.equal(f.rows.length, 320);
  assert.equal(f.form.t, run); assert.equal(f.rows.at(-1).t, run - 5 * M);
  tidy(f, 5 * M);
});

test('nến đang chạy đóng lại thì vào mẫu đúng một lần, số được sàn sửa sau giờ đóng cũng được lấy lại', async () => {
  const f = new Feed(stores.SOL, '5m'), i = site.slot('SOL', '5m', site.now());
  await f.poll();
  const run = f.form.t, next = site.open('SOL', '5m', i + 1);
  mock.timers.tick(next - site.now() + 400); await f.poll();
  assert.equal(f.form.t, run, 'trong giây đầu sau giờ đóng, số có thể chưa chốt nên chưa tính là đã đóng');
  mock.timers.tick(2000); await f.poll();
  assert.equal(f.rows.at(-1).t, run); assert.equal(f.form.t, next); tidy(f, 5 * M);
  site.paint['SOL/5m'] = { from: i, px: [59, 60, 58, 59.5] }; // sàn sửa nến vừa đóng
  mock.timers.tick(2000); await f.poll();
  assert.deepEqual(f.rows.at(-1).px, [590000, 600000, 580000, 595000]); assert.equal(f.rows.filter(r => r.t === run).length, 1); tidy(f, 5 * M);
  delete site.paint['SOL/5m'];
});

test('câu trả lời đi đường lâu: nến đóng trong lúc chờ thì chưa tính là đã đóng', async () => {
  const f = new Feed(stores.ETH, '5m'), i = site.slot('ETH', '5m', site.now()), next = site.open('ETH', '5m', i + 1);
  mock.timers.tick(next - site.now() - 2000); slow = 6000; await f.poll(); slow = 0; // sàn trả lời 2 giây trước giờ đóng, 4 giây sau giờ đóng mới tới nơi
  assert.equal(f.form?.t, site.open('ETH', '5m', i), 'số này sàn đưa ra khi nến còn chạy');
  await f.poll();
  assert.equal(f.rows.at(-1).t, site.open('ETH', '5m', i)); tidy(f, 5 * M);
});

test('máy tự chỉnh giờ giữa chừng: nến đang chạy vẫn là nến đang chạy', async () => {
  const f = new Feed(stores.ETH, '5m');
  mock.timers.tick(5 * M - site.now() % (5 * M) + 30000); await f.poll(); // nến mới chạy được 30 giây
  const { t } = f.form;
  for (const jump of [10 * M, -25 * M]) {
    lead += jump; mock.timers.setTime(Date.now() + jump); // giờ máy nhảy, giờ sàn không đổi
    await f.poll();
    assert.equal(f.form?.t, t, `giờ máy nhảy ${jump / M} phút`); tidy(f, 5 * M);
    assert.ok(Math.abs(f.left - 4.5 * M) < 2000, 'đếm ngược cũng theo giờ sàn');
  }
});

test('sàn trả về nến vô lý: báo lỗi, không nhận một nến nào, dãy nến cũ còn nguyên', async () => {
  const f = new Feed(stores.ETH, '5m'); await f.poll();
  const was = f.rows.map(r => [r.t, ...r.px]).join(), edit = (j, v) => rows => rows.map((r, k) => k === rows.length - 2 ? r.with(j, v) : r);
  const wrongs = { 'giá không phải số': edit(4, 'abc'), 'giá trống': edit(1, null), 'giá bằng 0': edit(3, '0.00'), 'cao thấp hơn thấp': edit(2, '1.00'), 'giá quá lớn': edit(2, '99999999999.00'), 'giờ mở không phải số': edit(0, 'x'), 'giờ mở lệch khung': rows => rows.map(r => [r[0] + 1000, ...r.slice(1)]),
    'nến xếp ngược': rows => [...rows].reverse(), 'không phải danh sách': () => ({ code: 0 }), 'dòng không phải nến': () => [7] };
  mock.timers.tick(11 * M);
  for (const [what, twist] of Object.entries(wrongs)) {
    site.twist = twist;
    await assert.rejects(f.poll(), /không hợp lệ/, what);
    await assert.rejects(stores.ETH.refresh('5m'), /không hợp lệ/, what);
  }
  site.twist = null;
  assert.equal(f.rows.map(r => [r.t, ...r.px]).join(), was);
  await f.poll(); tidy(f, 5 * M); assert.equal(f.rows.length, 320);
});

test('giá không còn mới thì biết là giá của lúc nào: sàn nghỉ, mất mạng quá một phút, hay lấy tạm từ kho', async () => {
  const f = new Feed(stores.ETH, '5m'); assert.equal(f.dated, null, 'chưa có giá nào'); await f.poll(); assert.equal(f.dated, null);
  const { asked } = f; mock.timers.tick(50_000); assert.equal(f.dated, null, 'mất vài nhịp thì chưa phải là cũ'); mock.timers.tick(15_000); assert.equal(f.dated, asked); await f.poll(); assert.equal(f.dated, null);
  site.halt = site.now(); mock.timers.tick(45 * M); await f.poll(); assert.equal(f.dated, f.silent); site.halt = Infinity; await f.poll(); assert.equal(f.dated, null);
  const g = new Feed(stores.SOL, '1h'); await g.stored(); assert.equal(g.dated, g.rows.at(-1).t + 60 * M, 'giờ đóng của nến cuối trong kho');
});

test('sàn bảo trì: nói rõ sàn ngừng từ lúc nào, mở lại thì nối tiếp liền mạch', async () => {
  const f = new Feed(stores.ETH, '5m'); await f.poll();
  assert.equal(f.silent, null);
  site.halt = site.now(); mock.timers.tick(45 * M); await f.poll();
  assert.equal(f.form, null); assert.equal(f.silent, site.open('ETH', '5m', site.slot('ETH', '5m', site.halt) + 1), 'ngừng từ giờ đóng của nến cuối cùng');
  const back = site.slot('ETH', '5m', site.now()); site.holes['ETH/5m'] = new Set(Array.from({ length: 6 }, (_, k) => back - 1 - k)); site.halt = Infinity;
  await f.poll();
  assert.equal(f.silent, null); tidy(f, 5 * M); assert.ok(f.rows.filter(r => r.idle).length >= 6, 'quãng nghỉ thành nến phẳng');
  delete site.holes['ETH/5m'];
});

test('sàn ngừng giao dịch: chỗ hổng thành nến phẳng như trong kho', async () => {
  const i = site.slot('BNB', '15m', site.now()), f = new Feed(stores.BNB, '15m');
  site.holes['BNB/15m'] = new Set([i - 4, i - 3]);
  await f.poll();
  tidy(f, 15 * M);
  const flat = f.rows.filter(r => r.idle), prev = f.rows[f.rows.indexOf(flat[0]) - 1];
  assert.equal(flat.length, 2);
  for (const r of flat) assert.deepEqual(r.px, Array(4).fill(prev.px[3]));
  delete site.holes['BNB/15m'];
});

test('máy ngủ vài ngày hay vài tháng rồi dậy: dãy nến vẫn liền', async () => {
  const f = new Feed(stores.BTC, '5m'), m = new Feed(stores.BTC, '1M');
  await f.poll(); await m.poll();
  for (const [days, still] of [[2, false], [40, false], [3, true], [50, true]]) { // still: trình duyệt cho performance.now() đứng yên lúc máy ngủ
    if (still) slept += days * 1440 * M;
    mock.timers.tick(days * 1440 * M); await f.poll(); await m.poll();
    assert.equal(f.rows.length, 320); tidy(f, 5 * M);
    assert.equal(f.form.t, site.open('BTC', '5m', site.slot('BTC', '5m', site.now())));
    assert.equal(m.form.t, site.open('BTC', '1M', site.slot('BTC', '1M', site.now())));
    assert.equal(new Set(m.rows.map(r => r.t)).size, m.rows.length);
  }
});

test('không gọi được Binance: dùng nến mới nhất trong kho, có mạng lại thì thay bằng nến thật', async () => {
  const f = new Feed(stores.LINK, '1h');
  offline = true;
  await assert.rejects(f.poll()); await f.stored();
  assert.equal(f.rows.length, 320); assert.equal(f.live, false); tidy(f, 60 * M);
  assert.equal(f.rows.at(-1).px[3], man.assets.LINK.tf['1h'].close);
  offline = false; await f.poll();
  assert.ok(f.live); tidy(f, 60 * M); assert.equal(f.form.t, site.open('LINK', '1h', site.slot('LINK', '1h', site.now())));
});

test('Feed.ensure() tự mở rộng sâu từ kho khi mẫu cần hơn 320 nến và giữ đủ qua các nhịp poll sau', async () => {
  const f = new Feed(stores.BTC, '5m');
  await f.poll();
  assert.equal(f.rows.length, 320);
  const grew = await f.ensure(500);
  assert.equal(grew, true);
  assert.equal(f.rows.length, 500);
  tidy(f, 5 * M);
  mock.timers.tick(5 * M + 2500);
  await f.poll();
  assert.equal(f.rows.length, 500, 'poll kế tiếp không được cắt lùi về 320 nến');
  tidy(f, 5 * M);
});

test('Feed.ensure() gọi nối tiếp khi đang tải (500 rồi 1500) vẫn mở rộng đủ, không cắt hụt và không nối gãy khi ngoại tuyến', async () => {
  const f = new Feed(stores.ETH, '5m');
  await f.poll();
  assert.equal(f.rows.length, 320);

  // Gọi ensure(500) rồi lập tức nâng lên 1500 trong lúc lượt đầu chưa xong: phải chạy hết tới 1500 nến liền mạch.
  const first = f.ensure(500);
  const second = f.ensure(1500);
  await Promise.all([first, second]);
  assert.equal(f.rows.length, 1500);
  tidy(f, 5 * M);

  // Máy ngủ quá 900 nến làm poll() nạp lại tối đa 1000 nến từ sàn (999 nến đã đóng + 1 nến đang chạy).
  mock.timers.tick(5 * 1200 * M);
  await f.poll();
  assert.equal(f.rows.length, 999);
  tidy(f, 5 * M);

  // Ngoại tuyến: kho tĩnh tụt sau 999 nến trực tiếp > 200 nến, ensure(1500) tuyệt đối không được nối gãy có khoảng hổng.
  offline = true;
  const offlineGrew = await f.ensure(1500);
  assert.equal(offlineGrew, false);
  assert.equal(f.rows.length, 999);
  tidy(f, 5 * M);

  // Có mạng lại: ensure(1500) tự nối tail qua store.refresh() và lấp đủ 1500 nến liền nhau từng phút.
  offline = false;
  const onlineGrew = await f.ensure(1500);
  assert.equal(onlineGrew, true);
  assert.equal(f.rows.length, 1500);
  tidy(f, 5 * M);

  // Đầu vào không hợp lệ không được làm hỏng keep (NaN/Infinity/âm/lẻ).
  const kept = f.keep;
  for (const bad of [Number.NaN, Infinity, -Infinity, 0, -5, 1.5, '100']) {
    assert.equal(await f.ensure(bad), false);
    assert.equal(f.keep, kept);
  }
});

test('nhịp hỏi: đều 2 giây, nghỉ khi ẩn tab, giãn ra khi mất mạng, nghỉ hẳn khi sàn bảo chậm lại', async () => {
  let beats = 0;
  const live = new Live(() => { beats++; }), poller = () => ({ n: 0, live: false, async poll() { this.n++; if (offline) throw new TypeError('offline'); if (site.status !== 200) throw Object.assign(new Error(`HTTP ${site.status}`), { status: site.status }); this.live = true; } });
  const focus = poller();
  live.set(focus); await rest();
  assert.equal(focus.n, 1); assert.equal(live.ok, true);
  for (let i = 0; i < 5; i++) { mock.timers.tick(2000); await rest(); }
  assert.equal(focus.n, 6); assert.equal(beats, 6);
  live.set(focus); await rest(); assert.equal(focus.n, 6, 'gọi lại với cùng lựa chọn thì không hỏi thêm');

  page.hidden = true; mock.timers.tick(2000); await rest(); mock.timers.tick(36e5); await rest();
  assert.equal(focus.n, 6);
  page.hidden = false; page.on.visibilitychange(); await rest();
  assert.equal(focus.n, 7, 'quay lại tab thì hỏi ngay');

  offline = true;
  const at = [];
  for (let s = 0; s < 60; s++) { const n = focus.n; mock.timers.tick(1000); await rest(); if (focus.n > n) at.push(s + 1); }
  assert.deepEqual(at, [2, 6, 14, 24, 34, 44, 54]); assert.equal(live.ok, false);
  offline = false; page.on.online(); await rest();
  assert.equal(live.ok, true, 'có mạng lại thì hỏi ngay');

  site.status = 429; mock.timers.tick(2000); await rest();
  const n = focus.n; site.status = 200;
  live.wake(); await rest(); mock.timers.tick(59000); await rest(); assert.equal(focus.n, n, 'đang bị phạt thì bấm gì cũng không hỏi');
  mock.timers.tick(1500); await rest(); assert.equal(focus.n, n + 1);
  live.set(null); await rest(); mock.timers.tick(1e6); await rest(); assert.equal(focus.n, n + 1);
});

test('vẽ chậm hay treo thì vẫn hỏi sàn đều', async () => {
  const live = new Live(() => new Promise(() => {})), focus = { n: 0, live: true, async poll() { this.n++; } }; // ví dụ: đang chờ tải một khối nến
  live.set(focus); await rest();
  for (let i = 0; i < 3; i++) { mock.timers.tick(2000); await rest(); }
  assert.equal(focus.n, 4);
  live.set(null); await rest();
});

test('kho nến: nến đang chạy nằm cuối, không lẫn vào nến đã đóng; lịch sử liền với kho', async () => {
  for (const [a, tf] of [['ETH', '30m'], ['LINK', '3d'], ['SOL', '1w'], ['BNB', '1M']]) {
    const s = stores[a], fixed = s.tf[tf].count;
    await s.refresh(tf);
    const last = site.slot(a, tf, site.now());
    assert.equal(s.count(tf), last, `${a} ${tf}`); assert.equal(s.size(tf), last + 1); assert.equal(s.timeOf(tf, last), site.open(a, tf, last));
    const r = await s.range(tf, fixed - 2, 1e6), k = 10 ** s.digits, want = site.candle(a, tf, last).slice(1, 5).map(v => Math.round(v * k));
    assert.equal(r.n, last + 1 - (fixed - 2)); assert.deepEqual([...r.px.subarray(-4)], want);
    assert.equal(s.jobs(tf).at(-1).tail.idle.length, last + 1 - fixed);
    site.paint[`${a}/${tf}`] = { from: last - 1, px: [2, 4, 1, 3, 3, 3, 3, 3] }; // sàn sửa nến vừa đóng
    await s.refresh(tf);
    assert.equal(s.count(tf), last); assert.deepEqual([...(await s.range(tf, last - 1, 2)).px], [2, 4, 1, 3, 3, 3, 3, 3].map(v => v * k));
    delete site.paint[`${a}/${tf}`];
  }
});

test('tìm bằng mẫu trực tiếp: ra đúng đoạn lịch sử giống hệt, không ra chính mẫu', async () => {
  // Cho nến ETH 5 phút vừa rồi có hình y hệt một đoạn BTC 4 giờ năm 2021, chỉ khác mức giá.
  const B = stores.BTC, at = B.slot('4h', Date.UTC(2021, 3, 14)), src = await B.range('4h', at, 40), last = site.slot('ETH', '5m', site.now());
  site.paint['ETH/5m'] = { from: last - 40, px: [...src.px].map(v => v / 4000) };
  const f = new Feed(stores.ETH, '5m'); await f.poll();
  const sample = f.rows.slice(-40).flatMap(r => r.px), before = f.rows.at(-40).t;
  const pool = { run: async (op, args) => run({ op, args: args() }), stop() {} };
  const list = [{ store: B, tf: '4h' }, { store: stores.ETH, tf: '5m' }, { store: stores.SOL, tf: '15m' }];
  const { hits, stale } = await search(list, pool, sample, () => {}, undefined, { before });
  assert.equal(stale, 0); assert.equal(hits.length, 20);
  assert.equal(hits[0].store.asset, 'BTC'); assert.equal(hits[0].i, at); assert.ok(hits[0].score > 0.9999);
  for (const h of hits) assert.ok(h.store.timeOf(h.tf, h.i + 40) <= before, 'không lấy đoạn trùng thời gian với mẫu');
  const free = await search(list, pool, sample, () => {});
  assert.ok(free.hits.some(h => h.store === stores.ETH && h.tf === '5m' && h.i === last - 40), 'không giới hạn thì thấy cả đoạn hiện tại');
  delete site.paint['ETH/5m'];
  // Dãy nến ngắn hơn mẫu vẫn phải được tải, nếu không nhãn "cần tải" không bao giờ về 0.
  const S = stores.SOL, day = await B.range('1d', 3000, 100); shelf.clear(); await S.shelf.look();
  assert.ok(S.count('1M') < 100 && S.left(['1M']) > 0);
  const none = await search([{ store: S, tf: '1M' }], pool, day.px, () => {}, undefined, { before });
  assert.equal(none.hits.length, 0); assert.equal(S.left(['1M']), 0);
});

test('sàn ngừng cập nhật 45 phút dù vẫn trả HTTP 200: đánh dấu stale, giữ nguyên nến cũ, có nến lại thì tự phục hồi', async () => {
  const f = new Feed(stores.BTC, '5m');
  await f.poll();
  assert.equal(f.rows.length, 320);
  assert.equal(f.stale, false, 'đang có nến chạy bình thường thì không stale');
  const beforeHalt = f.rows.map(r => r.t);

  // Sàn ngừng tạo nến mới suốt 45 phút (9 nến 5 phút tiếp theo đều là chỗ hổng).
  const startSlot = site.slot('BTC', '5m', site.now());
  site.holes['BTC/5m'] = new Set(Array.from({ length: 12 }, (_, k) => startSlot + k));
  try {
    mock.timers.tick(45 * M);
    await f.poll();
    assert.equal(f.form, null);
    assert.equal(f.stale, true, 'sàn ngừng 45 phút phải báo stale chứ không được ghi trực tiếp');
    assert.deepEqual(f.rows.map(r => r.t), beforeHalt, 'phản hồi rỗng/cũ không được ăn mất nến đã đóng');

    // Hỏi thêm vài nhịp lúc sàn vẫn ngừng: không làm tụt số nến đang giữ.
    mock.timers.tick(4000);
    await f.poll();
    assert.equal(f.stale, true);
    assert.deepEqual(f.rows.map(r => r.t), beforeHalt);
  } finally {
    delete site.holes['BTC/5m'];
  }

  // Sàn hoạt động lại: tự thoát trạng thái stale và lấp phẳng khoảng ngừng giao dịch.
  mock.timers.tick(2000);
  await f.poll();
  assert.equal(f.stale, false, 'có nến mới lại thì tự phục hồi trực tiếp');
  assert.ok(f.form && f.form.t === site.open('BTC', '5m', site.slot('BTC', '5m', site.now())));
  tidy(f, 5 * M);

  // Biên ngưỡng isFeedStale: trong cửa sổ 60s chuyển nến không báo nhầm, quá 60s báo stale, đúng cả khung tháng 1M (step=0).
  const t5 = stores.BTC.timeOf('5m', 100), end5 = stores.BTC.timeOf('5m', 101);
  assert.equal(isFeedStale(stores.BTC, '5m', { t: t5 }, end5 + STALE_GRACE_MS), false);
  assert.equal(isFeedStale(stores.BTC, '5m', { t: t5 }, end5 + STALE_GRACE_MS + 1), true);
  const tM = stores.BTC.timeOf('1M', 100), endM = stores.BTC.timeOf('1M', 101);
  assert.equal(isFeedStale(stores.BTC, '1M', { t: tM }, endM + STALE_GRACE_MS), false);
  assert.equal(isFeedStale(stores.BTC, '1M', { t: tM }, endM + STALE_GRACE_MS + 1), true);
  assert.equal(isFeedStale(stores.BTC, '5m', null, end5), true);
  assert.equal(isFeedStale(stores.BTC, '5m', { t: t5 }, Number.NaN), true);
});

test('khung tháng 1M (step=0): poll() hỏi tăng dần bằng startTime và giữ nguyên phần lịch sử Bitstamp đã nạp bởi ensure()', async () => {
  const btc = stores.BTC, binanceStart = btc.timeOf('1M', man.assets.BTC.tf['1M'].binanceFrom);
  const prevFetch = globalThis.fetch;
  // Mô phỏng đúng Binance thật: chỉ có nến BTC/USDT từ tháng 08/2017 (binanceFrom = 73), không có giai đoạn Bitstamp 2011–2017.
  globalThis.fetch = async u => {
    const res = await prevFetch(u);
    if (!String(u).includes('/klines') || !String(u).includes('interval=1M')) return res;
    const rows = (await res.json()).filter(r => r[0] >= binanceStart);
    return Response.json(rows, { status: res.status });
  };
  try {
    const f = new Feed(btc, '1M');
    await f.poll();
    const binanceOnly = f.rows.length;
    assert.ok(binanceOnly < 150 && binanceOnly > 50, `Binance 1M chỉ có phần sau khi niêm yết (${binanceOnly} nến)`);

    // Người dùng chọn mẫu 150 nến tháng: ensure() nối thêm lịch sử Bitstamp từ kho tĩnh (BASE_KEEP=320 nên nạp hết lịch sử sẵn có).
    assert.equal(await f.ensure(150), true);
    const expanded = f.rows.length;
    assert.ok(expanded >= 150 && expanded > binanceOnly, `phải mở rộng đủ ít nhất 150 tháng (thực tế ${expanded})`);
    assert.ok(f.rows[0].t < binanceStart, 'phải có phần lịch sử Bitstamp trước Binance');

    // Nhịp poll() kế tiếp sau 2 giây: phải hỏi bằng startTime (không tải lại toàn bộ 112+ tháng) và KHÔNG xóa mất phần Bitstamp.
    const callsBefore = site.calls.length;
    mock.timers.tick(2000);
    await f.poll();
    const lastCall = site.calls.slice(callsBefore).find(u => u.includes('/klines'));
    assert.match(lastCall ?? '', /startTime=/, 'khung 1M phải hỏi tăng dần bằng startTime như mọi khung khác');
    assert.equal(f.rows.length, expanded, 'poll() trên khung 1M tuyệt đối không được xóa mất nến Bitstamp vừa nạp');
    assert.ok(f.rows[0].t < binanceStart);
    for (let k = 1; k < f.rows.length; k++) {
      assert.equal(btc.slot('1M', f.rows[k].t), btc.slot('1M', f.rows[k - 1].t) + 1, `tháng liền mạch ở vị trí ${k}`);
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
});

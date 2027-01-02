// Nến thật cho con AI: đủ 960 nến có màu kèm khối lượng, chỉ chấm lại khi có nến mới đóng, giá cũ thì không chọn, và tự chấm những lần đã chọn.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { FakeBinance } from './fake-binance.js';
import { other } from './fake-browser.js';
import { weighBits } from '../web/js/core/bits.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/', man = JSON.parse(await readFile(dir + 'manifest.json'));
const M = 60000, END = Math.max(...Object.values(man.assets).map(a => a.tf['1m'].end));
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: END });
let busy = 0; // mỗi lần xem giờ thì đồng hồ của trang trôi thêm chừng này mili giây, như khi máy đang tính nặng
let spent = 0;
performance.now = () => Date.now() - END + (spent += busy);
const site = new FakeBinance(man, () => Date.now());
let lost = () => false; // lượt hỏi nào thì rớt mạng
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (lost(u)) throw new TypeError('Failed to fetch');
  const { status, body } = site.reply(new URL(u));
  return Response.json(body, { status });
};
globalThis.document = { hidden: false, addEventListener() {} };
globalThis.addEventListener = () => {};
let rests = 0;
globalThis.scheduler = { yield: async () => { rests++; } };

const { Store } = await import('../web/js/service/store.js');
const { AiLive } = await import('../web/js/service/ai-live.js');
const stores = await Store.open(pathToFileURL(dir));
const asks = () => site.calls.filter(u => u.includes('/klines'));
const colour = r => Math.sign(r.px[3] - r.px[0]);
/** Chấm một mạch, không nhường ai. */
const drain = (rows, next) => { const steps = weighBits(rows, next); for (;;) { const { done, value } = steps.next(); if (done) return value; } };
/** Một nhịp như Live: hỏi sàn xong mới báo. */
const beat = async ai => { await ai.feed.poll(); await ai.beat(); return ai.look(); };
/** Tua tới sau giờ đóng của nến đang chạy vài giây. */
const close = (step = 5 * M) => mock.timers.tick(step - Date.now() % step + 3000);

test('lượt đầu chỉ hỏi sàn một trang 1000 nến: 999 nến đã đóng, nến nào cũng có khối lượng, đủ để chấm 100 bài', async () => {
  const ai = new AiLive(stores);
  assert.equal(ai.feed, null, 'chưa theo đồng nào thì không có gì để hỏi sàn'); assert.equal(ai.look(), null);
  ai.follow('BTC', '5m'); site.calls.length = 0;
  const v = await beat(ai);
  assert.equal(asks().length, 1); assert.match(asks()[0], /symbol=BTCUSDT&interval=5m&limit=1000$/);
  assert.equal(v.rows.length, 999); assert.ok(v.rows.every(r => r.closed && r.vol === 12.5));
  assert.equal(v.next, v.form.t, 'chọn 0/1 cho nến đang chạy, vì nến đó chưa đóng');
  assert.deepEqual(v.bits, drain(v.rows, v.next)); assert.equal(v.old, null);
  ai.destroy();
});

test('đồng có nhiều nến đứng giá: hỏi thêm đúng một trang nến cũ hơn rồi thôi', async () => {
  const ai = new AiLive(stores); ai.follow('LINK', '5m'); site.calls.length = 0;
  site.twist = rows => rows.map(r => (r[0] / (5 * M) % 6 ? r : [r[0], r[1], r[1], r[1], r[1], r[5], r[6]])); // cứ 6 nến thì một nến đứng giá
  const v = await beat(ai), first = v.rows[0].t;
  assert.equal(asks().length, 2); assert.match(asks()[1], new RegExp(`endTime=${v.rows.at(-999).t - 1}&limit=1000$`));
  assert.equal(v.rows.length, 1999); v.rows.forEach((r, i) => assert.equal(r.t, first + i * 5 * M, 'hai trang phải nối liền'));
  assert.ok(v.bits); assert.deepEqual(v.bits, drain(v.rows, v.next));
  close(); const w = await beat(ai);
  assert.equal(asks().length, 3, 'nhịp sau chỉ hỏi phần mới'); assert.equal(w.rows.at(-1).t, v.next); assert.equal(w.rows[0].t, first, 'nến cũ vẫn giữ');
  site.twist = null; ai.destroy();
});

test('chỉ chấm lại khi có nến mới đóng, hoặc khi sàn sửa nến vừa đóng', async () => {
  const ai = new AiLive(stores); ai.follow('ETH', '15m'); close(15 * M);
  const a = await beat(ai); mock.timers.tick(2000); const b = await beat(ai);
  assert.equal(b.bits, a.bits, 'nến đang chạy đổi giá thì chuỗi chưa đổi'); assert.equal(b.next, a.next);
  site.paint['ETH/15m'] = { from: site.slot('ETH', '15m', a.rows.at(-1).t), px: [1500, 1600, 1400, 1550] };
  mock.timers.tick(2000); const c = await beat(ai);
  assert.notEqual(c.bits, a.bits, 'sàn sửa nến vừa đóng thì chuỗi đã khác'); assert.deepEqual(c.bits, drain(c.rows, c.next));
  close(15 * M); const d = await beat(ai);
  assert.equal(d.next, a.next + 15 * M); assert.notEqual(d.bits, c.bits);
  delete site.paint['ETH/15m']; ai.destroy();
});

test('chấm xong một quãng thì nhường chỗ cho trang, kết quả vẫn y như chấm một mạch', async () => {
  const ai = new AiLive(stores); ai.follow('BTC', '15m'); await ai.feed.poll();
  rests = 0; busy = 3; await ai.beat(); busy = 0;
  assert.ok(rests >= 8, `33 chặng, mỗi chặng 3 ms mà chỉ nhường ${rests} lần`);
  const v = ai.look(); assert.deepEqual(v.bits, drain(v.rows, v.next)); ai.destroy();
});

test('đổi đồng lúc đang chấm thì bỏ kết quả cũ; quay lại đồng trước thì nến vẫn còn', async () => {
  const ai = new AiLive(stores); ai.follow('BTC', '5m'); await ai.feed.poll();
  busy = 9; const old = ai.beat(); ai.follow('ETH', '5m'); await old; busy = 0;
  const v = ai.look(); assert.deepEqual([v.asset, v.rows.length, v.bits], ['ETH', 0, null]);
  assert.equal((await beat(ai)).bits !== null, true);
  ai.follow('BTC', '5m'); assert.equal(ai.look().rows.length, 999, 'nến đã lấy thì giữ'); site.calls.length = 0;
  assert.ok((await beat(ai)).bits); assert.match(asks()[0], /startTime=/, 'chỉ hỏi phần mới'); ai.destroy();
});

test('mất mạng quá một phút hay sàn ngừng khớp lệnh thì không chọn, có giá lại thì chọn tiếp', async () => {
  const ai = new AiLive(stores); ai.follow('SOL', '5m'); close();
  const a = await beat(ai); assert.ok(a.bits);
  mock.timers.tick(61_000); await ai.beat(); const b = ai.look();
  assert.equal(b.bits, null); assert.ok(b.old <= Date.now() - 60_000, 'nói được giá dừng từ lúc nào');
  assert.ok((await beat(ai)).bits);
  site.halt = Date.now(); mock.timers.tick(20 * M); const c = await beat(ai); assert.equal(c.bits, null); assert.ok(c.old);
  site.halt = Infinity; const d = await beat(ai); assert.ok(d.bits); assert.equal(d.old, null); ai.destroy();
});

test('tự chấm những lần đã chọn bằng nến đã đóng; nến đứng giá không đúng cũng không sai', async () => {
  const ai = new AiLive(stores); ai.follow('BNB', '5m'); close();
  let v = await beat(ai); assert.deepEqual(v.tally, { right: 0, total: 0 });
  const picks = new Map();
  for (let k = 0; k < 6; k++) {
    if (v.bits.choice) picks.set(v.next, v.bits.choice.bit);
    const i = site.slot('BNB', '5m', v.next), up = k % 2 === 0;
    site.paint['BNB/5m'] = { from: i, px: k === 3 ? [600, 601, 599, 600] : up ? [600, 603, 599, 602] : [600, 601, 597, 598] };
    close(); v = await beat(ai);
  }
  const done = v.rows.filter(r => picks.has(r.t) && colour(r));
  assert.ok(done.length >= 4, 'phải có vài lần chọn để chấm');
  assert.deepEqual(v.tally, { right: done.filter(r => (colour(r) > 0 ? 1 : 0) === picks.get(r.t)).length, total: done.length });
  delete site.paint['BNB/5m']; ai.destroy();
});

test('chưa đủ nến thì nói thiếu bao nhiêu chứ không chấm bừa; khung khác 5 và 15 phút chỉ lấy nến để xem', async () => {
  const ai = new AiLive(stores); ai.follow('SOL', '15m'); site.twist = rows => rows.slice(-400);
  const v = await beat(ai); assert.equal(v.bits, null); assert.equal(v.have, v.rows.filter(colour).length); assert.ok(v.have < 960 && v.have > 700); site.twist = null;
  ai.follow('SOL', '1h'); site.calls.length = 0; const w = await beat(ai);
  assert.equal(w.bits, null); assert.equal(asks().length, 1); assert.match(asks()[0], /limit=321$/); assert.equal(w.rows.length, 320); ai.destroy();
});

test('hỏi nến cũ mà rớt mạng: báo lỗi, nhịp sau hỏi lại và chấm được', async () => {
  const ai = new AiLive(stores); ai.follow('LINK', '15m');
  site.twist = rows => rows.map(r => (r[0] / (15 * M) % 6 ? r : [r[0], r[1], r[1], r[1], r[1], r[5], r[6]]));
  lost = u => u.includes('endTime='); await ai.feed.poll(); await assert.rejects(ai.beat(), /Failed to fetch/);
  assert.equal(ai.look().bits, null); lost = () => false;
  assert.ok((await beat(ai)).bits); site.twist = null; ai.destroy();
});

test('tab khác vừa hỏi sàn thì dùng luôn câu trả lời đó; đã huỷ thì thôi nghe', async () => {
  const ai = new AiLive(stores); ai.follow('ETH', '5m'); const v = await beat(ai); close(); site.calls.length = 0;
  const got = { asset: 'ETH', tf: '5m', asked: Date.now(), raw: site.reply(new URL(`https://x/api/v3/klines?symbol=ETHUSDT&interval=5m&startTime=${v.rows.at(-1).t}&limit=1000`)).body };
  site.calls.length = 0; other('klines', got); await ai.beat();
  assert.equal(ai.look().next, v.next + 5 * M); assert.equal(asks().length, 0);
  const { feed } = ai; ai.destroy(); assert.equal(ai.feed, null); close();
  other('klines', { ...got, asked: Date.now() }); assert.equal(feed.rows.at(-1).t, v.next, 'huỷ rồi mà vẫn nghe tab khác');
});

// Trang mở liền nhiều ngày: mất mạng, sàn lỗi, sàn bảo chậm lại, máy ngủ, giờ máy nhảy hay chạy lệch dần, sàn nghỉ, câu trả lời vô lý hay cũ, đổi khung…
// xảy ra ngẫu nhiên. Sau mỗi chuyện, đối chiếu từng nến với đáp án của sàn giả, và tính xem bao lâu thì có lại nến mới.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { FakeBinance } from './fake-binance.js';
import { other } from './fake-browser.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/', man = JSON.parse(await readFile(dir + 'manifest.json'));
const dice = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const S = 1000, M = 60 * S, H = 60 * M, END = Math.max(...Object.values(man.assets).map(a => a.tf['1m'].end));
// Ba đồng hồ như ngoài đời: real là giờ sàn; mono là đồng hồ đơn điệu của trình duyệt (hẹn giờ, performance.now()), đứng yên lúc máy ngủ; wall là giờ máy, chỉnh được.
// Hai đồng hồ của máy cùng chạy nhanh hơn giờ thật 0,01%, tức 8,6 giây mỗi ngày.
let real = END, mono = 0, wall = END;
const DRIFT = 1.0001, due = new Set();
const pass = ms => {
  const to = mono + ms;
  for (;;) {
    const q = [...due].filter(x => x.at <= to).sort((a, b) => a.at - b.at)[0], next = q ? Math.max(mono, q.at) : to;
    real += (next - mono) / DRIFT; wall += next - mono; mono = next;
    if (!q) return;
    due.delete(q); q.run();
  }
};
Date.now = () => Math.round(wall); performance.now = () => mono;
globalThis.setTimeout = (f, ms = 0, ...a) => { const q = { at: mono + Math.max(0, ms), run: () => f(...a) }; due.add(q); return q; };
globalThis.clearTimeout = q => { due.delete(q); };

const site = new FakeBinance(man, () => Math.round(real)), page = { hidden: false, on: {} }, seen = new Map();
let offline = false, slow = 0, stale = false;
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (offline) throw new TypeError('Failed to fetch');
  const { status, body } = site.reply(new URL(u)); site.calls.length = 0;
  if (slow) pass(slow);
  if (stale && seen.has(u)) return Response.json(seen.get(u)); // một máy chủ đệm đưa lại câu trả lời cũ
  if (status === 200 && u.includes('/klines')) { seen.set(u, body); if (seen.size > 40) seen.delete(seen.keys().next().value); }
  return Response.json(body, { status });
};
const listen = (k, f) => { (page.on[k] ??= []).push(f); }, fire = k => { for (const f of page.on[k]) f(); };
globalThis.document = { get hidden() { return page.hidden; }, addEventListener: listen }; globalThis.addEventListener = listen;

const { Store } = await import('../web/js/service/store.js'), { Feeds, Live } = await import('../web/js/service/live.js');
const stores = await Store.open(pathToFileURL(dir)), ASSETS = Object.keys(stores), TFS = ['5m', '15m', '1h', '4h', '1d', '1M'];
const calm = async () => { for (let i = 0; i < 14; i++) await new Promise(setImmediate); }, run = async ms => { for (; ms > 0; ms -= 2 * S) { pass(Math.min(ms, 2 * S)); await calm(); } };

// Nến đúng ở một ô: nến của sàn; ô mà sàn không có nến thì phẳng theo giá đóng trước đó.
const truth = (a, tf, i) => {
  let k = i; while (site.holes[`${a}/${tf}`]?.has(k)) k--;
  if (k < man.assets[a].tf[tf].count) return null; // nến trong kho: bài khác đã đối chiếu
  const px = site.candle(a, tf, k).slice(1, 5).map(v => Math.round(v * 10 ** man.assets[a].digits));
  return k === i ? px : px.fill(px[3]);
};

test('mở liền nhiều ngày qua đủ loại sự cố: không sai, không thiếu, không trùng nến nào, và luôn tự có lại nến mới', async () => {
  const r = dice(24), pick = a => a[Math.floor(r() * a.length)], feeds = new Feeds(stores), live = new Live(() => {}), begin = real, waits = [];
  let a = 'BTC', tf = '5m', f = feeds.of(a, tf);
  const events = {
    async yên(t) { await run(t); },
    async 'mất mạng'(t) { offline = true; await run(t); offline = false; if (r() < 0.5) fire('online'); },
    async 'sàn bảo chậm lại'(t) { site.status = pick([418, 429]); await run(Math.min(t, 20 * S)); site.status = 200; },
    async 'sàn lỗi'(t) { site.status = 503; await run(t); site.status = 200; },
    async 'máy ngủ'(t) { const d = t * pick([1, 30, 200]); real += d; wall += d; if (r() < 0.7) fire('visibilitychange'); },
    async 'ẩn tab'(t) { page.hidden = true; await run(4 * S); pass(t * 20); page.hidden = false; fire('visibilitychange'); },
    async 'chỉnh giờ máy'() { wall += Math.round((r() - 0.5) * 40 * M); },
    async 'mạng ì'(t) { slow = 200 + Math.round(4000 * r()); await run(Math.min(t, M)); slow = 0; },
    async 'đổi khung'() { a = pick(ASSETS); tf = pick(TFS); f = feeds.of(a, tf); live.set(f); },
    async 'mẫu dài'() { await f.ensure(pick([400, 1200])); }, // đọc tệp thật, nên phải chờ hẳn: máy bận mà cho đồng hồ giả chạy tiếp thì quá hạn chờ
    async 'sàn nghỉ'(t) {
      const from = real; site.halt = from; await run(t); site.halt = Infinity;
      for (const x of ASSETS) for (const k of TFS) for (let i = site.slot(x, k, from) + 1; i < site.slot(x, k, real); i++) (site.holes[`${x}/${k}`] ??= new Set()).add(i);
    },
    async 'nến vô lý'(t) { site.twist = pick([rows => rows.map(x => [x[0], '-1', ...x.slice(2)]), rows => rows.toReversed(), () => ({ msg: 'x' }), rows => rows.map(x => [x[0] + 1, ...x.slice(1)])]); await run(Math.min(t, 30 * S)); site.twist = null; },
    async 'câu trả lời cũ'(t) { stale = true; await run(Math.min(t, 20 * S)); stale = false; },
    async 'tab khác hỏi hộ'(t) {
      for (let left = Math.min(t, M); left > 0; left -= 2 * S) {
        const ask = `https://sàn.giả/klines?symbol=${a}USDT&interval=${tf}&limit=${pick([2, 5, 400])}`, asked = Math.round(real);
        if (r() < 0.3) await run(2 * S); // câu trả lời tới tab này trễ một nhịp
        other('klines', { asset: a, tf, raw: site.reply(new URL(ask)).body, asked }); await run(2 * S);
      }
    },
    async 'gõ liên tục'() { for (let k = 0; k < 12; k++) { live.wake(); if (r() < 0.5) await calm(); } },
  };
  live.set(f); await calm();
  const past = [], times = new Map(), over = () => `${a}/${tf} sau: ${past.slice(-5).join(' › ')}`;
  while (real < begin + 10 * 24 * H) {
    const what = pick(Object.keys(events)), t = Math.round(2 * S * (1 + 900 * r() ** 4));
    past.push(`${what} ${Math.round(t / S)}s`); times.set(what, (times.get(what) ?? 0) + 1); await events[what](t); await calm();
    const end = real + 500; let wait = 0; // nửa giây: giữa hai lần so giờ (một tiếng), đồng hồ máy lệch tới 0,36 giây
    while (!(live.ok && f.live && f.asked > end)) { pass(S); await calm(); wait++; assert.ok(wait < 90, `quá 90 giây vẫn chưa có nến mới, ${over()}`); }
    waits.push(wait);
    const { rows, form } = f, s0 = site.slot(a, tf, rows[0].t), last = s0 + rows.length - 1;
    assert.ok(rows.length <= f.keep, `giữ thừa nến, ${over()}`);
    for (let k = 0; k < rows.length; k++) {
      if (rows[k].t !== site.open(a, tf, s0 + k)) assert.fail(`hổng hoặc trùng ở nến ${k}, ${over()}`);
      const want = truth(a, tf, s0 + k);
      if (want) assert.deepEqual(rows[k].px, want, `nến ${k} trong ${rows.length}, ${over()}`);
    }
    assert.ok(last >= site.slot(a, tf, f.asked - 1100) - 1, `thiếu nến đã đóng, ${over()}`);
    assert.equal(form && site.slot(a, tf, form.t), last + 1, `nến đang chạy, ${over()}`);
    assert.ok(due.size <= 2, `${due.size} hẹn giờ chất đống, ${over()}`);
  }
  waits.sort((x, y) => x - y);
  for (const what of Object.keys(events)) assert.ok(times.get(what) >= 5, `"${what}" mới xảy ra ${times.get(what) ?? 0} lần`);
  assert.ok(waits[Math.floor(0.9 * waits.length)] <= 12, `chín phần mười số lần phải có nến mới trong 12 giây, lần này ${waits[Math.floor(0.9 * waits.length)]}`);
  live.set(null); await calm(); pass(5 * M); await calm(); assert.equal(due.size, 0, 'thôi xem thì không còn hẹn giờ nào');
  feeds.destroy();
});

test('đồng hồ máy chạy nhanh dần mà không ai chỉnh: qua ba ngày, nến đang chạy vẫn là nến đang chạy', async () => {
  const feeds = new Feeds(stores), f = feeds.of('ETH', '5m');
  await f.poll(); pass(72 * H); // nhanh hơn giờ thật 26 giây mà không nhảy lúc nào: chỉ có so lại giờ mỗi tiếng mới biết
  const i = site.slot('ETH', '5m', real), end = site.open('ETH', '5m', i + 1); pass(((end > real + 20 * S ? end : end + 5 * M) - real - 20 * S) * DRIFT);
  await f.poll(); const now = site.slot('ETH', '5m', real);
  assert.equal(f.form?.t, site.open('ETH', '5m', now), 'còn 20 giây nữa mới đóng'); assert.equal(f.rows.at(-1).t, site.open('ETH', '5m', now - 1));
  feeds.destroy();
});

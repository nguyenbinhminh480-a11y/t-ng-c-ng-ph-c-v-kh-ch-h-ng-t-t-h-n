// Kiểm tra kho nến thật qua đúng mã mà trình duyệt dùng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import './fake-browser.js';
import { Store } from '../web/js/service/store.js';
import { decode } from '../web/js/io/blocks.js';
import { prepare, scan } from '../web/js/core/match.js';
import { allScores, best } from './oracle.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/';
const real = globalThis.fetch;
let binance = null; // giả lập API
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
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
  const day = await s.range('1d', s.indexOf('1d', Date.UTC(2017, 7, 18)), 1);
  assert.equal(s.source('1d', day.i), 'Binance BTC/USDT');
  assert.equal(new Date(s.timeOf('1M', s.tf['1M'].binanceFrom)).toISOString(), '2017-09-01T00:00:00.000Z');
  assert.equal(s.source('1M', s.tf['1M'].binanceFrom - 1), 'Bitstamp BTC/USD');
  for (const tf in s.tf) for (const i of [0, 7, s.tf[tf].count - 1]) assert.equal(s.indexOf(tf, s.timeOf(tf, i)), i);
});

test('nến đã biết của từng đồng: ngày niêm yết và đỉnh lịch sử trên Binance', async () => {
  const all = await open(), at = async (a, tf, iso) => { const s = all[a], r = await s.range(tf, s.indexOf(tf, Date.parse(iso)), 1); return [...r.px].map(v => +(v / 10 ** s.digits).toFixed(4)); };
  for (const [a, first, px] of KNOWN.first) {
    assert.equal(new Date(all[a].timeOf('1m', 0)).toISOString(), first); assert.equal(all[a].source('1m', 0), `Binance ${a}/USDT`);
    assert.deepEqual(await at(a, '1d', first), px);
  }
  for (const [a, day, high] of KNOWN.high) assert.equal((await at(a, '1d', day))[1], high);
  for (const [a, t, px] of KNOWN.minute) { // những khối lưu theo bước giá lớn hơn
    assert.ok(all[a].tf['1m'].blocks[Math.floor(all[a].indexOf('1m', Date.parse(t)) / all[a].block)].unit > 1);
    assert.deepEqual(await at(a, '1m', t), px);
  }
  // Lưới 3 ngày tính từ ngày niêm yết, nên SOL và LINK lệch pha với BTC.
  for (const a in all) for (const tf in all[a].tf) for (const i of [0, 7, all[a].tf[tf].count - 1]) assert.equal(all[a].indexOf(tf, all[a].timeOf(tf, i)), i, `${a} ${tf}`);
  assert.equal(new Date(all.SOL.timeOf('3d', 0)).toISOString(), '2020-08-11T00:00:00.000Z');
});

test('đọc vắt qua hai khối liền mạch', async () => {
  const s = await store(), B = s.block;
  const a = await s.range('5m', B - 3, 6), b = await s.range('5m', B, 3);
  assert.equal(a.n, 6);
  assert.deepEqual([...a.px.subarray(12)], [...b.px]);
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

test('mẫu cắt từ kho thật tìm lại đúng chỗ, hạng 1', async () => {
  const s = await store();
  for (const [tf, day] of [['4h', Date.UTC(2021, 3, 14)], ['1d', Date.UTC(2013, 10, 1)], ['1h', Date.UTC(2024, 2, 5)]]) {
    const i = s.indexOf(tf, day), q = await s.range(tf, i, 30);
    const job = s.jobs(tf).find(j => i >= j.first && i < j.first + (j.starts ?? Infinity));
    const blk = await decode(await (await fetch(job.url)).arrayBuffer(), job.unit);
    const [hit] = scan(prepare(q.px), blk, job.starts ?? blk.n);
    assert.equal(hit.i + job.first, i);
    assert.ok(hit.score > 0.999999);
  }
});

test('chỉ chọn một đồng, một khung: đúng 20 đoạn giống nhất, không sót hạng nào', async () => {
  const all = await open();
  for (const [a, tf] of [['BNB', '1M'], ['ETH', '1w'], ['LINK', '3d'], ['SOL', '1d']]) {
    const s = all[a], blk = await s.load(tf, 0);
    for (const n of [10, 30]) {
      const sample = [...(await s.range(tf, Math.floor((blk.n - n) * 0.95), n)).px];
      assert.deepEqual(scan(prepare(sample), blk, blk.n).slice(0, 20).map(h => h.i), best(allScores(sample, blk), n, 20).map(h => h.i), `${a} ${tf} ${n} nến`);
    }
  }
});

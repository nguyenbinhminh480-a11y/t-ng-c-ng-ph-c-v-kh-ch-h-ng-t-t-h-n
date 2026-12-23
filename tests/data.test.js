// Kiểm tra kho nến thật qua đúng mã mà trình duyệt dùng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { Store } from '../web/js/store.js';
import { decode } from '../web/js/codec.js';
import { prepare, scan } from '../web/js/match.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/';
const real = globalThis.fetch;
let binance = null; // giả lập API
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (u.startsWith('https://data-api.binance.vision')) return binance(new URL(u));
  return real(u, o);
};
const store = () => Store.open(pathToFileURL(dir));

test('mốc thời gian và nến đầu tiên của kho', async () => {
  const s = await store();
  assert.equal(Object.keys(s.tf).length, 15);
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

test('đọc vắt qua hai khối liền mạch', async () => {
  const s = await store(), B = s.block;
  const a = await s.range('5m', B - 3, 6), b = await s.range('5m', B, 3);
  assert.equal(a.n, 6);
  assert.deepEqual([...a.px.subarray(12)], [...b.px]);
});

test('nối nến mới từ Binance: bỏ nến chưa đóng, điền chỗ hổng', async () => {
  const s = await store(), n = s.tf['1h'].count, H = 36e5, t = i => s.timeOf('1h', i);
  const row = (i, o, h, l, c) => [t(i), String(o), String(h), String(l), String(c), '1', t(i) + H - 1];
  binance = async () => Response.json([row(n, 100, 130, 90, 120.55), row(n + 2, 121, 122, 120, 121.5), row(n + 3, 1, 1, 1, 1)]);
  assert.equal(await s.refresh('1h', t(n + 3) + 5000), 3);
  const r = await s.range('1h', n - 1, 10);
  assert.equal(r.n, 4);
  assert.deepEqual([...r.px.subarray(4)], [10000, 13000, 9000, 12055, 12055, 12055, 12055, 12055, 12100, 12200, 12000, 12150]);
  assert.deepEqual([...r.idle.subarray(1)], [0, 1, 0]);
  assert.equal(s.jobs('1h').at(-1).tail.idle.length, 3);
});

test('mất mạng: báo lỗi nhưng kho tĩnh vẫn dùng được', async () => {
  const s = await store();
  binance = async () => { throw new TypeError('offline'); };
  await assert.rejects(s.refresh('1d', Date.now() + 9e9));
  assert.equal((await s.range('1d', 100, 5)).n, 5);
});

test('mẫu cắt từ kho thật tìm lại đúng chỗ, hạng 1', async () => {
  const s = await store();
  for (const [tf, day] of [['4h', Date.UTC(2021, 3, 14)], ['1d', Date.UTC(2013, 10, 1)], ['1h', Date.UTC(2024, 2, 5)]]) {
    const i = s.indexOf(tf, day), q = await s.range(tf, i, 30);
    const job = s.jobs(tf).find(j => i >= j.first && i < j.first + (j.starts ?? Infinity));
    const blk = await decode(await (await fetch(job.url)).arrayBuffer());
    const [hit] = scan(prepare(q.px), blk, job.starts ?? blk.n);
    assert.equal(hit.i + job.first, i);
    assert.ok(hit.score > 0.999999);
  }
});

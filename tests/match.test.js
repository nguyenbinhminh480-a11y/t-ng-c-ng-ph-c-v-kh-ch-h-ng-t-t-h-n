import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scan, merge, outcome } from '../web/js/match.js';

function walk(n, seed = 7) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const px = new Float32Array(n * 4), idle = new Uint8Array(n);
  let p = 5_000_000;
  for (let i = 0; i < n; i++) {
    const o = p, c = Math.round(o + (r() - 0.5) * 40000);
    px.set([o, Math.max(o, c) + Math.round(r() * 9000), Math.min(o, c) - Math.round(r() * 9000), c], 4 * i);
    p = c;
  }
  return { n, px, idle };
}
const cut = (b, i, n) => Array.from(b.px.subarray(4 * i, 4 * (i + n)));

test('đoạn cắt từ lịch sử trả về chính nó, 100%', () => {
  const b = walk(20000);
  for (const [i, n] of [[0, 5], [777, 30], [19700, 300]]) {
    const [hit] = scan(prepare(cut(b, i, n)), b, b.n);
    assert.equal(hit.i, i);
    assert.ok(hit.score > 0.999999, String(hit.score));
  }
});

test('không phụ thuộc mức giá và biên độ (đơn vị pixel)', () => {
  const b = walk(20000), px = cut(b, 5000, 40).map(v => 300 + (v - 5e6) * 0.0031);
  const [hit] = scan(prepare(px), b, b.n);
  assert.equal(hit.i, 5000);
  assert.ok(hit.score > 0.99999);
});

test('hình soi gương không bị coi là giống', () => {
  const b = walk(3000), q = prepare(cut(b, 100, 30).map((v, j, a) => { const k = 4 * (j >> 2); return -[a[k], a[k + 2], a[k + 1], a[k + 3]][j & 3]; }));
  const all = scan(q, b, b.n, 500, -1);
  assert.ok(!all.some(h => h.i === 100 && h.score > 0));
});

test('kết quả không chồng nhau, sắp giảm dần, tôn trọng starts', () => {
  const b = walk(20000), hits = scan(prepare(cut(b, 9000, 20)), b, 8000, 40);
  assert.equal(hits.length, 40);
  hits.forEach((h, k) => { assert.ok(h.i < 8000); if (k) assert.ok(h.score <= hits[k - 1].score); });
  const at = hits.map(h => h.i).sort((x, y) => x - y);
  at.forEach((x, k) => { if (k) assert.ok(x - at[k - 1] >= 5); });
});

test('bỏ qua đoạn nhiều nến không giao dịch', () => {
  const b = walk(1000);
  const q = prepare(cut(b, 500, 20));
  b.idle.fill(1, 505, 512);
  assert.notEqual(scan(q, b, b.n)[0].i, 500);
});

test('mẫu không hợp lệ bị từ chối rõ ràng', () => {
  assert.throws(() => prepare(new Array(16).fill(1)), /5 đến 300/);
  assert.throws(() => prepare(new Array(40).fill(3)), /phẳng/);
});

test('gộp kết quả giữa các khối, các khung và các đồng', () => {
  const btc = {}, eth = {};
  const m = merge([{ store: btc, tf: '1h', i: 10, score: 0.8 }, { store: btc, tf: '1h', i: 14, score: 0.9 }, { store: btc, tf: '4h', i: 10, score: 0.7 }, { store: eth, tf: '1h', i: 14, score: 0.6 }], 20);
  assert.deepEqual(m.map(h => [h.store === btc ? 'BTC' : 'ETH', h.tf, h.i]), [['BTC', '1h', 14], ['BTC', '4h', 10], ['ETH', '1h', 14]]);
});

test('diễn biến sau: chưa có nến thì trả về null', () => {
  assert.equal(outcome(100, []), null);
  const r = outcome(100, [100, 120, 90, 110, 110, 111, 80, 95]);
  assert.deepEqual([r.bars, ...[r.change, r.high, r.low].map(v => +v.toFixed(9))], [2, -5, 20, -20]);
});

test('đoạn toàn nến phẳng nhưng giá có nhảy: điểm vẫn là số, không chen lên hạng 1', () => {
  const b = walk(400), q = prepare(cut(b, 300, 20));
  for (let i = 40; i < 120; i++) b.px.fill(5e6 + (i % 7) * 100, 4 * i, 4 * i + 4);
  const hits = scan(q, b, b.n, 40, -1);
  assert.ok(hits.every(h => Number.isFinite(h.score)));
  assert.equal(hits[0].i, 300);
});

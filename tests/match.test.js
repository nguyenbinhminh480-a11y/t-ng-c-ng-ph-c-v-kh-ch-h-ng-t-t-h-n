import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scan, merge, Best, outcome } from '../web/js/core/match.js';
import { make } from '../web/js/core/kernel.js';
import { allScores, best } from './oracle.js';

function walk(n, seed = 7) {
  let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const px = new Int32Array(n * 4), idle = new Uint8Array(n);
  let p = 5_000_000;
  for (let i = 0; i < n; i++) {
    const o = p, c = Math.round(o + (r() - 0.5) * 40000);
    px.set([o, Math.max(o, c) + Math.round(r() * 9000), Math.min(o, c) - Math.round(r() * 9000), c], 4 * i);
    p = c;
  }
  return { n, px, idle };
}
const cut = (b, i, n) => Array.from(b.px.subarray(4 * i, 4 * (i + n)));

// Bài nào về quét cũng chạy cả hai đường: JavaScript, và nhân WebAssembly. put đưa khối vào chỗ mà đường đó cần.
const wasm = await make(), WAYS = { JavaScript: b => b, WebAssembly: b => wasm.hold(b) };
const both = (name, body) => { for (const way in WAYS) test(`${name} (${way})`, () => body(WAYS[way])); };

both('đoạn cắt từ lịch sử trả về chính nó, 100%', put => {
  const b = walk(20000);
  for (const [i, n] of [[0, 5], [777, 30], [19700, 300]]) {
    const [hit] = scan(prepare(cut(b, i, n)), put(b), b.n);
    assert.equal(hit.i, i);
    assert.ok(hit.score > 0.999999, String(hit.score));
  }
});

both('không phụ thuộc mức giá và biên độ (đơn vị pixel)', put => {
  const b = walk(20000), px = cut(b, 5000, 40).map(v => 300 + (v - 5e6) * 0.0031);
  const [hit] = scan(prepare(px), put(b), b.n);
  assert.equal(hit.i, 5000);
  assert.ok(hit.score > 0.99999);
});

both('hình soi gương không bị coi là giống', put => {
  const b = walk(3000), q = prepare(cut(b, 100, 30).map((v, j, a) => { const k = 4 * (j >> 2); return -[a[k], a[k + 2], a[k + 1], a[k + 3]][j & 3]; }));
  const all = scan(q, put(b), b.n, 500, -1);
  assert.ok(!all.some(h => h.i === 100 && h.score > 0));
});

both('kết quả không chồng nhau, sắp giảm dần, tôn trọng starts', put => {
  const b = walk(20000), hits = scan(prepare(cut(b, 9000, 20)), put(b), 8000, 40);
  assert.equal(hits.length, 40);
  hits.forEach((h, k) => { assert.ok(h.i < 8000); if (k) assert.ok(h.score <= hits[k - 1].score); });
  const at = hits.map(h => h.i).sort((x, y) => x - y);
  at.forEach((x, k) => { if (k) assert.ok(x - at[k - 1] >= 5); });
});

both('bỏ qua đoạn nhiều nến không giao dịch', put => {
  const b = walk(1000);
  const q = prepare(cut(b, 500, 20));
  b.idle.fill(1, 505, 512);
  assert.notEqual(scan(q, put(b), b.n)[0].i, 500);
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

test('gom kết quả các khối: khối nào về trước cũng ra đúng danh sách, ngưỡng không bao giờ loại nhầm', () => {
  const r = dice(5), n = 10, keep = 3, size = 4; // khối ngắn hơn nửa mẫu: một đoạn có thể loại đoạn ở cả hai khối bên cạnh
  for (let round = 0; round < 500; round++) {
    const scores = Array.from({ length: 60 }, () => r()), got = new Best(n, keep), order = Array.from({ length: 15 }, (_, k) => [r(), k * size]).sort(([a], [b]) => a - b);
    for (const [, from] of order) got.add(scores.keys().toArray().slice(from, from + size).filter(i => scores[i] > got.floor).map(i => ({ store: 'x', tf: '1h', i, score: scores[i] })));
    assert.deepEqual(got.list().map(h => h.i), best(scores, n, keep).map(h => h.i), `lượt ${round}`);
  }
});

test('diễn biến sau: chưa có nến thì trả về null', () => {
  assert.equal(outcome(100, []), null);
  const r = outcome(100, [100, 120, 90, 110, 110, 111, 80, 95]);
  assert.deepEqual([r.bars, ...[r.change, r.high, r.low].map(v => +v.toFixed(9))], [2, -5, 20, -20]);
});

both('đoạn toàn nến phẳng nhưng giá có nhảy: điểm vẫn là số, không chen lên hạng 1', put => {
  const b = walk(400), q = prepare(cut(b, 300, 20));
  for (let i = 40; i < 120; i++) b.px.fill(5e6 + (i % 7) * 100, 4 * i, 4 * i + 4);
  const hits = scan(q, put(b), b.n, 40, -1);
  assert.ok(hits.every(h => Number.isFinite(h.score)));
  assert.equal(hits[0].i, 300);
});

/* ---------- so với lời giải vét cạn ---------- */
const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// step(k, r) -> [mở, cao, thấp, đóng] của nến thứ k
function block(n, step, seed = 1) {
  const r = dice(seed), px = new Int32Array(4 * n), idle = new Uint8Array(n);
  for (let k = 0; k < n; k++) px.set(step(k, r).map(Math.round), 4 * k);
  return { n, px, idle };
}
const wave = (level, size) => (k, r) => { const at = x => level + size * (Math.sin(x / 9) + 0.6 * Math.sin(x / 31 + 1) + 0.02 * r()), o = at(k), c = at(k + 1); return [o, Math.max(o, c) + size * 0.03 * (1 + Math.sin(k / 5)), Math.min(o, c) - size * 0.03 * (1 + Math.cos(k / 7)), c]; };
const HARD = {
  'giá đi ngẫu nhiên': () => walk(3000),
  'sóng đều, điểm tăng dần từng nến một': () => block(1500, wave(5e6, 2e5)),
  'sập một nghìn lần rồi đi rất nhẹ': () => block(2500, (k, r) => { const p = k < 1200 ? 1.2e7 : 12000, o = p + r() * p / 50, c = p + r() * p / 50; return [o, Math.max(o, c) + r() * p / 90, Math.min(o, c) - r() * p / 90, c]; }),
  'gần như đứng yên, thỉnh thoảng một nến khổng lồ': () => block(2600, (k, r) => { const o = 6e6 + r() * 3, c = 6e6 + r() * 3, big = k % 700 === 350 ? 4e6 : 0; return [o, Math.max(o, c) + r() * 2 + big, Math.min(o, c) - r() * 2, c]; }),
  'nhiều nến không giao dịch': () => { const b = walk(2600), r = dice(4); for (let k = 0; k < b.n; k++) if (r() < 0.2 || (k > 900 && k < 2000)) { const c = k ? b.px[4 * k - 1] : b.px[0]; b.px.fill(c, 4 * k, 4 * k + 4); b.idle[k] = 1; } return b; },
  'giá sát trần 32 bit': () => { const b = walk(1500); return { ...b, px: b.px.map(v => v + 2.13e9) }; },
  'tổng bình phương vượt 2^53, rồi có chỗ gần như đứng yên': () => block(2400, (k, r) => { const calm = k > 700 && k < 1400, p = calm ? 1.5e9 : 1.5e9 * (0.02 + r()), o = p + r() * 9, c = calm ? p + r() * 9 : 1.5e9 * (0.02 + r()); return [o, Math.max(o, c) + r() * 9, Math.min(o, c) - r() * 9, c]; }),
};
for (const [name, build] of Object.entries(HARD)) test(`tìm đúng như vét cạn: ${name}`, () => {
  const b = build(), r = dice(9);
  for (const n of [5, 6, 13, 40, 300]) {
    const i = Math.floor(r() * (b.n - n)), sample = cut(b, i, n).map(v => v + (r() - 0.5) * 40), starts = n === 13 ? b.n - 700 : b.n;
    let q; try { q = prepare(sample); } catch { continue; }
    const scores = allScores(sample, b).slice(0, starts); // tính một lần, đối chiếu cả hai đường
    for (const way in WAYS) for (const [keep, floor] of [[40, 0], [3, 0.3], [40, -1]]) {
      const got = scan(q, WAYS[way](b), starts, keep, floor), want = best(scores, n, keep, floor);
      assert.deepEqual(got.map(h => h.i), want.map(h => h.i), `${way}, ${n} nến, giữ ${keep}, ngưỡng ${floor}`);
      got.forEach((h, k) => assert.ok(Math.abs(h.score - want[k].score) < 1e-9));
    }
  }
});

both('dãy ngắn hơn, vừa bằng hoặc dài hơn mẫu một nến', put => {
  const b = walk(41), q = prepare(cut(b, 0, 40)), of = n => put({ n, px: b.px.subarray(0, 4 * n), idle: b.idle.subarray(0, n) });
  assert.deepEqual(scan(q, of(39), 39), []);
  assert.deepEqual(scan(q, of(40), 40).map(h => h.i), [0]);
  assert.deepEqual(scan(q, of(41), 41, 5, -1).map(h => h.i), [0]);
  assert.deepEqual(scan(q, put(b), 0), []);
});

test('mẫu dài không được chậm hơn mẫu ngắn nhiều lần, và nhân WebAssembly phải nhanh hơn hẳn', () => {
  const b = walk(80000), held = wasm.hold(b), time = (n, on) => { const q = prepare(cut(b, 40000, n)); return Math.min(...[1, 2, 3].map(() => { const t = performance.now(); scan(q, on, b.n); return performance.now() - t; })); };
  for (const on of [b, held]) time(20, on); // làm nóng
  const short = time(20, b), long = time(300, b), fast = [time(20, held), time(300, held)], say = `20 nến ${short.toFixed(1)} ms, 300 nến ${long.toFixed(1)} ms; nhân: ${fast.map(t => t.toFixed(1)).join(' và ')} ms`;
  assert.ok(long < 5 * short, say);
  assert.ok(2 * fast[0] < short && 2 * fast[1] < long, say);
});

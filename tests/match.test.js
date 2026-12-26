import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scan, merge, Best, outcome, contextMeta } from '../web/js/match.js';
import { sizeFor } from '../web/js/fft.js';
import { allScores, best } from './oracle.js';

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
  for (const [i, n] of [[0, 1], [12, 2], [0, 5], [777, 30], [19700, 300], [12000, 1200]]) {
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
  assert.throws(() => prepare([]), /ít nhất 1 nến/);
  assert.throws(() => prepare([1, 2, 3]), /ít nhất 1 nến/);
  assert.throws(() => prepare([5, 5, 5, 5]), /phẳng/);
  assert.throws(() => prepare(new Array(40).fill(3)), /phẳng/);
});

test('mẫu 1–4 nến và mẫu dài vượt khung FFT 1024 (650, 1200 nến) khớp tuyệt đối với lời giải vét cạn', () => {
  const b = walk(2600, 31);
  for (const n of [1, 2, 3, 4, 650, 1200]) {
    const sample = cut(b, 500, n).map((v, k) => v + (k % 5) * 13);
    const got = scan(prepare(sample), b, b.n, 20, 0), want = best(allScores(sample, b), n, 20, 0);
    assert.equal(got.length, want.length, `${n} nến`);
    got.forEach((h, k) => {
      assert.ok(Math.abs(h.score - want[k].score) < 1e-9, `${n} nến hạng ${k}: ${h.score} vs ${want[k].score}`);
      if (n > 1) assert.equal(h.i, want[k].i, `${n} nến hạng ${k}`);
    });
  }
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

test('đoạn toàn nến phẳng nhưng giá có nhảy: điểm vẫn là số, không chen lên hạng 1', () => {
  const b = walk(400), q = prepare(cut(b, 300, 20));
  for (let i = 40; i < 120; i++) b.px.fill(5e6 + (i % 7) * 100, 4 * i, 4 * i + 4);
  const hits = scan(q, b, b.n, 40, -1);
  assert.ok(hits.every(h => Number.isFinite(h.score)));
  assert.equal(hits[0].i, 300);
});

/* ---------- so với lời giải vét cạn ---------- */
const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// step(k, r) -> [mở, cao, thấp, đóng] của nến thứ k
function block(n, step, seed = 1, kind = Float32Array) {
  const r = dice(seed), px = new kind(4 * n), idle = new Uint8Array(n);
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
  'giá vượt sức chứa của Float32': () => { const b = walk(1500); return { ...b, px: Float64Array.from(b.px, v => v + 9e8 + 1) }; },
};
for (const [name, make] of Object.entries(HARD)) test(`tìm đúng như vét cạn: ${name}`, () => {
  const b = make(), r = dice(9);
  for (const n of [5, 6, 13, 40, 300]) {
    const i = Math.floor(r() * (b.n - n)), sample = cut(b, i, n).map(v => v + (r() - 0.5) * 40), starts = n === 13 ? b.n - 700 : b.n;
    let q; try { q = prepare(sample); } catch { continue; }
    for (const [keep, floor] of [[40, 0], [3, 0.3], [40, -1]]) {
      const got = scan(q, b, starts, keep, floor), want = best(allScores(sample, b).slice(0, starts), n, keep, floor);
      assert.deepEqual(got.map(h => h.i), want.map(h => h.i), `${n} nến, giữ ${keep}, ngưỡng ${floor}`);
      got.forEach((h, k) => assert.ok(Math.abs(h.score - want[k].score) < 1e-9));
    }
  }
});

test('dãy ngắn hơn, vừa bằng hoặc dài hơn mẫu một nến', () => {
  const b = walk(41), q = prepare(cut(b, 0, 40)), of = n => ({ n, px: b.px.subarray(0, 4 * n), idle: b.idle.subarray(0, n) });
  assert.deepEqual(scan(q, of(39), 39), []);
  assert.deepEqual(scan(q, of(40), 40).map(h => h.i), [0]);
  assert.deepEqual(scan(q, of(41), 41, 5, -1).map(h => h.i), [0]);
  assert.deepEqual(scan(q, b, 0), []);
});

test('mẫu dài không được chậm hơn mẫu ngắn nhiều lần', () => {
  const b = walk(80000), time = n => { const q = prepare(cut(b, 40000, n)); return Math.min(...[1, 2, 3].map(() => { const t = performance.now(); scan(q, b, b.n); return performance.now() - t; })); };
  time(20); // làm nóng
  const short = time(20), long = time(300);
  assert.ok(long < 5 * short, `20 nến ${short.toFixed(1)} ms, 300 nến ${long.toFixed(1)} ms`);
});

test('mẫu 1 nến phân biệt rõ tỷ lệ thân/râu, biên độ % thật và kích thước tương đối so với bối cảnh (không còn ép 99,9%)', () => {
  // Nến mẫu BTC 5m: biên độ 0,16% trên nền giá ~48.000, kích thước 0,8x ATR cục bộ.
  const q = [4800000, 4801380, 4793680, 4795700]; // r = 7700 (0,1605%), body = -4300, up = 1380, down = 2020
  const ctx = Array.from({ length: 14 }, () => [4800000, 4804800, 4795200, 4800000]).flat(); // ATR = 9600 -> rel = 0,802x
  const meta = contextMeta(q, ctx, true);
  assert.ok(meta && meta.amp > 0.0015 && meta.amp < 0.0017);
  assert.ok(meta.rel > 0.78 && meta.rel < 0.82);

  // Hai nến thật từ báo cáo lỗi (cùng tỷ lệ thân/râu tới 4 chữ số thập phân nhưng chênh lệch biên độ 8 lần):
  // - BTC 1h: biên độ 0,906% (lớn gấp 5,6 lần mẫu)
  // - BTC 1m: biên độ 0,113% (nhỏ hơn mẫu 1,42 lần)
  // - Nến song sinh thật: cùng hình dáng, cùng biên độ 0,16%, cùng 0,8x ATR
  const twin = [5000000, 5001438, 4993418, 4995521]; // cùng tỷ lệ và biên độ 0,1605%
  const big1h = [4081820, 4088414, 4051415, 4061167]; // 0,906%
  const tiny1m = [4494577, 4495483, 4490399, 4491739]; // 0,113%
  const marubozu = [5000000, 5000000, 4991980, 4991980]; // cùng biên độ 0,16% nhưng mất cả 2 râu
  const greenOpposite = [4995521, 5001438, 4993418, 5000000]; // ngược chiều tăng/giảm

  // Xây dựng khối có 14 nến bối cảnh ATR chuẩn trước mỗi ứng viên.
  const makeBlock = (cand, atrRange) => {
    const mid = Math.round((cand[1] + cand[2]) / 2), half = Math.round(atrRange / 2);
    const px = new Float64Array(15 * 4), idle = new Uint8Array(15);
    for (let k = 0; k < 14; k++) px.set([mid, mid + half, mid - half, mid], 4 * k);
    px.set(cand, 14 * 4);
    return { n: 15, px, idle };
  };
  const pq = prepare(q, meta);
  const scoreOf = (cand, atrRange) => scan(pq, makeBlock(cand, atrRange), 15, 5, -2).find(h => h.i === 14)?.score ?? -Infinity;

  const sTwin = scoreOf(twin, 10000);
  const sBig1h = scoreOf(big1h, 73860);
  const sTiny1m = scoreOf(tiny1m, 4240);
  const sGiantAtr = scoreOf(twin, 2500); // cùng % nhưng lớn gấp 3,2x ATR cục bộ (nến đột biến)
  const sMarubozu = scoreOf(marubozu, 10000);
  const sOpposite = scoreOf(greenOpposite, 10000);

  assert.ok(sTwin > 0.99, `nến song sinh thật phải đạt > 99%, thực tế ${(sTwin * 100).toFixed(2)}%`);
  assert.ok(sBig1h < 0.72, `nến 1h biên độ lớn gấp 5,6x không được ghi 99,9%, thực tế ${(sBig1h * 100).toFixed(2)}%`);
  assert.ok(sTiny1m < 0.90, `nến 1m chênh cả biên độ lẫn ATR không được ghi 99,9%, thực tế ${(sTiny1m * 100).toFixed(2)}%`);
  assert.ok(sGiantAtr < 0.80, `nến đột biến 3,2x ATR phải bị phạt kích thước bối cảnh, thực tế ${(sGiantAtr * 100).toFixed(2)}%`);
  assert.ok(sMarubozu < 0.65, `marubozu mất hết râu không được chấm quá cao, thực tế ${(sMarubozu * 100).toFixed(2)}%`);
  assert.ok(sOpposite < 0, `nến ngược chiều phải âm điểm, thực tế ${sOpposite}`);
  assert.ok(sTwin > sTiny1m && sTiny1m > sBig1h);
});

test('contextMeta ảnh chụp (pixel âm) bất biến khi co giãn tuyến tính và không sinh amp giả', () => {
  const before = Array.from({ length: 10 }, () => [-200, -180, -240, -210]).flat();
  const sample = [-210, -195, -255, -245];
  const m1 = contextMeta(sample, before, false);
  const scale = a => a.map(v => v * 3.7 - 500);
  const m2 = contextMeta(scale(sample), scale(before), false);
  assert.equal(m1.amp, 0);
  assert.equal(m2.amp, 0);
  assert.ok(Math.abs(m1.rel - m2.rel) < 1e-12, `rel phải bất biến tuyến tính: ${m1.rel} vs ${m2.rel}`);
});

test('mẫu ngắn 1–4 nến kèm siêu dữ liệu kích thước khớp tuyệt đối với lời giải vét cạn (cả nhánh trực tiếp lẫn nhánh FFT)', () => {
  const b = walk(2400, 73);
  for (const n of [1, 2, 3, 4]) {
    const idx = 800, sample = cut(b, idx, n).map((v, k) => v + (k % 3) * 19);
    const before = cut(b, idx - 14, 14);
    for (const meta of [contextMeta(sample, before, true), contextMeta(sample, before, false), { amp: 0.008, rel: 0 }]) {
      const got = scan(prepare(sample, meta), b, b.n, 20, 0);
      const want = best(allScores(sample, b, meta), n, 20, 0);
      assert.equal(got.length, want.length, `${n} nến`);
      got.forEach((h, k) => {
        assert.equal(h.i, want[k].i, `${n} nến hạng ${k}: ${h.i} vs ${want[k].i}`);
        assert.ok(Math.abs(h.score - want[k].score) < 1e-9, `${n} nến hạng ${k}: ${h.score} vs ${want[k].score}`);
      });
    }
  }
});

test('bảo vệ biên đầu vào hỏng (null, NaN, phẳng) cho contextMeta/prepare và tham số begin của scan()', () => {
  assert.equal(contextMeta(null, null, true), null);
  assert.equal(contextMeta([], null, true), null);
  assert.equal(contextMeta([100, 100, 100, 100], null, true), null);
  assert.equal(contextMeta([100, NaN, 90, 95], null, true), null);
  // Nến mẫu hợp lệ nhưng nến bối cảnh phẳng hoàn toàn: chỉ giữ amp, không sinh rel=Infinity/NaN.
  const mFlatCtx = contextMeta([100, 110, 90, 105], [100, 100, 100, 100, 100, 100, 100, 100], true);
  assert.ok(mFlatCtx && mFlatCtx.amp > 0 && mFlatCtx.rel === 0);
  assert.throws(() => prepare([100, NaN, 90, 95]), /phẳng/);

  // Tham số begin trong scan() bỏ đúng tiền tố [0, begin) nhưng vẫn dùng nó làm bối cảnh ATR cho [begin, starts).
  const b = walk(500, 19), sample = cut(b, 200, 1), meta = contextMeta(sample, cut(b, 186, 14), true);
  const got = scan(prepare(sample, meta), b, 400, 20, 0, undefined, 14);
  const scores = allScores(sample, b, meta);
  for (let i = 0; i < 14; i++) scores[i] = -Infinity;
  const want = best(scores.slice(0, 400), 1, 20, 0);
  assert.deepEqual(got.map(h => h.i), want.map(h => h.i));
  got.forEach((h, k) => assert.ok(Math.abs(h.score - want[k].score) < 1e-9));
});

test('merge() và Best hoàn toàn tất định khi nhiều ứng viên bằng điểm (bất biến theo thứ tự worker trả kết quả)', () => {
  const btc = { asset: 'BTC' }, eth = { asset: 'ETH' };
  // 1. Hai ứng viên chồng nhau cùng điểm 0.95 ở ranh giới khối (i=498 và i=500, n=10 -> cách 2 < 5) kéo theo i=503 (0.94):
  //    dù khối sau về trước hay khối trước về trước, i=498 phải thắng ổn định và giữ đúng i=503.
  const baseHits = [
    { store: btc, tf: '1h', i: 498, score: 0.95 },
    { store: btc, tf: '1h', i: 500, score: 0.95 },
    { store: btc, tf: '1h', i: 503, score: 0.94 },
    { store: eth, tf: '1h', i: 10, score: 0.95 },
    { store: btc, tf: '4h', i: 10, score: 0.95 },
  ];
  const key = h => `${h.store.asset}:${h.tf}:${h.i}:${h.score}`;
  const forward = merge(baseHits, 10, 10).map(key);
  const reversed = merge([...baseHits].reverse(), 10, 10).map(key);
  const shuffled = merge([baseHits[1], baseHits[3], baseHits[2], baseHits[4], baseHits[0]], 10, 10).map(key);
  assert.deepEqual(reversed, forward, 'đảo thứ tự đầu vào không được làm đổi kết quả merge()');
  assert.deepEqual(shuffled, forward, 'xáo trộn thứ tự worker không được làm đổi kết quả merge()');
  assert.deepEqual(forward, [
    'BTC:1h:498:0.95',
    'BTC:4h:10:0.95',
    'ETH:1h:10:0.95',
    'BTC:1h:503:0.94',
  ]);

  // 2. 200 lượt gom khối ngẫu nhiên với điểm lượng tử hoá (nhiều điểm bằng nhau tuyệt đối):
  //    cả thứ tự phá hoà lẫn ngưỡng Best.floor đều không được loại nhầm ứng viên bằng điểm ở khối về sau.
  const r = dice(17), n = 10, keep = 3, size = 4;
  for (let round = 0; round < 200; round++) {
    const scores = Array.from({ length: 60 }, () => Math.floor(r() * 5) / 5);
    const got = new Best(n, keep);
    const order = Array.from({ length: 15 }, (_, k) => [r(), k * size]).sort(([a], [b]) => a - b);
    for (const [, from] of order) {
      got.add(scores.keys().toArray().slice(from, from + size)
        .filter(i => scores[i] > got.floor)
        .map(i => ({ store: btc, tf: '1h', i, score: scores[i] })));
    }
    assert.deepEqual(got.list().map(h => h.i), best(scores, n, keep).map(h => h.i), `lượt hòa điểm ${round}`);
  }
});

test('scan(), merge() và Best không crash và không rò kết quả vô hạn khi keep <= 0 hoặc NaN', () => {
  const b = walk(20, 11), q = prepare(cut(b, 0, 2));
  const hits = [
    { store: 'BTC', tf: '1m', i: 0, score: 0.9 },
    { store: 'BTC', tf: '1m', i: 5, score: 0.8 },
    { store: 'BTC', tf: '1m', i: 10, score: 0.7 },
  ];
  for (const badKeep of [0, -1, -100, 0.5, NaN, -Infinity, null]) {
    const edges = [];
    assert.deepEqual(scan(q, b, b.n, badKeep, -1, edges), [], `scan keep=${String(badKeep)}`);
    assert.deepEqual(edges, [], `scan edges keep=${String(badKeep)}`);
    assert.deepEqual(merge(hits, 2, badKeep), [], `merge keep=${String(badKeep)}`);
    const box = new Best(2, badKeep);
    box.add(hits);
    assert.deepEqual(box.all, [], `Best.all keep=${String(badKeep)}`);
    assert.deepEqual(box.list(), [], `Best.list keep=${String(badKeep)}`);
  }
  assert.equal(scan(q, b, b.n, 2.9, -1).length, 2, 'keep thập phân dương phải lấy phần nguyên sàn');
  assert.equal(merge(hits, 2, 2.9).length, 2, 'merge keep thập phân dương phải lấy phần nguyên sàn');
  assert.equal(merge(hits, 2, Infinity).length, 3, 'merge keep=Infinity giữ hết các đoạn không chồng');
});

test('outcome() trả về null thay vì Infinity/NaN/đảo dấu/TypeError khi đầu vào không hợp lệ', () => {
  const valid = [1, 2, 0.5, 1.5];
  for (const badClose of [0, -0, -10, NaN, Infinity, -Infinity, null, undefined, '10']) {
    assert.equal(outcome(badClose, valid), null, `close=${String(badClose)}`);
  }
  for (const badAfter of [null, undefined, [], [1, 2, 0.5], [10, NaN, 9, 10], [10, 12, -Infinity, 10], [10, 12, 8, NaN]]) {
    assert.equal(outcome(10, badAfter), null, `after=${String(badAfter)}`);
  }
  assert.equal(outcome(1e-308, [1, 1e308, 1, 1e308]), null, 'tràn số sang Infinity');
  const typed = outcome(100, new Float64Array([100, 120, 90, 110]));
  assert.deepEqual([typed.bars, +typed.change.toFixed(9), +typed.high.toFixed(9), +typed.low.toFixed(9)], [1, 10, 20, -10]);
});

test('sizeFor() từ chối kích thước không hợp lệ hoặc tràn 32-bit thay vì treo vòng lặp vô hạn', () => {
  assert.equal(sizeFor(0), 1024);
  assert.equal(sizeFor(512), 1024);
  assert.equal(sizeFor(513), 4096);
  assert.equal(sizeFor(2 ** 29), 1 << 30);
  for (const bad of [-1, NaN, Infinity, -Infinity, 2 ** 29 + 1]) {
    assert.throws(() => sizeFor(bad), RangeError, `sizeFor(${String(bad)})`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { scan, merge, Best, outcome, rises, LEFT, RIGHT } from '../web/js/core/match.js';
import { contextMeta, prepare } from '../web/js/core/score.js';
import { make } from '../web/js/core/kernel.js';
import { sizeFor } from '../web/js/core/fft.js';
import { cpu } from './cpu.js';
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
const both = (name, body) => { for (const way of Object.keys(WAYS)) test(`${name} (${way})`, () => body(WAYS[way], way)); };
// Quét bằng cả hai đường rồi so từng đoạn, từng điểm với lời giải vét cạn. scores: điểm của mọi đoạn, -Infinity là không được lấy.
// Mẫu 1, 2 nến thì hai đoạn khác nhau có thể bằng điểm tới từng phần tỷ, lúc đó đoạn nào đứng trước cũng đúng.
function matches(what, q, b, scores, starts, keep, floor, begin = 0) {
  const want = best(scores.slice(0, starts), q.n, keep, floor);
  for (const way of Object.keys(WAYS)) {
    const got = scan(q, WAYS[way](b), starts, keep, floor, undefined, begin);
    const same = (i, k) => q.n < 3 && Math.abs(scores[i] - want[k]?.score) < 1e-9 ? want[k].i : i;
    assert.deepEqual(got.map((h, k) => same(h.i, k)), want.map(h => h.i), `${what}: ${way}, ${q.n} nến, giữ ${keep}, ngưỡng ${floor}`);
    got.forEach((h, k) => assert.ok(Math.abs(h.score - want[k].score) < 1e-9, `${what}: ${way}, ${q.n} nến hạng ${k}: ${h.score} thay vì ${want[k].score}`));
  }
}

both('đoạn cắt từ lịch sử trả về chính nó, 100%', put => {
  const b = walk(20000);
  for (const [i, n] of [[0, 1], [12, 2], [0, 5], [777, 30], [19700, 300], [12000, 1200]]) {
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
  assert.throws(() => prepare([]), /ít nhất 1 nến/);
  assert.throws(() => prepare([1, 2, 3]), /ít nhất 1 nến/);
  assert.throws(() => prepare([5, 5, 5, 5]), /phẳng/);
  assert.throws(() => prepare(new Array(40).fill(3)), /phẳng/);
});

test('mẫu 1–4 nến và mẫu dài khớp tuyệt đối với lời giải vét cạn, kể cả ở chỗ đổi cỡ biến đổi và chỗ dài quá sức nhân WebAssembly', () => {
  const short = walk(2600, 31), long = walk(4300, 32);
  for (const [n, b] of [[1, short], [2, short], [3, short], [4, short], [200, short], [201, short], [650, short], [1200, short], [3500, long], [3501, long]]) {
    const sample = cut(b, 500, n).map((v, k) => v + (k % 5) * 13);
    matches('mẫu ngắn và mẫu dài', prepare(sample), b, allScores(sample, b), b.n, 20, 0);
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

// Cắt một dãy thành nhiều khối như kho nến, quét từng khối theo thứ tự bất kỳ rồi gom. Hai đường quét cùng một đề nên dùng chung lời giải vét cạn.
const told = [];
both('quét từng khối rồi gom thì ra đúng danh sách của cả dãy, dù các đoạn sát nhau nối dài qua nhiều khối', put => {
  const r = dice(21);
  let sent = 0, near = 0;
  // Mỗi khối quên một phía thì chừng 5% số lượt sai, nên cần vài trăm lượt; mẫu dài thì ít lượt hơn vì vét cạn chậm.
  for (let round = 0; round < 400; round++) {
    const n = round % 25 ? [8, 5, 21, 40][round % 4] : 340, size = Math.round(n * (0.4 + 3 * r())) + 1, count = (2 + round % 3) * size + n - 1, keep = [20, 5, 2][round % 3], got = new Best(n, keep);
    const whole = round % 5 ? walk(count, 100 + round) : block(count, wave(5e6, 2e5), round), sample = cut(whole, Math.floor(r() * (count - n)), n).map(v => v + (r() - 0.5) * 3000), q = prepare(sample);
    const order = Array.from({ length: Math.ceil((count - n + 1) / size) }, (_, k) => [r(), k * size]).sort(([x], [y]) => x - y);
    for (const [, first] of order) {
      const end = first + size + n - 1, open = (first ? LEFT : 0) | (first + size < count - n + 1 ? RIGHT : 0), edges = [];
      const hits = scan(q, put({ n: Math.min(end, count) - first, px: whole.px.slice(4 * first, 4 * end), idle: whole.idle.slice(first, end) }), size, 2 * keep, got.floor, edges, 0, open);
      got.add([...hits, ...edges].map(h => ({ store: 'x', tf: '1h', i: first + h.i, score: h.score })));
      sent += edges.length; near += Math.min(size, count - n + 1 - first);
    }
    assert.deepEqual(got.list().map(h => h.i), told[round] ??= best(allScores(sample, whole), n, keep).map(h => h.i), `lượt ${round}: mẫu ${n} nến, khối ${size} nến, giữ ${keep}`);
  }
  assert.ok(sent < near / 3, `gửi đi ${sent} trên ${near} đoạn: phải bỏ được những đoạn mà khối bên cạnh không làm thay đổi nổi`);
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
  'nến phẳng mà giá vẫn nhảy': () => { const b = walk(1600); for (let i = 40; i < 900; i++) if (i % 90 < 50) b.px.fill(5e6 + (i * i % 7) * 100, 4 * i, 4 * i + 4); return b; },
  'giá vượt sức chứa của Float32': () => { const b = walk(1500); return { ...b, px: b.px.map(v => v + 9e8 + 1) }; },
  'giá sát trần 32 bit': () => { const b = walk(1500); return { ...b, px: b.px.map(v => v + 2.13e9) }; },
  'tổng bình phương vượt 2^53, rồi có chỗ gần như đứng yên': () => block(2400, (k, r) => { const calm = k > 700 && k < 1400, p = calm ? 1.5e9 : 1.5e9 * (0.02 + r()), o = p + r() * 9, c = calm ? p + r() * 9 : 1.5e9 * (0.02 + r()); return [o, Math.max(o, c) + r() * 9, Math.min(o, c) - r() * 9, c]; }),
};
// Mẫu 1 đến 4 nến còn được chấm kích thước, theo mọi cách biết và không biết: có giá thật, chỉ có ảnh, và không biết gì.
const METAS = (sample, before) => [null, contextMeta(sample, before, true), contextMeta(sample, before, false), contextMeta(sample, null, true)];
for (const [name, build] of Object.entries(HARD)) test(`tìm đúng như vét cạn: ${name}`, () => {
  const b = build(), r = dice(9);
  for (const n of [1, 2, 3, 4, 5, 6, 13, 40, 300]) for (let turn = n < 5 ? 4 : 1; turn; turn--) {
    const i = Math.floor(r() * (b.n - n)), sample = cut(b, i, n).map(v => v + (r() - 0.5) * 40), starts = n === 13 ? b.n - 700 : b.n;
    const meta = METAS(sample, cut(b, Math.max(0, i - 14), Math.min(14, i)))[turn % 4];
    let q; try { q = prepare(sample, meta); } catch { continue; }
    const scores = allScores(sample, b, meta); // tính một lần, đối chiếu cả hai đường
    for (const [keep, floor] of [[40, 0], [3, 0.3], [40, -1]]) matches(name, q, b, scores, starts, keep, floor);
  }
});

both('đoạn giống hệt mẫu nằm ngay ngoài vùng quét thì không được lấy, nằm vừa trong thì có', put => {
  const b = walk(3000), i = 1501;
  for (const n of [1, 2, 3, 4, 5, 20, 300]) for (let off = 0; off < 5; off++) {
    const q = prepare(cut(b, i, n)), has = (starts, begin) => scan(q, put(b), starts, 5, 0.5, undefined, begin).some(h => h.i === i);
    assert.deepEqual([has(i - off, 0), has(i + 1 + off, 0), has(b.n, i + 1 + off), has(b.n, i - off)], [false, true, false, true], `${n} nến, cách ${off}`);
  }
});

both('dãy ngắn hơn, vừa bằng hoặc dài hơn mẫu một nến', put => {
  const b = walk(41), q = prepare(cut(b, 0, 40)), of = n => put({ n, px: b.px.subarray(0, 4 * n), idle: b.idle.subarray(0, n) });
  assert.deepEqual(scan(q, of(39), 39), []);
  assert.deepEqual(scan(q, of(40), 40).map(h => h.i), [0]);
  assert.deepEqual(scan(q, of(41), 41, 5, -1).map(h => h.i), [0]);
  assert.deepEqual(scan(q, put(b), 0), []);
  const one = prepare(cut(b, 7, 1), { amp: 0.01, rel: 1 });
  for (let n = 1; n < 20; n++) assert.deepEqual(scan(one, of(n), n, 40, -2).map(h => h.i).sort((x, y) => x - y), [...Array(n).keys()], `dãy ${n} nến, mẫu 1 nến`);
});

// Bài khác chạy cùng lúc thì đồng hồ treo tường cho cùng một mã ra 4 lần hay 8 lần đều được, nên đếm thời gian CPU. Trên máy ảo của GitHub thời gian CPU vẫn xê dịch, nên chưa đạt thì đo thêm: số nhỏ nhất chỉ lùi dần về giá thật, còn mã chậm
// thật thì đo bao nhiêu vòng cũng đỏ. Ngưỡng 0,4: trong một lượt tìm thật, 98% số khối từ khối thứ hai trở đi nhận ngưỡng cỡ đó trở lên. Quét từ ngưỡng 0 thì gần hai phần ba thời gian của nhân là tính điểm thật, việc hai đường làm y như nhau,
// nên nhân khoẻ cũng chỉ nhanh gấp 2,25, có hôm GitHub đo ra 1,85. Ở 0,4 thì cỡ nào cũng từ 3 trở lên, mà nhân sàng lỏng hay tính lại điểm cho mọi đoạn vẫn lộ ra ở mẫu 2.000 nến (0,3 và 1,1).
test('mẫu dài không được chậm hơn mẫu ngắn nhiều lần, và nhân WebAssembly phải nhanh hơn hẳn', () => {
  const b = walk(80000), held = wasm.hold(b);
  const all = [1, 5, 20, 300, 2000].map(n => ({ n, q: prepare(cut(b, 40000, n), contextMeta(cut(b, 40000, n), cut(b, 39986, 14), true)), slow: Infinity, fast: Infinity }));
  const fine = () => all[3].slow < 2 * all[2].slow && all.every(x => 2 * x.fast < x.slow);
  for (let round = -2; round < 7 || (round < 21 && !fine()); round++) for (const x of all) for (const [way, on] of [['slow', b], ['fast', held]]) { // hai vòng đầu chỉ để làm nóng
    const t = cpu(); scan(x.q, on, b.n, 40, 0.4); if (round >= 0) x[way] = Math.min(x[way], cpu() - t);
  }
  assert.ok(fine(), all.map(x => `${x.n} nến ${x.slow.toFixed(1)} ms, nhân ${x.fast.toFixed(1)} ms`).join('; '));
});

test('score() không truyền NaN khi dữ liệu lỗi và không bao giờ vượt 1 sát trần MOST', async () => {
  const { score } = await import('../web/js/core/score.js');
  const q = prepare([10, 12, 9, 11, 11, 14, 10, 13]);
  assert.equal(score(q, [10, Number.NaN, 9, 11, 11, 14, 10, 13], 0), -Infinity);
  const top = 2 ** 30 - 1;
  const near = [top - 100, top, top - 200, top - 50, top - 50, top - 10, top - 150, top - 20];
  const s = score(prepare(near), near, 0);
  assert.ok(Number.isFinite(s) && s <= 1 && s > 0.999999999, `điểm phải <= 1, thực tế ${s}`);
});

both('mẫu 1 nến phân biệt rõ tỷ lệ thân/râu, biên độ % thật và kích thước tương đối so với bối cảnh (không còn ép 99,9%)', put => {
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
  const scoreOf = (cand, atrRange) => scan(pq, put(makeBlock(cand, atrRange)), 15, 5, -2).find(h => h.i === 14)?.score ?? -Infinity;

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

test('mẫu ngắn 1–4 nến kèm siêu dữ liệu kích thước khớp tuyệt đối với lời giải vét cạn (mọi nhánh)', () => {
  const b = walk(2400, 73);
  for (const n of [1, 2, 3, 4]) {
    const idx = 800, sample = cut(b, idx, n).map((v, k) => v + (k % 3) * 19);
    const before = cut(b, idx - 14, 14);
    for (const meta of [contextMeta(sample, before, true), contextMeta(sample, before, false), { amp: 0.008, rel: 0 }]) matches('kích thước', prepare(sample, meta), b, allScores(sample, b, meta), b.n, 20, 0);
  }
});

test('bảo vệ biên đầu vào hỏng (null, NaN, phẳng) cho contextMeta/prepare và tham số begin của scan()', () => {
  assert.equal(contextMeta(null, null, true), null);
  assert.equal(contextMeta([], null, true), null);
  assert.equal(contextMeta([100, 100, 100, 100], null, true), null);
  assert.equal(contextMeta([100, Number.NaN, 90, 95], null, true), null);
  // Nến mẫu hợp lệ nhưng nến bối cảnh phẳng hoàn toàn: chỉ giữ amp, không sinh rel=Infinity/NaN.
  const mFlatCtx = contextMeta([100, 110, 90, 105], [100, 100, 100, 100, 100, 100, 100, 100], true);
  assert.ok(mFlatCtx && mFlatCtx.amp > 0 && mFlatCtx.rel === 0);
  assert.throws(() => prepare([100, Number.NaN, 90, 95]), /phẳng/);
  assert.throws(() => prepare([100, Infinity, 90, 100]), RangeError);
  assert.throws(() => prepare([100, 1e308, 90, 100]), RangeError);
  const sampleBlk = walk(10, 5);
  for (const badAhead of [0, -1, -5, 1.5, Number.NaN, Infinity]) {
    assert.deepEqual(rises(sampleBlk, sampleBlk.n, badAhead), [0, 0], `rises ahead=${String(badAhead)}`);
  }

  // Tham số begin trong scan() bỏ đúng tiền tố [0, begin) nhưng vẫn dùng nó làm bối cảnh ATR cho [begin, starts).
  for (const [n, begin] of [[1, 14], [1, 5], [3, 14], [5, 14], [40, 33], [600, 1]]) {
    const b = walk(n + 480, 19), i = 200, sample = cut(b, i, n), meta = contextMeta(sample, cut(b, i - 14, 14), true), scores = allScores(sample, b, meta).fill(-Infinity, 0, begin);
    matches(`bỏ ${begin} đoạn đầu`, prepare(sample, meta), b, scores, 400, 20, 0, begin);
  }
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
  for (const badKeep of [0, -1, -100, 0.5, Number.NaN, -Infinity, null]) {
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
  for (const badClose of [0, -0, -10, Number.NaN, Infinity, -Infinity, null, undefined, '10']) {
    assert.equal(outcome(badClose, valid), null, `close=${String(badClose)}`);
  }
  for (const badAfter of [null, undefined, [], [1, 2, 0.5], [10, Number.NaN, 9, 10], [10, 12, -Infinity, 10], [10, 12, 8, Number.NaN]]) {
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
  for (const bad of [-1, Number.NaN, Infinity, -Infinity, 2 ** 29 + 1]) {
    assert.throws(() => sizeFor(bad), RangeError, `sizeFor(${String(bad)})`);
  }
});

test('mẫu 1–4 nến kèm kích thước ở 14 nến đầu khối không bị nhân WebAssembly loại nhầm khi ngưỡng cao', () => {
  // Quét một khối biên độ khổng lồ trước để vùng đệm BAR của nhân giữ sẵn giá trị cũ ở 14 ô đầu.
  const giant = block(80, (k, r) => {
    const o = 5e7 + r() * 2e6, c = o + (r() - 0.5) * 4e6;
    return [o, Math.max(o, c) + 2e6, Math.min(o, c) - 2e6, c];
  }, 5);
  const b = walk(120, 42);
  b.idle[3] = 1; // kiểm luôn điều kiện nến không giao dịch trong 14 nến đầu
  const warm = prepare(cut(giant, 0, 1), { amp: 0.05, rel: 1 });
  for (const n of [1, 2, 3, 4]) {
    for (const i of [0, 1, 6, 13]) {
      const sample = cut(b, i, n), before = i ? cut(b, 0, i) : cut(b, 20, 14);
      for (const meta of [contextMeta(sample, before, true), contextMeta(sample, before, false)]) {
        const q = prepare(sample, meta), scores = allScores(sample, b, meta);
        scan(warm, wasm.hold(giant), giant.n, 5, 0);
        matches(`đầu khối i=${i}`, q, b, scores, b.n, 20, 0.9);
        scan(warm, wasm.hold(giant), giant.n, 5, 0);
        matches(`đầu khối ngưỡng rất cao i=${i}`, q, b, scores, b.n, 1, 0.99);
      }
    }
  }
  // Ranh giới begin/starts cắt ngang hoặc nằm gọn trong 14 nến đầu, kể cả khối chỉ dài 1..20 nến.
  const q1 = prepare(cut(b, 5, 2), contextMeta(cut(b, 5, 2), cut(b, 0, 5), true));
  for (const [len, begin, starts] of [[6, 0, 6], [14, 0, 14], [15, 0, 15], [20, 2, 18], [20, 13, 20], [20, 14, 20]]) {
    const sub = { n: len, px: b.px.subarray(0, 4 * len), idle: b.idle.subarray(0, len) };
    const scores = allScores(cut(b, 5, 2), sub, contextMeta(cut(b, 5, 2), cut(b, 0, 5), true)).fill(-Infinity, 0, begin);
    scan(warm, wasm.hold(giant), giant.n, 5, 0);
    matches(`khối ngắn ${len} từ ${begin}`, q1, sub, scores, starts, 10, 0.85, begin);
  }
});

test('chặn trên bối cảnh luôn >= điểm thật và giữ tốc độ quét mẫu dài có bối cảnh không phình gấp nhiều lần', async () => {
  const { place, read, LEAD } = await import('../web/js/core/context.js');
  const { share, score } = await import('../web/js/core/score.js');
  const b = walk(8000, 91), where = place({ tf: '1h', start: Date.UTC(2020, 0, 1), step: 36e5, first: 0 });
  const sample = cut(b, 5000, 600), facts = read(b.px, 5599, where), q = prepare(sample, null, facts);
  const bw = { ...b, where };
  // Bất biến chặn trên: với mọi vị trí, chặn trên của điểm hình nhân share() >= điểm thật.
  for (let i = LEAD; i <= b.n - q.n; i += 73) {
    const exact = score(q, b.px, i, -Infinity, where), raw = score(prepare(sample), b.px, i, -Infinity, null);
    const upper = (raw + 2e-6) * share(q, b.px, i, -Infinity, where, raw + 2e-6);
    assert.ok(upper >= exact - 1e-12, `i=${i}: chặn trên ${upper} < điểm thật ${exact}`);
  }
  // Kết quả scan() kèm bối cảnh khớp tuyệt đối với brute-force oracle và giữ tốc độ sát đường không bối cảnh.
  const tPlain = cpu(), plain = scan(prepare(sample), b, b.n, 20, 0, [], 0, 0), msPlain = cpu() - tPlain;
  const tCtx = cpu(), got = scan(q, bw, b.n, 20, 0, [], 0, 0), msCtx = cpu() - tCtx;
  assert.ok(plain.length > 0 && got.length > 0);
  const truth = best(Array.from({ length: b.n - q.n + 1 }, (_, i) => score(q, b.px, i, -Infinity, where)), q.n, 20, 0);
  assert.deepEqual(got.map(h => [h.i, h.score.toFixed(9)]), truth.map(h => [h.i, h.score.toFixed(9)]));
  assert.ok(msCtx < Math.max(400, 5 * msPlain), `có bối cảnh mất ${msCtx.toFixed(1)} ms so với không bối cảnh ${msPlain.toFixed(1)} ms`);
});

test('scan() đa khối giữ đủ ứng viên hoà điểm ở mép khối để khớp tuyệt đối với oracle.js', () => {
  // Tạo dãy 120 nến có mẫu 3 nến khớp điểm tuyệt đối 1.0 tại i=18, 19, 20 và 80; chia 2 khối ngay ranh giới 19.
  const full = { n: 120, px: new Int32Array(120 * 4), idle: new Uint8Array(120) };
  for (let i = 0; i < 120; i++) {
    const base = 100_000 - i * 100;
    full.px.set([base, base + 50, base - 150, base - 100], 4 * i);
  }
  const linear = [
    [1000, 1300, 900, 1200],
    [1200, 1500, 1100, 1400],
    [1400, 1700, 1300, 1600],
    [1600, 1900, 1500, 1800],
    [1800, 2100, 1700, 2000],
  ];
  for (let k = 0; k < linear.length; k++) full.px.set(linear[k], 4 * (18 + k));
  for (let k = 0; k < 3; k++) full.px.set(linear[k], 4 * (80 + k));

  const sample = cut(full, 18, 3), q = prepare(sample), keep = 2;
  const truth = best(allScores(sample, full), 3, keep, 0);
  assert.deepEqual(truth.map(h => h.i), [18, 20]);

  const split = 19, overlap = 2;
  const b0 = { n: split + overlap, px: full.px.slice(0, 4 * (split + overlap)), idle: full.idle.slice(0, split + overlap) };
  const b1 = { n: full.n - split, px: full.px.slice(4 * split), idle: full.idle.slice(split) };

  for (const [label, prepareBlock] of [
    ['JS', b => b],
    ['WASM', b => wasm.hold(b)],
  ]) {
    const e0 = [], e1 = [];
    const h0 = scan(q, prepareBlock(b0), split, keep, 0, e0, 0, 2).map(h => ({ store: 'BTC', tf: '1m', ...h }));
    const h1 = scan(q, prepareBlock(b1), b1.n, keep, 0, e1, 0, 1).map(h => ({ store: 'BTC', tf: '1m', i: split + h.i, score: h.score }));
    const all = [
      ...h0, ...e0.map(h => ({ store: 'BTC', tf: '1m', ...h })),
      ...h1, ...e1.map(h => ({ store: 'BTC', tf: '1m', i: split + h.i, score: h.score })),
    ];
    const got = merge(all, 3, keep);
    assert.deepEqual(
      got.map(h => [h.i, h.score.toFixed(9)]),
      truth.map(h => [h.i, h.score.toFixed(9)]),
      `${label}: ghép đa khối phải giữ ứng viên hoà điểm mép khối i=20 khớp oracle.js`,
    );
  }
});


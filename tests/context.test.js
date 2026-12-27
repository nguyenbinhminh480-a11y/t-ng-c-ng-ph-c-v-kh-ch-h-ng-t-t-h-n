// Tín hiệu bối cảnh (web/js/core/context.js): đọc đúng như định nghĩa, không nhìn nến đứng sau, và khi so thì vẫn ra đúng 20 đoạn như vét cạn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LEAD, NAMES, UPPER, differ, nearby, place, read } from '../web/js/core/context.js';
import { make } from '../web/js/core/kernel.js';
import { scan } from '../web/js/core/match.js';
import { contextMeta, prepare } from '../web/js/core/score.js';
import { slot, timeOf } from '../web/js/core/frame.js';
import { allScores, best, signals, unlike } from './oracle.js';

const H = 36e5, DAY = 24 * H, STEP = { '1m': 6e4, '3m': 18e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '1h': H, '2h': 2 * H, '4h': 4 * H, '6h': 6 * H, '8h': 8 * H, '12h': 12 * H, '1d': DAY, '3d': 3 * DAY, '1w': 7 * DAY, '1M': 0 };
// Lưới giờ của từng khung như trong kho: tuần mở thứ Hai, tháng mở mùng một.
const GRID = tf => ({ step: STEP[tf], start: tf === '1M' ? Date.UTC(2018, 0, 1) : tf === '1w' ? Date.UTC(2018, 0, 1) : Date.UTC(2018, 0, 2) });
const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// Giá đi ngẫu nhiên, lúc lặng lúc dữ, thỉnh thoảng có nến phẳng; bước giá thô để hay gặp các trường hợp bằng nhau.
function walk(n, seed = 5, unit = 1) {
  const r = dice(seed), px = new Int32Array(4 * n), idle = new Uint8Array(n);
  let p = 60000, wild = 60;
  for (let i = 0; i < n; i++) {
    if (r() < 0.02) wild = 10 + 200 * r();
    const o = p, c = Math.max(9000, Math.round(o + (r() - 0.5) * wild)), quiet = r() < 0.03;
    px.set(quiet ? [o, o, o, o] : [o, Math.max(o, c) + Math.round(r() * wild / 3), Math.min(o, c) - Math.round(r() * wild / 3), c].map(v => v), 4 * i);
    idle[i] = quiet ? 1 : 0; p = quiet ? o : c;
  }
  return { n, px: px.map(v => v * unit), idle };
}
// Dãy nến khung tf bắt đầu ở nến thứ first của lưới, kèm các phiên 8 giờ quanh nó (giá riêng, không cần khớp với nến).
function world(tf, n, { first = 700, seed = 5, unit = 1 } = {}) {
  const grid = GRID(tf), series = walk(n, seed, unit), time = i => timeOf(grid, first + i), from = Math.floor(time(0) / (8 * H)) - 4, count = Math.max(0, Math.min(4000, Math.ceil(time(n) / (8 * H)) - from)), eight = walk(count, seed + 1, unit);
  const where = place({ tf, ...grid, first, eight: { start: from * 8 * H, px: eight.px } });
  const sessions = Array.from({ length: count }, (_, k) => ({ t: (from + k) * 8 * H, h: eight.px[4 * k + 1], l: eight.px[4 * k + 2] }));
  return { series, where, around: { tf, time, sessions } };
}
// Cách trang ghi một tín hiệu, đổi sang cách của trọng tài.
const SIDE = ['trong', 'quét đỉnh', 'quét đáy', 'đóng trên', 'đóng dưới'], GAP = ['giảm', 'không', 'tăng'], ROUND = ['xa', 'chạm, đóng trên', 'chạm, đóng dưới', 'sát, đứng trên', 'sát, đứng dưới'];
const spoken = f => ({ ...f, up1: f.up1 && { part: [f.up1.k, f.up1.m], way: f.up1.dir, at: f.up1.at }, up2: f.up2 && { part: [f.up2.k, f.up2.m], way: f.up2.dir, at: f.up2.at }, sweep: f.sweep && { at: f.sweep.at, side: SIDE[f.sweep.side] },
  fvg: f.fvg === null ? null : GAP[f.fvg + 1], ibs: [f.ibs.at, f.ibs.up, f.ibs.low], day: f.day === null ? null : SIDE[f.day], session: f.session === null ? null : SIDE[f.session], round: f.round === null ? null : ROUND[f.round] });

test('mỗi tín hiệu đọc đúng như định nghĩa viết lại, ở mọi khung và cả chỗ đầu dãy', () => {
  const met = new Map();
  for (const tf of Object.keys(STEP)) {
    const { series, where, around } = world(tf, 900, { seed: tf.length + STEP[tf] % 97 });
    for (let e = 0; e < series.n; e += e < 130 ? 1 : 3) {
      const got = read(series.px, e, where), want = signals(series, e, around);
      assert.deepEqual(Object.keys(got), NAMES);
      assert.deepEqual(spoken(got), want, `khung ${tf}, nến ${e}`);
      for (const k of ['sweep', 'fvg', 'day', 'session', 'round']) met.set(`${k} ${want[k]?.side ?? want[k]}`, (met.get(`${k} ${want[k]?.side ?? want[k]}`) ?? 0) + 1);
    }
  }
  for (const [k, all] of Object.entries({ sweep: SIDE, day: SIDE, session: SIDE, fvg: GAP, round: ROUND })) for (const v of all) assert.ok(met.get(`${k} ${v}`) > 20, `bài kiểm chưa gặp đủ ${k} ${v}: ${met.get(`${k} ${v}`)}`);
});

test('khung nào không có tín hiệu nào thì ghi là không có, chứ không đoán', () => {
  const none = tf => { const { series, where } = world(tf, 400); return NAMES.filter(k => read(series.px, 399, where)[k] === null).sort(); };
  assert.deepEqual(none('5m'), []); assert.deepEqual(none('4h'), []);
  assert.deepEqual(none('8h'), ['hour', 'session']); assert.deepEqual(none('1d'), ['day', 'hour', 'session']); assert.deepEqual(none('1w'), ['day', 'hour', 'session', 'up1', 'up2']);
  // Chưa lấy được các phiên 8 giờ, hay chỉ có tới tuần trước: chỉ hai tín hiệu đó bỏ trống.
  const { series, where, around } = world('5m', 400), at = where.time(399);
  for (const eight of [null, { start: 0, px: [] }, { start: Math.floor(at / (8 * H)) * 8 * H - 21 * 8 * H, px: walk(14).px }]) {
    const facts = read(series.px, 399, place({ tf: '5m', ...GRID('5m'), first: 700, eight }));
    assert.deepEqual(NAMES.filter(k => facts[k] === null).sort(), ['day', 'session']);
  }
  assert.ok(around.sessions.length > 0);
});

test('giờ mở nến của các khung lớn trong kho đúng như cách tính ở đây: tuần mở thứ Hai, tháng mở mùng một, còn lại đếm từ 0 giờ UTC', async () => {
  const { assets } = JSON.parse(await readFile(new URL('../web/data/manifest.json', import.meta.url)));
  for (const [asset, { tf: all }] of Object.entries(assets)) for (const tf of Object.keys(UPPER)) for (const up of UPPER[tf]) {
    const own = all[tf], at = i => timeOf(own, i), open = Array.from({ length: 1000 }, (_, i) => i).find(i => read(new Int32Array(4 * 1000), i, place({ tf, start: own.start, step: own.step }))[UPPER[tf].indexOf(up) ? 'up2' : 'up1']?.k === 1);
    assert.equal(timeOf(all[up], slot(all[up], at(open))), at(open), `${asset}: nến ${tf} thứ ${open} phải mở đầu một nến ${up}`);
  }
});

test('không bao giờ nhìn nến đứng sau, và chỉ cần tới LEAD nến đứng trước', () => {
  for (const tf of ['1m', '5m', '15m', '1h', '4h', '1d']) {
    const { series, where } = world(tf, 700), r = dice(3);
    for (let round = 0; round < 60; round++) {
      const e = LEAD + Math.floor(r() * (series.n - LEAD - 1)), facts = read(series.px, e, where), px = series.px.slice();
      px.fill(7, 4 * (e + 1)); px.fill(3e6, 0, 4 * (e - LEAD));
      assert.deepEqual(read(px, e, where), facts, `${tf}, nến ${e}`);
    }
  }
});

test('mỗi khối chỉ mang theo những phiên 8 giờ nó cần, mà nến nào trong khối cũng đọc ra y như có đủ mọi phiên', () => {
  for (const tf of ['1m', '5m', '1h', '4h', '12h']) {
    const { series, where } = world(tf, 1200), grid = { tf, ...GRID(tf) };
    for (const [a, n] of [[0, 300], [137, 500], [600, 600], [701, 40]]) {
      const px = series.px.slice(4 * a, 4 * (a + n)), eight = nearby(where.eight, where.time(a), where.time(a + n)), part = place({ ...grid, first: 700 + a, eight }), whole = place({ ...grid, first: 700 + a, eight: where.eight });
      for (let e = 0; e < n; e++) assert.deepEqual(read(px, e, part), read(px, e, whole), `${tf}, khối từ nến ${a}, nến ${e}`);
      assert.ok(eight.px.length / 4 <= (where.time(a + n) - where.time(a)) / (8 * H) + 7, 'không mang theo phiên thừa');
    }
  }
  // Khoảng nằm hoàn toàn trước phiên 8 giờ đầu tiên (to <= start - 8h) hay rỗng: trả về rỗng, không được cắt ngược từ cuối mảng bằng chỉ số âm.
  const { where } = world('1h', 600), s0 = where.eight.start;
  assert.equal(nearby(where.eight, s0 - 48 * H, s0 - 8 * H).px.length, 0, 'to < start phải trả về rỗng thay vì gần hết mảng phiên 8 giờ');
  assert.equal(nearby(where.eight, s0 - 24 * H, s0).px.length, 0, 'to === start phải trả về rỗng');
  assert.equal(nearby(where.eight, s0 + 200 * H, s0 + 100 * H).px.length, 0, 'khoảng rỗng (to < from) phải trả về rỗng');
});

test('đổi giá sang đơn vị nhỏ hơn mười lần thì tín hiệu không đổi', () => {
  const a = world('15m', 500), b = world('15m', 500, { unit: 10 });
  for (let e = LEAD; e < 500; e++) assert.deepEqual(read(b.series.px, e, b.where), read(a.series.px, e, a.where), `nến ${e}`);
});

test('ví dụ vẽ tay: từng tín hiệu nói đúng điều mắt người thấy trên hình', () => {
  const flat = Array.from({ length: 120 }, (_, k) => k % 2 ? [1000, 1010, 990, 1004] : [1004, 1010, 990, 1000]), at = (...last) => { const rows = [...flat, ...last]; return read(Int32Array.from(rows.flat()), rows.length - 1, place({ tf: '5m', ...GRID('5m') })); };
  assert.equal(SIDE[at([1000, 1025, 996, 1003]).sweep.side], 'quét đỉnh', 'râu vượt đỉnh 14 nến rồi đóng trở vào');
  assert.equal(SIDE[at([1000, 1006, 975, 1002]).sweep.side], 'quét đáy');
  assert.equal(SIDE[at([1000, 1025, 996, 1020]).sweep.side], 'đóng trên');
  assert.equal(at([1000, 1030, 1000, 1030], [1031, 1060, 1031, 1055]).fvg, 1, 'thấp của nến này cao hơn cao của nến cách nó một cây');
  assert.equal(at([1000, 1030, 1000, 1030], [1025, 1060, 1010, 1055]).fvg, 0, 'hai râu chạm nhau thì không còn khoảng trống');
  const fall = [[1000, 1003, 990, 991], [991, 992, 980, 981], [981, 982, 970, 971], [971, 972, 960, 961], [961, 962, 950, 951]];
  assert.equal(at(...fall.slice(0, 3)).streak, -3, 'ba nến giảm sau một nến tăng'); assert.equal(at(...fall).streak, -4, 'từ bốn cây trở lên coi như nhau'); assert.equal(at([1000, 1003, 990, 1000]).streak, 0, 'nến không có thân thì không thuộc chuỗi nào');
  const pin = at([1000, 1004, 960, 1003]); assert.ok(pin.ibs.at > 0.95 && pin.ibs.low > 0.85 && pin.ibs.up < 0.05); assert.equal(pin.atr, 44 * 14 / 280);
  const rows = Array.from({ length: 15 }, (_, k) => [1000 + 10 * k, 1012 + 10 * k, 998 + 10 * k, 1010 + 10 * k]); assert.equal(at(...rows).er, 1, 'nến nào cũng đóng cao hơn nến trước thì đi thẳng'); assert.equal(at(...rows.map(r => [2000 - r[0], 2000 - r[2], 2000 - r[1], 2000 - r[3]])).er, -1);
  assert.equal(ROUND[at([1001, 1009, 999, 1006]).round], 'chạm, đóng trên', 'mốc 1000: nến thò xuống dưới rồi đóng lên trên'); assert.equal(ROUND[at([1006, 1020, 1004, 1012]).round], 'sát, đứng trên');
  const { up1, up2, hour } = at(); assert.deepEqual([up1.k, up1.m, up2.k, up2.m, hour], [3, 3, 12, 12, 600], 'nến 5 phút thứ 120 trong ngày đóng lúc 10 giờ, đúng lúc nến 15 phút và nến 1 giờ cùng đóng');
});

test('khớp hay lệch: hai chiều như nhau, chính nó thì khớp hết, và đúng như trọng tài', () => {
  const r = dice(11), pool = ['5m', '15m', '1h', '4h', '1d'].flatMap((tf, s) => { const { series, where, around } = world(tf, 500, { seed: 40 + s }); return Array.from({ length: 25 }, () => { const e = Math.floor(r() * series.n); return { facts: read(series.px, e, where), said: signals(series, e, around), miss: q => differ(prepare([1, 3, 1, 2], null, q).aim, series.px, e, where) }; }); });
  const seen = new Map(NAMES.map(k => [k, [0, 0]]));
  for (const a of pool) {
    assert.deepEqual(a.miss(a.facts), []);
    for (const b of pool) {
      const miss = b.miss(a.facts); assert.deepEqual([...miss].sort(), unlike(a.said, b.said).sort());
      for (const k of NAMES) if (a.facts[k] !== null) { seen.get(k)[+miss.includes(k)]++; if (b.facts[k] !== null) assert.equal(miss.includes(k), a.miss(b.facts).includes(k), k); }
    }
  }
  for (const [k, [ok, no]] of seen) assert.ok(ok > 300 && no > 300, `${k}: ${ok} khớp, ${no} lệch`);
});

/* ---------- so với lời giải vét cạn ---------- */
const LANDS = Object.fromEntries(['5m', '1h', '1d'].map((tf, k) => [tf, world(tf, 1500, { seed: 60 + k })]));
const wasm = await make(), WAYS = { JavaScript: b => b, WebAssembly: b => wasm.hold(b) };
test('có tín hiệu bối cảnh thì vẫn tìm đúng như vét cạn, cả JavaScript lẫn WebAssembly', () => {
  const r = dice(77), pairs = [['5m', '5m'], ['1h', '5m'], ['1d', '4h'], ['5m', '1w']]; let lost = 0;
  for (const [k, n] of [1, 1, 2, 2, 3, 4, 5, 5, 12, 40, 101, 300].entries()) for (const [tf, from] of [pairs[k % 4], pairs[(k + 1) % 4]]) {
    const { series, where, around } = LANDS[tf], home = world(from, 900, { seed: 90 + k }), i = LEAD + Math.floor(r() * (home.series.n - n - LEAD)), cut = (a, b) => [...home.series.px.subarray(4 * a, 4 * b)];
    const sample = cut(i, i + n), meta = n < 5 ? contextMeta(sample, cut(i - 14, i), true) : null, facts = read(home.series.px, i + n - 1, home.where), want = signals(home.series, i + n - 1, home.around);
    let q; try { q = prepare(sample, meta, facts); } catch { lost++; continue; } // mẫu phẳng
    const scores = allScores(sample, series, meta, { want, world: around });
    for (const [keep, floor, begin, starts] of [[20, 0, 0, series.n], [5, 0.2, 60, 1100], [40, -1, 0, series.n]]) {
      const list = best(scores.map((s, k) => k < begin || k >= starts ? -Infinity : s), n, keep, floor);
      for (const way of Object.keys(WAYS)) {
        const got = scan(q, { ...WAYS[way](series), where }, starts, keep, floor, undefined, begin), same = (h, k) => Math.abs(scores[h.i] - list[k]?.score) < 1e-9 ? list[k].i : h.i, what = `${way}: ${n} nến ${from} tìm trong ${tf}, giữ ${keep}, ngưỡng ${floor}`;
        assert.deepEqual(got.map(same), list.map(h => h.i), what);
        got.forEach((h, k) => assert.ok(Math.abs(h.score - list[k].score) < 1e-9, `${what}, hạng ${k}: ${h.score} thay vì ${list[k].score}`));
      }
    }
  }
  assert.ok(lost < 4, `${lost} mẫu phẳng, bài kiểm không thử được gì`);
});

test('mẫu dài có tín hiệu bối cảnh: xét tín hiệu trước, chỉ tính lại điểm hình cho vài đoạn còn có thể thắng', () => {
  const n = 600, { series, where } = LANDS['5m'], sample = [...series.px.subarray(4 * 500, 4 * (500 + n))], q = prepare(sample, null, read(series.px, 500 + n - 1, where)), { path } = q;
  for (const way of Object.keys(WAYS)) {
    let times = 0; const counted = Object.defineProperty({ ...q }, 'path', { get() { times++; return path; } }), hits = scan(counted, { ...WAYS[way](series), where }, series.n); // mỗi lần tính điểm hình là một lần đọc đường giá của mẫu
    assert.equal(hits[0].i, 500); assert.ok(times < 60, `${way}: ${times} lần tính trên ${series.n - n + 1} đoạn`);
  }
});

test('mẫu 1 nến ở máy không có WebAssembly: so hình trước, chỉ xét tín hiệu cho những nến có hình còn thắng được', () => {
  const { series, where } = world('1h', 20000), at = 9000, sample = [...series.px.subarray(4 * at, 4 * at + 4)], q = prepare(sample, contextMeta(sample, [...series.px.subarray(4 * (at - 14), 4 * at)], true), read(series.px, at, where));
  let asked = 0; const heard = { ...where, time: i => { asked++; return where.time(i); } };
  assert.deepEqual(scan(q, { ...series, where: heard }, series.n, 20), scan(q, { ...wasm.hold(series), where }, series.n, 20));
  assert.ok(asked < series.n / 4, `đã xét tín hiệu ${asked} lần cho ${series.n} nến`);
});

test('worker nhớ mẫu vừa chuẩn bị, nhưng chỉ cần khác một giá, khác kích thước hay khác một tín hiệu thì phải chuẩn bị lại', async () => {
  const { run } = await import('../web/js/service/jobs.js'), { series, where } = world('1h', 3000), n = 3, at = 1500, sample = [...series.px.subarray(4 * at, 4 * (at + n))], stand = { tf: '1h', ...GRID('1h'), first: 700, eight: where.eight };
  const facts = read(series.px, at + n - 1, where), meta = contextMeta(sample, [...series.px.subarray(4 * (at - 14), 4 * at)], true), other = [...sample]; other[1] += 40;
  const asks = [[sample, null, null], [sample, meta, null], [sample, meta, facts], [sample, meta, { ...facts, streak: -facts.streak || 1 }], [sample, meta, { ...facts, hour: null }], [other, meta, facts], [sample, meta, facts], [sample.concat(sample), null, null], [sample, null, null]];
  const seen = [];
  for (const [px, m, f] of asks) {
    const { hits } = await run({ op: 'scan', args: [{ raw: { ...series }, sample: px, meta: m, facts: f, stand, keep: 20, floor: 0, aheads: [] }] }), want = scan(prepare(px, m, f), { ...series, where }, series.n, 20);
    assert.deepEqual(hits.slice(0, want.length).map(h => [h.i, h.score]), want.map(h => [h.i, h.score]));
    seen.push(String(want.map(h => `${h.i} ${h.score}`)));
  }
  assert.equal(new Set(seen).size, asks.length - 2, 'mỗi cách hỏi phải ra một danh sách riêng, không thì bài này không canh được gì');
});

test('không có tín hiệu nào thì chấm y như chỉ so hình', () => {
  const { series, where } = world('5m', 1200), sample = [...series.px.subarray(4 * 500, 4 * 520)], none = Object.fromEntries(NAMES.map(k => [k, null]));
  const plain = scan(prepare(sample), series, series.n); assert.equal(plain[0].i, 500);
  for (const facts of [null, undefined, none]) assert.deepEqual(scan(prepare(sample, null, facts), { ...series, where }, series.n), plain);
});

test('eight.start lệch lưới 8 giờ thì session và day trả về null, không sinh tín hiệu giả', () => {
  const px = Int32Array.of(100, 110, 95, 105, 105, 115, 100, 110, 110, 120, 105, 115);
  const eight = { start: 3600000, px: Int32Array.of(90, 120, 80, 100, 100, 130, 90, 110, 110, 140, 100, 120, 120, 150, 110, 130) };
  const got = read(px, 2, { step: 300000, eight, ups: [], time: i => 86400000 + i * 300000 });
  assert.equal(got.session, null);
  assert.equal(got.day, null);
});

test('hour() chuẩn hóa mốc giờ âm trước 1970 về [0, 1440) và trả null khi time không hữu hạn', () => {
  const px = Int32Array.of(100, 110, 95, 105);
  assert.equal(read(px, 0, { step: H, eight: null, ups: [], time: () => -5 * H }).hour, 1200);
  assert.equal(read(px, 0, { step: H, eight: null, ups: [], time: () => Number.NaN }).hour, null);
  assert.equal(read(px, 0, { step: H, eight: null, ups: [], time: () => Infinity }).hour, null);
});

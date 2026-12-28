// Khung lớn gộp từ khung nhỏ phải y hệt khung lớn có sẵn, và đã có khung nhỏ thì không tải khung lớn nữa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shelf } from './fake-browser.js';
import { FakeBinance } from './fake-binance.js';
import { candles, coarser, edition, halt, DAY, START, HOUR } from './fake-store.js';

let menu, files, sea = null, asked = [];
globalThis.fetch = async u => {
  u = new URL(u);
  if (u.hostname === 'data-api.binance.vision') { if (!sea) throw new TypeError('offline'); const { status, body } = sea.reply(u); return Response.json(body, { status }); }
  if (u.pathname.endsWith('manifest.json')) return new Response(JSON.stringify(menu));
  const name = u.pathname.replace('/data/', ''); asked.push(name);
  return files[name] ? new Response(files[name]) : new Response('', { status: 404 });
};
const { nests, fold, weave, timeOf, slot } = await import('../web/js/core/frame.js');
const { Store } = await import('../web/js/service/store.js');
const { Pool } = await import('../web/js/service/pool.js');
const { search } = await import('../web/js/service/search.js');
const { merge } = await import('../web/js/core/match.js');
const { run } = await import('../web/js/service/jobs.js');
const page = { run: async (op, args) => run({ op, args: args() }), stop() {} };

let name = 0;
async function visit(e) { menu = e.manifest; files = e.files; shelf.clear(); asked = []; sea = null; return (await Store.open(new URL(`http://khung${name++}.test/data/`))).BTC; }
const flat = rows => rows.flatMap(r => r.slice(0, 4)), view = rows => ({ px: Int32Array.from(flat(rows)), idle: Uint8Array.from(rows, r => r[4] ?? 0) });
const same = (got, rows, why) => { const want = view(rows); assert.equal(got.n, rows.length, why); assert.deepEqual([...got.px], [...want.px], why); assert.deepEqual([...got.idle], [...want.idle], why); };

test('gộp nến đúng như định nghĩa, dù cắt khối ở đâu, gộp thẳng hay gộp nhiều bậc', () => {
  for (const [k, start] of [START, START + 5 * HOUR, Date.UTC(2024, 0, 31, 23), Date.UTC(2023, 11, 14, 7)].entries()) {
    const n = 24 * 95 + 13 * k, rows = halt(candles(n, 6e6, k + 5), [30, 31], [47, 75], [700, 900], [n - 40, n - 30]), big = coarser(rows, start), all = view(rows), fine = { start, step: HOUR, end: start + n * HOUR };
    for (const size of [n, 700, 97, 24, 5]) {
      const parts = Array.from({ length: Math.ceil(n / size) }, (_, b) => ({ first: b * size, px: all.px.subarray(4 * b * size, 4 * (b + 1) * size), idle: all.idle.subarray(b * size, (b + 1) * size) }));
      for (const tf of Object.keys(big)) {
        const c = big[tf]; assert.ok(nests(fine, c), tf);
        same(weave(parts.map(p => fold(p, fine, c)), 0, c.rows.length), c.rows, `${tf}, khối ${size}`);
        if (tf === '1d' || tf === '1M') same(weave(parts.map(p => fold(fold(p, fine, big['4h']), big['4h'], c)), 0, c.rows.length), c.rows, `${tf} qua 4h, khối ${size}`);
        const a = Math.floor(c.rows.length / 3), b = Math.ceil(2 * c.rows.length / 3); // chỉ lấy một đoạn ở giữa
        same(weave(parts.map(p => fold(p, fine, c)), a, b - a), c.rows.slice(a, b), `${tf} từ ${a} đến ${b}`);
      }
    }
  }
});

test('thiếu một phần thì báo lỗi, không bao giờ ra nến giá 0', () => {
  const rows = candles(96, 6e6), fine = { start: START, step: HOUR }, day = { start: START, step: DAY }, p = (a, b) => fold({ first: a, ...view(rows.slice(a, b)) }, fine, day);
  assert.equal(weave([p(0, 40), p(40, 96)], 0, 4).n, 4);
  for (const parts of [[], [p(0, 40)], [p(48, 96)], [p(0, 24), p(48, 96)]]) assert.throws(() => weave(parts, 0, 4), /thiếu nến/i);
});

test('weave() giữ nguyên phạm vi đã phủ khi gặp đoạn chồng nằm lọt bên trong và vẫn ghi đè nến nghỉ ở ranh giới', () => {
  const full = { first: 0, px: new Float64Array(40).fill(10), idle: new Uint8Array(10) };
  const inner = { first: 2, px: new Float64Array(12).fill(10), idle: new Uint8Array(3) };
  const one = { first: 2, px: new Float64Array(4).fill(10), idle: new Uint8Array(1) };
  assert.equal(weave([full, inner], 0, 10).n, 10);
  assert.equal(weave([full, one], 0, 10).n, 10);
  const idleTail = { first: 0, px: new Float64Array([10, 10, 10, 10, 10, 10, 10, 10]), idle: new Uint8Array([0, 1]) };
  const activeHead = { first: 1, px: new Float64Array([10, 14, 9, 12, 12, 15, 11, 13]), idle: new Uint8Array([0, 0]) };
  const merged = weave([idleTail, activeHead], 0, 3);
  assert.equal(merged.idle[1], 0);
  assert.deepEqual([...merged.px.subarray(4, 8)], [10, 14, 9, 12]);
  // Đoạn sau bắt đầu giữa chừng trước biên cuối: không được ghi đè nến hoạt động đã trọn vẹn (giá đóng 18), chỉ gộp ở nến biên cuối.
  const p0 = { first: 0, px: Int32Array.of(10, 15, 8, 12, 12, 20, 10, 18, 18, 22, 15, 19), idle: Uint8Array.of(0, 0, 0) };
  const p1 = { first: 1, px: Int32Array.of(12, 16, 11, 14, 18, 23, 15, 20, 20, 25, 18, 24), idle: Uint8Array.of(0, 0, 0) };
  const multi = weave([p0, p1], 0, 4);
  assert.deepEqual([...multi.px.subarray(4, 8)], [12, 20, 10, 18]);
  assert.deepEqual([...multi.px.subarray(8, 12)], [18, 23, 15, 20]);
  // Nếu nến trước biên cuối đang idle thì đoạn sau có giao dịch vẫn phải nâng cấp thành idle=0 và lan truyền giá đóng mới qua các nến idle liền sau.
  const q0 = { first: 0, px: Int32Array.of(10, 15, 8, 12, 12, 12, 12, 12, 12, 12, 12, 12), idle: Uint8Array.of(0, 1, 1) };
  const q1 = { first: 1, px: Int32Array.of(12, 18, 11, 16, 16, 17, 15, 16, 16, 20, 14, 19), idle: Uint8Array.of(0, 0, 0) };
  const upgraded = weave([q0, q1], 0, 4);
  assert.equal(upgraded.idle[1], 0);
  assert.deepEqual([...upgraded.px.subarray(4, 8)], [12, 18, 11, 16]);
  // Trường hợp lát 0 có [idle(100), idle(100), active(100,110,90,105)] và lát 1 nâng bar 0 lên close=115, bar 1 vẫn idle:
  const r0 = { first: 0, px: Int32Array.of(100, 100, 100, 100, 100, 100, 100, 100, 100, 110, 90, 105), idle: Uint8Array.of(1, 1, 0) };
  const r1 = { first: 0, px: Int32Array.of(100, 120, 80, 115, 115, 115, 115, 115), idle: Uint8Array.of(0, 1) };
  const prop = weave([r0, r1], 0, 3);
  assert.deepEqual([...prop.idle], [0, 1, 0]);
  assert.deepEqual([...prop.px.subarray(0, 4)], [100, 120, 80, 115]);
  assert.deepEqual([...prop.px.subarray(4, 8)], [115, 115, 115, 115]);
  // Lát 1 chỉ phủ bar 0 (ngắn hơn chuỗi idle liền sau): vẫn phải lan truyền giá đóng 115 sang bar 1 idle.
  const propShort = weave([r0, { first: 0, px: Int32Array.of(100, 120, 80, 115), idle: Uint8Array.of(0) }], 0, 3);
  assert.deepEqual([...propShort.idle], [0, 1, 0]);
  assert.deepEqual([...propShort.px.subarray(4, 8)], [115, 115, 115, 115]);
});

test('chỉ gộp khi lưới khớp nhau và khung nhỏ phủ hết khung lớn', () => {
  const f = { start: START + 5 * HOUR, step: HOUR, end: START + 1000 * HOUR }, c = (start, step, end) => ({ start, step, end });
  assert.ok(nests(f, c(START, DAY, START + 960 * HOUR)));
  assert.ok(!nests(f, c(START, DAY, START + 1008 * HOUR)), 'khung nhỏ dừng sớm hơn');
  assert.ok(!nests(f, c(START - DAY, DAY, START + 960 * HOUR)), 'khung nhỏ bắt đầu muộn hơn cả một nến');
  assert.ok(!nests(f, c(START, HOUR, START + 960 * HOUR)), 'cùng một khung');
  assert.ok(!nests({ ...f, step: 3 * HOUR }, c(START, 5 * HOUR, START + 960 * HOUR))); // như 3 phút và 5 phút
  assert.ok(!nests({ start: START + HOUR, step: 2 * HOUR, end: f.end }, c(START, 4 * HOUR, START + 960 * HOUR)), 'lệch pha');
  assert.ok(!nests(c(Date.UTC(2024, 0, 1), 7 * DAY, Infinity), c(Date.UTC(2024, 0, 1), 0, START)), 'tuần không nằm gọn trong tháng');
  assert.ok(!nests(c(START, 0, Infinity), c(START, DAY, START)));
});

const wave = (n, seed) => { // giá đi thành sóng mượt nên các đoạn kề nhau gần bằng điểm: dễ lộ lỗi ở ranh giới khối
  let p = 0, v = 0; const r = () => (seed = seed * 16807 % 2147483647) / 2147483647, at = () => Math.round(5e6 + p * 4e4);
  return Array.from({ length: n }, () => { v = v * 0.93 + (r() - 0.5); const o = at(); p = p * 0.995 + v; const c = at(); return [o, Math.max(o, c) + Math.round(9000 * r()), Math.min(o, c) - Math.round(9000 * r()), c]; });
};
const brief = hits => hits.map(h => `${h.tf} ${h.i} ${h.score}`), TFS = ['1h', '2h', '4h', '6h', '12h', '1d', '3d', '1w', '1M'];

test('tìm nhiều khung một lúc: chỉ tải khung nhỏ nhất mà ra đúng như khi tải từng khung', async () => {
  const rows = halt(wave(6000, 7919), [400, 420], [2500, 2560]), big = { '1h': { rows }, ...coarser(rows) }, e = edition(rows, { block: 100, overlap: 60, more: coarser(rows) }), s = await visit(e), seen = [];
  for (const [n, from, own] of [[20, 1234, '1h'], [45, 3071, '1h'], [8, 700, '6h'], [12, 100, '1d'], [10, 30, '3d'], [9, 11, '1w']]) { // mẫu lấy từ khung own
    const sample = flat(big[own].rows.slice(from, from + n)), apart = [];
    for (const tf of TFS) apart.push(await search([{ store: s, tf }], page, sample, () => {}, undefined, { aheads: [n, 5] })); // một khung thì đọc từ tệp của nó
    shelf.clear(); asked = []; let last = null;
    const all = await search(TFS.map(tf => ({ store: s, tf })), page, sample, (done, total) => { assert.ok(done <= total); last = [done, total]; }, undefined, { aheads: [n, 5] });
    assert.deepEqual(brief(all.hits), brief(merge(apart.flatMap(x => x.hits), n)), `${n} nến từ ${from}`);
    for (const [k, tf] of TFS.entries()) for (const a of [n, 5]) assert.deepEqual(all.rise(s, tf, a), apart[k].rise(s, tf, a), `${tf} sau ${a}`);
    assert.equal(all.total, apart.reduce((t, x) => t + x.total, 0)); assert.deepEqual(last, [all.total, all.total]);
    assert.ok(asked.length === 60 && asked.every(f => f.includes('/1h-')), `đã tải ${asked.filter(f => !f.includes('/1h-'))}`);
    seen.push(...all.hits.map(h => h.tf));
  }
  assert.ok(new Set(seen).size > 4, `chỉ có hạng ở ${[...new Set(seen)]}`);
});

test('tìm xong thì xem đoạn nào cũng không phải tải thêm; máy chưa có gì thì tải đúng tệp của khung đang xem', async () => {
  const rows = halt(candles(6000, 6e6), [100, 140]), big = coarser(rows), s = await visit(edition(rows, { block: 1000, overlap: 60, more: big }));
  assert.deepEqual([s.needs(['4h', '1h', '1d']), s.needs(['1d', '4h']), s.needs(['3d', '1w', '1M'])], [['1h'], ['4h'], ['3d', '1w', '1M']]);
  const size = tfs => tfs.flatMap(tf => menu.assets.BTC.tf[tf].blocks).reduce((t, b) => t + b.bytes, 0);
  assert.equal(s.left(TFS), size(['1h'])); assert.equal(s.left(['4h', '1d']), size(['4h'])); assert.equal(s.left([]), 0);
  same(await s.range('4h', 30, 100), big['4h'].rows.slice(30, 130), 'từ tệp 4h'); assert.deepEqual(asked, ['btc/4h-00.bin']);
  assert.equal(s.left(['4h']), size(['4h']) - menu.assets.BTC.tf['4h'].blocks[0].bytes, 'khối vừa xem đã có trên máy');
  await search(TFS.map(tf => ({ store: s, tf })), page, flat(rows.slice(50, 80)), () => {}); asked = [];
  assert.equal(s.left(TFS), 0);
  for (const [tf, i, n] of [['2h', 900, 200], ['6h', 0, 7], ['12h', 333, 60], ['1d', 100, 60], ['4h', 1100, 300], ['1w', 3, 5], ['1M', 0, 2]]) same(await s.range(tf, i, n), big[tf].rows.slice(i, i + n), `${tf} ${i}`);
  assert.deepEqual(asked, []);
  same(await s.range('1w', 0, 99), big['1w'].rows, 'cả dãy'); assert.deepEqual(asked, ['btc/1w-00.bin'], 'phải mở quá nhiều khối nhỏ thì tải tệp của khung lớn, vốn rất nhẹ');
});

test('khung nhỏ kết thúc sớm hơn khung lớn, hoặc lệch lưới: tải khung lớn như cũ, kết quả vẫn đúng', async () => {
  const rows = wave(3000, 31), big = coarser(rows), e = edition(rows.slice(0, 2990), { block: 400, overlap: 60, more: big }), s = await visit(e), sample = flat(rows.slice(700, 730));
  assert.deepEqual(s.needs(['1h', '4h', '1d']), ['1h', '4h']); // 4h và 1d đều dài hơn 1h, còn 1d gộp được từ 4h
  const list = ['1h', '4h', '1d'].map(tf => ({ store: s, tf })), apart = []; for (const x of list) apart.push(...(await search([x], page, sample, () => {})).hits);
  assert.deepEqual(brief((await search(list, page, sample, () => {})).hits), brief(merge(apart, 30)));
});

test('nến chứa lúc đổi sàn: lấy bản trong danh mục chứ không gộp nến của hai sàn', async () => {
  const rows = wave(4000, 77), big = coarser(rows, START, ['4h', '1d']), at = 60; // sàn đổi lúc 04:00 của ngày thứ 60
  const own = big['1d'].rows[at] = [1e6, 9e6, 5e5, 2e6]; big['1d'].binanceFrom = at + 1;
  const e = edition(rows, { block: 500, overlap: 60, more: big }); Object.assign(e.manifest.assets.BTC.tf['1d'], { binanceFrom: at + 1, seam: own }); e.manifest.assets.BTC.tf['1h'].binanceFrom = at * 24 + 4;
  const s = await visit(e), sample = flat(big['1d'].rows.slice(at - 9, at + 11)), list = ['1h', '4h', '1d'].map(tf => ({ store: s, tf }));
  const { hits } = await search(list, page, sample, () => {});
  assert.equal(`${hits[0].tf} ${hits[0].i}`, `1d ${at - 9}`); assert.ok(hits[0].score > 0.999999999);
  assert.ok(asked.every(f => f.includes('/1h-'))); same(await s.range('1d', at - 1, 3), big['1d'].rows.slice(at - 1, at + 2), 'xem lại'); assert.ok(asked.every(f => f.includes('/1h-')));
});

test('nối nến mới của sàn vào khung gộp, và bỏ những đoạn trùng thời gian với mẫu', async () => {
  const rows = candles(4100, 6e6), big = coarser(rows, START, ['4h', '1d']), cut = 4008, old = Object.fromEntries(Object.entries(coarser(rows.slice(0, cut), START, ['4h', '1d'])));
  const s = await visit(edition(rows.slice(0, cut), { block: 700, overlap: 60, more: old }));
  sea = new FakeBinance(menu, () => START + rows.length * HOUR + 5000);
  for (const [tf, all] of [['1h', rows], ['4h', big['4h'].rows], ['1d', big['1d'].rows]]) sea.paint[`BTC/${tf}`] = { from: 0, px: flat(all).map(v => v / 100) };
  const list = ['1h', '4h', '1d'].map(tf => ({ store: s, tf })), i = big['4h'].rows.length - 21, sample = flat(big['4h'].rows.slice(i, i + 20));
  const { hits, stale } = await search(list, page, sample, () => {}); assert.equal(stale, 0);
  assert.equal(`${hits[0].tf} ${hits[0].i}`, `4h ${i}`); assert.ok(hits[0].score > 0.999999999, 'đoạn nằm vắt giữa phần gộp và phần vừa nối');
  const before = s.timeOf('4h', i), past = (await search(list, page, sample, () => {}, undefined, { before })).hits;
  assert.equal(past.length, 20); for (const h of past) assert.ok(s.timeOf(h.tf, h.i + 20) <= before);
});

// Worker giả. Như trong trình duyệt: gửi đi là một bản sao, bộ nhớ đã chuyển thì bên gửi không còn. dies(k): worker thứ k chết ngay ở việc đầu tiên.
// seen(số nến gộp đang ở chỗ các worker): mỗi khi giao một việc. -> số worker đã chết
async function crew(size, work, { dies = () => false, seen = () => {} } = {}) {
  const detach = (v, move) => structuredClone(v, { transfer: move ?? [] }), weigh = ({ parts = [] }) => parts.reduce((k, p) => k + p.idle.length, 0); let made = 0, dead = 0, away = 0;
  globalThis.Worker = class {
    constructor() { this.bad = dies(++made); } terminate() {}
    postMessage(msg, move) { if (msg.call) return void setImmediate(() => this.onmessage({ data: { call: true } }));
      const { id, op, args } = detach(msg, move), load = weigh(args[0]), back = data => { away -= load; this.onmessage({ data }); };
      away += load; seen(away);
      if (this.bad) return void setImmediate(() => { away -= load; dead++; this.onerror?.({}); });
      run({ op, args }).then(ok => back(detach({ id, ok })), e => back({ id, error: e.message, code: e.code }));
    }
  };
  try { for (let k = 0; k < 4; k++) { const pool = new Pool(size, { here: async () => run }); await work(pool); pool.stop(); } return dead; } finally { delete globalThis.Worker; }
}
test('worker chết giữa chừng: việc của khung gộp được giao lại cho worker khác với đủ nến', async () => {
  const rows = wave(5000, 5), s = await visit(edition(rows, { block: 300, overlap: 60, more: coarser(rows) })), list = TFS.map(tf => ({ store: s, tf })), sample = flat(rows.slice(900, 925)), want = brief((await search(list, page, sample, () => {})).hits);
  const dead = await crew(3, async pool => assert.deepEqual(brief((await search(list, pool, sample, () => {})).hits), want), { dies: k => k % 3 === 1 });
  assert.ok(dead >= 4, `mỗi lượt đều phải gặp worker chết, mới thấy ${dead}`);
});

test('nến gộp không nằm chờ trong bộ nhớ của trang: đủ phần là quét, quét xong là bỏ', async () => {
  const rows = wave(12000, 13), s = await visit(edition(rows, { block: 100, overlap: 30, more: coarser(rows) })), whole = TFS.slice(1).reduce((t, tf) => t + s.count(tf), 0); let all = [], peak = 0;
  const jobs = s.jobs.bind(s), held = () => all.reduce((t, j) => t + Object.values(j.parts ?? {}).reduce((k, p) => k + p.idle.length, 0), 0); s.jobs = (...a) => { const l = jobs(...a); all.push(...l); return l; };
  await crew(3, async pool => { all = []; await search(TFS.map(tf => ({ store: s, tf })), pool, flat(rows.slice(900, 925)), () => {}); assert.equal(held(), 0); }, { seen: away => { peak = Math.max(peak, held() - away); } }); // việc đang ở chỗ worker thì trang còn giữ nến, để giao lại được nếu worker chết
  assert.ok(peak > 0 && peak < whole / 3, `có lúc giữ ${peak} nến, mọi khung gộp cộng lại là ${whole}`);
});

test('search() với danh sách rỗng trả kết quả rỗng đúng hợp đồng và ưu tiên AbortSignal đã hủy', async () => {
  let touched = 0;
  const spy = { run: async () => { touched++; }, stop() { touched++; } };
  const empty = await search([], spy, [1, 2, 0, 1], () => { touched++; });
  assert.deepEqual({ hits: empty.hits, stale: empty.stale, total: empty.total }, { hits: [], stale: 0, total: 0 });
  assert.equal(empty.rise(null, '1h', 5), undefined);
  assert.equal((await search(null, spy, [1, 2, 0, 1], () => { touched++; })).total, 0);
  const pre = new AbortController(); pre.abort(new DOMException('stopped', 'AbortError'));
  await assert.rejects(search([], spy, [1, 2, 0, 1], () => { touched++; }, pre.signal), { name: 'AbortError' });
  assert.equal(touched, 0);
});

test('timeOf() khung tháng thỏa mãn nghịch đảo slot(timeOf(i)) === i ở cả trước và sau năm 1970', () => {
  const g = { start: Date.UTC(2020, 0, 1), step: 0 };
  for (const i of [-613, -612, -602, -601, -600, -13, -12, -1, 0, 1, 11, 12, 72]) {
    const ms = timeOf(g, i);
    assert.equal(ms, Date.UTC(1970, (2020 - 1970) * 12 + i, 1), `i=${i}`);
    assert.equal(slot(g, ms), i, `round-trip i=${i}`);
  }
});

test('FORMAT 2: catalog() kiểm chặt derivedFrom và search() trên một khung dẫn xuất (feedOnly + ranh giới khối) khớp vét cạn oracle.js', async () => {
  const { catalog } = await import('../web/js/core/catalog.js');
  const { allScores, best } = await import('./oracle.js');
  const rows = halt(wave(2400, 101), [220, 232], [1100, 1116]);
  const big = coarser(rows, START, ['4h', '1d']);
  const e = edition(rows, {
    block: 300,
    overlap: 40,
    more: {
      '4h': { ...big['4h'], derivedFrom: '1h' },
      '1d': { ...big['1d'], derivedFrom: '1h' },
    },
  });
  const ok = catalog(JSON.stringify(e.manifest), ['1h']);
  assert.equal(ok.assets.BTC.tf['4h'].derivedFrom, '1h');
  assert.deepEqual(ok.assets.BTC.tf['4h'].blocks, []);

  const bad = edit => {
    const m = structuredClone(e.manifest);
    edit(m);
    assert.throws(() => catalog(JSON.stringify(m), ['1h']), /Danh mục dữ liệu nến không hợp lệ/);
  };
  bad(m => { m.assets.BTC.tf['4h'].derivedFrom = '5m'; }); // khung gốc không tồn tại
  bad(m => { m.assets.BTC.tf['1h'].derivedFrom = '1h'; m.assets.BTC.tf['1h'].blocks = []; }); // tự trỏ chính mình
  bad(m => { m.assets.BTC.tf['4h'].blocks = [m.assets.BTC.tf['1h'].blocks[0]]; }); // có derivedFrom nhưng blocks không rỗng
  bad(m => { m.assets.BTC.tf['1d'].derivedFrom = '4h'; }); // dẫn xuất bắc cầu qua khung không có tệp vật lý
  bad(m => { m.assets.BTC.tf['4h'].end += 4 * HOUR; m.assets.BTC.tf['4h'].count += 1; }); // khung gốc ngắn hơn khung dẫn xuất (không nests)

  // Tìm duy nhất khung dẫn xuất '4h' (gồm 2 khối logic vì count=600 > block=300) với mẫu dài n=55 > overlap=40 -> kích hoạt cả feedOnly lẫn findSeams().
  const s = await visit(e);
  const full4h = view(big['4h'].rows);
  const n = 55;
  const sample = flat(big['4h'].rows.slice(280, 280 + n));
  const truth = best(allScores(sample, { n: big['4h'].rows.length, ...full4h }), n, 20);
  const got = await search([{ store: s, tf: '4h' }], page, sample, () => {});
  assert.equal(got.total, big['4h'].rows.length, 'feedOnly của 1h không được cộng dồn vào total');
  assert.ok(got.hits.every(h => h.tf === '4h'), 'không được lọt kết quả khung 1h vào lượt tìm chỉ chọn 4h');
  assert.deepEqual(got.hits.map(h => [h.i, h.score.toFixed(9)]), truth.map(h => [h.i, h.score.toFixed(9)]));
  assert.ok(asked.every(f => f.startsWith('btc/1h-')), 'chỉ được tải tệp nền 1h');
});



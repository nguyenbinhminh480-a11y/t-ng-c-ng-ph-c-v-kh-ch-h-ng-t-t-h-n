// Bộ 100 bài kiểm định chuỗi 0/1: 72 bài ra đúng số của tệp HTML gốc, hai nhánh chấm đúng và cách chọn theo nhóm. Hai bài mô phỏng nặng ở bits-noise và bits-bias.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIASES, chain } from './helpers/bit-chains.js';
import { readFile } from 'node:fs/promises';
import { GOLDEN, goldenChains, stamps } from './helpers/bits-golden.js';
import { BIT_FRAMES, BIT_GROUPS, BIT_SPAN, bitSeries, choose, gradeBits, measureBits, weighBits, withNext } from '../web/js/core/bits.js';
import { BIT_RECORD } from '../web/js/core/bits/record.js';

const near = (got, want, why, eps = 1e-6) => assert.ok(Math.abs(got - want) <= eps * Math.max(1e-3, Math.abs(want)), `${why}: được ${got}, phải là ${want}`);
const finish = steps => { let at = steps.next(); while (!at.done) at = steps.next(); return at.value; };
const rowsOf = c => Array.from(c.t, (t, i) => ({ t, closed: true, idle: 0, vol: c.v[i], px: [c.o[i], c.h[i], c.l[i], c.c[i]] }));
const allIds = BIT_GROUPS.flatMap(g => g.tests.map(x => x.id)).sort((a, b) => a - b);
const fails = values => new Set(gradeBits(values).fails);

// Đuôi phân phối tính bằng cách khác hẳn trong core: tích phân Simpson và công thức đóng của khi bình phương.
const two = z => { const a = Math.abs(z), h = 12 / 4000; let s = 0; for (let i = 0; i <= 4000; i++) s += (i % 4000 ? (i % 2 ? 4 : 2) : 1) * Math.exp(-((a + i * h) ** 2) / 2); return 2 * s * h / 3 / Math.sqrt(2 * Math.PI); };
const one = z => (z > 0 ? two(z) / 2 : 1 - two(z) / 2);
const chi = (x, k) => { if (x <= 0) return 1; let s = k % 2 ? two(Math.sqrt(x)) : 0, term = k % 2 ? Math.sqrt(2 * x / Math.PI) * Math.exp(-x / 2) : Math.exp(-x / 2); for (let j = k % 2 ? 3 : 2; j <= k; j += 2) { s += term; term *= x / j; } return s; };
const capped = (k, p) => Math.min(1, k * p);
const cusum = top => { const c = z => 1 - one(z), q = 960 / top, r = Math.sqrt(960); let p = 1; for (let k = Math.floor((1 - q) / 4); k <= Math.floor((q - 1) / 4); k++) p -= c((4 * k + 1) * top / r) - c((4 * k - 1) * top / r); for (let k = Math.floor((-q - 3) / 4); k <= Math.floor((q - 1) / 4); k++) p += c((4 * k + 3) * top / r) - c((4 * k + 1) * top / r); return p; };

/** Core giữ thẳng thống kê (số càng nhỏ càng lạ); tệp HTML đổi thống kê ra p theo các công thức này. @type {Record<number, (v: number) => number>} */
const AS_HTML = {
  1: v => v, 2: v => v, 3: v => two(v), 4: v => -v, 5: v => capped(2, two(v)), 6: v => chi(-v, 6), 7: v => 1 - (1 - two(v)) ** 3, 8: v => chi(-v, 28), 9: v => capped(2, v), 10: v => capped(2, v),
  12: v => -v, 13: v => -v, 14: v => capped(2, v), 15: v => capped(2, chi(-v, 1)), 16: v => -v, 17: v => v, 18: v => -1 / v, 20: v => one((-v / 720 - 0.5) * 2 * Math.sqrt(720)), 21: v => -v, 22: v => capped(2, v),
  23: v => -v, 24: v => v, 25: v => 1 - one(-v), 26: v => two(v), 27: v => chi(-v, 48), 28: v => cusum(-v), 29: v => chi(-v, 3), 30: v => v, 31: v => chi(-v, 8), 32: v => two(v / Math.sqrt(256 * 0.095 / 4)),
  33: v => capped(4, chi(-v, 8)), 34: v => chi(-v, 15), 35: v => v, 36: v => chi(-v, 2), 37: v => two(v / (0.7 * Math.sqrt(1.901 / 240))), 38: v => chi(-v, 6), 39: v => v, 40: v => chi(-v, 5), 41: v => v,
  43: v => one((-v / 950 - 0.5) * 2 * Math.sqrt(950)), 44: v => capped(2, one((-v / 816 - 0.5) * 2 * Math.sqrt(816))), 46: v => capped(2, chi(-v, 3)), 47: v => two(v / Math.sqrt(130 / 9)), 48: v => chi(-v, 5),
  49: v => { const hit = 96 - 64 * (1 - (63 / 64) ** 96); return two(v / Math.sqrt(hit * (1 - hit / 96) + 0.5)); },
  50: v => capped(4, two(v)), 51: v => chi(-v, 2), 52: v => v, 54: v => v, 55: v => 1 - (1 - two(v / Math.sqrt(512))) ** 512, 57: v => capped(2, two(v * Math.sqrt(120))), 58: v => one(-v), 59: v => capped(4, two(v)), 60: v => chi(-v, 15),
  61: v => chi(-v, 5), 62: v => chi(-v, 1), 63: v => two(v * Math.sqrt(959)), 64: v => chi(-v, 1), 66: v => two(v), 67: v => chi(-v, 3), 68: v => two(v), 69: v => two(v * Math.sqrt(960) / 1.15), 70: v => capped(2, two(v)), 71: v => v,
};

test('đủ 100 bài: 72 bài của tệp HTML giữ số hiệu 1–72, 28 bài mới là 73–100, mỗi bài nằm đúng một nhóm và có tên riêng', () => {
  assert.deepEqual(allIds, Array.from({ length: 100 }, (_, i) => i + 1));
  assert.equal(BIT_GROUPS.length, 11);
  const names = [...BIT_GROUPS.map(g => g.name), ...BIT_GROUPS.flatMap(g => g.tests.map(x => x.name))];
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.ok(name.length > 2 && name.length <= 44, name);
  assert.deepEqual(Object.keys(BIASES).map(Number), allIds.slice(72), 'mỗi bài mới phải có một kiểu lệch gieo sẵn để chứng minh nó đáng có');
});

test('64 bài giữ nguyên công thức ra đúng số của tệp HTML trên ba chuỗi nến, 8 bài còn lại là 8 bài đã sửa', () => {
  const runs = goldenChains().map(c => measureBits(c));
  for (const [id, want] of Object.entries(GOLDEN)) runs.forEach((v, k) => near(AS_HTML[id](v[id - 1]), want[k], `bài ${id}, chuỗi ${k + 1}`));
  assert.deepEqual(allIds.slice(0, 72).filter(id => !GOLDEN[id]), [11, 19, 42, 45, 53, 56, 65, 72]);
});

test('7 trong 8 bài đã sửa khớp cách tính ngây thơ viết lại từ đầu, bài 72 có bài kiểm riêng ở dưới', () => {
  for (const c of goldenChains()) {
    const v = measureBits(c), x = [...c.bits], s = x.join(''), N = x.length, got = id => v[id - 1];
    // 11: hạng Chatterjee, các nến cùng màu xếp theo thời gian thay cho bốc thăm
    const ranked = lag => { const pairs = x.slice(lag).map((y, i) => [x[i], y]).sort((a, b) => a[0] - b[0]).map(p => p[1]), m = pairs.length, turns = pairs.filter((y, i) => i && y !== pairs[i - 1]).length, zeros = pairs.filter(y => !y).length, q = 2 * zeros * (m - zeros) / m / m; return (1 - m * turns / (2 * zeros * (m - zeros))) * Math.sqrt(m) / Math.sqrt(Math.max(0.25, 4 * q * (1 - q) + 0.4)); };
    near(got(11), -Math.max(ranked(1), ranked(2)), 'bài 11');
    // 19: martingale Jumper, điểm hoà thì lấy giữa thay cho bốc thăm
    const seen = [[1, 1], [1, 1]], old = [], stake = [1 / 3, 1 / 3, 1 / 3]; let peak = 1;
    for (let t = 1; t < N; t++) {
      seen[x[t - 1]][x[t]]++;
      const odd = ([a, b]) => 1 - seen[a][b] / (seen[a][0] + seen[a][1]), mine = odd([x[t - 1], x[t]]), diff = old.map(p => odd(p) - mine), p = (diff.filter(d => d > 1e-12).length + (1 + diff.filter(d => Math.abs(d) <= 1e-12).length) / 2) / (old.length + 1), all = stake[0] + stake[1] + stake[2];
      [-0.4, 0, 0.4].forEach((e, j) => { stake[j] = (0.99 * stake[j] + 0.01 * all / 3) * (1 + e * (p - 0.5)); });
      peak = Math.max(peak, stake[0] + stake[1] + stake[2]); old.push([x[t - 1], x[t]]); if (old.length > 48) old.shift();
    }
    near(got(19), -peak, 'bài 19');
    // 42: đoạn lặp dài nhất trên cả chuỗi, không cắt ngang ở 20 như tệp HTML
    let long = 0; while (Array.from({ length: N - long }, (_, i) => s.slice(i, i + long + 1)).some((w, i) => s.includes(w, i + 1))) long++;
    assert.equal(got(42), -long, 'bài 42');
    // 45: 64 ngày sinh trong năm 32.768 ngày, đúng điều kiện Poisson trung bình 2
    const days = s.match(/.{15}/g).map(w => Number.parseInt(w, 2)).sort((a, b) => a - b), gaps = days.slice(1).map((d, i) => d - days[i]);
    assert.equal(days.length, 64); assert.equal(got(45), new Set(gaps).size - gaps.length, 'bài 45');
    // 53: thứ tự ba điểm đi bộ, đếm thẳng từng ô thay cho thêm nhiễu để gỡ hoà
    const cells = (size, keyOf, chance) => { const n = Math.floor((N - 1) / size), seenCells = new Map(); for (let i = 0; i < n; i++) { const key = keyOf(s.slice(1 + i * size, 1 + (i + 1) * size)); seenCells.set(key, (seenCells.get(key) ?? 0) + 1); } let sum = 0; for (const [key, p] of chance) sum += ((seenCells.get(key) ?? 0) - n * p) ** 2 / (n * p); return sum; };
    const ups = w => w.split('1').length - 1, nine = [0, 1, 2].flatMap(a => [0, 1, 2].map(b => [`${a}${b}`, [0.25, 0.5, 0.25][a] * [0.25, 0.5, 0.25][b]]));
    near(got(53), Math.min(chi(cells(2, w => w, ['00', '01', '10', '11'].map(w => [w, 0.25])), 3), chi(cells(4, w => `${ups(w.slice(0, 2))}${ups(w.slice(2))}`, nine), 8)), 'bài 53');
    // 56: từ 9 nến vắng mặt; tệp HTML dùng từ 6 nến nên lúc nào cũng đủ mặt
    const words = new Set(Array.from({ length: N - 8 }, (_, i) => s.slice(i, i + 9)));
    near(got(56), -Math.abs(512 - words.size - 512 * (511 / 512) ** 952), 'bài 56');
    // 65: tổng dồn theo lợi suất nến trước, so với mức trung bình khi lật dấu ngẫu nhiên, trên cả chuỗi
    const r = x.map((_, i) => Math.log(c.c[i] / c.o[i])), mean = r.reduce((a, b) => a + b, 0) / N, order = r.slice(0, -1).map((a, i) => [a, r[i + 1] - mean]).sort((a, b) => a[0] - b[0]).map(p => p[1]);
    let run = 0, top = 0, base = 0, spread = 0; for (const y of order) { run += y; spread += y * y; top += run * run; base += spread; }
    near(got(65), -top / base, 'bài 65');
  }
});

test('bài 72 xem đúng chữ số lẻ của từng đồng: giá dồn vào số tròn thì hỏng, giá rải đều thì đạt', () => {
  const even = chain(5), round = { ...even, c: even.c.map(p => Math.round(p / 1e4) * 1e4) };
  assert.ok(!fails(measureBits(even)).has(72));
  assert.ok(fails(measureBits(round)).has(72));
  const cheap = { ...even }; for (const key of ['o', 'h', 'l', 'c']) cheap[key] = even[key].map(p => p / 64); // đồng rẻ hơn 64 lần thì kết luận vẫn như cũ
  assert.ok(!fails(measureBits(cheap)).has(72));
});

test('mỗi nhánh đúng bằng chấm chuỗi đã nối tay thêm một nến, và không sửa chuỗi đưa vào', () => {
  const c = chain(21), rows = rowsOf(c), before = JSON.stringify(rows), next = c.t.at(-1) + 3e5, got = finish(weighBits(rows, next));
  assert.equal(JSON.stringify(rows), before);
  const body = c.c.slice(-14).reduce((a, p, i) => a + Math.abs(p - c.o.at(i - 14)), 0) / 14, last = c.c.at(-1);
  for (const [key, bit] of [['up', 1], ['down', 0]]) {
    const more = withNext(bitSeries(rows), next, bit);
    assert.equal(more.t.length, BIT_SPAN); assert.equal(more.t.at(-1), next); assert.equal(more.t[0], c.t[1]);
    assert.equal(more.o.at(-1), last); near(more.c.at(-1), last + (bit ? body : -body), 'thân nến giả bằng thân trung bình 14 nến cuối');
    assert.deepEqual(got[key], gradeBits(measureBits(more)));
  }
  assert.deepEqual(got.now, gradeBits(measureBits(c)));
  const { pass, groups, score, fails: lost } = got.now;
  assert.equal(pass + lost.length, 100); assert.equal(groups.reduce((a, b) => a + b, 0), pass);
  near(score, 100 * BIT_GROUPS.reduce((a, g, i) => a + groups[i] / g.tests.length, 0) / BIT_GROUPS.length, 'điểm là trung bình của các nhóm');
});

test('chọn bên có điểm nhóm cao hơn; bằng điểm thì theo bên được nhiều nhóm bài nghiêng về hơn', () => {
  const blank = measureBits(chain(31)), up = blank.slice(), down = blank.slice(), set = (v, ids, to) => { for (const id of ids) v[id - 1] = to; };
  set(up, allIds, 1e9); set(down, allIds, 1e9);
  set(down, [1], -1e9);
  assert.deepEqual(choose(up, down), { bit: 1, by: 'score' });
  assert.deepEqual(choose(down, up), { bit: 0, by: 'score' });
  // Nhóm trí nhớ dài có 5 bài, nhóm giá và khối lượng có 16 bài: hỏng một bài của nhóm nhỏ nặng hơn hỏng hai bài của nhóm lớn.
  set(up, [62, 63], -1e9);
  assert.deepEqual(choose(up, down), { bit: 1, by: 'score' });
  set(down, [1], 1e9); set(up, [62, 63], 1e9); set(up, [3, 11], 2e9); set(down, [15], 2e9);
  assert.deepEqual(choose(up, down), { bit: 1, by: 'lean' });
  assert.deepEqual(choose(down, up), { bit: 0, by: 'lean' });
  assert.equal(choose(up, up), null, 'hai bên giống hệt nhau thì không có gì để chọn');
});

test('chỉ lấy nến có màu đã đóng, mới nhất; thiếu nến thì báo lỗi chứ không chấm bừa', () => {
  const c = chain(41), rows = rowsOf(c), flat = { ...rows[500], t: rows[500].t + 1, px: Array(4).fill(rows[500].px[0]) }, old = { ...rows[0], t: rows[0].t - 9e5 };
  const same = { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v };
  assert.deepEqual(bitSeries([old, ...rows.slice(0, 501), flat, ...rows.slice(501)]), same);
  assert.deepEqual(bitSeries([...rows, { ...rows[959], t: rows[959].t + 3e5, closed: false }]), same);
  assert.throws(() => bitSeries(rows.slice(1)), RangeError);
  assert.throws(() => bitSeries(rows.map((r, i) => (i === 7 ? { ...r, vol: undefined } : r))), /khối lượng/);
  assert.throws(() => measureBits({ ...same, t: same.t.slice(1) }), RangeError);
});

test('mức đạt và tỉ lệ đúng đã đo là của đúng bộ bài đang chạy: đổi công thức hay cách chọn thì phải đo lại', async () => {
  const sealed = async name => /Dấu: ([\da-f]{12})/.exec(await readFile(new URL(`../web/js/core/bits/${name}.js`, import.meta.url), 'utf8'))?.[1], { formulas, picks } = stamps();
  assert.equal(await sealed('levels'), formulas, 'chạy lại: node tests/bench/bits.mjs muc');
  assert.equal(await sealed('record'), picks, 'chạy lại: node tests/bench/bits.mjs trung');
  assert.deepEqual(Object.keys(BIT_RECORD).sort(), ['BNB', 'BTC', 'ETH', 'LINK', 'SOL'].flatMap(a => BIT_FRAMES.map(tf => `${a}/${tf}`)).sort());
  for (const [line, { right, total }] of Object.entries(BIT_RECORD)) assert.ok(total >= 4900 && right > 0 && right < total, `${line}: đo quá ít lần`);
});

test('README ghi đúng tỉ lệ đúng đã đo của cách chọn 0/1, kèm khoảng tin cậy: đo lại thì chữ trong README cũng phải đổi theo', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8'), lines = Object.values(BIT_RECORD), percent = p => (100 * p).toFixed(1).replace('.', ',');
  const right = lines.reduce((s, r) => s + r.right, 0), total = lines.reduce((s, r) => s + r.total, 0), p = right / total, k = 1.96 ** 2 / total;
  const mid = (p + k / 2) / (1 + k), half = 1.96 * Math.sqrt(p * (1 - p) / total + k / (4 * total)) / (1 + k);
  assert.ok(readme.includes(`AI chọn đúng ${percent(p)}% trong ${total.toLocaleString('vi-VN')} lần (khoảng tin cậy 95%: ${percent(mid - half)} đến ${percent(mid + half)}%)`), `README phải ghi ${percent(p)}% trong ${total} lần`);
});

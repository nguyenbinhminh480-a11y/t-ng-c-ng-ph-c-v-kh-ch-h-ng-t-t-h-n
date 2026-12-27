// Đọc nến từ ảnh chart thật (vẽ bằng Lightweight Charts và KLineChart), rồi tìm lại trong kho.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { readChart, ReadError } from '../web/js/core/reader.js';
import { axis, gather, label, spots } from '../web/js/core/reader/mask.js';
import { Paint } from '../web/js/core/reader/paint.js';
import { decode } from '../web/js/core/codec.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { against, looks } from '../web/js/core/shape.js';
import { dice, drawChart, market, phone, sheet } from './draw-chart.js';

function png(buf) { // PNG 8 bit, không xen dòng
  let at = 8, w, h, ch; const parts = [];
  while (at < buf.length) {
    const n = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]]; assert.ok(d[8] === 8 && ch && !d[12]); }
    if (type === 'IDAT') parts.push(d);
    at += 12 + n;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), s = w * ch, out = new Uint8ClampedArray(w * h * 4).fill(255);
  let up = new Uint8Array(s);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (s + 1)], row = Uint8Array.from(raw.subarray(y * (s + 1) + 1, (y + 1) * (s + 1)));
    for (let i = 0; i < s; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = up[i], c = i >= ch ? up[i - ch] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      row[i] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 4 + k] = row[x * ch + k];
    up = row;
  }
  return { width: w, height: h, data: out };
}

const dir = path.join(import.meta.dirname, 'fixtures');
for (const f of (await readdir(dir)).filter(f => f.endsWith('.json'))) {
  const fx = JSON.parse(await readFile(path.join(dir, f)));
  test(`ảnh ${f.replace('.json', '')}: ${fx.tag}`, async () => {
    const r = readChart(png(await readFile(path.join(dir, f.replace('json', 'png')))));
    assert.ok(Math.abs(r.candles.length - fx.truth.length) <= 1, `đọc ${r.candles.length}, thật ${fx.truth.length}`);
    const near = x => r.candles.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);
    const same = fx.truth.filter(([x, o, , , c]) => (near(x).c > near(x).o) === (c > o) || Math.abs(o - c) < 2).length;
    assert.ok(same >= fx.truth.length * 0.97, `đúng màu ${same}/${fx.truth.length}`);
    const blk = decode(await readFile(path.join(import.meta.dirname, `../web/data/btc/${fx.block}.bin`)));
    const [hit] = scan(prepare(r.candles.flatMap(c => [c.o, c.h, c.l, c.c])), blk, blk.n, 5);
    assert.ok(Math.abs(hit.i - fx.index) <= 1, `tìm ra ${hit.i}, thật ${fx.index}`);
    assert.ok(hit.score > 0.9);
  });
}

const flat = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4); return { width: w, height: h, data }; };
test('ảnh không phải chart thì báo lỗi, không bịa nến', () => {
  let s = 1; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  const cases = { trắng: () => [255, 255, 255], nhiễu: () => [r() * 255, r() * 255, r() * 255], 'chuyển màu': (x, y) => [x / 3, y / 3, 120], sọc: x => x % 20 < 10 ? [240, 50, 60] : [20, 160, 130] };
  for (const [name, f] of Object.entries(cases)) assert.throws(() => readChart(flat(600, 400, f)), ReadError, name);
  for (const crop of [
    { x: 5, y: 5, w: 8, h: 8 },
    { x: Number.NaN, y: 0, w: 25, h: 25 },
    { x: 0, y: Number.NaN, w: 25, h: 25 },
    { x: 0, y: 0, w: Number.NaN, h: 25 },
    { x: 0, y: 0, w: 25, h: Number.NaN },
    { x: Infinity, y: 0, w: 25, h: 25 },
  ]) {
    assert.throws(() => readChart(flat(600, 400, () => [0, 0, 0]), crop), err => err instanceof ReadError && /quá nhỏ/.test(err.message));
  }
});

const prices = list => list.flatMap(c => [c.o, c.h, c.l, c.c]);
// Đọc ảnh vẽ từ candles theo kiểu how: phải ra đủ nến, mỗi số lệch không quá một điểm ảnh. more: vẽ thêm gì lên ảnh trước khi đọc.
function exact(candles, how, say, more = () => {}) {
  const { img, truth } = drawChart(candles, how); more(img, truth); const { candles: got, colors } = readChart(img);
  assert.equal(got.length, truth.length, `${say}: số nến`);
  got.forEach((g, i) => { for (const k of ['x', 'o', 'h', 'l', 'c']) assert.ok(Math.abs(g[k] - truth[i][k]) <= 1.01, `${say}: nến ${i + 1} (${candles[i].name ?? 'thường'}): ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}`); });
  return { got, truth, colors };
}
test('đọc đúng từng nến trên ảnh sạch, không nhầm nhấn chìm với nằm trong hay doji với nến lớn', () => {
  const candles = market(80), names = new Set(candles.map(c => c.name));
  for (const name of ['nhấn chìm tăng', 'nhấn chìm giảm', 'nằm trong', 'doji', 'nến lớn', 'búa', 'sao băng']) assert.ok(names.has(name), `ảnh thử phải có ${name}`);
  for (const how of [{}, { dark: false }, { hollow: true }, { dark: false, hollow: true }, { pitch: 7, body: 5 }, { pitch: 20, body: 13 }]) {
    const say = JSON.stringify(how), { got, truth } = exact(candles, how, say);
    const a = looks(prices(got), 0, got.length), b = looks(prices(truth), 0, truth.length);
    a.forEach((f, i) => assert.ok(!against(f, b[i]), `${say}: nến ${i + 1} (${candles[i].name ?? 'thường'}) bị đọc thành dáng ngược lại`));
  }
});

// Mỗi người một bộ màu chart. Những kiểu dưới đây từng làm bộ đọc báo không đọc được, hoặc đọc sai quá nửa số nến.
const INK = [19, 23, 34], WHITE = [255, 255, 255], SILVER = [178, 181, 190], ASH = [120, 123, 134], LIME = [0, 255, 0], GREEN = [38, 166, 154], RED = [239, 83, 80], BLACK = [0, 0, 0];
for (const [name, how] of Object.entries({
  'nến đen trắng, tăng rỗng, giảm đặc, chung một màu viền': { dark: false, pen: 2, look: { up: { rim: INK }, down: { fill: INK } } },
  'nến đen trắng trên nền tối': { pen: 2, look: { up: { rim: SILVER }, down: { fill: SILVER } } },
  'nến hai sắc xám, chữ trên ảnh màu xám khác': { dark: false, pad: 100, text: { ink: ASH, n: 320 }, look: { up: { fill: SILVER }, down: { fill: INK } } },
  'nến kiểu MT4: viền xanh, tăng rỗng, giảm ruột trắng': { pen: 2, ground: [BLACK, BLACK], look: { up: { rim: LIME }, down: { rim: LIME, fill: WHITE } } },
  'viền đậm hơn ruột, râu lại một màu nữa': { dark: false, pen: 2, look: { up: { fill: [107, 165, 131], rim: [34, 84, 55], wick: [115, 115, 117] }, down: { fill: [215, 84, 66], rim: [91, 26, 19], wick: [115, 115, 117] } } },
  'ruột hai màu, viền và râu đen': { dark: false, pen: 2, look: { up: { fill: GREEN, rim: INK }, down: { fill: RED, rim: INK } } },
  'nền chuyển sắc từ trên xuống dưới': { ground: [INK, [60, 72, 110]] },
})) test(`đọc đúng từng nến: ${name}`, () => { exact(market(60), { pitch: 20, body: 13, ...how }, name); });

test('chữ hay logo cùng màu nến nằm lạc xa cả dãy thì không thành nến', () => {
  const candles = market(60);
  for (const [slot, y] of [[35, 35], [39, 60]]) { // hai cây nến thân mỏng, logo nằm cách phía trên vài chục điểm ảnh
    assert.ok(Math.abs(candles[slot].c - candles[slot].o) < 5);
    exact(candles, { blot: { slot, y, h: 20 } }, `logo trên nến ${slot + 1}`);
  }
});

// Dòng chữ của phần mềm chart (tên đồng, giá, chỉ báo) đứng ngay trước nến đầu, đều như nhịp nến và ngang tầm nến: từng chữ một từng thành nến.
test('dòng chữ đứng ngay trước nến đầu thì không thành nến, dù cùng màu nến và đều như nhịp nến', () => {
  for (const ink of [ASH, GREEN]) for (const [n, pitch, body] of [[6, 8, 7], [8, 16, 13], [12, 8, 5]]) for (const many of [6, 9]) for (const y of [220, 240])
    exact(market(n, dice(2)), { pitch, body, pad: 200, dark: false, text: { ink, n: many, x: 194 - 8 * many, y } }, `${n} nến nhịp ${pitch}, ${many} chữ ${ink === ASH ? 'xám' : 'màu nến'}, hàng ${y}`);
});

test('nhãn giá viết ngay trước nến đầu, chữ số cao thấp khác nhau, thì không thành nến', () => {
  const glyphs = [[[0, 0, 8, 2], [5, 2, 2, 6], [3, 8, 2, 8]], [[1, 0, 5, 2], [0, 2, 2, 12], [1, 14, 6, 2], [6, 8, 2, 6]], [[0, 14, 2, 5]], [[0, 0, 7, 2], [6, 2, 2, 5], [2, 7, 5, 2], [6, 9, 2, 5], [0, 14, 7, 2]], [[1, 0, 6, 2], [0, 2, 2, 5], [6, 2, 2, 12], [1, 7, 6, 2], [1, 14, 5, 2]]]; // 7 6 , 3 9
  for (const [n, seed] of [[7, 7], [9, 7], [12, 8]]) for (const rise of [30, 80]) for (const before of [5, 6, 7]) { // chữ đen nét mềm: mép chữ pha với nền thành màu gần giống nến xanh
    const cs = market(n, dice(seed)).map(c => ({ o: c.o * 4, h: c.h * 4, l: c.l * 4, c: c.c * 4 }));
    exact(cs, { pitch: 16, body: 14, pen: 2, dark: false, pad: 200 }, `${n} nến, dãy ${seed}, nhãn cao hơn ${rise}, trước ${before} nhịp`, (img, truth) => glyphs.forEach((parts, i) => parts.forEach(([x, y, w, h]) => {
      for (let j = 0; j < h; j++) for (let q = 0; q < w; q++) img.data.set(j && q && j < h - 1 && q < w - 1 ? [19, 23, 34, 255] : [137, 139, 144, 255], 4 * ((6 - truth[0].l - rise + y + j) * img.width + 200 + (i - before) * 16 + x + q));
    })));
  }
});

test('màn hình phóng to theo số lẻ: vài nến có râu lệch một cột thì vẫn đọc đủ râu, thân hẹp cũng vậy', () => {
  for (const body of [5, 6, 7, 8, 9, 10, 11, 12]) for (const [pen, side] of [[1, 1], [1, -1], [2, 1], [2, -1]]) if (body >= 5 * pen) exact(market(60, dice(body)), { pitch: body + 3, body, pen, lean: i => i % 4 === 1 ? side : 0 }, `thân ${body}, nét ${pen}, lệch ${side}`);
});

// Bốn điểm yếu lộ ra khi đọc 4.960 ảnh vẽ bằng thư viện chart thật, mỗi bài một điểm.
const zoom = (cs, m) => cs.map(c => ({ o: c.o * m, h: c.h * m, l: c.l * m, c: c.c * m }));
test('ít nến, vài cặp cùng màu tình cờ hở nhau đúng ba điểm, thì mép dưới của mọi nến không bị xê đi ba điểm', () => {
  const cs = []; let p = 200;
  for (const [jump, tall] of [[0, 24], [6, -30], [-5, 28], [-3, 22], [7, -26], [-6, 30], [-3, 25], [5, -20], [-7, 27]]) { const o = p + jump, c = o + tall; cs.push({ o, c, h: Math.max(o, c) + 7, l: Math.min(o, c) - 8 }); p = c; }
  for (const how of [{ pitch: 16, body: 11 }, { pitch: 16, body: 11, dark: false }, { pitch: 30, body: 24 }]) exact(cs, how, `nhịp ${how.pitch}`);
});

// Khe giữa hai nến chỉ rộng một điểm thì mép thân nhoè sang, cột khối lượng trong suốt cũng lấp vào: cả quãng dài từng bị coi là vạch ngang, và nến ở đó mất hết bằng chứng.
test('mép thân nhoè sang khe hẹp, hay cột khối lượng trong suốt lấp khe, thì không phải vạch ngang', () => {
  for (const [n, seed] of [[7, 7], [12, 5], [20, 7]]) for (const [pitch, body] of [[9, 8], [7, 6]]) {
    const { got } = exact(zoom(market(n, dice(seed)), 4), { pitch, body, dark: false }, `${n} nến nhịp ${pitch} nhoè`, ({ width, data }) => {
      const src = Uint8ClampedArray.from(data); for (let i = 4; i < data.length; i++) if ((i >> 2) % width) data[i] = Math.round(src[i] * 0.6 + src[i - 4] * 0.4);
    });
    assert.ok(got.every(c => !c.guess), `${n} nến nhịp ${pitch} nhoè: nến nào cũng phải rõ`);
  }
  for (const [n, m] of [[20, 2], [30, 1], [40, 2]]) assert.ok(exact(zoom(market(n, dice(3)), m), { pitch: 9, body: 7, volume: { gap: -120, tall: 150, sheer: 'sau nến', wide: 1 } }, `${n} nến, cột khối lượng rộng hơn thân`).got.every(c => !c.guess), `${n} nến, cột khối lượng rộng hơn thân: nến nào cũng phải rõ`);
});

test('chữ số cùng màu nến, đều như nhịp nến nhưng đứng rời hẳn khỏi dãy, thì không thành nến', () => {
  const digits = [[[0, 0, 5, 1], [4, 1, 1, 3], [2, 4, 1, 4]], [[0, 0, 5, 1], [0, 1, 1, 7], [0, 7, 5, 1], [4, 4, 1, 3]], [[0, 0, 5, 8]], [[0, 0, 1, 8], [0, 0, 5, 1], [0, 4, 4, 1], [0, 7, 5, 1]]];
  for (const seed of [1, 5]) for (const rise of [15, 25, 40]) for (const many of [4, 5, 6]) for (const ink of [GREEN, RED])
    exact(market(30, dice(seed)), { pitch: 8, body: 7, dark: false, pad: 120 }, `dãy ${seed}, ${many} chữ số cao hơn ${rise}`, (img, truth) => {
      for (let i = 0; i < many; i++) for (const [x, y, w, h] of digits[(i * 7 + seed) % 4]) for (let j = 0; j < h; j++) for (let q = 0; q < w; q++) img.data.set([...ink, 255], 4 * ((y + j - truth[0].h - rise) * img.width + 112 - i * 8 + x + q));
    });
});

// Người dùng khoanh vùng thì mép vùng gần như lúc nào cũng cắt ngang một cây nến. Xê dịch một cột vẫn đủ mực như nhau, nên nến đó từng bị đặt lệch và mất sạch râu mà không ghi là đoán.
test('mép vùng khoanh cắt mất một phần nến đầu thì vẫn đọc đủ râu của nến đó', () => {
  for (const [n, pitch, body, pen] of [[8, 26, 21, 1], [12, 26, 21, 1], [8, 30, 25, 3], [20, 24, 17, 1], [15, 40, 33, 3]]) for (const lost of [2, 3, 4, 5, 6, 7]) {
    const { img, truth } = drawChart(zoom(market(n, dice(7)), 3), { pitch, body, pen, dark: false }), x = 40 + lost, { candles } = readChart(img, { x, y: 0, w: img.width - x, h: img.height }), say = `${n} nến thân ${body}, mất ${lost} cột`;
    assert.equal(candles.length, n, `${say}: số nến`);
    for (const k of ['x', 'o', 'h', 'l', 'c']) assert.ok(Math.abs(candles[0][k] - truth[0][k]) <= 1.01, `${say}: ${k} đọc ra ${candles[0][k]}, đúng là ${truth[0][k]}`);
  }
});

// Chart kiểu Binance thu nhỏ hết cỡ vẽ thân mảnh đúng bằng râu. Bộ đọc từng coi cả cây nến là thân: 24 ảnh như thế thì 20 ảnh hiện giá mở, giá đóng sai mà không nói gì.
const STICKS = [{ pitch: 9, body: 3, pen: 3 }, { pitch: 6, body: 2, pen: 2 }, { pitch: 3, body: 1, pen: 1 }];
test('thân mảnh bằng râu: đỉnh, đáy, màu vẫn đúng từng điểm; giá mở và giá đóng thì nói rõ là đoán', () => {
  for (const how of STICKS) for (const [ways, up, down] of [['xanh tăng', GREEN, RED], ['đỏ tăng', RED, GREEN]]) {
    const candles = market(95), say = `thân ${how.body}, nhịp ${how.pitch}, ${ways}`, { img, truth } = drawChart(candles, { ...how, look: { up: { fill: up }, down: { fill: down } } }), { candles: got, colors, warnings } = readChart(img);
    assert.equal(got.length, truth.length, `${say}: số nến`); assert.deepEqual([colors.up, colors.down], [up, down], `${say}: chiều tăng phải tự suy ra từ dãy nến`);
    assert.equal(warnings.length, 1, `${say}: phải báo rằng ảnh không còn giá mở, giá đóng`); assert.ok(got.every(c => c.guess), `${say}: nến nào cũng phải ghi là đoán`);
    let off = 0, tall = 0;
    got.forEach((g, i) => {
      const t = truth[i]; for (const k of ['x', 'h', 'l']) assert.ok(Math.abs(g[k] - t[k]) <= 1.01, `${say}: nến ${i + 1}: ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${t[k]}`);
      assert.ok(g.o <= g.h && g.o >= g.l && g.c <= g.h && g.c >= g.l, `${say}: nến ${i + 1}: mở, đóng phải nằm giữa đỉnh và đáy`); assert.equal(Math.sign(g.c - g.o), candles[i].c >= candles[i].o ? 1 : -1, `${say}: nến ${i + 1}: sai chiều`);
      off += Math.abs(g.o - t.o) + Math.abs(g.c - t.c); tall += t.h - t.l;
    });
    assert.ok(off / 2 < tall * 0.16, `${say}: mở, đóng lệch ${(50 * off / tall).toFixed(1)}% chiều cao nến; coi cả vạch là thân thì lệch 27%`);
  }
  assert.deepEqual(readChart(drawChart(market(60), {}).img).warnings, [], 'chart còn thấy thân thì không báo gì');
});

// Chart kiểu Binance làm tròn chỗ đứng của từng nến, nên giữa ảnh có một khoảng rộng hơn một điểm chart. Nhịp ba điểm thì nửa sau lệch hẳn một phần ba nhịp so với nửa trước, và một phần ba nhịp từng được coi là nhịp.
test('giữa dãy nến có một khoảng rộng hơn một chút thì vẫn đọc đúng nhịp, đủ nến', () => {
  for (const how of STICKS.slice(0, 2)) for (const [n, at] of [[110, 55], [110, 40], [95, 60]]) {
    const say = `nhịp ${how.pitch}, ${n} nến, hở ở nến ${at}`, { img, truth } = drawChart(market(n), { ...how, shift: i => i < at ? 0 : how.pen }), { pitch, candles } = readChart(img);
    assert.ok(Math.abs(pitch - how.pitch) < 0.1, `${say}: đọc ra nhịp ${pitch.toFixed(2)}`); assert.equal(candles.length, n, `${say}: số nến`);
    candles.forEach((g, i) => { for (const k of ['h', 'l']) assert.ok(Math.abs(g[k] - truth[i][k]) <= 1.01, `${say}: nến ${i + 1}: ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}`); });
  }
});

test('nến cuối thân mỏng nằm ngay trên vạch giá vẫn được nhận', () => {
  const candles = market(60), o = candles.at(-1).c;
  exact([...candles, { o, c: o + 2, h: o + 12, l: o - 9 }], { line: true }, 'có vạch giá');
});

test('vạch giá kéo suốt ảnh, nét ngắn, nét dài hay liền một mạch, thì không nét nào thành nến', () => {
  for (const [n, pitch, body, pad] of [[5, 12, 9, 400], [6, 24, 19, 60], [9, 40, 31, 300], [30, 7, 5, 400], [80, 12, 9, 40]]) for (const line of [2, 6, 12, Infinity])
    exact(market(n, dice(3)), { pitch, body, pad, line }, `${n} nến, nét ${line}`);
});

// Giá đứng yên rồi giật mạnh: cả ảnh chỉ còn một hàng nến cao vài điểm, trông y như vạch giá, lại chung một đáy như cột khối lượng.
test('nến phẳng của chart đi ngang vẫn là nến, không phải vạch giá hay cột khối lượng', () => {
  for (const wild of [1, 2]) for (const spike of [60, -60]) for (const volume of [undefined, { gap: 2 }, { gap: 20 }]) for (const [n, pitch, body] of [[60, 4, 3], [120, 10, 7]]) {
    const rnd = dice(5), candles = []; let o = 300;
    for (let i = 0; i < n; i++) { // giữa chừng giá giật đi rồi về lại chỗ cũ
      const c = 300 + Math.round((rnd() - 0.5) * 2 * wild + spike * ([0.5, 1, 0.8, 0.4][i - n / 2] ?? 0)); candles.push({ o, c, h: Math.max(o, c) + Math.round(rnd() * 1.4), l: Math.min(o, c) - Math.round(rnd() * 1.4) }); o = c;
    }
    exact(candles, { pitch, body, volume }, `dao động ${wild}, giật ${spike}, ${n} nến, ${volume ? `khối lượng cách ${volume.gap}` : 'không khối lượng'}`);
  }
});

test('ảnh chỉ có cột chung một đáy, như riêng ô khối lượng hay biểu đồ cột, thì không thành nến', () => {
  for (const tail of [1, 4, 8]) for (const two of [false, true]) { // tail: càng lớn thì càng nhiều cột lùn tịt bên cạnh vài cột cao
    const rnd = dice(9), cols = Array.from({ length: 40 }, () => ({ tall: Math.max(1, Math.round(200 * rnd() ** tail)), ink: two && rnd() < 0.5 ? RED : GREEN }));
    assert.throws(() => readChart(flat(560, 280, (x, y) => { const c = cols[Math.floor((x - 40) / 12)]; return c && (x - 40) % 12 < 9 && y < 240 && y >= 240 - c.tall ? c.ink : INK; })), ReadError, `mũ ${tail}, ${two ? 'hai màu' : 'một màu'}`);
  }
});

test('nến to che lưới một quãng thì đó chưa phải chỗ trục giá bắt đầu', () => {
  const candles = [...market(30), { o: 300, c: 60, h: 305, l: 55 }, { o: 60, c: 300, h: 305, l: 55 }].map((c, i, all) => i < 30 ? { ...c, o: c.o - all[0].o + 300, c: c.c - all[0].o + 300, h: c.h - all[0].o + 300, l: c.l - all[0].o + 300 } : c);
  const { img } = drawChart([...candles, ...candles.slice(0, 20)], { pitch: 14, body: 13 }); assert.equal(axis({ w: img.width, h: img.height, d: img.data }, INK), img.width);
});

test('cột khối lượng pha loãng đông điểm ảnh hơn nến cùng sắc thì vẫn nhận đúng màu nến', () => {
  const BLUE = [41, 98, 255], { colors } = exact(market(80), { pitch: 8, body: 5, look: { up: { fill: WHITE }, down: { fill: BLUE } }, volume: { gap: 20, tall: 400, up: [137, 139, 145], down: [28, 53, 123] } }, 'nến trắng và xanh dương');
  assert.deepEqual([colors.up, colors.down].map(c => c.map(Math.round)), [WHITE, BLUE]);
});

test('râu khác màu thân, dài gấp mấy lần khoảng dao động của thân nến, vẫn được đọc tới tận đầu', () => {
  const gray = [115, 115, 117], look = { up: { fill: [38, 166, 154], wick: gray }, down: { fill: [239, 83, 80], wick: gray } };
  for (const [n, many] of [[12, 1], [40, 3]]) for (const dark of [true, false]) for (const way of ['h', 'l']) {
    const cs = market(n), edge = cs.reduce((a, b) => (way === 'l' ? b.l < a.l : b.h > a.h) ? b : a), span = Math.max(...cs.map(c => c.h)) - Math.min(...cs.map(c => c.l)); edge[way] += (way === 'l' ? -1 : 1) * many * span;
    exact(cs, { pitch: 16, body: 11, dark, look }, `${n} nến, râu ${way} dài gấp ${many} lần`);
  }
});

test('râu chạm vào cột khối lượng cùng màu với nến thì thân nến vẫn là thân, không thành cột', () => {
  const look = { up: { fill: [255, 255, 255] }, down: { fill: [120, 123, 134] } }; // cột trắng trong suốt một nửa trông y như nến xám
  for (const sheer of ['sau nến', 'trước nến']) for (const seed of [7, 8, 9]) for (const [pitch, body] of [[12, 7], [20, 15]]) {
    const cs = market(40, dice(seed)), low = Math.min(...cs.map(c => c.l)); cs.forEach((c, i) => { if (i % 5 === 2) c.l = low - 40; });
    exact(cs, { pitch, body, look, volume: { gap: -30, tall: 30, sheer } }, `cột ${sheer}, dãy ${seed}, nhịp ${pitch}`);
  }
});

test('mũi tên chỉ giá cao nhất và thấp nhất đứng thẳng hàng với râu thì không thành râu', () => {
  const gray = [115, 115, 117], looks = { 'râu xám': { up: { fill: GREEN, wick: gray }, down: { fill: RED, wick: gray } }, 'nến kiểu MT4': { up: { rim: LIME, fill: BLACK }, down: { rim: LIME, fill: WHITE } }, 'nến trắng xám': { up: { fill: WHITE }, down: { fill: ASH } } };
  for (const [name, look] of Object.entries(looks)) for (const [n, pitch, body, pen] of [[12, 12, 7, 1], [40, 24, 17, 2], [12, 38, 31, 3]]) {
    const cs = market(n).map(c => ({ o: c.o * pen, h: c.h * pen, l: c.l * pen, c: c.c * pen })); // màn hình nét gấp mấy thì mọi thứ to gấp chừng ấy
    exact(cs, { pitch, body, pen, pad: 60, look, ground: name === 'râu xám' ? undefined : [BLACK, BLACK], marks: name === 'râu xám' ? gray : WHITE }, `${name}, ${n} nến, nét ${pen}`);
  }
});

test('nến rỗng tô ruột bằng màu nền: vạch giá cùng màu nền cắt ngang râu thì râu không cụt', () => {
  const look = { up: { rim: GREEN, fill: INK }, down: { fill: RED } }, cs = market(44); while (cs.at(-1).c < cs.at(-1).o) cs.pop(); // nến cuối tăng thì vạch giá mang màu ruột nến tăng
  for (const [pitch, body, pen] of [[14, 9, 1], [38, 31, 3]]) exact(cs.map(c => ({ o: c.o * pen, h: c.h * pen, l: c.l * pen, c: c.c * pen })), { pitch, body, pen, look, line: pen }, `nét ${pen}`);
});

test('chữ che gần hết nến thì đọc nến hoặc báo lỗi, không đem cột khối lượng ra làm nến', () => {
  for (const [name, look] of [['viền trắng', { up: { rim: WHITE }, down: { rim: WHITE, fill: RED } }], ['rỗng', { up: { rim: GREEN }, down: { rim: RED } }]]) for (const seed of [7, 8]) for (const n of [80, 200, 400]) for (const ink of [ASH, GREEN, RED]) {
    const { img, truth } = drawChart(market(10, dice(seed)), { pitch: 24, body: 17, look, volume: { gap: 60, tall: 400, up: GREEN, down: RED }, text: { ink, n, x: 30, y: 40 } }), low = Math.min(...truth.map(t => t.l)); let got = [];
    try { got = readChart(img).candles; } catch (e) { assert.ok(e instanceof ReadError, e.stack); }
    assert.ok(got.every(c => c.l > low - 30), `${name}, dãy ${seed}, ${n} chữ màu ${ink}: đọc cột khối lượng thành nến`);
  }
});

test('không có lưới lẫn nhãn giá thì đường kẻ dọc là chỗ trục giá bắt đầu; hai đường trở lên là lưới', () => {
  const bg = BLACK, ruled = at => { const { data: d } = flat(600, 300, x => at.includes(x) ? [60, 60, 70] : bg); return axis({ w: 600, h: 300, d }, bg); };
  assert.deepEqual([ruled([500]), ruled([500, 501]), ruled([100]), ruled([200, 500]), ruled([])], [500, 500, 600, 600, 600]);
});

// Người dùng có thể đưa nhầm một tấm ảnh chụp cảnh. Ảnh nhiều hạt từng làm bộ đọc chạy 24 giây, hoặc hiện câu lỗi nội bộ của trình duyệt.
test('đánh số màu và gom mảnh theo vệt ra đúng như đi từng điểm một', () => {
  const rnd = dice(8), bg = [18, 20, 26], pair = [[38, 166, 154], [239, 83, 80]], shades = [bg, ...pair, [30, 150, 140], [90, 92, 99]];
  for (let round = 0; round < 60; round++) {
    const w = 5 + Math.floor(rnd() * 40), h = 5 + Math.floor(rnd() * 30), d = new Uint8ClampedArray(4 * w * h), dense = round % 3, haze = round % 2 ? 4 : 1; // thưa, vừa, dày: mảnh rời, mảnh ngoằn ngoèo, mảnh có lỗ; haze: ảnh nén thì mỗi điểm lệch màu một chút
    for (let i = 0, c = bg; i < w * h; i++) { if (rnd() < 0.6) c = shades[rnd() < 0.3 + 0.3 * dense ? 1 + Math.floor(rnd() * 4) : 0]; d.set([...c.map(v => v + Math.floor(rnd() * haze)), 255], 4 * i); }
    const m = spots({ w, h, d }, bg), rgb = i => d.subarray(4 * i, 4 * i + 3).join(), at = Array.from({ length: w * h }, (_, i) => i).filter(i => bg.reduce((s, v, k) => s + (d[4 * i + k] - v) ** 2, 0) >= 144);
    assert.deepEqual([...m.at], at); assert.deepEqual(at.map((_, j) => rgb(m.tints[m.tone[j]])), at.map(rgb)); assert.equal(new Set([...m.tints].map(rgb)).size, m.tints.length);
    assert.deepEqual([...m.many], [...m.tints].map(t => at.filter(i => rgb(i) === rgb(t)).length));
    label(m, d, bg, pair, []); gather(m);
    const { lab } = m, seen = new Set(), blobs = [], near = i => [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i - w, i + w].filter(q => q >= 0 && q < w * h);
    for (let s = 0; s < w * h; s++) if (lab[s] && !seen.has(s)) {
      const own = [s]; seen.add(s); for (const i of own) for (const q of near(i)) if (lab[q] === lab[s] && !seen.has(q)) { seen.add(q); own.push(q); }
      const xs = own.map(i => i % w), ys = own.map(i => Math.floor(i / w)), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; blobs.push({ k: lab[s], n: own.length, x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    assert.deepEqual(m.blobs, blobs); assert.ok(blobs.length > 1);
    assert.deepEqual([...m.rows], Array.from({ length: h }, (_, y) => lab.subarray(y * w, y * w + w).filter(Boolean).length));
    for (let x = 0; x < w; x++) { const col = Array.from({ length: h }, (_, y) => y).filter(y => lab[y * w + x]); assert.deepEqual([m.head[x], m.foot[x]], [col[0] ?? h, col.at(-1) ?? -1]); }
  }
});

test('ảnh chụp cảnh, ảnh nhiều hạt thì từ chối nhanh bằng lời dễ hiểu', () => {
  const W = 1600, rnd = dice(3), four = [[230, 40, 40], [20, 160, 120], [255, 255, 255], [40, 40, 200]], pick = n => Math.floor(rnd() * n);
  const kinds = [
    ['nhiễu màu', /không giống ảnh chụp màn hình chart/, () => [pick(256), pick(256), pick(256)]], ['chuyển màu', /không giống ảnh chụp màn hình chart/, (x, y) => [x / W * 255, y / W * 255, 128]],
    ['nhiễu bốn màu', /Không đọc được dãy nến/, () => four[pick(4)]], ['chấm thưa', /Không đọc được dãy nến/, () => rnd() < 0.01 ? four[pick(2)] : four[2]],
  ];
  for (const [name, why, color] of kinds) {
    const img = flat(W, W, color), t = performance.now();
    assert.throws(() => readChart(img), e => e instanceof ReadError && why.test(e.message), name);
    assert.ok(performance.now() - t < 4000, `${name}: mất ${Math.round(performance.now() - t)} ms`);
  }
});

// Ảnh có 10 nến giảm liền nhau rồi 2 nến tăng: đủ để màu giảm một mình vẫn tạo dãy nến hợp lệ nếu không chặn màu chỉ tay suy biến.
function runChart(bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80]) {
  const w = 220, h = 140, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  let yCur = 20;
  for (let c = 0; c < 12; c++) {
    const x0 = 15 + c * 14, isUp = c >= 10, top = isUp ? yCur - 10 : yCur, bot = isUp ? yCur : yCur + 8;
    yCur = isUp ? top : bot;
    const col = isUp ? up : dn;
    for (let y = top; y < bot; y++) for (let x = x0; x < x0 + 8; x++) data.set([...col, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}

test('màu chỉ tay trùng nền, giống nhau hoặc sai định dạng bị từ chối rõ ràng và không tạo NaN/lật chiều nến', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80], img = runChart(bg, up, dn);
  // 1. Màu hợp lệ vẫn đọc đủ 12 nến đúng chiều (10 giảm, 2 tăng)
  const ok = readChart(img, null, [up, dn]);
  assert.equal(ok.candles.length, 12);
  assert.equal(ok.candles.map(c => c.c >= c.o ? 'U' : 'D').join(''), 'DDDDDDDDDDUU');
  // Màu xám độ tương phản vừa (>= 24 RGB khỏi nền và khác nhau >= 24 RGB) vẫn đọc đúng khi chỉ tay
  const mono = runChart([20, 20, 20], [100, 100, 100], [56, 56, 56]);
  assert.equal(readChart(mono, null, [[100, 100, 100], [56, 56, 56]]).candles.length, 12);

  // 2. Màu trùng nền hoặc quá sát nền: phải ném ReadError rõ ràng thay vì âm thầm đọc thiếu nến + lan NaN
  for (const pair of [[bg, dn], [up, bg], [[25, 28, 35], dn], [up, [20, 24, 40]]]) {
    assert.throws(() => readChart(img, null, pair), e => e instanceof ReadError && /màu nền/.test(e.message));
  }

  // 3. Hai màu giống nhau hoặc quá sát nhau: phải ném ReadError thay vì lật mọi nến giảm thành nến tăng
  for (const pair of [[dn, dn], [up, up], [dn, [225, 62, 78]]]) {
    assert.throws(() => readChart(img, null, pair), e => e instanceof ReadError && /giống nhau/.test(e.message));
  }

  // 4. Đầu vào colors sai định dạng / không hữu hạn: phải ném ReadError, không nổ TypeError
  for (const bad of [[], [up], [null, dn], [[Number.NaN, 0, 0], dn], [[Infinity, 0, 0], dn], [[-1, 0, 0], dn], [[256, 0, 0], dn], [[1, 2], dn]]) {
    assert.throws(() => readChart(img, null, bad), e => e instanceof ReadError && /không hợp lệ/.test(e.message));
  }

  // 5. Phòng thủ chiều sâu: gọi trực tiếp mask.label và Paint.ink với màu trùng nền không bao giờ tạo NaN hay ink=255
  const v = { w: img.width, h: img.height, d: img.data }, m = spots(v, bg);
  label(m, v.d, bg, [bg, dn], [up, dn]);
  assert.equal(m.purity, 0);
  assert.equal(m.ink.every(x => x === 0), true);
  assert.equal(m.lab.every(x => x === 0), true);

  const paint = new Paint(v, { bg, vivid: [up, dn], gray: [] }, {
    band: { y0: 20, y1: 110, others: [] },
    cs: Array.from({ length: 10 }, (_, i) => ({ slot: i, k: 2, top: 20 + i * 8, bottom: 28 + i * 8, high: 20 + i * 8, low: 28 + i * 8, sure: true })),
    grid: { p: 14, x0: 19, bw: 8 }, pair: [bg, dn], drop: null,
  });
  assert.equal(Number.isFinite(paint.ink(5 * img.width + 5, paint.body[1])), true);
  assert.equal(Number.isFinite(paint.ink(22 * img.width + 18, paint.body[1])), true);
  assert.equal(paint.ink(22 * img.width + 18, paint.body[1]), 0);
});

test('vùng ảnh bị axis() cắt hẹp hơn 20 điểm ảnh: báo ReadError "Vùng chọn quá nhỏ."', () => {
  // Nền tối chiếm đa số, còn cột 10..59 có dãy vạch ngang đều đặn dừng đúng tại x = 10 -> axis() trả right = 10 < 20.
  const w = 80, h = 60, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const line = x >= 10 && x < 70 && (y === 12 || y === 24 || y === 36 || y === 48);
    const c = line ? [60, 65, 75, 255] : [18, 20, 26, 255];
    data.set(c, (y * w + x) * 4);
  }
  assert.throws(() => readChart({ width: w, height: h, data }), err => err instanceof ReadError);
});

// Đọc một vùng khoanh trên ảnh: phải ra đúng những nến ấy, mỗi số lệch không quá một điểm ảnh.
function same(img, truth, say, crop) {
  const { candles } = readChart(img, crop); assert.equal(candles.length, truth.length, `${say}: số nến`);
  candles.forEach((q, i) => { for (const k of ['o', 'h', 'l', 'c']) assert.ok(Math.abs(q[k] - truth[i][k]) <= 1.01, `${say}: nến ${i} ${k} đọc ${q[k]}, thật ${truth[i][k]}`); });
}

test('ảnh chỉ có ba, bốn nến vẫn đọc đúng từng điểm', () => {
  for (const [name, how] of Object.entries({ tối: {}, sáng: { dark: false }, rỗng: { hollow: true }, 'sáng, rỗng': { dark: false, hollow: true } })) for (const n of [3, 4]) for (const [pitch, body, pen] of [[12, 7, 1], [20, 15, 1], [44, 37, 2]]) for (const seed of [1, 2]) {
    const { img, truth } = drawChart(zoom(market(n, dice(seed)), 1 + pen), { pitch, body, pen, ...how }); same(img, truth, `${n} nến ${name}, nhịp ${pitch}, bộ ${seed}`);
  }
});

test('vùng khoanh có đúng một vạch lưới dọc thì vạch đó không phải chỗ trục giá bắt đầu', () => {
  const GRID = [32, 38, 52];
  for (const k of [5, 8, 12]) for (const [pitch, body] of [[14, 9], [24, 17]]) {
    const { img, truth } = drawChart(zoom(market(30, dice(k)), 2), { pitch, body }), crop = { x: 40 + 6 * pitch - 3, y: 0, w: k * pitch + 2, h: img.height }, at = crop.x + Math.round(crop.w * 0.72);
    for (let y = 0; y < img.height; y++) { const q = 4 * (y * img.width + at); if (img.data[q] < 40 && img.data[q + 1] < 40) img.data.set(GRID, q); } // vạch nằm sau nến
    same(img, truth.slice(6, 6 + k), `${k} nến, nhịp ${pitch}`, crop);
  }
});

test('nút Bán màu đỏ nằm dưới mấy nến cuối trông như nhãn giá, nhưng nến cuối vẫn được đọc', () => {
  for (const [pitch, body, pen] of [[12, 9, 1], [30, 25, 2], [44, 39, 2]]) for (const n of [14, 25]) for (const button of [0, 1.5, 2.5]) {
    const { img, truth } = phone(zoom(market(n, dice(3)), pen + 1), { pitch, body, pen }, button); same(img, truth, `${n} nến, nhịp ${pitch}, nút cách trục giá ${button} nhịp`);
  }
});

test('khoanh nhầm vào trục giá, vào chữ phía trên hay ô khối lượng phía dưới thì báo lỗi, không bịa nến', async () => {
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.json'))) {
    const T = JSON.parse(await readFile(path.join(dir, f))).truth, img = png(await readFile(path.join(dir, f.replace('json', 'png')))), { width: W, height: H } = img, half = H >> 1;
    const x = Math.round(T.at(-1)[0] + (T.at(-1)[0] - T[0][0]) / (T.length - 1) + 4), high = Math.round(Math.min(...T.map(t => -t[2])) - 4), low = Math.round(Math.max(...T.map(t => -t[3])) + 4); // cột sau cây cuối, hàng trên và hàng dưới cả dãy nến
    for (const [say, crop] of Object.entries({ 'cả trục giá': { x, y: 0, w: W - x, h: H }, 'nửa trên trục giá': { x, y: 0, w: W - x, h: half }, 'nửa dưới trục giá': { x, y: half, w: W - x, h: H - half }, 'phía trên nến': { x: 0, y: 0, w: W, h: high }, 'phía dưới nến': { x: 0, y: low, w: W, h: H - low } })) assert.throws(() => readChart(img, crop), ReadError, `${f}: ${say}`);
  }
});

test('lịch lãi lỗ, bản đồ nhiệt, bảng giá, dòng số trên trục giá cũng xanh đỏ và đều nhau mà không thành nến', () => {
  const tint = rnd => rnd() > 0.5 ? GREEN : RED;
  const draw = {
    'lịch lãi lỗ': rnd => { const c = 40 + Math.floor(rnd() * 60), { img, box, digits } = sheet(7 * c + 30, 5 * c + 30); for (let i = 0; i < 35; i++) { const x = 12 + (i % 7) * (c + 2), y = 12 + Math.floor(i / 7) * (c + 2); box(x, y, c - 2, c - 2, tint(rnd)); digits(x + 6, y + 6, 3, WHITE); } return img; },
    'bản đồ nhiệt': rnd => { const { img, box, digits } = sheet(420, 600); for (let y = 0; y < 600;) { const h = 50 + Math.floor(rnd() * 60); for (let x = 0; x < 420;) { const w = 50 + Math.floor(rnd() * 80); box(x, y, w, h, tint(rnd)); digits(x + 12, y + (h >> 1), 3, WHITE); x += w + 2; } y += h + 2; } return img; },
    'bảng giá': rnd => { const { img, box, digits } = sheet(400, 600); for (let y = 10; y < 580; y += 40) { digits(14, y + 9, 4, WHITE); digits(180, y + 9, 7, SILVER); box(300, y, 80, 28, tint(rnd)); digits(315, y + 10, 5, WHITE); } return img; },
    'dòng số trên trục giá': rnd => { const m = 1 + Math.floor(rnd() * 3), { img, box, digits } = sheet(110 * m, 400 * m), x = (10 + Math.floor(rnd() * 20)) * m, step = (28 + Math.floor(rnd() * 30)) * m; box(x, 0, m, 400 * m, ASH); for (let y = 12 * m; y < 390 * m; y += step) digits(x + 10 * m, y, 7, SILVER, m); return img; },
  };
  for (const [name, make] of Object.entries(draw)) for (let seed = 1; seed <= 6; seed++) { const img = make(dice(seed * 77)); assert.throws(() => readChart(img), ReadError, `${name} ${seed}`); }
});

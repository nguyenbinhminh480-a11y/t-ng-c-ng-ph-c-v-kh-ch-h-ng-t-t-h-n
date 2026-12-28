// Bộ đọc ảnh gặp những thứ đè lên nến hay chạm vào nến: chữ, nhãn giá, vạch giá, con trỏ, mũi tên, đường trung bình, cột khối lượng, nến bên cạnh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readChart, ReadError } from '../web/js/core/reader.js';
import { dice, drawChart, market, phone } from './draw-chart.js';
import { ASH, BLACK, GREEN, INK, LIME, RED, SILVER, WHITE, exact, same, zoom } from './read-chart.js';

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

test('nến cuối thân mỏng nằm ngay trên vạch giá vẫn được nhận', () => {
  const candles = market(60), o = candles.at(-1).c;
  exact([...candles, { o, c: o + 2, h: o + 12, l: o - 9 }], { line: true }, 'có vạch giá');
});

test('vạch giá kéo suốt ảnh, nét ngắn, nét dài hay liền một mạch, thì không nét nào thành nến', () => {
  for (const [n, pitch, body, pad] of [[5, 12, 9, 400], [6, 24, 19, 60], [9, 40, 31, 300], [30, 7, 5, 400], [80, 12, 9, 40]]) for (const line of [2, 6, 12, Infinity])
    exact(market(n, dice(3)), { pitch, body, pad, line }, `${n} nến, nét ${line}`);
});

test('cột khối lượng pha loãng đông điểm ảnh hơn nến cùng sắc thì vẫn nhận đúng màu nến', () => {
  const BLUE = [41, 98, 255], { colors } = exact(market(80), { pitch: 8, body: 5, look: { up: { fill: WHITE }, down: { fill: BLUE } }, volume: { gap: 20, tall: 400, up: [137, 139, 145], down: [28, 53, 123] } }, 'nến trắng và xanh dương');
  assert.deepEqual([colors.up, colors.down].map(c => c.map(Math.round)), [WHITE, BLUE]);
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

test('nút Bán màu đỏ nằm dưới mấy nến cuối trông như nhãn giá, nhưng nến cuối vẫn được đọc', () => {
  for (const [pitch, body, pen] of [[12, 9, 1], [30, 25, 2], [44, 39, 2]]) for (const n of [14, 25]) for (const button of [0, 1.5, 2.5]) {
    const { img, truth } = phone(zoom(market(n, dice(3)), pen + 1), { pitch, body, pen }, button); same(img, truth, `${n} nến, nhịp ${pitch}, nút cách trục giá ${button} nhịp`);
  }
});

// Thu nhỏ chart hết cỡ thì hai cây cạnh nhau không còn hở cột nào, cùng màu là liền thành một mảng. Nhịp từng bị đọc sai, râu của cây này bị cây bên cạnh che thì mất.
test('nến đứng sát nhau không hở cột nào thì vẫn đọc đúng từng cây', () => {
  for (const [n, pitch, seed, m] of [[60, 3, 7, 1], [120, 3, 3, 1], [150, 3, 4, 2], [120, 4, 7, 1], [60, 5, 3, 1], [120, 6, 7, 1]]) for (const dark of [true, false])
    exact(zoom(market(n, dice(seed)), m), { pitch, body: pitch, dark }, `${n} nến rộng ${pitch}, dãy ${seed}, nền ${dark ? 'tối' : 'sáng'}`);
});

// Mũi tên chỉ giá cao nhất, thấp nhất của KLineChart mang màu chữ. Trên nền sáng màu chữ gần đen, chỉ cách râu đen đúng một nét, nên từng nối vào râu.
test('mũi tên màu chữ cách râu đen đúng một nét thì không nối vào râu', () => {
  for (const [n, pitch, body, pen] of [[12, 12, 7, 1], [40, 24, 17, 2], [30, 38, 31, 3]])
    exact(zoom(market(n), pen), { pitch, body, pen, pad: 60, dark: false, ground: [WHITE, WHITE], look: { up: { fill: WHITE, rim: BLACK }, down: { fill: BLACK } }, marks: INK }, `${n} nến, nét ${pen}`);
});

// Đang rê con trỏ mà chụp màn hình thì vạch đứt nét của con trỏ nằm đúng trên râu của một cây.
test('vạch con trỏ đứt nét đè đúng lên râu: nét trong suốt thì đọc xuyên qua, nét đặc che mất đầu râu thì nói rõ là đoán', () => {
  for (const [pitch, body, m, seed] of [[12, 7, 1, 7], [24, 17, 1, 4], [42, 33, 3, 4]]) for (const dark of [true, false]) for (const [at, clear] of [[5, 0.5], [14, 0.5], [5, 0]]) {
    const cs = zoom(market(24, dice(seed)), 3 * m), say = `nhịp ${pitch}, nét ${m}, dãy ${seed}, nền ${dark ? 'tối' : 'sáng'}, cây ${at}, ${clear ? 'trong suốt' : 'đặc'}`; cs[at] = { ...cs[at], h: cs[at].h + 40 * m, l: cs[at].l - 34 * m };
    const { got, truth } = exact(cs, { pitch, body, pen: m, dark }, say, ({ width, height, data }, truth) => { // mỗi nét sáu điểm chart, hở sáu điểm chart
      const x0 = Math.round(truth[at].x - m / 2); for (let y = 0; y < height; y++) if (Math.floor(y / (6 * m)) % 2 === 0) for (let x = x0; x < x0 + m; x++) for (let j = 0; j < 3; j++) { const q = 4 * (y * width + x) + j; data[q] = Math.round(data[q] * clear + [149, 152, 161][j] * (1 - clear)); }
    }, clear ? 1.01 : 6 * m);
    got.forEach((g, i) => { if (['o', 'h', 'l', 'c'].some(k => Math.abs(g[k] - truth[i][k]) > 1.01)) assert.ok(i === at && g.guess, `${say}: nến ${i + 1} sai thì phải ghi là đoán, và chỉ cây dưới con trỏ mới được sai`); });
  }
});

test('dòng chú thích đè lên đầu râu thì râu vẫn đủ, không cụt mà cũng không dài thêm', () => {
  for (const dark of [true, false]) for (const [pitch, body] of [[16, 11], [24, 17]]) for (const seed of [3, 7, 9])
    exact(zoom(market(20, dice(seed)), 2), { pitch, body, dark, text: { ink: dark ? SILVER : INK, n: 40, x: 44, y: 60 } }, `nhịp ${pitch}, dãy ${seed}, nền ${dark ? 'tối' : 'sáng'}`);
});

// Kéo chart lùi về quá khứ thì nến chạy sát tới trục giá. Nhãn giá hiện tại cùng màu nến, nằm cân đối quanh giá đóng của cây cuối: từng thành thêm vài cây, hay kéo cả dãy lệch nhịp.
test('nhãn giá dính sát hay dính liền nến cuối thì không thành nến, cũng không làm mất nến cuối', () => {
  for (const dark of [true, false]) for (const [n, pitch, body, pen, gaps] of [[20, 12, 7, 1, [0, 1, 3]], [6, 24, 17, 1, [0, 1, 3]], [30, 38, 31, 3, [0, 1]], [5, 60, 49, 3, [1, 3]]]) for (const gap of gaps) {
    const { img, truth } = drawChart(zoom(market(n, dice(3)), 1 + pen), { pitch, body, pen, dark, pad: 230 }), t = truth.at(-1), x = Math.round(t.x + body / 2) + gap, y = Math.round(-t.c) - 9 * pen, at = 4 * (Math.round(-(t.o + t.c) / 2) * img.width + Math.floor(t.x)), ink = [...img.data.subarray(at, at + 3)];
    const box = (x0, y0, w, h, c) => { for (let j = y0; j < y0 + h; j++) for (let i = x0; i < x0 + w; i++) img.data.set([...c, 255], 4 * (j * img.width + i)); };
    box(x, y, 60 * pen, 18 * pen, ink); for (let i = 0; i < 6; i++) { box(x + (6 + i * 8) * pen, y + 5 * pen, pen, 8 * pen, WHITE); box(x + (6 + i * 8) * pen, y + 5 * pen, 5 * pen, pen, WHITE); }
    same(img, truth, `${n} nến, nhịp ${pitch}, nét ${pen}, nền ${dark ? 'tối' : 'sáng'}, nhãn cách ${gap} điểm`, { x: 0, y: 0, w: x + 63 * pen, h: img.height });
  }
});

// Đường trung bình màu hồng, màu đỏ sẫm gần giống nến giảm; nó chạy ngang qua mọi khe hở nên từng thành thêm vài cây nến.
test('đường gần màu nến chạy dọc theo đầu râu thì không đẻ thêm nến; râu lệch không quá bề dày của đường', () => {
  for (const dark of [true, false]) for (const [pitch, body, pen] of [[12, 7, 1], [38, 31, 3]]) for (const ink of [[236, 64, 122], [183, 28, 28]])
    exact(zoom(market(24, dice(4)), 2 + pen), { pitch, body, pen, dark }, `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, đường ${ink}`, ({ width, data }, truth) => {
      for (let x = 0, y = null; x < width; x++) {
        const i = Math.min(truth.length - 1, Math.max(0, (x - truth[0].x) / pitch)), a = truth[Math.floor(i)], b = truth[Math.ceil(i)], next = Math.round(-(a.h + (b.h - a.h) * (i % 1))) + 2 * pen; y ??= next;
        for (let j = Math.min(y, next); j < Math.max(y, next) + 2 * pen; j++) data.set([...ink, 255], 4 * (j * width + x)); y = next;
      }
    }, 2 * pen + 0.01);
});

// Cột khối lượng nhạt phủ lên nến, dưới cột lại có đường lưới dọc: cột râu khác hai bên một chút, râu từng kéo dài tới tận chân cột khối lượng. Cột ấy mang màu ruột, hoặc màu viền khi nến rỗng.
test('nến có viền: đường lưới dọc nằm dưới cột khối lượng trong suốt thì không thành râu', () => {
  const half = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.map((v, j) => Math.floor((v + b[j]) / 2));
  for (const [say, sky, grid, look, inks] of [
    ['nến đặc viền đen', WHITE, [240, 243, 250], { up: { fill: GREEN, rim: BLACK }, down: { fill: RED, rim: BLACK } }, [GREEN, RED]],
    ['nến tăng rỗng, viền nào cũng xanh', BLACK, [43, 43, 67], { up: { rim: LIME }, down: { fill: WHITE, rim: LIME } }, [LIME, WHITE]],
  ]) {
    const swap = [[sky, grid], ...inks.map(c => [half(sky, c), half(grid, c)])];
    for (const [pitch, body, pen, m] of [[24, 17, 1, 2], [38, 31, 3, 3]]) for (const seed of [3, 7]) for (const sheer of ['sau nến', 'trước nến'])
      exact(zoom(market(20, dice(seed)), m), { pitch, body, pen, dark: sky === BLACK, ground: [sky, sky], look, volume: { gap: -60 * m, tall: 120 * m, sheer, wide: 2, up: inks[0], down: inks[1] } }, `${say}, nhịp ${pitch}, dãy ${seed}, cột ${sheer}`, ({ width, height, data }, truth) => {
        for (const at of [4, 11, 17]) for (let y = 0, x0 = Math.round(truth[at].x - pen / 2); y < height; y++) for (let x = x0; x < x0 + pen; x++) { const q = 4 * (y * width + x), hit = swap.find(([a]) => a.every((v, j) => Math.abs(data[q + j] - v) <= 1)); if (hit) data.set(hit[1], q); }
      });
  }
});

/** Tô ô từ cột x0 tới x1, từ hàng y0 tới y1 bằng màu c; al: đậm bao nhiêu phần; only(x, y): chỉ những điểm nào. */
const wash = ({ width, height, data }, x0, y0, x1, y1, c, al = 1, only = () => true) => {
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(height, y1); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(width, x1); x++) if (only(x, y)) for (let k = 0, q = 4 * (y * width + x); k < 3; k++, q++) data[q] = Math.round(data[q] + (c[k] - data[q]) * al);
};
/** Ô nhãn đặc màu c, chữ trắng, rộng wide cao tall nét, góc trên bên trái ở x, y. */
const tag = (img, x, y, wide, tall, pen, c) => {
  x = Math.round(x); y = Math.round(y); wash(img, x, y, x + wide * pen, y + tall * pen, c);
  const many = Math.floor((wide - 6) / 7), left = x + Math.round((wide - 7 * many + 2) / 2) * pen, up = y + Math.round((tall - 8) / 2) * pen;
  for (let i = 0; i < many; i++) for (const [a, b, w, h] of [[0, 0, 1, 8], [0, 0, 5, 1], [0, 3, 5, 1], [4, i % 2 ? 0 : 3, 1, i % 2 ? 4 : 5], [0, 7, i % 3 ? 5 : 1, 1]]) wash(img, left + (7 * i + a) * pen, up + b * pen, left + (7 * i + a + w) * pen, up + (b + h) * pen, WHITE);
};
const BLUE = [41, 98, 255], ORANGE = [255, 152, 0], SIZES = [[40, 12, 7, 1, 7], [30, 24, 17, 2, 4], [60, 8, 5, 1, 5]];

// Người dùng hay kẻ vùng giá, kênh, Fibonacci lên chart, chỉ báo thì phủ mây. Nến nằm trong mảng màu ấy từng bị đọc sai màu, cụt râu hay mất hẳn.
test('mảng tô trong mờ nằm trên hay dưới nến, một lớp hay hai lớp chồng nhau, thì nến ở đó vẫn đúng màu và đủ râu', () => {
  for (const dark of [true, false]) for (const [n, pitch, body, pen, seed] of SIZES) for (const under of [true, false]) for (const [a, b, al] of [[BLUE, BLUE, 0.2], [GREEN, RED, 0.2], [ORANGE, BLUE, 0.2], [BLUE, BLUE, 0.3], [GREEN, RED, 0.3]])
    exact(zoom(market(n, dice(seed)), pen), { pitch, body, pen, dark }, `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, mảng ${a} và ${b} đậm ${al} nằm ${under ? 'dưới' : 'trên'} nến`, (img, truth) => {
      const { width, data } = img, src = Uint8ClampedArray.from(data), top = -Math.max(...truth.map(t => t.h)), all = -Math.min(...truth.map(t => t.l)) - top;
      const bare = (x, y) => !under || [0, 1, 2].every(k => src[4 * (y * width + x) + k] === src[4 * y * width + k]); // cột ngoài cùng bên trái chỉ có nền và lưới
      wash(img, truth[5].x, top + all * 0.2, width, top + all * 0.6, a, al, bare); wash(img, truth[n >> 1].x + pitch / 2, top + all * 0.45, truth[n - 4].x, top + all * 0.85, b, al, bare);
    });
});

/** Đọc ảnh đã kẻ thêm: đủ số nến, mỗi số lệch không quá một điểm ảnh, riêng chỗ bị che thì được lệch tới slack(cây thứ mấy, giá nào, cây đọc ra). */
const covered = (img, truth, say, slack) => {
  const { candles } = readChart(img); assert.equal(candles.length, truth.length, `${say}: số nến`);
  candles.forEach((g, i) => { for (const k of ['o', 'h', 'l', 'c']) assert.ok(Math.abs(g[k] - truth[i][k]) <= Math.max(1.01, slack(i, k, g)), `${say}: nến ${i + 1} ${k} đọc ra ${g[k].toFixed(1)}, đúng là ${truth[i][k]}${g.guess ? ', có nói là đoán' : ''}`); });
};

test('nhãn Mua, Bán cùng màu nến đặt sát đầu râu thì không thành nến, cũng không làm râu dài thêm; nhãn đè lên cây bên cạnh thì cây ấy nói rõ là đoán', () => {
  for (const dark of [true, false]) for (const [n, pitch, body, pen, seed] of [...SIZES, [25, 38, 31, 3, 9]]) for (const gap of [2, 4, 8]) for (const wide of [16, 30]) {
    const { img, truth } = drawChart(zoom(market(n, dice(seed)), pen), { pitch, body, pen, dark, pad: 50 * pen }), boxes = [];
    for (let i = 3; i < n; i += 7) { const { x, h, l } = truth[i], y = i % 2 ? gap * pen - l : -h - (gap + 18) * pen; tag(img, x - wide * pen / 2, y, wide, 18, pen, i % 2 ? GREEN : RED); boxes.push([i, x, y]); }
    const hidden = truth.map((t, i) => boxes.some(([j, x, y]) => j !== i && Math.abs(x - t.x) < (wide * pen + body) / 2 + 1 && -t.l > y - 1 && -t.h < y + 18 * pen + 1));
    covered(img, truth, `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, nhãn rộng ${wide} cách râu ${gap}`, (i, _, g) => g.guess && hidden[i] ? Infinity : 0);
  }
});

test('vạch đứng kẻ suốt chiều cao, đi giữa cây hay ở khe, thì không mất cây nào và không cây nào dài ra', () => {
  for (const dark of [true, false]) for (const [n, pitch, body, pen, seed] of [...SIZES, [25, 38, 31, 3, 9]]) for (const c of [RED, BLUE]) for (const thick of [1, 2]) for (const off of [0, 0.5]) {
    const { img, truth } = drawChart(zoom(market(n, dice(seed)), pen), { pitch, body, pen, dark, pad: 50 * pen }), at = Math.floor(n * 0.4), x = Math.round(truth[at].x + off * pitch - thick * pen / 2);
    wash(img, x, 0, x + thick * pen, img.height, c); covered(img, truth, `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, vạch ${c} dày ${thick} ${off ? 'ở khe' : 'giữa cây'}`, (i, _, g) => g.guess && i === at && !off ? Infinity : 0);
  }
});

test('vạch ngang dày kẻ suốt ảnh cắt qua dãy nến thì hai nửa vẫn là một dãy; giá nằm đúng dưới vạch lệch không quá bề dày của vạch', () => {
  for (const dark of [true, false]) for (const [n, pitch, body, pen, seed] of [...SIZES, [25, 38, 31, 3, 9]]) for (const c of [GREEN, ORANGE]) for (const thick of [2, 6]) for (const part of [0.3, 0.5]) {
    const { img, truth } = drawChart(zoom(market(n, dice(seed)), pen), { pitch, body, pen, dark, pad: 50 * pen }), top = -Math.max(...truth.map(t => t.h)), y = Math.round(top + part * (-Math.min(...truth.map(t => t.l)) - top));
    wash(img, 0, y, img.width, y + thick * pen, c); covered(img, truth, `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, vạch ${c} dày ${thick}`, (i, k) => -truth[i][k] >= y - 1 && -truth[i][k] <= y + thick * pen + 1 ? thick * pen : 0);
  }
});

test('đường kẻ đi chéo qua thân nến to thì vẫn là thân nến, không bị tưởng là nhãn', () => {
  // Trong 432 cảnh thử, ba kiểu này dễ lầm nhất: hai đầu thân còn kín màu, đường kẻ nằm gọn ở giữa như một dòng chữ. shape: thân cao bằng mấy phần bề rộng; đường đi từ phần from tới phần to của thân.
  for (const dark of [true, false]) for (const [n, pitch, body, pen, seed, shape, from, to] of [[20, 60, 51, 3, 4, 0.9, 0, 0.7], [30, 40, 33, 2, 6, 0.9, 0.3, 1], [30, 40, 33, 2, 6, 0.7, 0.85, 0]]) for (const c of [ORANGE, BLUE]) {
    const say = `nhịp ${pitch}, nền ${dark ? 'tối' : 'sáng'}, đường ${c} từ ${from} tới ${to}`; let at = 0;
    const { got } = exact(zoom(market(n, dice(seed)), pen), { pitch, body, pen, dark }, say, (img, truth) => {
      const tall = t => Math.abs(t.o - t.c), t = truth.slice(2, -2).reduce((a, b) => Math.abs(tall(b) - body * shape) < Math.abs(tall(a) - body * shape) ? b : a); at = truth.indexOf(t);
      for (let x = Math.round(t.x - pitch); x < t.x + pitch; x++) { const y = -Math.max(t.o, t.c) + tall(t) * (from + (to - from) * ((x - t.x) / body + 0.5)); wash(img, x, y - pen / 2, x + 1, y + pen / 2, c); }
    });
    assert.ok(!got[at].guess, `${say}: nến ${at + 1} hiện rõ mà bị ghi là đoán`);
  }
});

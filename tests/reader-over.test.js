// Bộ đọc ảnh gặp những thứ đè lên nến hay chạm vào nến: chữ, nhãn giá, vạch giá, con trỏ, mũi tên, đường trung bình, cột khối lượng, nến bên cạnh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readChart, ReadError } from '../web/js/core/reader.js';
import { Paint } from '../web/js/core/reader/paint.js';
import { Evidence } from '../web/js/core/reader/evidence.js';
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

test('Paint.#cross(): bỏ qua ô lưới có cột râu x >= w để không cuộn sang cột 0 hàng kế làm nhận nhầm hoặc ghi đè con trỏ thật', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80], dash = [160, 165, 175];
  // p = 14, bw = 8 (q = -3.5, w0 = 4 => left(slot) + w0 = floor(x0 + slot*p + 0.5)).
  // Chọn x0 = 19.6, w = 188 => với slot = 12: x0 + 12*14 = 187.6 < 188 (vẫn lọt vòng lặp #cross),
  // nhưng left(12) + w0 = floor(187.6 - 3.5) + 4 = 184 + 4 = 188 === w (tràn sang cột 0 hàng y + 1!).
  const w = 188, h = 190;
  const makeImage = withRealCrosshair => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) d.set([...bg, 255], i * 4);
    const cs = [];
    for (let slot = 0; slot < 10; slot++) {
      const k = slot % 2 === 0 ? 1 : 2, col = k === 1 ? up : dn;
      const left = Math.floor(19.6 + slot * 14 - 3.5), top = 36 + (slot % 3) * 8, bottom = top + 24;
      for (let y = top; y <= bottom; y++) for (let x = left; x < left + 8; x++) d.set([...col, 255], (y * w + x) * 4);
      // Vẽ râu đúng tại cột left + 4 (w0 = 4) để Paint.#width() chốt w0 = 4.
      for (let y = top - 8; y <= bottom + 8; y++) d.set([...col, 255], (y * w + left + 4) * 4);
      cs.push({ slot, k, top, bottom, high: top - 8, low: bottom + 8, sure: true });
    }
    // Vạch đứt nét ở mép trái ảnh (cột x = 0): ~26 nét dài 3 hàng, bước 7 hàng.
    for (let y = 2; y < h - 4; y++) if (y % 7 < 3) d.set([...dash, 255], (y * w + 0) * 4);
    // Nếu bật, vẽ thêm con trỏ dọc thật trên nến slot = 3 (cột left(3) + 4 = 62): 10 nét dài 4 hàng, bước 10 hàng (ít nét hơn mép trái).
    if (withRealCrosshair) {
      const cx = Math.floor(19.6 + 3 * 14 - 3.5) + 4;
      for (let y = 76; y < 176; y++) if ((y - 76) % 10 < 4) d.set([...dash, 255], (y * w + cx) * 4);
    }
    return new Paint({ w, h, d }, { bg, vivid: [up, dn], gray: [dash] }, {
      band: { y0: 28, y1: 88, others: [] },
      cs,
      grid: { p: 14, x0: 19.6, bw: 8 },
      pair: [up, dn],
      drop: null,
    });
  };

  // Ca 1: Không có con trỏ nào trên nến; vạch đứt ở cột 0 không được cuộn thành veil của ô slot = 12 ngoài mép phải.
  const pNoCross = makeImage(false);
  assert.equal(pNoCross.left(12) + pNoCross.w0, w, 'điều kiện biên: cột râu của slot 12 phải rơi đúng x === w');
  assert.equal(pNoCross.veil, null, 'không có con trỏ trên nến thì veil phải là null, không được đọc tràn từ x === w sang cột 0');

  // Ca 2: Có con trỏ thật trên nến slot = 3; vạch đứt ở cột 0 không được ghi đè veil sang slot = 12 ngoài mép phải.
  const pWithCross = makeImage(true);
  assert.ok(pWithCross.veil !== null, 'phải nhận được con trỏ thật trên nến slot 3');
  assert.equal(pWithCross.veil.slot, 3, 'veil phải giữ đúng slot 3, cấm bị ghi đè bởi slot 12 ngoài mép phải');
});

test('Evidence.#weigh(): không đọc tràn hàng mảng gap khi nến nằm sát mép trái/phải gặp vạch ngang', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80], faint = [50, 90, 70];
  // p = 14, bw = 8 (q = -3.5) => left(slot) = floor(x0 + slot * 14 - 3.5).
  // Đặt x0 = 3.5 => left(0) = 0 (mép trái), left(7) = 98, và chọn w = 106 => left(7) + bw = 106 === w (mép phải).
  const w = 106, h = 110, p = 14, bw = 8, x0 = 3.5, rowY = 50;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...bg, 255], i * 4);
  const cs = [];
  for (let slot = 1; slot <= 6; slot++) {
    const k = slot % 2 === 1 ? 1 : 2, col = k === 1 ? up : dn;
    const left = Math.floor(x0 + slot * p - 3.5), top = 34 + (slot % 2) * 8, bottom = top + 24;
    for (let y = top; y <= bottom; y++) for (let x = left; x < left + bw; x++) d.set([...col, 255], (y * w + x) * 4);
    for (let y = top - 6; y <= bottom + 6; y++) d.set([...col, 255], (y * w + left + 4) * 4);
    cs.push({ slot, k, top, bottom, high: top - 6, low: bottom + 6, sure: true });
  }
  // Vạch giá mờ chạy qua các khe giữa nến ở hàng rowY để Paint.#lines() bật line[i] = 1.
  for (let x = 0; x < w; x++) d.set([...faint, 255], (rowY * w + x) * 4);
  // Nến sát mép trái (slot = 0, L = 0): có mực nến tăng trên hàng rowY, bên phải (x = bw) là nền trống.
  for (let x = 0; x < bw; x++) d.set([...up, 255], (rowY * w + x) * 4);
  for (let x = bw; x < bw + 4; x++) d.set([...bg, 255], (rowY * w + x) * 4);
  // Nến sát mép phải (slot = 7, L + bw = w): có mực nến tăng trên hàng rowY, bên trái (x = L - 1) là nền trống.
  const rightL = Math.floor(x0 + 7 * p - 3.5);
  for (let x = rightL; x < w; x++) d.set([...up, 255], (rowY * w + x) * 4);
  for (let x = rightL - 4; x < rightL; x++) d.set([...bg, 255], (rowY * w + x) * 4);

  const paint = new Paint({ w, h, d }, { bg, vivid: [up, dn], gray: [] }, {
    band: { y0: 26, y1: 82, others: [] },
    cs,
    grid: { p, x0, bw },
    pair: [up, dn],
    drop: null,
  });
  const i = rowY - paint.y0;
  assert.equal(paint.line[i], 1, 'điều kiện đầu vào: hàng rowY phải được nhận là vạch ngang');
  assert.equal(paint.left(0), 0, 'điều kiện biên trái: L === 0');
  assert.equal(paint.left(7) + paint.bw, w, 'điều kiện biên phải: L + bw === w');
  assert.ok(paint.gap[i * w + paint.bw] > 0 && paint.gap[(i - 1) * w + w - 1] > 0, 'mép trái: cột phải và cuối hàng trên là nền trống');
  assert.ok(paint.gap[i * w + rightL - 1] > 0 && paint.gap[(i + 1) * w] > 0, 'mép phải: cột trái và đầu hàng dưới là nền trống');

  const ev = new Evidence(paint);
  for (const [slot, label] of /** @type {const} */ ([[0, 'mép trái'], [7, 'mép phải']])) {
    const k = ev.weigh(slot, paint.left(slot), 1)[1];
    const dOut = /** @type {number} */ (k.out[i + 1]) - /** @type {number} */ (k.out[i]);
    const dBody = /** @type {number} */ (k.body[i + 1]) - /** @type {number} */ (k.body[i]);
    assert.equal(dOut, 0, `${label}: hàng vạch ngang phải xoá điểm dương W và B (out delta = 0)`);
    assert.equal(dBody, 0, `${label}: hàng vạch ngang phải xoá điểm dương W và B (body delta = 0)`);
  }
});

test('Paint.#sheer(): không đọc tràn hàng mảng gap khi con trỏ nằm sát mép phải ảnh (x + side >= w)', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80];
  const dashBare = [140, 145, 155], dashOver = [60, 210, 140];
  // p = 14, bw = 8 (q = -3.5), w0 = w1 = 4 => side = w1 - w0 + 2 = 2.
  // Đặt x0 = 3.5, w = 146 => slot = 10 có left(10) = 140, x = 144 = w - 2 => x + side = 146 === w (tràn sang cột 0 hàng kế!).
  const w = 146, h = 220, p = 14, bw = 8, x0 = 3.5;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...bg, 255], i * 4);
  const cs = [];
  for (let slot = 0; slot < 9; slot++) {
    const k = slot % 2 === 0 ? 1 : 2, col = k === 1 ? up : dn;
    const left = Math.floor(x0 + slot * p - 3.5), top = 40 + (slot % 3) * 8, bottom = top + 24;
    for (let y = top; y <= bottom; y++) for (let x = left; x < left + bw; x++) d.set([...col, 255], (y * w + x) * 4);
    for (let y = top - 6; y <= bottom + 6; y++) d.set([...col, 255], (y * w + left + 4) * 4);
    cs.push({ slot, k, top, bottom, high: top - 6, low: bottom + 6, sure: true });
  }
  const cx = Math.floor(x0 + 10 * p - 3.5) + 4; // 144
  // Vẽ mảng đặc màu xanh lá phủ kín từ x = 140..145 (cột x - side = 142 KHÔNG phải nền trống!) ở y = 10..99.
  for (let y = 10; y < 100; y++) for (let x = cx - 4; x < w; x++) d.set([...up, 255], (y * w + x) * 4);
  // Vẽ vạch con trỏ đứt nét dọc trên cột cx = 144 (mỗi nét dài 8 hàng, bước 16 hàng) đi xuyên qua cả mảng đặc lẫn nền trống.
  for (let y = 4; y < h - 4; y++) if ((y - 4) % 16 < 8) {
    const col = y >= 10 && y < 100 ? dashOver : dashBare;
    d.set([...col, 255], (y * w + cx) * 4);
  }
  const paint = new Paint({ w, h, d }, { bg, vivid: [up, dn], gray: [dashBare] }, {
    band: { y0: 20, y1: 180, others: [] },
    cs,
    grid: { p, x0, bw },
    pair: [up, dn],
    drop: null,
  });
  assert.ok(paint.veil !== null && paint.veil.slot === 10, 'điều kiện đầu vào: phải nhận được con trỏ dọc ở slot 10');
  const side = paint.w1 - paint.w0 + 2;
  assert.ok(cx + side >= w, 'điều kiện biên: x + side phải >= w');
  assert.equal(paint.gap[(50 - paint.y0) * w + cx - side], 0, 'cột bên trái cx - side trong mảng đặc không được là nền trống');
  assert.ok(paint.veil.ink.every(v => v === 0.5), 'cấm đọc tràn sang đầu hàng kế để học màu râu từ mảng đặc; veil.ink phải giữ mức trung tính 0.5');
});

test('Paint.#width(): không đọc tràn col[-1] thành NaN khi nhịp nến lớn (p >= 250) làm lệch tâm dò sát biên', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80];
  // p = 250, bw = 250 => J cũ = ceil(250 * 0.8) + 4 = 204, wide tối đa = 255.
  // Với i = -750 => q = -75 - 1 - 255/2 = -203.5 => shift = 0 cho a = 204 + floor(-203.5) = 0, a - 1 = -1 => col[-1] = undefined => sum = NaN!
  // Đặt thân nến rộng đúng 255 cột ở đúng [X - 204, X + 50] để ứng viên (wide = 255, q = -203.5) là nghiệm tối ưu duy nhất.
  const p = 250, bw = 250, x0 = 260, w = 1200, h = 40;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...bg, 255], i * 4);
  const cs = [];
  for (let slot = 0; slot < 3; slot++) {
    const k = slot % 2 === 0 ? 1 : 2, col = k === 1 ? up : dn;
    const X = Math.floor(x0 + slot * p), L = X - 204, R = L + 255 - 1;
    for (let y = 10; y <= 29; y++) for (let x = L; x <= R; x++) d.set([...col, 255], (y * w + x) * 4);
    cs.push({ slot, k, top: 10, bottom: 29, high: 8, low: 31, sure: true });
  }
  const paint = new Paint({ w, h, d }, { bg, vivid: [up, dn], gray: [] }, {
    band: { y0: 4, y1: 35, others: [] },
    cs,
    grid: { p, x0, bw },
    pair: [up, dn],
    drop: null,
  });
  assert.equal(paint.bw, 255, 'phải xét và chọn đúng bề rộng thật 255 cột thay vì bỏ qua do col[-1] tạo NaN');
  assert.equal(paint.left(0), x0 - 204, 'mép trái nến 0 phải khớp đúng cột thân thật (X - 204)');
});

test('Paint.#volume(): không đọc tràn L + 2 sang cột 0 hàng kế khi bw = 3 và nến chạm mép phải (L = w - 2)', () => {
  const bg = [20, 24, 32], up = [20, 200, 120], dn = [220, 60, 80];
  // Pha đúng 50% mực xanh lá trên nền tối (ink ≈ 0.5, nằm trong (0.15, 0.85)).
  const paleUp = [20, 112, 76];
  // p = 4, bw = 3 => q = 0.5 - 3/2 = -1, left(slot) = floor(x0 + slot*4 - 1).
  // Chọn x0 = 2, last = 7, w = 31 => left(7) = 29 = w - 2 => L + bw - 2 = 30 < w nhưng L + 2 = 31 === w (tràn sang cột 0 hàng kế!).
  const p = 4, bw = 3, x0 = 2, w = 31, h = 80;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...bg, 255], i * 4);
  const cs = [];
  for (let slot = 0; slot <= 6; slot++) {
    const k = slot % 2 === 0 ? 1 : 2, col = k === 1 ? up : dn;
    const L = Math.floor(x0 + slot * p - 1), top = 26 + (slot % 2) * 4, bottom = top + 20;
    for (let y = top; y <= bottom; y++) for (let x = L; x < L + bw; x++) d.set([...col, 255], (y * w + x) * 4);
    for (let y = top - 4; y <= bottom + 4; y++) d.set([...col, 255], (y * w + L + 1) * 4);
    cs.push({ slot, k, top, bottom, high: top - 4, low: bottom + 4, sure: true });
  }
  // Nến cuối bị mép phải cắt tại slot = 7 (L = 29, L + 1 = 30). Không có cột khối lượng ở bất kỳ nến nào nằm trong ảnh.
  cs.push({ slot: 7, k: 1, top: 26, bottom: 46, high: 22, low: 50, sure: false });
  // Vẽ mực xanh nhạt trên cột cuối cùng (x = 30 = L + 1) và cột đầu tiên hàng kế (x = 0).
  for (let y = 12; y <= 60; y++) d.set([...paleUp, 255], (y * w + 30) * 4);
  for (let y = 13; y <= 61; y++) d.set([...paleUp, 255], (y * w + 0) * 4);

  const paint = new Paint({ w, h, d }, { bg, vivid: [up, dn], gray: [] }, {
    band: { y0: 16, y1: 58, others: [] },
    cs,
    grid: { p, x0, bw },
    pair: [up, dn],
    drop: null,
  });
  assert.equal(paint.bw, 3, 'điều kiện đầu vào: bề rộng thân phải giữ đúng bw = 3');
  assert.equal(paint.left(7), w - 2, 'điều kiện biên: nến slot 7 phải có L = w - 2 để L + 2 === w');
  assert.deepEqual(paint.pale[1], [], 'cấm đọc tràn L + 2 sang cột 0 hàng kế để sinh mức cột khối lượng ảo');
});

test('readChart(): người dùng đã tự chỉ màu thì không bị columns(cs) loại bỏ do sai ưu tiên toán tử ở dòng 226', () => {
  const bg = [20, 24, 32], up = [30, 200, 120], dn = [220, 60, 80];
  const w = 220, h = 150, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  // 8 nến: 4 nến tăng (k = 1) có cùng đáy hỗ trợ phẳng y = 110 và chiều cao đa dạng (IQR > 6);
  // 4 nến giảm (k = 2) có đáy khác nhau để qua được candleBand() và chạm đúng columns(cs) tại reader.js:226.
  const bars = [
    { k: 1, top: 96, bot: 108, high: 90, low: 110 },
    { k: 2, top: 92, bot: 114, high: 88, low: 118 },
    { k: 1, top: 76, bot: 108, high: 66, low: 110 },
    { k: 2, top: 72, bot: 110, high: 68, low: 122 },
    { k: 1, top: 58, bot: 108, high: 48, low: 110 },
    { k: 2, top: 60, bot: 104, high: 54, low: 116 },
    { k: 1, top: 88, bot: 108, high: 82, low: 110 },
    { k: 2, top: 86, bot: 116, high: 80, low: 128 },
  ];
  bars.forEach((b, i) => {
    const L = 30 + i * 20, col = b.k === 1 ? up : dn;
    for (let y = b.top; y <= b.bot; y++) for (let x = L; x < L + 11; x++) data.set([...col, 255], (y * w + x) * 4);
    for (let y = b.high; y <= b.low; y++) data.set([...col, 255], (y * w + L + 5) * 4);
  });
  const img = { width: w, height: h, data };
  // Không tự chỉ màu: bộ bảo vệ chống cột khối lượng vẫn phải từ chối.
  assert.throws(() => readChart(img), ReadError, 'không tự chỉ màu thì columns() vẫn phải chặn dãy chung đáy phẳng');
  // Đã tự chỉ màu: phải tôn trọng lựa chọn của người dùng, không được rơi vào nhánh columns(cs).
  const got = readChart(img, null, [up, dn]);
  assert.equal(got.candles.length, 8, 'tự chỉ màu phải đọc đủ 8 nến thay vì bị columns() loại bỏ');
});




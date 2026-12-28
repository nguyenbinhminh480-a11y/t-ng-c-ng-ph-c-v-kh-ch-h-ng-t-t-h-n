// Bộ đọc ảnh gặp những thứ người dùng tự kẻ lên chart: vùng tô trong mờ, nhãn Mua và Bán, vạch đứng, vạch ngang dày, đường chéo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readChart } from '../web/js/core/reader.js';
import { dice, drawChart, market } from './draw-chart.js';
import { GREEN, RED, WHITE, exact, zoom } from './read-chart.js';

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

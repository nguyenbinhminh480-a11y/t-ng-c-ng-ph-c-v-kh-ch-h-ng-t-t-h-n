// Ảnh không phải chart nến, hay vùng khoanh không có nến: bộ đọc phải báo lỗi, không bịa ra nến.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';
import { readChart, ReadError } from '../web/js/core/reader.js';
import { cpu } from './cpu.js';
import { dice, sheet } from './draw-chart.js';
import { ASH, GREEN, INK, RED, SILVER, WHITE, dir, flat, png } from './read-chart.js';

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

test('ảnh chỉ có cột chung một đáy, như riêng ô khối lượng hay biểu đồ cột, thì không thành nến', () => {
  for (const tail of [1, 4, 8]) for (const two of [false, true]) { // tail: càng lớn thì càng nhiều cột lùn tịt bên cạnh vài cột cao
    const rnd = dice(9), cols = Array.from({ length: 40 }, () => ({ tall: Math.max(1, Math.round(200 * rnd() ** tail)), ink: two && rnd() < 0.5 ? RED : GREEN }));
    assert.throws(() => readChart(flat(560, 280, (x, y) => { const c = cols[Math.floor((x - 40) / 12)]; return c && (x - 40) % 12 < 9 && y < 240 && y >= 240 - c.tall ? c.ink : INK; })), ReadError, `mũ ${tail}, ${two ? 'hai màu' : 'một màu'}`);
  }
});

// Người dùng có thể đưa nhầm một tấm ảnh chụp cảnh. Ảnh nhiều hạt từng làm bộ đọc chạy 24 giây, hoặc hiện câu lỗi nội bộ của trình duyệt.
test('ảnh chụp cảnh, ảnh nhiều hạt thì từ chối nhanh bằng lời dễ hiểu', () => {
  const W = 1600, rnd = dice(3), four = [[230, 40, 40], [20, 160, 120], [255, 255, 255], [40, 40, 200]], pick = n => Math.floor(rnd() * n);
  const kinds = [
    ['nhiễu màu', /không giống ảnh chụp màn hình chart/, () => [pick(256), pick(256), pick(256)]], ['chuyển màu', /không giống ảnh chụp màn hình chart/, (x, y) => [x / W * 255, y / W * 255, 128]],
    ['nhiễu bốn màu', /Không đọc được dãy nến/, () => four[pick(4)]], ['chấm thưa', /Không đọc được dãy nến/, () => rnd() < 0.01 ? four[pick(2)] : four[2]],
  ];
  for (const [name, why, color] of kinds) {
    const img = flat(W, W, color), t = cpu();
    assert.throws(() => readChart(img), e => e instanceof ReadError && why.test(e.message), name);
    const took = cpu() - t; assert.ok(took < 4000, `${name}: mất ${Math.round(took)} ms`);
  }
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

// Hình nến vẽ trên canvas: nét theo điểm ảnh thật của màn hình, đúng thân đúng râu, và không thứ gì che mất nến.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FOOT, drawHit, drawLive, ink, resetInk } from '../web/js/ui/draw.js';
import { ticks } from '../web/js/ui/format.js';
import { View } from '../web/js/ui/view.js';

const UP = '#00c087', DOWN = '#f6465d', INK = '#f5f5f7';
// Vẽ lên một canvas giả rồi trả về mọi nét vẽ, theo đúng thứ tự.
function record(draw, { w = 360, h = 132, dpr = 1 } = {}) {
  const ops = [], old = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, devicePixelRatio: globalThis.devicePixelRatio }, path = [];
  const g = { setTransform() {}, setLineDash() {}, clearRect() {}, fillText(text, x, y) { ops.push({ text, x, y }); }, beginPath() { path.length = 0; }, moveTo(x, y) { path.push([x, y]); }, lineTo(x, y) { path.push([x, y]); }, stroke() { ops.push({ line: [...path], color: this.strokeStyle }); }, fillRect(x, y, w, h) { ops.push({ x, y, w, h, color: this.fillStyle, alpha: this.globalAlpha ?? 1 }); } };
  const vars = { '--up': UP, '--down': DOWN, '--ink': INK, '--veil': '#17171b', '--soft': '#8e929b', '--line-hi': '#35353e', '--panel': '#0a0a0c' };
  Object.assign(globalThis, { devicePixelRatio: dpr, document: { documentElement: { dataset: {} }, body: { append() {} } }, getComputedStyle: () => ({ getPropertyValue: n => vars[n] ?? '' }) });
  try { draw({ clientWidth: w, clientHeight: h, getContext: () => g }); } finally { Object.assign(globalThis, old); }
  return ops;
}
// Nến ngẫu nhiên nhưng lặp lại được. n nến, giá nguyên.
const market = (n, seed = 7) => { let s = seed, p = 50000; const dice = () => (s = s * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff; return Array.from({ length: n }, () => { const o = p, c = p = Math.round(o + (dice() - 0.5) * 400); return [o, Math.max(o, c) + Math.round(dice() * 150), Math.min(o, c) - Math.round(dice() * 150), c]; }).flat(); };
const bars = ops => ops.filter(o => o.color === UP || o.color === DOWN);
const rowsOf = px => Array.from({ length: px.length / 4 }, (_, i) => ({ t: i * 300000, px: px.slice(4 * i, 4 * i + 4) }));

test('nến nào cũng khít vào điểm ảnh thật của màn hình, và râu đứng đúng giữa thân', () => {
  for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3]) for (const n of [1, 5, 20, 40, 100]) for (const w of [289, 365, 700]) {
    const px = market(2 * n, n + w), at = `${n} nến, rộng ${w}, màn ×${dpr}`, k = Math.min(3, dpr);
    const hit = { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n) }, live = { rows: rowsOf(px), form: market(1, 5), n, more: n }, views = [new View(), new View(), new View()]; // như lúc đầu; thu cho thấy trọn; vuốt lệch đi một quãng lẻ
    const all = views.flatMap((view, v) => [c => drawHit(c, hit, market(n, 3), view), c => drawLive(c, live, view)].map(draw => { const paint = () => record(draw, { w, dpr }); view.reset(); paint(); if (v === 1) view.zoom(1e-9, 0); if (v === 2) { view.zoom(1.37, 100); view.pan(41.7); } return { ops: paint(), count: v === 1 ? 2 * n : Math.min(2 * n, Math.floor(view.vis) - 3) }; }));
    for (const { ops, count } of all) {
      const all = bars(ops); assert.ok(all.length >= 2 * count, `${at}: chỉ vẽ ${all.length / 2} trong ${count} nến`);
      for (const b of all) for (const v of [b.x, b.y, b.w, b.h]) assert.ok(Math.abs(v * k - Math.round(v * k)) < 1e-6 && Number.isFinite(v), `${at}: cạnh nến rơi vào giữa hai điểm ảnh (${(v * k).toFixed(3)})`);
      for (let j = 0; j < all.length; j += 2) { // mỗi nến: râu rồi tới thân
        const [wick, body] = [all[j], all[j + 1]], off = Math.abs(wick.x + wick.w / 2 - body.x - body.w / 2) * k;
        assert.ok(off < 1e-6 || (off < 0.51 && body.w * k < 3.01), `${at}: râu lệch ${off.toFixed(2)} điểm ảnh`);
        assert.ok(body.y >= wick.y - 1e-6 && wick.w <= body.w, `${at}: râu phải bao lấy thân`);
      }
    }
  }
});

test('đường của mẫu nằm dưới nến, không che mất dáng cây nào; mẫu một nến thì khung của nó nằm đúng giữa cây khớp', () => {
  for (const n of [2, 5, 40]) {
    const px = market(2 * n, n), ops = record(c => drawHit(c, { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n) }, market(n, 9)), { dpr: 3 }), line = ops.findIndex(o => o.line && o.color === INK);
    assert.equal(ops[line].line.length, n); assert.ok(line < ops.findIndex(o => o.color === UP || o.color === DOWN), `${n} nến: đường mẫu vẽ sau thì đè lên nến`);
  }
  for (const dpr of [1, 2, 3]) for (const w of [289, 365, 701]) {
    const ops = record(c => drawHit(c, { n: 1, ahead: 1, px: market(1, 4), after: market(1, 6), realPrice: true }, market(1, 8)), { w, dpr }), [, body] = bars(ops), frame = ops.find(o => o.line && o.color === INK).line.map(p => p[0]);
    assert.ok(Math.abs((Math.min(...frame) + Math.max(...frame)) / 2 - body.x - body.w / 2) < 1e-6, `rộng ${w}, màn ×${dpr}: khung mẫu lệch khỏi cây nến`);
  }
});

test('chữ "sau đó" không nằm đè lên nến: góc trên vướng thì xuống góc dưới', () => {
  let low = 0;
  for (const n of [1, 5, 20, 40, 100]) for (let seed = 1; seed <= 60; seed++) {
    const px = market(2 * n, seed), ops = record(c => drawHit(c, { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n) }, market(n, 3))), [label] = ops.filter(o => o.text), all = bars(ops);
    const covered = y => all.some(b => b.x + b.w > label.x && b.x < label.x + 37 && b.y + b.h > y - 11 && b.y < y + 3); // chữ cao 14, rộng 37
    assert.equal(label.text, 'sau đó'); low += label.y > 66; assert.ok(!covered(label.y) || (covered(15) && covered(126)), `${n} nến, lượt ${seed}: nến đè lên chữ ở độ cao ${label.y}`);
  }
  assert.ok(low > 10 && low < 150, `góc trên trống thì cứ ở góc trên (${low} trong 300 lần phải xuống dưới)`);
});

test('mẫu dài hơn khổ hình: nến nào đang thấy cũng vẽ đủ, không cây nào lấn xuống hàng giờ và dải thu nhỏ, và dải thu nhỏ chỉ đúng chỗ đang xem', () => {
  for (const [w, n] of [[262, 60], [374, 100], [374, 300], [607, 700]]) {
    const px = market(2 * n, n), hit = { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n), odd: [0, n - 1], store: { timeOf: (tf, i) => i * 3600000 }, tf: '1h', i: 4000 }, view = new View(), paint = () => record(c => drawHit(c, hit, market(n, 3), view), { w, h: 172, dpr: 3 }); paint();
    for (const go of [() => {}, () => view.pan(77.3), () => view.pan(1e6), () => view.pan(-1e6), () => view.zoom(2.1, 50)]) {
      go(); const ops = paint(), all = bars(ops), at = `${n} nến, rộng ${w}, từ ô ${view.left.toFixed(1)}`; assert.ok(all.length >= 2 * Math.floor(view.vis - 1) && all.length <= 2 * (view.vis + 2), `${at}: vẽ ${all.length / 2} nến, khung nhìn thấy ${view.vis.toFixed(1)}`);
      for (const b of all) assert.ok(b.y >= 0 && b.y + b.h <= 172 - FOOT + 1e-6, `${at}: nến tràn xuống chân hình`); assert.ok(Math.min(...all.map(b => b.y)) < 8 && Math.max(...all.map(b => b.y + b.h)) > 172 - FOOT - 8, `${at}: trục giá phải ôm khít những nến đang thấy`);
      const box = ops.findLast(o => o.color === INK && o.alpha < 1), share = (view.left + view.vis / 2) / (2 * n); assert.ok(box.y === 172 - 22 && box.x >= -1e-6 && box.x + box.w <= w + 1e-6 && Math.abs((box.x + box.w / 2) / w - share) < 0.02, `${at}: ô sáng ở ${((box.x + box.w / 2) / w).toFixed(3)}, đang xem ${share.toFixed(3)}`);
      const hours = ops.filter(o => /\d/.test(o.text ?? '')); assert.ok(hours.length >= 1 && hours.every(o => o.x > 0 && o.x < w && o.y > 172 - FOOT), `${at}: hàng giờ`); for (const [a, b] of hours.slice(1).map((o, k) => [hours[k].x, o.x])) assert.ok(b - a > 60, `${at}: hai mốc giờ sát nhau quá`);
      const odd = ops.filter(o => o.color === '#8e929b' && o.h === 3).length; assert.equal(odd, [0, n - 1].filter(j => j >= Math.floor(view.left) && j < Math.ceil(view.left + view.vis)).length, `${at}: vạch nến khác dáng`);
    }
  }
});

test('vuốt thì nến trượt đi nguyên khối: mỗi cây dời đúng bấy nhiêu điểm ảnh, không cây nào béo lên hay gầy đi', () => {
  const n = 200, px = market(2 * n, 5).map((v, j) => [100, 130, 70, 110][j % 4]), hit = { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n) }, view = new View(), paint = () => bars(record(c => drawHit(c, hit, market(n, 3), view), { w: 374, h: 172, dpr: 3 })).filter((b, k) => k % 2); paint(); // mọi cây giống hệt nhau nên trục giá đứng yên
  for (let k = 0; k < 40; k++) { const was = paint(), left = Math.round(view.left * view.step * 3); view.pan(-1.234); const now = paint(), by = (Math.round(view.left * view.step * 3) - left) / 3, both = was.filter(b => b.x - by > 0 && b.x - by < 360); assert.ok(both.length > 50); for (const b of both) assert.ok(now.some(c => Math.abs(c.x - (b.x - by)) < 1e-6 && Math.abs(c.w - b.w) < 1e-6), `lượt ${k}: một cây nến dời lệch với cả hàng`); }
});

test('nến trực tiếp: ghi giá cao nhất, thấp nhất của đúng những nến đang thấy; nến trước mẫu mờ đi bằng một lớp phủ, vuốt về quá khứ thì sáng lại', () => {
  const rows = rowsOf(market(900, 21)), view = new View(), paint = () => record(c => drawLive(c, { rows, form: rows.at(-1).px, n: 60, more: 18, first: 5000, digits: 2 }, view), { w: 380, h: 274, dpr: 3 }); const veil = ops => ops.filter(o => o.color === '#17171b' && o.x === 0 && o.alpha < 1).map(o => o.alpha)[0] ?? 0;
  let last = veil(paint()); assert.ok(Math.abs(last - 0.55) < 1e-9, `lớp phủ lúc đầu ${last}`); assert.ok(bars(paint()).every(b => b.alpha === 1), 'nến vẽ bằng màu trong suốt thì râu hằn sọc giữa thân');
  for (let k = 0; k < 12; k++) {
    const ops = paint(), seen = rows.slice(Math.ceil(view.left) - 5000, Math.floor(view.left + view.vis) - 5000), say = v => (v / 100).toLocaleString('vi-VN', { minimumFractionDigits: 2 }), shown = ops.map(o => o.text).filter(Boolean);
    for (const v of [Math.max(...seen.map(r => r.px[1])), Math.min(...seen.map(r => r.px[2]))]) assert.ok(shown.includes(say(v)), `lượt ${k}: phải ghi ${say(v)}, chỉ thấy ${shown.join(' ')}`);
    assert.ok(veil(ops) <= last + 1e-9, 'càng về quá khứ càng phải sáng'); last = veil(ops); view.pan(90);
  }
  assert.equal(last, 0, 'mẫu đã ra khỏi hình thì mọi nến sáng như nhau');
});

test('mốc giờ dưới hình: giờ chẵn theo giờ máy người xem, đầu ngày ghi ngày, nến từ 1 ngày theo ngày UTC; thưa đủ để chữ không dính nhau', () => {
  const zone = process.env.TZ; process.env.TZ = 'Asia/Ho_Chi_Minh'; const H = 3600000, D = 24 * H, t0 = Date.UTC(2026, 11, 20), at = (step, need, count = 400) => ticks(0, count, i => t0 + i * step, need);
  try {
    assert.deepEqual(at(H, 11, 40).map(([i, s]) => [new Date(t0 + i * H + 7 * H).toISOString().slice(11, 16), s]), [['12:00', '12:00'], ['00:00', '21/12'], ['12:00', '12:00']], '7 giờ sáng giờ Việt Nam là 0 giờ UTC');
    assert.deepEqual(at(5 * 60000, 11, 60).map(x => x[1]), ['08:00', '09:00', '10:00', '11:00']); assert.deepEqual(at(D, 11, 60).map(x => x[1]), ['01/2027', '02/2027'], 'nến ngày, chật: đầu mỗi tháng'); assert.deepEqual(at(D, 6, 60).map(x => x[1]), ['21/12', '28/12', '04/01', '11/01', '18/01', '25/01', '01/02', '08/02', '15/02'], 'nến ngày: đầu mỗi tuần');
    assert.deepEqual(ticks(0, 40, i => Date.UTC(2024, i, 1), 11).map(x => x[1]), ['2025', '2026', '2027'], 'nến tháng'); assert.deepEqual(at(7 * D, 11, 60).map(x => x[1]), ['01/2027', '04/2027', '07/2027', '10/2027', '01/2028']);
    for (const step of [60000, 5 * 60000, 15 * 60000, H, 4 * H, 12 * H, D, 3 * D, 7 * D]) for (const need of [2, 7, 11, 25, 60]) { const all = at(step, need, 900); assert.ok(all.length > 2, `${step / 60000} phút, cách ${need}`); for (let k = 2; k < all.length; k++) assert.ok(all[k][0] - all[k - 1][0] >= need * 0.9, `${step / 60000} phút, cần cách ${need} nến mà hai mốc cách ${all[k][0] - all[k - 1][0]}`); }
    assert.deepEqual(ticks(5, 6, () => 0, 10), []); assert.deepEqual(ticks(5, 5, () => 0, 10), []);
    assert.deepEqual(ticks(0, 10, () => t0, 5), [], 'mốc phẳng (each=0) phải trả rỗng');
    assert.deepEqual(ticks(0, 10, i => t0 - i * H, 5), [], 'mốc ngược chiều (each<0) phải trả rỗng');
    assert.deepEqual(ticks(0, 10, () => Number.NaN, 5), [], 'mốc NaN không được ném RangeError');
    assert.deepEqual(ticks(0, 10, i => t0 + i * H, 0), [], 'need<=0 phải trả rỗng');
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('máy để nền sáng mà trang vẫn nền tối thì màu dự phòng của hình vẽ cũng phải là màu nền tối', () => {
  const old = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, matchMedia: globalThis.matchMedia };
  Object.assign(globalThis, { document: { documentElement: { dataset: {} }, body: { append() {} } }, getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: q => ({ matches: q.includes('light') }) });
  try { assert.deepEqual(ink(['--bg', '--ink']), ['#000000', '#f5f5f7']); } finally { Object.assign(globalThis, old); }
});

test('ink() đệm bảng màu CSS theo giao diện: 20 lần gọi chỉ hỏi getComputedStyle một lần, đổi theme hay gọi resetInk() thì nạp lại ngay', () => {
  const old = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, matchMedia: globalThis.matchMedia };
  let calls = 0;
  let theme = 'dark';
  const doc = { documentElement: { dataset: { get theme() { return theme; } } } };
  const fakeStyle = () => {
    calls++;
    return {
      getPropertyValue: name => (
        theme === 'light'
          ? (name === '--bg' ? '#ffffff' : '#111111')
          : (name === '--bg' ? '#000000' : '#f5f5f7')
      ),
    };
  };
  Object.assign(globalThis, { document: doc, getComputedStyle: fakeStyle, matchMedia: () => ({ matches: false }) });
  try {
    resetInk();
    for (let i = 0; i < 20; i++) {
      assert.deepEqual(ink(['--bg', '--ink']), ['#000000', '#f5f5f7']);
    }
    assert.equal(calls, 1, '20 lần vẽ cùng giao diện chỉ được gọi getComputedStyle 1 lần');

    theme = 'light';
    assert.deepEqual(ink(['--bg', '--ink']), ['#ffffff', '#111111']);
    assert.equal(calls, 2, 'đổi data-theme phải tự làm mới bộ đệm màu');

    resetInk();
    assert.deepEqual(ink(['--bg', '--ink']), ['#ffffff', '#111111']);
    assert.equal(calls, 3, 'resetInk() phải buộc đọc lại getComputedStyle');
  } finally {
    resetInk();
    Object.assign(globalThis, old);
  }
});

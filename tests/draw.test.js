// Hình nến vẽ trên canvas: nét theo điểm ảnh thật của màn hình, đúng thân đúng râu, và không thứ gì che mất nến.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawHit, drawLive, ink } from '../web/js/ui/draw.js';

const UP = '#00c087', DOWN = '#f6465d', INK = '#f5f5f7';
// Vẽ lên một canvas giả rồi trả về mọi nét vẽ, theo đúng thứ tự.
function record(draw, { w = 360, h = 132, dpr = 1 } = {}) {
  const ops = [], old = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, devicePixelRatio: globalThis.devicePixelRatio }, path = [];
  const g = { setTransform() {}, setLineDash() {}, clearRect() {}, fillText(text, x, y) { ops.push({ text, x, y }); }, beginPath() { path.length = 0; }, moveTo(x, y) { path.push([x, y]); }, lineTo(x, y) { path.push([x, y]); }, stroke() { ops.push({ line: [...path], color: this.strokeStyle }); }, fillRect(x, y, w, h) { ops.push({ x, y, w, h, color: this.fillStyle }); } };
  const vars = { '--up': UP, '--down': DOWN, '--ink': INK, '--veil': '#17171b', '--soft': '#8e929b', '--line-hi': '#35353e', '--panel': '#0a0a0c' };
  Object.assign(globalThis, { devicePixelRatio: dpr, document: { documentElement: { dataset: {} }, body: { append() {} } }, getComputedStyle: () => ({ getPropertyValue: n => vars[n] ?? '' }) });
  try { draw({ clientWidth: w, clientHeight: h, getContext: () => g }); } finally { Object.assign(globalThis, old); }
  return ops;
}
// Nến ngẫu nhiên nhưng lặp lại được. n nến, giá nguyên.
const market = (n, seed = 7) => { let s = seed, p = 50000; const dice = () => (s = s * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff; return Array.from({ length: n }, () => { const o = p, c = p = Math.round(o + (dice() - 0.5) * 400); return [o, Math.max(o, c) + Math.round(dice() * 150), Math.min(o, c) - Math.round(dice() * 150), c]; }).flat(); };
const bars = ops => ops.filter(o => o.color === UP || o.color === DOWN);

test('nến nào cũng khít vào điểm ảnh thật của màn hình, và râu đứng đúng giữa thân', () => {
  for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3]) for (const n of [1, 5, 20, 40, 100]) for (const w of [289, 365, 700]) {
    const px = market(2 * n, n + w), at = `${n} nến, rộng ${w}, màn ×${dpr}`, k = Math.min(3, dpr);
    for (const ops of [record(c => drawHit(c, { n, ahead: n, px: px.slice(0, 4 * n), after: px.slice(4 * n) }, market(n, 3)), { w, dpr }), record(c => drawLive(c, px.slice(0, 4 * n), px.slice(4 * n), market(1, 5)), { w, dpr })]) {
      const all = bars(ops); assert.ok(all.length >= 4 * n, `${at}: thiếu nến`);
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

test('máy để nền sáng mà trang vẫn nền tối thì màu dự phòng của hình vẽ cũng phải là màu nền tối', () => {
  const old = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, matchMedia: globalThis.matchMedia };
  Object.assign(globalThis, { document: { documentElement: { dataset: {} }, body: { append() {} } }, getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: q => ({ matches: q.includes('light') }) });
  try { assert.deepEqual(ink(['--bg', '--ink']), ['#000000', '#f5f5f7']); } finally { Object.assign(globalThis, old); }
});

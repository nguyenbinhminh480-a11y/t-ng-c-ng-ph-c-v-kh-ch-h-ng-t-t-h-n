// Nến giả có hạt giống cho bộ kiểm định 0/1: biên độ theo đợt, râu, khối lượng, giờ giống nến thật, còn chiều từng nến do luật của bài kiểm quyết định.
import { dice } from '../bench/kho.mjs';

const BARS = 960;
/** Xác suất nến này tăng khi muốn đi theo hướng way (dương là tăng) với xác suất p. */
const lean = (way, p) => (way > 0 ? p : way < 0 ? 1 - p : 0.5);
const sign = (s, back) => (s.k >= back ? 2 * s.bits[s.k - back] - 1 : 0);
/** Tích chiều của các nến cách đây vài nến: 0 khi chưa đủ nến. */
const product = (s, lags) => lags.reduce((p, k) => p * sign(s, k), 1);
const runLength = s => { let n = 1; while (n < s.k && s.bits[s.k - 1 - n] === s.bits[s.k - 1]) n++; return n; };
const hourOf = s => Math.floor(s.t[s.k] / 36e5);
const coin = s => (s.memo.side ??= s.roll() < 0.5 ? 1 : -1);
const quarter = s => Math.floor((s.t[s.k] % 36e5) / s.step);
const pick = (s, from, room) => (s.memo.at ??= from + Math.floor(s.roll() * room));

/** Mỗi kiểu lệch là luật cho xác suất nến tăng, và là thứ bài kiểm định cùng số hiệu được dựng ra để bắt. */
export const BIASES = {
  73: s => { const at = pick(s, 50, BARS - 120); return s.k > at && s.k < at + 19 ? lean(sign(s, 1), 1) : 0.5; },
  74: s => (s.k > 5 && runLength(s) >= 5 ? lean(sign(s, 1), 0.2) : 0.5),
  75: s => lean(sign(s, 37), 0.59),
  76: s => lean(sign(s, 143), 0.6),
  77: s => { const seen = s.memo.seen ??= new Map(); seen.set(s.t[s.k], s.k); const day = seen.get(s.t[s.k] - 864e5); return day === undefined ? 0.5 : lean(2 * s.bits[day] - 1, 0.57); },
  78: s => (s.k % 13 === 4 ? 0.88 : 0.468),
  79: s => lean(sign(s, 1), 0.5 + 0.16 * Math.sin(2 * Math.PI * s.k / 11.3)),
  80: s => (hourOf(s) % 24 === (s.memo.hour ??= Math.floor(s.roll() * 24)) ? 0.83 : 0.485),
  81: s => (s.tf === 5 ? (quarter(s) ? 0.477 : 0.75) : (quarter(s) ? 0.457 : 0.63)),
  82: s => lean(sign(s, 1), s.tf === 5 ? (quarter(s) ? 0.523 : 0.25) : (quarter(s) ? 0.543 : 0.37)),
  83: s => lean(sign(s, 1), hourOf(s) % 24 === (s.memo.hour ??= Math.floor(s.roll() * 24)) ? 0.17 : 0.515),
  84: s => lean(product(s, [1, 2, 3, 4]), 0.57),
  85: s => lean(product(s, [1, 2, 3, 4, 5]), 0.57),
  86: s => lean(product(s, [5, 13]), 0.6),
  87: s => lean(product(s, [2, 5, 7]), 0.6),
  88: s => { const m = s.memo; if (!m.left) { m.left = 40 + Math.floor(s.roll() * 50); m.way = m.way === 1 ? -1 : 1; } m.left--; return lean(sign(s, 1) * m.way, 0.61); },
  89: s => (s.k >= BARS - 32 ? lean(coin(s), 0.8) : 0.5),
  90: s => (s.k >= BARS - 32 ? lean(sign(s, 1) * coin(s), 0.8) : 0.5),
  91: s => { const q = s.k ? s.bodyRank[s.k - 1] : 1; return lean(sign(s, 1), q < 1 / 3 ? 0.58 : q < 2 / 3 ? 0.42 : 0.5); },
  92: s => { if (s.k < 22) return 0.5; const top = Math.max(...s.h.subarray(s.k - 21, s.k - 1)), low = Math.min(...s.l.subarray(s.k - 21, s.k - 1)), close = s.c[s.k - 1]; return lean(sign(s, 1), close > top || close < low ? 0.64 : 0.475); },
  93: s => { if (s.k < 50) return 0.5; const mean = s.c.subarray(s.k - 50, s.k).reduce((a, b) => a + b, 0) / 50; return 0.5 - 0.08 * Math.tanh(Math.log(s.c[s.k - 1] / mean) / s.size / 2.5); },
  94: s => { const hour = hourOf(s), m = s.memo; if (hour !== m.hour) { m.hour = hour; m.open = s.k ? s.c[s.k - 1] : s.open; return 0.5; } return lean(s.c[s.k - 1] - m.open, 0.445); },
  95: s => {
    const m = s.memo, hour = hourOf(s);
    if (hour !== m.hour) { // cả giờ được tung lại tới khi nến giờ này ngược màu nến giờ trước
      m.was = Math.sign(m.sum ?? 0); m.hour = hour; m.sum = 0; m.from = s.k;
      let end = s.k; while (end < BARS && Math.floor(s.t[end] / 36e5) === hour) end++;
      const want = s.roll() < 0.7 ? -m.was : m.was;
      for (let tries = 0; tries < 200; tries++) { m.plan = Array.from({ length: end - s.k }, () => (s.roll() < 0.5 ? 1 : -1)); if (!want || Math.sign(m.plan.reduce((a, way, i) => a + way * s.body[s.k + i], 0)) === want) break; }
    }
    const way = m.plan[s.k - m.from]; m.sum += way * s.body[s.k]; return way > 0 ? 1 : 0;
  },
  96: s => (s.k ? (s.volRank[s.k - 1] > 0.75 ? 0.66 : 0.447) : 0.5),
  97: s => { if (!s.k) return 0.5; const near = s.c[s.k - 1] / s.round, off = near - Math.round(near); return Math.abs(off) < 0.15 ? lean(off, 0.6) : 0.5; },
  98: s => (s.k > 1 && s.bits[s.k - 1] !== s.bits[s.k - 2] ? lean(sign(s, 1), s.body[s.k - 1] > s.body[s.k - 2] ? 0.59 : 0.41) : 0.5),
  99: s => (s.k > 1 ? lean(sign(s, 2), s.h[s.k - 1] <= s.h[s.k - 2] && s.l[s.k - 1] >= s.l[s.k - 2] ? 0.68 : 0.467) : 0.5),
  100: s => (s.k < 20 ? 0.5 : lean(sign(s, 1), s.body.subarray(s.k - 20, s.k).reduce((a, b) => a + b, 0) > s.calm ? 0.42 : 0.58)),
};

/** Thứ hạng 0..1 của từng số trong cả dãy. */
function rank(list) {
  const order = Array.from(list, (_, i) => i).sort((a, b) => list[a] - list[b]), out = new Float64Array(list.length);
  order.forEach((i, at) => { out[i] = at / list.length; });
  return out;
}
/** Biên độ, râu, khối lượng, giờ của một chuỗi; shape() thay được bằng nến thật khi đo trong tests/bench. */
function invent(roll, tf) {
  const gauss = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll()), blank = () => new Float64Array(BARS);
  const out = { t: blank(), body: blank(), up: blank(), down: blank(), v: blank(), open: 9e6 * (1 + roll()) };
  let time = Date.UTC(2026, 0, 5) + Math.floor(roll() * 96) * 9e5, wave = 0;
  for (let k = 0; k < BARS; k++, time += tf * 6e4) {
    if (roll() < 0.02) time += tf * 6e4; // nến đứng giá đã bị bỏ khỏi chuỗi
    wave = 0.97 * wave + 0.15 * gauss();
    out.t[k] = time; out.body[k] = 1e-3 * Math.exp(wave) * (Math.abs(gauss()) + 0.05);
    out.up[k] = -4e-4 * Math.exp(wave) * Math.log(1 - roll()); out.down[k] = -4e-4 * Math.exp(wave) * Math.log(1 - roll());
    out.v[k] = 100 * Math.exp(0.8 * wave + 0.5 * gauss());
  }
  return out;
}

/** -> { t, o, h, l, c, v, bits }: 960 nến có màu, nến sau mở ở giá đóng của nến trước. Cùng hạt giống thì cùng chuỗi.
 * @param {number} seed @param {{ rule?: (s: object) => number, tf?: number, shape?: object }} [opts] */
export function chain(seed, { rule = () => 0.5, tf = 5, shape } = {}) {
  const roll = dice(seed), { t, body, up, down, v, open } = shape ?? invent(roll, tf), blank = () => new Float64Array(BARS);
  const rolling = Array.from({ length: BARS - 20 }, (_, i) => body.subarray(i, i + 20).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const grid = 10 ** Math.floor(Math.log10(open * 0.01)), round = [5, 2, 1].map(x => x * grid).find(x => x <= open * 0.01);
  const s = { k: 0, tf, step: tf * 6e4, t, v, body, open, round, roll, memo: {}, bits: new Uint8Array(BARS), o: blank(), h: blank(), l: blank(), c: blank(), bodyRank: rank(body), volRank: rank(v), size: Math.sqrt(body.reduce((a, b) => a + b * b, 0) / BARS), calm: rolling[rolling.length >> 1] };
  for (let price = open; s.k < BARS; s.k++) {
    const { k } = s, rises = roll() < rule(s), next = price * Math.exp(rises ? body[k] : -body[k]);
    s.bits[k] = rises ? 1 : 0; s.o[k] = price; s.c[k] = next; s.h[k] = Math.max(price, next) * (1 + up[k]); s.l[k] = Math.min(price, next) * (1 - down[k]);
    price = next;
  }
  const { o, h, l, c, bits } = s;
  return { t, o, h, l, c, v, bits };
}

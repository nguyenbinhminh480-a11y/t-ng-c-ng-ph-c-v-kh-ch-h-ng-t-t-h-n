// Bối cảnh của một đoạn nến: mười ba tín hiệu, đọc ở nến cuối của đoạn. Cùng một hình nến mà nằm giữa kênh giá lặng với vừa quét đỉnh hôm trước
// là hai chuyện khác nhau, nên khi mẫu là nến đang chạy thì đoạn nào lệch tín hiệu bị bớt điểm, xem score.js.
//
// Tín hiệu chỉ tính từ nến cuối đoạn, tối đa LEAD nến đứng trước nó, và đỉnh đáy những phiên 8 giờ đã đóng: không bao giờ nhìn nến đứng sau.
// Không đọc được (đầu dãy, khung nến không có khái niệm đó) thì là null, không đoán. Số nào cũng là tỉ lệ nên không phụ thuộc đơn vị giá,
// riêng mốc số tròn cần giá là số nguyên của 10^-k USD, như trong kho.
import { slot, timeOf } from './frame.js';

export const LEAD = 100;
const LOOK = 14, MIN = 6e4, H8 = 480 * MIN, DAY = 1440 * MIN;
// Hai khung lớn hơn để xem nến đang ở khúc nào của chúng, và giờ mở nến của các khung đó. Tuần mở thứ Hai; step 0 là khung tháng.
export const UPPER = { '1m': ['5m', '15m'], '3m': ['15m', '1h'], '5m': ['15m', '1h'], '15m': ['1h', '4h'], '30m': ['1h', '4h'], '1h': ['4h', '1d'], '2h': ['8h', '1d'], '4h': ['1d', '1w'], '6h': ['1d', '1w'], '8h': ['1d', '1w'], '12h': ['1d', '1w'], '1d': ['1w', '1M'] };
const GRIDS = { '5m': { start: 0, step: 5 * MIN }, '15m': { start: 0, step: 15 * MIN }, '1h': { start: 0, step: 60 * MIN }, '4h': { start: 0, step: 240 * MIN }, '8h': { start: 0, step: H8 }, '1d': { start: 0, step: DAY }, '1w': { start: 4 * DAY, step: 7 * DAY }, '1M': { start: 0, step: 0 } };

// Chỗ đứng của một dãy nến khung tf: nến thứ first của lưới { start, step } nằm đầu dãy. eight: { start, px } những phiên 8 giờ đã đóng, không có thì thôi.
export function place({ tf, start, step, first = 0, eight = null }) {
  const grid = { start, step };
  return { step, eight, ups: (UPPER[tf] ?? []).map(k => GRIDS[k]), time: i => timeOf(grid, first + i) };
}
// Trong các phiên { start, px }, chỉ những phiên mà nến mở trong [from, to) cần tới: từ đầu ngày hôm trước.
export function nearby({ start, px }, from, to) {
  const a = Math.max(0, Math.floor((from - start) / H8) - 5);
  return { start: start + a * H8, px: px.slice(4 * a, 4 * Math.ceil((to - start) / H8)) };
}

const near = (a, b, d) => Math.abs(a - b) <= d, times = (a, b, k) => a <= k * b && b <= k * a, equal = (a, b) => a === b;
const at = (c, H, L) => H > L ? (c - L) / (H - L) : 0.5;
// Nến so với đỉnh H và đáy L có từ trước. 0: nằm trong. 1, 2: quét đỉnh, quét đáy, tức là râu vượt ra rồi đóng trở vào; quét cả hai thì tính đầu ở xa giá đóng. 3, 4: đóng hẳn trên đỉnh, dưới đáy.
const side = (px, e, H, L) => {
  const h = px[4 * e + 1], l = px[4 * e + 2], c = px[4 * e + 3];
  return c > H ? 3 : c < L ? 4 : h > H && (l >= L || c - L <= H - c) ? 1 : l < L ? 2 : 0;
};
// Tổng biên độ của n nến đứng trước nến e.
function span(px, e, n) { let s = 0; for (let j = 4 * (e - n); j < 4 * e; j += 4) s += px[j + 1] - px[j + 2]; return s; }

// Nến khung lớn chứa nến e, tính tới lúc nến e đóng: đang ở cây con thứ k trong m cây, tăng hay giảm (dir), giá đứng đâu trong biên độ đã đi (at).
const level = (a, k, m) => Math.abs(a.k * m - k * a.m) * 6 <= a.m * m; // lệch không quá một phần sáu nến lớn
const upper = n => ({
  at(px, e, { ups: { [n]: up }, step, time }, want) {
    if (!up) return null;
    const t = time(e), s = slot(up, t), open = timeOf(up, s), k = (t - open) / step + 1, m = (timeOf(up, s + 1) - open) / step;
    if (k > e + 1 || (want && !level(want, k, m))) return null; // dãy không có đủ nến con, hoặc chắc chắn lệch rồi thì khỏi tính tiếp
    let H = -Infinity, L = Infinity;
    for (let j = 4 * (e - k + 1); j <= 4 * e; j += 4) { if (px[j + 1] > H) H = px[j + 1]; if (px[j + 2] < L) L = px[j + 2]; }
    const c = px[4 * e + 3];
    return { k, m, dir: Math.sign(c - px[4 * (e - k + 1)]), at: at(c, H, L) };
  },
  same: (a, b) => level(a, b.k, b.m) && a.dir === b.dir && near(a.at, b.at, 0.25),
});
// Đỉnh và đáy của n phiên 8 giờ liền trước: 3 phiên là cả ngày hôm trước, 1 là phiên trước. Chỉ có nghĩa với nến ngắn hơn, tới độ dài most.
const last = (n, most) => ({
  at(px, e, { eight, step, time }) {
    if (!eight || !step || step > most) return null;
    const j = (Math.floor(time(e) / (n * H8)) - 1) * n - eight.start / H8;
    if (j < 0 || 4 * (j + n) > eight.px.length) return null;
    let H = -Infinity, L = Infinity;
    for (let k = 4 * j; k < 4 * (j + n); k += 4) { if (eight.px[k + 1] > H) H = eight.px[k + 1]; if (eight.px[k + 2] < L) L = eight.px[k + 2]; }
    return side(px, e, H, L);
  }, same: equal,
});

// Mỗi tín hiệu: at đọc nó ở nến e, same nói hai bên có khớp không. Xếp theo thứ tự xét: cái rẻ và loại được nhiều đứng trước.
const SIGNALS = {
  // Giờ nến đóng, tính bằng phút trong ngày UTC. Khớp khi cách nhau không quá 2 giờ.
  hour: { at: (px, e, { step, time }) => step && step <= 240 * MIN ? (time(e) + step) % DAY / MIN : null, same: (a, b) => { const d = Math.abs(a - b); return Math.min(d, 1440 - d) <= 120; } },
  // Số nến liền nhau cùng màu với nến cuối, dấu là chiều; từ 4 cây trở lên coi như nhau.
  streak: {
    at(px, e) {
      const way = i => Math.sign(px[4 * i + 3] - px[4 * i]), d = way(e); let k = 1;
      while (d && k < 4 && e >= k && way(e - k) === d) k++;
      return d * k;
    }, same: equal,
  },
  // Giá đóng nằm đâu trong nến (IBS), và hai râu chiếm bao nhiêu phần.
  ibs: {
    at(px, e) {
      const o = px[4 * e], h = px[4 * e + 1], l = px[4 * e + 2], c = px[4 * e + 3], r = h - l;
      return r > 0 ? { at: (c - l) / r, up: (h - Math.max(o, c)) / r, low: (Math.min(o, c) - l) / r } : { at: 0.5, up: 0, low: 0 };
    }, same: (a, b) => near(a.at, b.at, 0.15) && near(a.up, b.up, 0.15) && near(a.low, b.low, 0.15),
  },
  // Khoảng trống giá (FVG) giữa nến cuối và nến cách nó một cây: 1 tăng, -1 giảm, 0 không có.
  fvg: { at: (px, e) => e < 2 ? null : px[4 * e + 2] > px[4 * e - 7] ? 1 : px[4 * e + 1] < px[4 * e - 6] ? -1 : 0, same: equal },
  session: last(1, 240 * MIN), day: last(3, DAY - 1),
  // Biên độ nến cuối bằng mấy lần trung bình 14 nến trước (ATR).
  atr: { at(px, e) { const s = e < LOOK ? 0 : span(px, e, LOOK); return s ? (px[4 * e + 1] - px[4 * e + 2]) * LOOK / s : null; }, same: (a, b) => times(a, b, 1.3) },
  // Nến cuối so với đỉnh đáy 14 nến trước (kênh Donchian): có quét thanh khoản hay phá kênh không, và khi còn trong kênh thì đứng ở đâu.
  sweep: {
    at(px, e) {
      if (e < LOOK) return null;
      let H = -Infinity, L = Infinity;
      for (let j = 4 * (e - LOOK); j < 4 * e; j += 4) { if (px[j + 1] > H) H = px[j + 1]; if (px[j + 2] < L) L = px[j + 2]; }
      return { side: side(px, e, H, L), at: at(px[4 * e + 3], H, L) };
    }, same: (a, b) => a.side === b.side && (a.side > 0 || near(a.at, b.at, 0.2)),
  },
  // Giá đi thẳng tới đâu trong 14 nến qua (Kaufman ER), dấu là chiều: 1 là đi thẳng lên, 0 là đi quanh một chỗ.
  er: {
    at(px, e) {
      if (e < LOOK) return null;
      let s = 0; for (let j = 4 * (e - LOOK) + 3; j < 4 * e; j += 4) s += Math.abs(px[j + 4] - px[j]);
      return s ? (px[4 * e + 3] - px[4 * (e - LOOK) + 3]) / s : 0;
    }, same: (a, b) => near(a, b, 0.15),
  },
  up1: upper(0), up2: upper(1),
  // Mốc số tròn gần giá đóng nhất. Mốc là bội của 1 hay 5 × 10^k, thưa ít nhất bằng 5 lần ATR, nếu không thì nến nào cũng chạm mốc.
  // 1, 2: nến chạm mốc rồi đóng trên, dưới mốc. 3, 4: chưa chạm nhưng cách không quá một ATR, giá đang ở trên, dưới mốc. 0: ở xa.
  round: {
    at(px, e) {
      const s = e < LOOK ? 0 : span(px, e, LOOK); if (!s) return null;
      let wide = 1; while (wide * LOOK < 5 * s) wide *= String(wide)[0] === '1' ? 5 : 2;
      const c = px[4 * e + 3], mark = Math.floor(c / wide + 0.5) * wide, under = c < mark ? 1 : 0;
      return px[4 * e + 2] <= mark && mark <= px[4 * e + 1] ? 1 + under : Math.abs(c - mark) * LOOK <= s ? 3 + under : 0;
    }, same: equal,
  },
  // Độ dữ dội: ATR 14 nến so với ATR 100 nến.
  pace: { at(px, e) { const s = e < LEAD ? 0 : span(px, e, LEAD); return s ? span(px, e, LOOK) * LEAD / (s * LOOK) : null; }, same: (a, b) => times(a, b, 1.25) },
};
export const NAMES = Object.keys(SIGNALS);

// Mọi tín hiệu ở nến e của dãy px đứng tại where. -> { tên: giá trị, null nếu không có }, chỉ gồm số nên gửi được cho worker.
export const read = (px, e, where) => Object.fromEntries(NAMES.map(k => [k, SIGNALS[k].at(px, e, where)]));
// Những tín hiệu mà mẫu có, dạng tiện để so. -> null khi không có cái nào
export function aim(facts) {
  const use = NAMES.filter(k => (facts?.[k] ?? null) !== null).map(name => ({ name, want: facts[name], signal: SIGNALS[name] }));
  return use.length ? use : null;
}
const off = ({ want, signal }, px, e, where) => { const got = signal.at(px, e, where, want); return got === null || !signal.same(want, got); };
// Đoạn kết thúc ở nến e lệch với mẫu mấy tín hiệu; đếm quá most thì thôi. Không đọc được cũng là lệch.
export function misses(use, px, e, where, most) {
  let bad = 0;
  for (let k = 0; k < use.length; k++) if (off(use[k], px, e, where) && ++bad > most) break;
  return bad;
}
export const differ = (use, px, e, where) => use.filter(x => off(x, px, e, where)).map(x => x.name);

// Nhóm bài đoán trước rồi mới nhìn đáp án: máy nào đoán trúng quá nhiều thì chuỗi không còn giống tung đồng xu.
import { add, at, sum, word } from './num.js';

/** Đặt cược theo tần suất đã thấy khi biết 0, 1, 2 nến trước; vốn lớn nhất từng có là bằng chứng. @param {BitView} v */
function wager({ x, z, n }) {
  const stake = [1, 1, 1], seen = new Float64Array(16).fill(1); // ô 2–3: không biết gì, 4–7: biết 1 nến, 8–15: biết 2 nến
  let top = 1;
  for (let t = 2; t < n; t++) {
    const b = at(x, t), spots = [2, 4 + 2 * at(x, t - 1), 8 + 4 * at(x, t - 1) + 2 * at(x, t - 2)];
    spots.forEach((k, i) => { const lean = 2 * at(seen, k + 1) / (at(seen, k) + at(seen, k + 1)) - 1; stake[i] = at(stake, i) * (1 + Math.min(0.35, Math.max(-0.35, lean)) * at(z, t)); add(seen, k + b); });
    top = Math.max(top, sum(stake) / 3);
  }
  return -top;
}
/** Nến mới lạ hơn 48 nến vừa qua tới đâu, cược theo thứ hạng đó (martingale Jumper của Vovk); hạng hoà thì lấy giữa. @param {BitView} v */
function jumper({ x, n }) {
  const seen = new Float64Array(4).fill(1), recent = new Float64Array(4), stake = [1 / 3, 1 / 3, 1 / 3], eps = [-0.4, 0, 0.4];
  /** Hiếm tới đâu khi nến này đi sau nến kia. @param {number} k */
  const odd = k => 1 - at(seen, k) / (at(seen, k) + at(seen, k ^ 1));
  /** @param {number} t */
  const pair = t => 2 * at(x, t - 1) + at(x, t);
  let top = 1;
  for (let t = 1; t < n; t++) {
    const mine = pair(t);
    add(seen, mine);
    let above = 0.5;
    recent.forEach((k, i) => { const gap = odd(i) - odd(mine); above += Math.abs(gap) <= 1e-12 ? k / 2 : gap > 0 ? k : 0; });
    const place = above / (sum(recent) + 1), share = sum(stake) / 300;
    eps.forEach((e, i) => { stake[i] = (0.99 * at(stake, i) + share) * (1 + e * (place - 0.5)); });
    top = Math.max(top, sum(stake));
    if (t > 48) add(recent, pair(t - 48), -1);
    add(recent, mine);
  }
  return -top;
}
/** Máy học liên tục từ 4 nến trước, chấm sau khi đã học 240 nến. @param {BitView} v */
function learner({ x, z, n }) {
  const w = new Float64Array(6), seen = new Float64Array(6).fill(1);
  let hits = 0;
  for (let t = 4; t < n; t++) {
    for (let k = 1; k <= 4; k++) seen[k] = at(z, t - k);
    seen[5] = at(z, t - 1) * at(z, t - 2);
    const p = 1 / (1 + Math.exp(-w.reduce((s, a, k) => s + a * at(seen, k), 0))), miss = at(x, t) - p;
    if (t >= 240 && (p >= 0.5 ? 1 : 0) === at(x, t)) hits++;
    w.forEach((a, k) => { w[k] = a + 0.12 * (miss * at(seen, k) - 0.004 * a); });
  }
  return -hits;
}
/** Luật đi theo ba nến trước a (gần nhất), b, c: 1 là đoán tăng, -1 là đoán giảm, 0 là đứng ngoài. Năm luật đầu có cả bản đi ngược. @type {Array<(a: number, b: number, c: number) => number>} */
const RULES = [a => a, (a, b) => (a === b ? a : 0), (a, b, c) => Math.sign(a + b + c), (_, b) => b, (_a, _b, c) => c, (a, b) => -a * b, (a, b, c) => (a === b && b === c ? -a : 0)];
/** Mười hai luật ấy, lấy luật lời nhất rồi trừ phần ăn may vì đã thử nhiều (Sharpe khấu trừ). @param {BitView} v */
function strategies({ z, n }) {
  const count = n - 3;
  let ratio = -Infinity, width = 1;
  RULES.forEach((rule, k) => {
    let won = 0, lost = 0;
    for (let t = 3; t < n; t++) { const gain = rule(at(z, t - 1), at(z, t - 2), at(z, t - 3)) * at(z, t); if (gain > 0) won++; else if (gain < 0) lost++; }
    for (const up of k < 5 ? [won, lost] : [won]) {
      const down = won + lost - up, mean = (up - down) / count, [two = 1, three = 0, four = 0] = [2, 3, 4].map(p => (up * (1 - mean) ** p + down * (-1 - mean) ** p + (count - up - down) * (-mean) ** p) / count), now = mean / Math.sqrt(two * count / (count - 1));
      if (now > ratio) { ratio = now; width = Math.max(0.1, 1 - three / two ** 1.5 * now + (four / two ** 2 - 1) / 4 * now * now); }
    }
  });
  return -(ratio - Math.sqrt(2 * Math.log(12) / count)) * Math.sqrt((count - 1) / width);
}
/** Hai máy đoán của NIST: chép lại nến cách 1 tới 8 bước, và đếm Markov bậc 1 tới 3; máy nào cũng nghe bậc đang đúng nhiều nhất. @param {BitView} v */
function predictors({ x, n }) {
  const lagHits = new Float64Array(8), orderHits = new Float64Array(3), seen = new Float64Array(64);
  let copied = 0, counted = 0;
  for (let t = 3; t < n; t++) {
    const b = at(x, t);
    let lag = 0, order = 0, right = 0;
    for (let k = 1; k < 8; k++) if (at(lagHits, k) > at(lagHits, lag)) lag = k;
    for (let k = 1; k < 3; k++) if (at(orderHits, k) >= at(orderHits, order)) order = k;
    for (let k = 0; k < 8; k++) if (t > k && at(x, t - 1 - k) === b) add(lagHits, k);
    for (let k = 0; k < 3; k++) { const spot = 16 * (k + 1) + 2 * word(x, t - 1 - k, k + 1), hit = (at(seen, spot + 1) > at(seen, spot) ? 1 : 0) === b; if (hit) add(orderHits, k); if (k === order && hit) right = 1; add(seen, spot + b); }
    if (t >= 144) { if (at(x, t - 1 - lag) === b) copied++; counted += right; }
  }
  return -Math.max(copied, counted);
}

/** @type {BitGroup} */
export const GUESS = {
  name: 'Đoán trước, chấm sau',
  tests: [
    { id: 18, name: 'Cược theo tần suất đã thấy (e-value)', run: wager },
    { id: 19, name: 'Cược vào nến lạ so với 48 nến trước (Jumper)', run: jumper },
    { id: 20, name: 'Máy học theo 4 nến trước (C2ST)', run: learner },
    { id: 25, name: 'Luật lời nhất trong 12 luật (Hansen SPA)', run: strategies },
    { id: 44, name: 'Chép nến cũ và đếm Markov (NIST 90B)', run: predictors },
  ],
};

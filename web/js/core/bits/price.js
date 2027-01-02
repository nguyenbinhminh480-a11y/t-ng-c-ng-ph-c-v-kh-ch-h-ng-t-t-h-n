// Nhóm bài nhìn cả giá, râu nến, khối lượng và giờ: những thứ đó có báo trước màu nến sau không.
import { above, add, at, chi, coin, linked, misfit, pull, ranks, sum } from './num.js';

const HOUR = 36e5;
/** @param {BitView} v */
function surge({ x, v, n }) {
  const high = 1.25 * sum(v) / n, seen = new Float64Array(4);
  for (let i = 1; i < n; i++) add(seen, (at(v, i - 1) > high ? 2 : 0) + (at(x, i) === at(x, i - 1) ? 1 : 0));
  return -linked(seen);
}
/** Râu dưới dài hơn râu trên thì nến sau có hay tăng hơn không. @param {BitView} v */
function wicks({ o, h, l, c, z, n }) {
  const lean = Float64Array.from({ length: n - 1 }, (_, i) => (at(o, i) + at(c, i) - at(h, i) - at(l, i)) / (at(h, i) - at(l, i))), next = z.subarray(1), a = sum(lean) / (n - 1), b = sum(next) / (n - 1);
  let both = 0, one = 0, two = 0;
  lean.forEach((w, i) => { const p = w - a, q = at(next, i) - b; both += p * q; one += p * p; two += q * q; });
  return -Math.abs(both) / Math.sqrt(one * two);
}
/** Lợi suất trừ trung bình. @param {Float64Array} r */
const centred = r => { const mean = sum(r) / r.length; return r.map(a => a - mean); };
/** Tương quan lợi suất với tối đa 10 nến trước, số bước tự chọn. @param {BitView} v */
function automatic({ r, n }) {
  const a = centred(r), parts = Array.from({ length: 10 }, (_, k) => { let s = 0, sq = 0; for (let t = k + 1; t < n; t++) { const p = at(a, t) * at(a, t - k - 1); s += p; sq += p * p; } return s * s / sq; });
  const fee = Math.max(...parts) <= 2.4 * Math.log(n) ? Math.log(n) : 2;
  let all = 0, best = -Infinity, kept = 0;
  parts.forEach((p, k) => { all += p; const score = all - (k + 1) * fee; if (score > best) { best = score; kept = all; } });
  return -kept;
}
/** Cộng dồn lợi suất sau theo thứ tự lợi suất trước, so với mức trung bình khi lật dấu ngẫu nhiên. @param {BitView} v */
function ordered({ r, n }) {
  const a = centred(r);
  let s = 0, all = 0, free = 0, fair = 0;
  for (const i of Array.from({ length: n - 1 }, (_, k) => k).sort((p, q) => at(r, p) - at(r, q))) { const y = at(a, i + 1); s += y; free += y * y; all += s * s; fair += free; }
  return -all / fair;
}
/** Biến động sau nến giảm có lớn hơn sau nến tăng không (Welch). @param {BitView} v */
function leverage({ x, size }) {
  const [down, up] = [0, 1].map(side => {
    const after = size.subarray(1).filter((_, i) => at(x, i) === side), mean = sum(after) / after.length;
    return { mean, error: after.reduce((s, a) => s + (a - mean) ** 2, 0) / (after.length - 1) / after.length };
  });
  return down && up ? -Math.abs(down.mean - up.mean) / Math.sqrt(down.error + up.error) : 0;
}
/** Chữ số lẻ nhỏ hơn hẳn thân nến thường gặp (nhưng không nhỏ hơn bước giá của sàn): mười chữ số phải đều nhau, giá không dồn vào số tròn.
 * Tệp HTML luôn lấy hàng đơn vị USD, nên chuỗi công bằng của đồng giá thấp cũng bị báo hỏng (58% số chuỗi). @param {BitView} v */
function digits({ o, c, n }) {
  const moves = c.map((a, i) => Math.abs(a - at(o, i))), unit = 10 ** Math.max(Math.floor(Math.log10(sum(moves) / n / 5)), Math.ceil(Math.log10(Math.min(...moves))));
  const seen = new Float64Array(10);
  let round = 0;
  for (const a of c) { const rest = a / unit % 10; add(seen, Math.floor(rest)); if ((rest + 0.5) % 10 < 1) round++; }
  return Math.min(chi(misfit(seen), 9), above((round / n - 0.1) / Math.sqrt(0.09 / n)));
}

/** Thân nến trước nhỏ, vừa, lớn: nhịp nến sau có khác nhau không. @param {BitView} v */
function bodies({ d, size, n }) {
  const place = ranks(size.subarray(0, n - 1)), s = new Float64Array(3), count = new Float64Array(3);
  place.forEach((p, i) => { const k = Math.min(2, Math.floor((p + 1) * 1.5)); add(s, k, at(d, i + 1)); add(count, k); });
  return -s.reduce((all, a, k) => all + a * a / at(count, k), 0);
}
/** Nến vừa đóng vượt khỏi vùng giá của 20 nến trước nó thì nến sau đi tiếp hay quay lại. @param {BitView} v */
function breakout({ h, l, c, z, n }) {
  let s = 0, count = 0;
  for (let t = 21; t < n; t++) {
    const close = at(c, t - 1);
    let over = 1, under = 1;
    for (let i = t - 21; i < t - 1; i++) { if (close <= at(h, i)) over = 0; if (close >= at(l, i)) under = 0; }
    s += (over - under) * at(z, t); count += over + under;
  }
  return coin(s, count);
}
/** @param {BitView} v */
function stretch({ c, z, n }) {
  const SPAN = 50, off = new Float64Array(n - SPAN);
  let s = sum(c.subarray(0, SPAN));
  off.forEach((_, i) => { off[i] = Math.log(at(c, i + SPAN - 1) * SPAN / s); s += at(c, i + SPAN) - at(c, i); });
  return -pull(ranks(off), z.subarray(SPAN));
}
/** @param {BitView} v */
function sinceHour({ t, o, c, z, n }) {
  let s = 0, count = 0, open = 0, hour = -1;
  for (let i = 0; i < n; i++) { const now = Math.floor(at(t, i) / HOUR); if (now !== hour) { hour = now; open = at(o, i); continue; } const way = Math.sign(at(c, i - 1) - open); s += way * at(z, i); count += Math.abs(way); }
  return count ? -Math.abs(s) / Math.sqrt(count) : 0;
}
/** Gộp thành nến 1 giờ rồi xem nến giờ sau có hay cùng màu hay ngược màu nến giờ trước. @param {BitView} v */
function hourly({ t, o, c, n }) {
  const ways = [];
  for (let i = 0, from = 0; i < n; i++) if (i === n - 1 || Math.floor(at(t, i + 1) / HOUR) !== Math.floor(at(t, i) / HOUR)) { ways.push(Math.sign(at(c, i) - at(o, from))); from = i + 1; }
  let s = 0, count = 0;
  for (let i = 1; i < ways.length; i++) { const both = at(ways, i) * at(ways, i - 1); s += both; count += Math.abs(both); }
  return count ? -Math.abs(s) / Math.sqrt(count) : 0;
}
/** Giá đóng sát một số tròn (cỡ gần 1% giá) thì nến sau bị đẩy ra hay hút lại. @param {BitView} v */
function roundPrice({ c, z, n }) {
  const near = at(c, n >> 1) / 100, grid = 10 ** Math.floor(Math.log10(near)), step = grid * (near >= 5 * grid ? 5 : near >= 2 * grid ? 2 : 1);
  let s = 0, count = 0;
  for (let t = 1; t < n; t++) { const place = at(c, t - 1) / step, off = place - Math.round(place); if (off && Math.abs(off) < 0.15) { s += Math.sign(off) * at(z, t); count++; } }
  return coin(s, count);
}
/** Nến đảo màu to hơn nến trước nó, hay nhỏ hơn, thì nhịp nến sau có khác không. @param {BitView} v */
function engulf({ d, size, n }) {
  let s = 0, count = 0;
  for (let t = 2; t < n; t++) if (at(d, t - 1) < 0) { s += at(size, t - 1) > at(size, t - 2) ? at(d, t) : -at(d, t); count++; }
  return count ? -Math.abs(s) / Math.sqrt(count) : 0;
}
/** @param {BitView} v */
function inside({ h, l, z, n }) {
  let s = 0, count = 0;
  for (let t = 2; t < n; t++) if (at(h, t - 1) <= at(h, t - 2) && at(l, t - 1) >= at(l, t - 2)) { s += at(z, t - 2) * at(z, t); count++; }
  return coin(s, count);
}
/** Biến động 20 nến trước lớn hay nhỏ thì nhịp đổi màu có khác không. @param {BitView} v */
function waves({ d, size, n }) {
  const SPAN = 20, all = new Float64Array(n - SPAN);
  let s = sum(size.subarray(0, SPAN));
  all.forEach((_, i) => { all[i] = s; s += at(size, i + SPAN) - at(size, i); });
  return -pull(ranks(all), d.subarray(SPAN));
}

/** @type {BitGroup} */
export const PRICE = {
  name: 'Giá và khối lượng',
  tests: [
    { id: 62, name: 'Nến sau khối lượng vọt: nối hay đảo', run: surge },
    { id: 63, name: 'Râu nến trước báo màu nến sau', run: wicks },
    { id: 64, name: 'Tương quan lợi suất (Escanciano–Lobato)', run: automatic },
    { id: 65, name: 'Lợi suất trước báo lợi suất sau (CvM)', run: ordered },
    { id: 66, name: 'Biến động sau nến giảm và sau nến tăng', run: leverage },
    { id: 72, name: 'Chữ số lẻ và số tròn của giá (Benford)', run: digits },
    { id: 91, name: 'Thân nến to hay nhỏ và nhịp nến sau', run: bodies },
    { id: 92, name: 'Nến sau khi vượt đỉnh đáy 20 nến', run: breakout },
    { id: 93, name: 'Giá xa hay gần trung bình 50 nến', run: stretch },
    { id: 94, name: 'Giá trên hay dưới giá đầu giờ', run: sinceHour },
    { id: 95, name: 'Nến 1 giờ này và nến 1 giờ trước', run: hourly },
    { id: 96, name: 'Khối lượng nến trước và màu nến sau', run: ({ v, z, n }) => -pull(ranks(v.subarray(0, n - 1)), z.subarray(1)) },
    { id: 97, name: 'Giá đóng sát số tròn', run: roundPrice },
    { id: 98, name: 'Nến đảo màu to hơn hay nhỏ hơn nến trước', run: engulf },
    { id: 99, name: 'Sau nến nằm gọn trong nến trước', run: inside },
    { id: 100, name: 'Nhịp đổi màu lúc sóng lớn và sóng nhỏ', run: waves },
  ],
};

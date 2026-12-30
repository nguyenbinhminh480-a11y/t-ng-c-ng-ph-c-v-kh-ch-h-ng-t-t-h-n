// Đo lại từng nến bằng bằng chứng của cả cột điểm ảnh, rồi nối cả dãy: giá mở nến này bằng giá đóng nến trước, nên một nến mờ hay bị che
// được hai nến bên cạnh nói hộ. Cách nối tốt nhất toàn dãy được tìm bằng quy hoạch động, không chọn tham từng nến.
import { median } from './color.js';
import { Evidence, IDLE } from './evidence.js';
import { Paint } from './paint.js';
import { sticks } from './stick.js';

/** @typedef {{ s: number, L: number }} CellSlot */
/** Nến kèm chỗ mép thân có thể nằm: [từ hàng, tới hàng]. flush: thân chạm đầu râu trên, đầu râu dưới, nên nến không có râu ở phía đó.
 * @typedef {FittedCandle & { rim: { top: [number, number], bottom: [number, number] }, flush: [boolean, boolean] }} Rimmed */

const SLIP = 0.6, JUMP = 5; // phạt mỗi hàng lệch giữa giá đóng nến trước và giá mở nến sau, và mức phạt nhiều nhất khi còn trong tầm một nến
const FAR = 0.6; // nhảy xa hơn một nến thường thì mỗi hàng thêm bị phạt chừng này, không có mức nhiều nhất
const GROW = 7; // bằng chứng tối thiểu để nhận thêm một nến ở mép
const KEEP = 4; // nến ở hai đầu dãy đo lại mà dưới mức này là chữ hay vạch: trong 638 nến như thế có 168 cây thừa, 463 cây sai giá, 7 cây đúng
const BREAK = 20; // đoạn đầu dãy đứng rời hẳn khỏi dãy phải có thêm chừng này
const EMPTY = -10; // ô chỉ có nền thì điểm từ -30 trở xuống, ô có gì đó thì chưa thấy cây nào dưới -10
// Một nến là rõ khi đủ bằng chứng, đủ trên từng hàng, và không đầu râu nào khuất dài quá HIDDEN lần bề dày nét râu. Ba mức này chọn theo
// phép đo trên 44.510 nến: nến rõ đúng 99,4%, nến không rõ chỉ đúng 67%.
const CLEAR = 10, CLEAR_ROW = 1.5, HIDDEN = 4;

/** Trả về các nến theo hàng của ảnh: k là màu, top và bottom là mép thân, high và low là đầu râu. bare: thân mảnh bằng râu, nên top và bottom không nói gì về giá mở, giá đóng. ev: cách cân đã học từ ảnh này.
 * @param {ReaderView} v @param {ColorPairsResult} colors @param {ReadingCandidate} best @returns {{ cs: FittedCandle[], bare: boolean, ev: Evidence }} */
export function fit(v, colors, best) {
  const paint = new Paint(v, colors, best), ev = new Evidence(paint), place = placer(ev, best.cs), { y0, rows, bw } = paint;
  if (bw >= 5 && !paint.shared) ev.hollow = pickHollow(ev, place);
  /** @type {CellSlot[]} */
  let cells = Array.from({ length: paint.last - paint.first + 1 }, (_, i) => ({ s: paint.first + i, L: place(paint.first + i) }));
  for (const dir of /** @type {const} */ ([-1, 1])) cells = grow(cells, dir, ev, place, best);

  const thick = paint.w1 - paint.w0 + 1, { pen, joined } = pens(best.cs.filter(c => c.sure), best.up, thick), trust = Math.max(0, Math.min(1, (joined - 0.15) / 0.45)), room = Math.round(median(best.cs.map(c => c.low - c.high))) + 8;
  const path = thread(cells, ev, { up: best.up, pen, cap: JUMP * trust, room, far: FAR * trust });
  /** @type {Rimmed[]} */
  const all = path.map(({ k, b, c }, i) => {
    const { s, L } = /** @type {CellSlot} */ (cells[i]), e = ev.weigh(s, L, k)[k];
    const [a0, a1] = tie(q => /** @type {number} */ (e.out[q]) - /** @type {number} */ (e.wick[q]) - IDLE * q, /** @type {number} */ (e.high[b]), 0, b);
    const [d0, d1] = tie(q => /** @type {number} */ (e.wick[q]) - /** @type {number} */ (e.out[q]) + IDLE * q, /** @type {number} */ (e.low[c]), c, rows);
    // Đầu râu nằm trong một đoạn không rõ thì lấy giữa đoạn; đoạn quá dài thì lấy đầu gần thân.
    const zone = Math.max(4, Math.round(bw * 0.25), 8 * thick), high = a1 - a0 <= zone ? (a0 + a1) / 2 : a1, low = d1 - d0 <= zone ? (d0 + d1) / 2 : d0;
    const [b0, b1] = tie(q => /** @type {number} */ (e.up[q]), b, 0, c - 1), [c0, c1] = tie(q => /** @type {number} */ (e.down[q]), c, b + 1, rows);
    const score = ev.score(k, b, c), sure = score >= CLEAR && score >= CLEAR_ROW * (Math.max(low, c) - Math.min(high, b)) && Math.max(a1 - a0, d1 - d0) <= HIDDEN * paint.thick;
    return { slot: s, x: L + bw / 2, k, top: y0 + b, bottom: y0 + c - pen, high: y0 + Math.min(high, b), low: y0 + Math.max(low, c) - pen, score, sure, rim: { top: [y0 + b0, y0 + b1], bottom: [y0 + c0 - pen, y0 + c1 - pen] }, flush: [high >= b, low <= c] };
  });
  if (bw > thick) settle(all, best.up, HIDDEN * paint.thick);
  // Chỗ gãy: thân hai nến liền nhau cách xa nhau, trong khi cả ảnh thì nến nào cũng nối liền nến trước.
  const breaks = all.slice(1).map((c, i) => { const p = /** @type {FittedCandle} */ (all[i]); return Math.max(c.top - p.bottom, p.top - c.bottom) > Math.max(4, 2 * thick) ? BREAK * trust : 0; });
  /** Số nến đầu nên bỏ: phần bị bỏ có ít bằng chứng nhất so với mức KEEP cho mỗi nến, và mức BREAK nếu ngay sau nó là chỗ gãy. Bỏ xong thì xét lại phần còn lại, vì trong một hàng chữ có khi có vài chữ giống nến.
   * @type {(cs: readonly FittedCandle[], gaps: readonly number[]) => number} */
  const weak = (cs, gaps) => {
    let sum = 0, least = 0, cut = 0;
    cs.forEach((c, i) => { sum += c.score - KEEP; const t = sum - (gaps[i] ?? 0); if (t < least) { least = t; cut = i + 1; } });
    return Math.min(cut && cut < cs.length - 1 ? cut + weak(cs.slice(cut), gaps.slice(cut)) : cut, cs.length - 1);
  };
  const a = weak(all, breaks), b = all.length - weak(all.slice(a).reverse(), breaks.slice(a).reverse());
  const kept = all.slice(a, b), cs = paint.p >= 5 ? whole(kept) : kept, bare = sticks(paint, cs);
  if (bare) for (const c of cs) c.low += pen - 1; // không có thân thì bề dày nét mép dưới đo được cũng không có thật
  return { cs, bare, ev };
}

/** Mép thân khuất dưới đường khác thì hàng nào trong đoạn khuất cũng hợp như nhau: lấy giữa đoạn, và không dám chắc khi đoạn dài quá most hàng. Hai nến nối liền nhau thì mép chung nằm trong cả hai đoạn.
 * @param {Rimmed[]} cs @param {1 | 2} up @param {number} most */
function settle(cs, up, most) {
  /** @param {Rimmed} c @param {'top' | 'bottom'} side @param {number} from @param {number} to */
  const put = (c, side, from, to) => { c[side] = (from + to) / 2; if (to - from > most) c.sure = false; };
  for (let i = 0; i <= cs.length; i++) {
    const a = cs[i - 1], z = cs[i], end = a?.k === up ? 'top' : 'bottom', start = z?.k === up ? 'bottom' : 'top'; // giá đóng của cây trước, giá mở của cây sau
    if (a && z && Math.abs(a[end] - z[start]) <= 1) {
      const from = Math.max(a.rim[end][0], z.rim[start][0]), to = Math.min(a.rim[end][1], z.rim[start][1]);
      if (from <= to) { put(a, end, from, to); put(z, start, from, to); } else { put(a, end, ...a.rim[end]); put(z, start, ...z.rim[start]); }
      continue;
    }
    if (a) put(a, end, ...a.rim[end]);
    if (z) put(z, start, ...z.rim[start]);
  }
  for (const c of cs) { c.top = Math.min(c.top, c.bottom); c.high = c.flush[0] ? c.top : Math.min(c.high, c.top); c.low = c.flush[1] ? c.bottom : Math.max(c.low, c.bottom); }
}

/** Tiền điện tử giao dịch 24/7 nên dãy nến không có ô nào trống trơn: gặp ô trống thì đứt ở đó, chỉ giữ phần nhiều bằng chứng nhất. Phần kia là vạch dọc của trục giá, số hay chữ.
 * Nhịp dưới 5 điểm thì đừng hỏi: cây đứng giá ở đó chỉ còn một chấm, trông như ô trống. @param {readonly FittedCandle[]} cs */
function whole(cs) {
  /** @type {FittedCandle[]} */ let best = [];
  /** @type {FittedCandle[]} */ let part = [];
  let top = -Infinity, sum = 0;
  for (const c of [...cs, null]) {
    if (c && c.score > EMPTY) { part.push(c); sum += c.score; continue; }
    if (sum > top) { top = sum; best = part; }
    part = []; sum = 0;
  }
  return best;
}

/** Những nến mọc thêm sau cây cuối cùng khi đo cách đọc known trên ảnh chưa cắt trục giá, kèm cây đứng ngay trước chúng. Hầu hết ảnh không có gì mọc thêm, và khi đó khỏi đo cả dãy.
 * @param {ReaderView} v @param {ColorPairsResult} colors @param {Measured} known @returns {FittedCandle[]} */
export function further(v, colors, { r, cs, ev }) {
  const place = placer(ev, r.cs), last = cs[cs.length - 1]?.slot ?? 0; ev.paint.over(v, last);
  if (grow([{ s: last, L: place(last) }], 1, ev, place, r).length < 2) return [];
  const all = fit(v, colors, { ...r, drop: null }).cs; return all.slice(Math.max(0, all.findLastIndex(c => c.slot <= last)));
}

/** Nến của ô thứ s bắt đầu từ cột nào. @param {Evidence} ev @param {readonly GridCandle[]} cs @returns {(s: number) => number} */
function placer(ev, cs) {
  const known = new Map(cs.map(c => [c.slot, c]));
  return s => { const c = known.get(s); return c ? ev.align(s, c.high, c.low) : ev.settle(s); };
}

/** Nến đặc hay chỉ có viền: thử cả hai cách trên vài chục nến rải đều, cách nào hợp hơn hẳn thì theo.
 * @param {Evidence} ev @param {(s: number) => number} place @returns {[boolean, boolean, boolean]} */
function pickHollow(ev, place) {
  const { first, last } = ev.paint;
  /** @type {[null, [number, number], [number, number]]} */
  const sum = [null, [0, 0], [0, 0]];
  /** @param {number} s @param {number} L @param {boolean} hollow @returns {[number, number, number]} */
  const as = (s, L, hollow) => { ev.hollow = [false, hollow, hollow]; ev.weigh(s, L); return [0, ev.peak(1).t, ev.peak(2).t]; };
  /** Đã ngã ngũ: đo thêm cũng vậy. Trên 710 màu nến, cứ đủ 300 điểm và cách mốc 1,08 chừng này thì một phần tư số nến đã nói đúng như tất cả. @param {[number, number]} pair */
  const settled = ([full, bare]) => Math.max(full, bare) > 300 && (bare < full * 0.9 || bare > full * 1.3);
  const step = Math.max(1, Math.floor((last - first + 1) / 48));
  for (const from of [0, 2, 1, 3]) {
    if (settled(sum[1]) && settled(sum[2])) break;
    for (let s = first + from * step; s <= last; s += 4 * step) {
      const L = place(s), full = as(s, L, false), bare = as(s, L, true);
      /** @type {1 | 2} */
      const k = Math.max(full[1], bare[1]) >= Math.max(full[2], bare[2]) ? 1 : 2;
      sum[k][0] += Math.max(0, full[k]); sum[k][1] += Math.max(0, bare[k]);
    }
  }
  return [
    ev.paint.hollow[0],
    sum[1][0] + sum[1][1] > 20 ? sum[1][1] > sum[1][0] * 1.08 : ev.paint.hollow[1],
    sum[2][0] + sum[2][1] > 20 ? sum[2][1] > sum[2][0] * 1.08 : ev.paint.hollow[2],
  ];
}

/** Nến sát mép ảnh hay bị che một phần: nhận thêm khi bằng chứng đủ mạnh và nối được với nến bên cạnh.
 * @param {readonly CellSlot[]} cells @param {-1 | 1} dir @param {Evidence} ev @param {(s: number) => number} place @param {ReadingCandidate} reading @returns {CellSlot[]} */
function grow(cells, dir, ev, place, { cs }) {
  const { paint } = ev, { w, y0, bw, w0, w1, p, body, line } = paint, out = [...cells], near = Math.max(4, 2 * (w1 - w0 + 1)); // near: hai mép thân cách nhau tới mức này vẫn là nối liền, tính cả bề dày nét vẽ
  const least = Math.max(5, median(cs.filter(c => c.sure).map(c => c.low - c.high)) * 0.2); // thấp hơn mức này ở mép thì là vạch giá, không phải nến
  /** bao nhiêu phần thân nến tràn sang cột x, không kể những hàng có vạch giá chạy ngang @param {number} x @param {{ b: number, c: number }} q */
  const spill = (x, { b, c }) => {
    let n = 0, all = 0;
    if (x >= 0 && x < w) for (let i = b; i < c; i++) if (!line[i]) { all++; if (Math.max(paint.ink((y0 + i) * w + x, body[1]), paint.ink((y0 + i) * w + x, body[2])) > 0.7) n++; }
    return all ? n / all : 0;
  };
  /** nến q nối được với nến e bên cạnh @param {PeakCandle} q @param {PeakCandle} e */
  const meets = (q, e) => q.a <= e.d + 2 && q.d >= e.a - 2 && Math.min(Math.abs(q.b - e.b), Math.abs(q.b - e.c), Math.abs(q.c - e.b), Math.abs(q.c - e.c)) <= near;
  const end = dir < 0 ? out[0] : out[out.length - 1]; if (!end) return out;
  ev.weigh(end.s, end.L); let e = ev.strongest(), at = end.s; // cây ngoài cùng, và ô của nó
  for (let more = true; more;) {
    more = false;
    /** @type {CellSlot[]} */
    const fresh = [];
    for (let t = 1; t <= 3 && !more; t++) {
      const s = at + dir * t, L = place(s);
      if (L + w0 < 0 || L < -bw * 0.5 || L + bw > w) break; // mép phải là trục giá nên nến bị cắt ở đó là nhãn
      ev.weigh(s, L); let q = ev.strongest(); fresh.push({ s, L });
      if (t === 1 && q.t >= GROW && !meets(q, e)) q = ev.beside(e, near); // ngay ô kế bên có gì đó rõ nhưng hở xa: hỏi xem ô ấy có cây nào nối được không
      // Mực tràn sang hai bên thì là chữ hay nhãn; nhưng nến chạm nhau thì hai bên lúc nào cũng có mực của cây kề bên.
      const alone = p - bw < 1 || (Math.min(spill(L - 1, q), spill(L - 2, q)) <= 0.35 && Math.min(spill(L + bw, q), spill(L + bw + 1, q)) <= 0.35 && (bw + 4 >= p || spill(L + bw + 3, q) <= 0.35));
      if (q.t < GROW * t || q.d - q.a < least || !alone || !meets(q, e)) continue;
      if (dir < 0) out.unshift(...fresh.reverse()); else out.push(...fresh);
      more = true; e = q; at = s;
    }
  }
  return out;
}

/** pen: nét vẽ mép dưới thân dày hơn mép trên bao nhiêu hàng, đo ở những cặp nến liền nhau cùng màu. joined: bao nhiêu phần nến nối liền nến trước.
 * Ít nến thì một hai cặp tình cờ gần nhau cũng thành số đông, nên cộng thêm điều đã biết: chart vẽ mép dưới dày thêm một hàng, hoặc không, hoặc đúng bằng nét viền.
 * @param {readonly GridCandle[]} real @param {1 | 2} up @param {number} thick nét râu và viền dày mấy cột @returns {{ pen: number, joined: number }} */
function pens(real, up, thick) {
  /** @type {Map<number, number>} */
  const tally = new Map(); let near = 0, pairs = 0;
  for (let i = 1; i < real.length; i++) {
    const a = /** @type {GridCandle} */ (real[i - 1]), b = /** @type {GridCandle} */ (real[i]); if (b.slot !== a.slot + 1) continue;
    const open = b.k === up ? b.bottom : b.top, g = a.k === up ? open - a.top : a.bottom - open;
    pairs++; if (Math.abs(g) <= 3) near++;
    if (a.k === b.k && g >= 0 && g <= 4) tally.set(g, (tally.get(g) ?? 0) + 1);
  }
  /** @param {number} g */
  const votes = g => (tally.get(g) ?? 0) + (g === 1 ? 2 : g ? +(g === thick) : 1.5);
  return { pen: [1, 0, 2, 3, 4].reduce((a, b) => votes(b) > votes(a) ? b : a), joined: pairs ? near / pairs : 0 };
}

/** Dãy nến hợp nhau nhất. Trạng thái là (màu, hàng của giá đóng). Trả về màu và thân [b, c) của từng ô.
 * room, far: nhảy xa hơn room hàng thì mỗi hàng thêm bị phạt far. Logo hay chữ cùng màu nến nằm lạc xa cả dãy thì không thành nến được.
 * @param {readonly CellSlot[]} cells @param {Evidence} ev @param {{ up: 1 | 2, pen: number, cap: number, room: number, far: number }} cfg @returns {Array<{ k: 1 | 2, b: number, c: number }>} */
function thread(cells, ev, { up, pen, cap, room, far }) {
  const n = ev.paint.rows;
  const thin = Math.max(1, pen);
  /** @type {Array<{ from: U32 | null, open: [null, U16, U16] }>} */
  const back = [];
  // Các bộ đệm dùng lại cho mọi nến: T, ba mảng của within, và hai bảng điểm thay phiên nhau làm now, was.
  const T = new Float64Array(n + 1);
  const reach = new Float64Array(n + 1);
  const via = new Uint32Array(n + 1);
  const line = new Uint32Array(n + 1);
  /** @returns {[null, F64, F64]} */
  const table = () => [null, new Float64Array(n + 1), new Float64Array(n + 1)];
  const bufA = table();
  const bufB = table();
  /** @type {[null, F64, F64] | null} */
  let was = null;
  for (const { s, L } of cells) {
    const k2 = ev.weigh(s, L);
    /** @type {[null, F64, F64]} */
    const now = was === bufA ? bufB : bufA;
    now[1].fill(-Infinity);
    now[2].fill(-Infinity);
    /** @type {[null, U16, U16]} */
    const open = [null, new Uint16Array(n + 1), new Uint16Array(n + 1)];
    /** @type {U32 | null} */
    let from = null;
    if (was) { // T[r]: điểm tốt nhất của các nến trước nếu nến này mở ở hàng r; from[r]: nến trước đóng ở đâu, màu gì
      from = new Uint32Array(n + 1);
      for (let r = 0; r <= n; r++) {
        const w1 = /** @type {number} */ (was[1][r]);
        const w2 = /** @type {number} */ (was[2][r]);
        const a = w1 >= w2;
        T[r] = a ? w1 : w2;
        from[r] = 2 * r + (a ? 0 : 1);
      }
      within(T, from, room, reach, via, line);
      spread(reach, via, far);
      spread(T, from, SLIP);
      for (let r = 0; r <= n; r++) {
        const t = /** @type {number} */ (reach[r]) - cap;
        if (t > /** @type {number} */ (T[r])) {
          T[r] = t;
          from[r] = /** @type {number} */ (via[r]);
        }
      }
    }
    { // nến tăng: mở ở mép dưới, đóng ở mép trên
      const e = k2[up];
      const least = Math.max(thin, ev.tall(up));
      let top = -Infinity;
      let arg = 0;
      for (let b = n - least; b >= 0; b--) {
        const c = b + least;
        const t = /** @type {number} */ (e.down[c]) + /** @type {number} */ (T[Math.max(0, c - pen)]);
        if (t > top) {
          top = t;
          arg = c;
        }
        now[up][b] = /** @type {number} */ (e.up[b]) + top;
        open[up][b] = arg;
      }
      for (let h = thin; h < least; h++) {
        for (let b = 0; b + h <= n; b++) {
          const t = ev.score(up, b, b + h) + /** @type {number} */ (T[Math.max(0, b + h - pen)]);
          if (t > /** @type {number} */ (now[up][b])) {
            now[up][b] = t;
            open[up][b] = b + h;
          }
        }
      }
    }
    { // nến giảm: mở ở mép trên, đóng ở mép dưới
      /** @type {1 | 2} */
      const k = up === 1 ? 2 : 1;
      const e = k2[k];
      const least = Math.max(thin, ev.tall(k));
      let top = -Infinity;
      let arg = 0;
      for (let c = least; c <= n; c++) {
        const b = c - least;
        const t = /** @type {number} */ (e.up[b]) + /** @type {number} */ (T[b]);
        if (t > top) {
          top = t;
          arg = b;
        }
        const r = Math.max(0, c - pen);
        const all = /** @type {number} */ (e.down[c]) + top;
        if (all > /** @type {number} */ (now[k][r])) {
          now[k][r] = all;
          open[k][r] = arg;
        }
      }
      for (let h = thin; h < least; h++) {
        for (let b = 0; b + h <= n; b++) {
          const t = ev.score(k, b, b + h) + /** @type {number} */ (T[b]);
          const r = Math.max(0, b + h - pen);
          if (t > /** @type {number} */ (now[k][r])) {
            now[k][r] = t;
            open[k][r] = b;
          }
        }
      }
    }
    back.push({ from, open });
    was = now;
  }
  if (!was) return [];
  /** @type {1 | 2} */
  let k = 1;
  let r = 0;
  let top = -Infinity;
  for (const q of /** @type {const} */ ([1, 2])) {
    for (let i = 0; i <= n; i++) {
      const v = /** @type {number} */ (was[q][i]);
      if (v > top) {
        top = v;
        k = q;
        r = i;
      }
    }
  }
  /** @type {Array<{ k: 1 | 2, b: number, c: number }>} */
  const path = [];
  for (const { from, open } of back.reverse()) {
    const other = /** @type {number} */ (open[k][r]);
    const b = k === up ? r : other;
    const c = k === up ? other : Math.max(other + thin, Math.min(n, r + pen));
    const first = k === up ? Math.max(0, c - pen) : b;
    path.push({ k, b, c });
    if (from) {
      const code = /** @type {number} */ (from[first]);
      r = code >> 1;
      k = code & 1 ? 2 : 1;
    }
  }
  return path.reverse();
}

/** T[r] thành điểm cao nhất của mọi hàng khác sau khi trừ slope cho mỗi hàng cách xa; from đi theo.
 * @param {F64} T @param {U32} from @param {number} slope */
function spread(T, from, slope) {
  for (let r = 1; r < T.length; r++) {
    const t = /** @type {number} */ (T[r - 1]) - slope;
    if (t > /** @type {number} */ (T[r])) {
      T[r] = t;
      from[r] = /** @type {number} */ (from[r - 1]);
    }
  }
  for (let r = T.length - 2; r >= 0; r--) {
    const t = /** @type {number} */ (T[r + 1]) - slope;
    if (t > /** @type {number} */ (T[r])) {
      T[r] = t;
      from[r] = /** @type {number} */ (from[r + 1]);
    }
  }
}

/** Điểm cao nhất trong vòng room hàng quanh mỗi hàng, ghi vào top và at.
 * @param {F64} T @param {U32} from @param {number} room @param {F64} top @param {U32} at @param {U32} line */
function within(T, from, room, top, at, line) {
  const n = T.length;
  let a = 0;
  let b = 0; // line[a..b): những hàng còn có thể là cao nhất, điểm giảm dần
  for (let r = 0, i = 0; r < n; r++) {
    for (; i < n && i <= r + room; i++) {
      while (b > a && /** @type {number} */ (T[/** @type {number} */ (line[b - 1])]) <= /** @type {number} */ (T[i])) b--;
      line[b++] = i;
    }
    while (/** @type {number} */ (line[a]) < r - room) a++;
    const q = /** @type {number} */ (line[a]);
    top[r] = /** @type {number} */ (T[q]);
    at[r] = /** @type {number} */ (from[q]);
  }
}

/** Đoạn hàng quanh at mà điểm gần như không đổi, trong khoảng [lo, hi].
 * @param {(q: number) => number} f @param {number} at @param {number} lo @param {number} hi @returns {[number, number]} */
function tie(f, at, lo, hi) {
  const least = f(at) - 0.35; let a = at, b = at;
  while (a > lo && f(a - 1) >= least) a--;
  while (b < hi && f(b + 1) >= least) b++;
  return [a, b];
}

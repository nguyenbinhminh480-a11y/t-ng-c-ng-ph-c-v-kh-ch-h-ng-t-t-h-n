// Mọi thứ vẽ trên canvas: màu, một dãy nến, đoạn giống, biểu đồ trực tiếp, và khung nến vẽ đè lên ảnh chart.
import { price, ticks } from './format.js';
import { View } from './view.js';

const PLAIN = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?)\([^)]+\))$/i;
const FALLBACK = {
  dark: { '--bg': '#000000', '--panel': '#0a0a0c', '--veil': '#17171b', '--ink': '#f5f5f7', '--soft': '#8e929b', '--line': '#202026', '--line-hi': '#35353e', '--up': '#00c087', '--down': '#f6465d' },
  light: { '--bg': '#f4f5f7', '--panel': '#ffffff', '--veil': '#eceef2', '--ink': '#0d0e11', '--soft': '#525864', '--line': '#dfe2e8', '--line-hi': '#bfc5cf', '--up': '#008a64', '--down': '#d92d43' },
};
// Màu đã phân giải theo giao diện: đọc thẳng màu cụ thể (tránh lỗi cache 1 phần tử trên iOS WebKit), có lớp dự phòng chắc chắn.
export function ink(names) {
  const root = getComputedStyle(document.documentElement);
  const pal = FALLBACK[document.documentElement.dataset?.theme === 'light' ? 'light' : 'dark']; // như style.css: chỉ data-theme mới đổi nền, máy để nền sáng thì trang vẫn tối
  const raw = names.map(n => root.getPropertyValue(n).trim() || pal[n] || '');
  if (raw.every(v => PLAIN.test(v))) return raw;
  const probes = names.map((n, i) => {
    if (PLAIN.test(raw[i])) return null;
    const el = document.createElement('i');
    el.style.color = `var(${n})`;
    return el;
  });
  const live = probes.filter(Boolean);
  document.body.append(...live);
  const out = raw.map((v, i) => (probes[i] ? getComputedStyle(probes[i]).color : v) || pal[names[i]] || '#f5f5f7');
  for (const el of live) el.remove();
  return out;
}
// Màu vẽ đè lên ảnh chart: phải nổi trên ảnh nền sáng lẫn nền tối, nên không đổi theo giao diện.
export const MARKS = { read: '#d400d4', guess: '#ff8a00', chosen: '#101214', text: '#fff', dim: 'rgba(16,18,20,.5)' };
export const FONT = '13px Inter, sans-serif';
// Khung của một nến đọc được, vẽ lên ảnh hoặc lên kính phóng to. wide: bề rộng thân; k: tỉ lệ; (ox, oy): góc trên trái; line: nét dày mấy điểm.
export function outline(g, c, wide, { k, ox = 0, oy = 0, line = 1 }) {
  const x = (c.x - ox) * k, y = v => (-v - oy) * k, bw = Math.max(2, wide * k), top = Math.max(c.o, c.c), bot = Math.min(c.o, c.c);
  g.strokeStyle = c.guess ? MARKS.guess : MARKS.read; g.lineWidth = line;
  g.beginPath(); g.moveTo(x, y(c.h)); g.lineTo(x, y(top)); g.moveTo(x, y(bot)); g.lineTo(x, y(c.l)); g.stroke();
  g.strokeRect(x - bw / 2, y(top), bw, Math.max(1, y(bot) - y(top)));
}

export function fit(canvas, height) {
  const k = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = height ?? canvas.clientHeight;
  const pw = Math.round(w * k), ph = Math.round(h * k);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  return { g, w, h, k };
}

// Trục giá và trục ngang của phần dãy đang thấy qua khung nhìn, và hàm vẽ một dãy. k: một đơn vị của trang bằng mấy điểm ảnh thật; h: chiều cao dành cho nến;
// runs: [[dãy giá, nằm từ ô nào], ...], để trục giá ôm vừa khít những nến đang thấy.
// Cạnh nến nào cũng khít vào điểm ảnh thật, thân và râu cùng chẵn hoặc cùng lẻ để râu đứng đúng giữa. Không thì nến bé nhoè thành vệt mờ, không ra doji hay búa nữa.
// Vuốt thì cả hình dời đi một số chẵn điểm ảnh thật (off), nên nến trượt đi nguyên khối chứ không rung.
function axis(k, h, { step, left: from, vis }, runs, pad = 6) {
  const room = step * k, off = Math.round(from * room), seen = (a, at) => [Math.max(0, Math.floor(from - at)), Math.min(a.length / 4, Math.ceil(from + vis - at))];
  let hi = -Infinity, lo = Infinity;
  for (const [a, at] of runs) { const [i, z] = seen(a, at); for (let j = 4 * i; j < 4 * z; j += 4) { hi = Math.max(hi, a[j + 1]); lo = Math.min(lo, a[j + 2]); } }
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) { hi = 1; lo = 0; }
  const y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad), dot = Math.max(1, Math.round(k)), most = Math.round(18 * k);
  let wide = Math.min(most, Math.max(1, Math.floor(0.72 * room))), thin = Math.max(1, Math.round(k * Math.min(1.5, Math.max(0.8, wide / k / 5))));
  if ((wide - thin) % 2) { if (wide < most && wide + 1.5 <= room) wide++; else if (thin > 1) thin--; else if (wide > 3) wide--; }
  const left = at => Math.round((at + 0.5) * room - wide / 2) - off, row = v => Math.round(y(v) * k), rect = (g, x, top, w, tall) => g.fillRect(x / k, top / k, w / k, tall / k);
  const bars = (g, a, at, up, down) => {
    const [i, z] = seen(a, at);
    if (step >= 1) {
      for (let j = 4 * i; j < 4 * z; j += 4) {
        const o = a[j], c = a[j + 3], x = left(at + j / 4), high = row(a[j + 1]), top = row(Math.max(o, c));
        g.fillStyle = c >= o ? up : down;
        rect(g, x + (wide - thin >> 1), high, thin, Math.max(1, row(a[j + 2]) - high));
        rect(g, x, top, wide, Math.max(dot, row(Math.min(o, c)) - top));
      }
      return;
    }
    // Khi hàng nghìn nến nằm gọn trong một khung hẹp (step < 1px), gộp theo từng cột điểm ảnh để vẽ tức thời O(width).
    for (let j = 4 * i, n = i; n < z;) {
      const col = Math.floor((at + n + 0.5) * step), o = a[j];
      let hi = a[j + 1], lo = a[j + 2], c = a[j + 3];
      for (j += 4, n++; n < z && Math.floor((at + n + 0.5) * step) === col; j += 4, n++) {
        if (a[j + 1] > hi) hi = a[j + 1];
        if (a[j + 2] < lo) lo = a[j + 2];
        c = a[j + 3];
      }
      const x = Math.round(col * k), w = Math.round((col + 1) * k) - x, high = row(hi), top = row(Math.max(o, c));
      g.fillStyle = c >= o ? up : down;
      rect(g, x - off, high, w, Math.max(dot, row(lo) - high));
      rect(g, x - off, top, w, Math.max(dot, row(Math.min(o, c)) - top));
    }
  };
  // mid: giữa cây nến ở ô at; edge: mép trái của ô at
  return { y, bars, bw: wide / k, mid: at => (left(at) + wide / 2) / k, edge: at => (Math.round(at * room) - off) / k };
}

// Chân hình, khi mới thấy một phần của dãy: hàng giờ của những nến đang thấy, rồi dải thu nhỏ cả dãy với ô sáng là phần đang thấy.
const HOURS = 14, STRIP = 22;
export const FOOT = HOURS + STRIP;
// lines: [[từ ô, tới ô, giá của ô i, màu], ...]; time(i): giờ mở của nến ở ô i, có tới ô last.
function foot(g, view, h, { mid, time, last, lines, soft, main }) {
  const { from, to, width: w, left, vis, step } = view, thin = w / (to - from), first = Math.max(from, Math.floor(left));
  g.fillStyle = soft; g.font = '11px Inter, sans-serif'; g.textAlign = 'center';
  if (time) for (const [i, text] of ticks(first, Math.min(last, Math.ceil(left + vis)), time, 64 / step)) { const x = mid(i); if (x > 17 && x < w - 17) g.fillText(text, x, h + 11); }
  g.textAlign = 'left';
  let hi = -Infinity, lo = Infinity;
  for (const [a, z, at] of lines) for (let i = a; i < z; i++) { const v = at(i); if (v > hi) hi = v; if (v < lo) lo = v; }
  const y0 = h + HOURS, y = v => y0 + 3 + (hi - v) / (hi - lo || 1) * (STRIP - 6);
  g.lineWidth = 1; g.lineJoin = 'round';
  for (const [a, z, at, color] of lines) {
    g.strokeStyle = color; g.beginPath();
    for (let i = a; i < z;) { // nhiều nến hơn số điểm ảnh thì mỗi cột giữ chỗ cao nhất và thấp nhất: nghìn nến vẫn vẽ tức thì mà không mất đỉnh đáy nào
      const col = Math.floor((i - from) * thin); let top = at(i), low = top;
      for (i++; i < z && Math.floor((i - from) * thin) === col; i++) { const v = at(i); if (v > top) top = v; if (v < low) low = v; }
      g.lineTo(col + 0.5, y(top)); if (low < top) g.lineTo(col + 0.5, y(low));
    }
    g.stroke();
  }
  const wide = Math.max(10, vis * thin), x = (left - from) / (to - from - vis || 1) * (w - wide);
  g.fillStyle = main; g.globalAlpha = 0.16; g.fillRect(x, y0, wide, STRIP); g.globalAlpha = 1;
  for (const at of [x, x + wide - 1.5]) g.fillRect(at, y0, 1.5, STRIP);
}

// Đoạn khớp, phần sau đó trên nền sẫm hơn, và đường giá đóng của mẫu luồn dưới nến. view: khung nhìn chung của cả danh sách, để vuốt một hình thì mọi hình cùng đi.
export function drawHit(canvas, hit, sample, view = new View()) {
  const { g, w, h: tall, k: dots } = fit(canvas);
  if (!w || !tall) return;
  g.clearRect?.(0, 0, w, tall);
  const { px, n, after, store, tf, i: at } = hit, later = after.length / 4, { left, vis, step, part } = view.lay({ to: n + Math.max(hit.ahead, later), width: w, pin: n });
  const whole = part > 1 - 1e-9, h = whole ? tall : tall - FOOT * Math.min(1, 6 * (1 - part)), [first, last] = [Math.floor(left), Math.ceil(left + vis)]; // đang thấy trọn mà phóng to dần thì chân hình trượt dần vào, hình không giật
  const [up, down, main, veil, soft, sep] = ink(['--up', '--down', '--ink', '--veil', '--soft', '--line-hi']);
  // Với mẫu 1 nến: ở chế độ giá thật giữ nguyên tỷ lệ biên độ % thật quanh tâm nến khớp; ở chế độ ảnh co giãn dương theo tổng biên độ (không bao giờ lật ngược râu).
  let ghost = null, close = null; // close(i): giá đóng của nến i trong mẫu, đã đưa về thang giá của đoạn này
  if (n === 1) {
    const sm = (sample[1] + sample[2]) / 2, hm = (px[1] + px[2]) / 2;
    const k = hit.realPrice && sm > 0 && hm > 0 ? hm / sm : sample[1] > sample[2] ? (px[1] - px[2]) / (sample[1] - sample[2]) : 0;
    ghost = [hm + (sample[0] - sm) * k, hm + (sample[1] - sm) * k, hm + (sample[2] - sm) * k, hm + (sample[3] - sm) * k];
  } else {
    // Co giãn mẫu cho khít nhất theo bình phương tối thiểu (mẫu nhiều nến).
    let sq = 0, sp = 0, qq = 0, qp = 0;
    const m = 4 * n;
    for (let j = 0; j < m; j++) { sq += sample[j]; sp += px[j]; }
    sq /= m; sp /= m;
    for (let j = 0; j < m; j++) { qq += (sample[j] - sq) ** 2; qp += (sample[j] - sq) * (px[j] - sp); }
    const slope = qq > 1e-12 ? qp / qq : 0;
    close = i => sp + (sample[4 * i + 3] - sq) * slope;
  }
  const { y, bars, bw, mid, edge } = axis(dots, h, view, [[px, 0], [after, n], ...ghost ? [[ghost, 0]] : []]), cut = edge(n), veiled = Math.max(0, cut);
  g.fillStyle = veil; g.fillRect(veiled, 0, w - veiled, h);
  g.strokeStyle = sep; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(cut + 0.5, 0); g.lineTo(cut + 0.5, h); g.stroke(); g.setLineDash([]);
  const candles = () => { bars(g, px, 0, up, down); bars(g, after, n, up, down); };
  if (ghost) {
    candles();
    const x = mid(0), fw = bw + 6;
    const yh = y(ghost[1]), yl = y(ghost[2]), yt = y(Math.max(ghost[0], ghost[3])), yb = y(Math.min(ghost[0], ghost[3])), yc = y(ghost[3]);
    const prevAlpha = g.globalAlpha;
    g.globalAlpha = 0.78;
    g.strokeStyle = main; g.lineWidth = 1.25; g.setLineDash([3, 2]);
    g.beginPath();
    g.moveTo(x, yh); g.lineTo(x, yt);
    g.moveTo(x, yb); g.lineTo(x, yl);
    g.moveTo(x - fw / 2, yt); g.lineTo(x + fw / 2, yt); g.lineTo(x + fw / 2, Math.max(yt + 1, yb)); g.lineTo(x - fw / 2, Math.max(yt + 1, yb)); g.lineTo(x - fw / 2, yt);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = prevAlpha ?? 1;
    g.fillStyle = main; g.fillRect(x - 2, yc - 2, 4, 4);
  } else {
    g.strokeStyle = main; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
    for (let i = Math.max(0, first - 1); i < Math.min(n, last + 1); i++) g.lineTo(edge(i) + step / 2, y(close(i)));
    g.stroke();
    candles(); // nến là thứ cần xem nên vẽ sau cùng: đường mẫu đè lên thì xoá mất doji và nến bé
  }
  g.fillStyle = soft; for (const j of hit.odd ?? []) if (j >= first && j < last) g.fillRect(mid(j) - bw / 2, h - 3, bw, 3); // vạch dưới đáy: nến khác dáng hẳn với mẫu
  if (w - veiled > 60) {
    let top = h, low = 0; // chữ "sau đó" đứng ở góc trên, chỗ đó vướng nến mà góc dưới trống thì xuống góc dưới
    for (let j = Math.max(0, first - n); j < later && mid(n + j) - bw / 2 < veiled + 44; j++) { top = Math.min(top, y(after[4 * j + 1])); low = Math.max(low, y(after[4 * j + 2])); }
    g.font = '12px Inter, sans-serif'; g.fillText('sau đó', veiled + 7, top < 19 && low < h - 18 ? h - 6 : 15);
  }
  if (whole) return;
  const lines = [[0, n, i => px[4 * i + 3], soft], [n, n + later, i => after[4 * (i - n) + 3], soft], ...close ? [[0, n, close, main]] : []];
  foot(g, view, h, { mid, time: store && (i => store.timeOf(tf, at + i)), last: n + later, lines, soft, main });
}

// Nến trực tiếp: mẫu là n nến cuối của rows, trên nền đen chuẩn; phần không đem so (nến trước mẫu, nến đang chạy) trên nền phụ.
// first: rows[0] là nến thứ mấy của dãy; more: lúc đầu muốn thấy thêm mấy nến trước mẫu; digits: giá có mấy số lẻ.
export function drawLive(canvas, { rows, form, n, more = 0, first = 0, digits }, view = new View()) {
  const { g, w, h: tall, k } = fit(canvas);
  if (!w || !tall) return;
  const [up, down, main, veil, panel, sep, soft] = ink(['--up', '--down', '--ink', '--veil', '--panel', '--line-hi', '--soft']);
  g.fillStyle = veil; g.fillRect(0, 0, w, tall);
  if (!rows.length && !form) return;
  const h = tall - FOOT, end = first + rows.length, start = end - n, { left, vis } = view.lay({ from: first, to: end + 2.5, width: w, show: n + more + 2.5 });
  const a = Math.max(first, Math.floor(left)), b = Math.max(a, start), cut = (i, z) => rows.slice(i - first, Math.max(i, z) - first).flatMap(r => r.px), before = cut(a, start), sample = cut(b, Math.min(end, Math.ceil(left + vis)));
  const { y, bars, mid, edge } = axis(k, h, view, [[before, a], [sample, b], [form ?? [], end + 0.5]], 12), [x0, x1] = [edge(start), edge(end)];
  g.fillStyle = panel; g.fillRect(x0, 0, x1 - x0, h);
  // Phủ một lớp nền mỏng lên những nến trước mẫu để làm nổi mẫu; vuốt về quá khứ, mẫu ra khỏi hình thì chúng sáng dần lên. Vẽ nến bằng màu trong suốt thì râu hằn sọc giữa thân.
  bars(g, before, a, up, down);
  if (x0 > 0) { g.globalAlpha = 0.55 * Math.min(1, 2 * Math.max(0, Math.min(end, left + vis) - b) / vis); g.fillStyle = veil; g.fillRect(0, 0, x0, h); g.globalAlpha = 1; }
  g.strokeStyle = sep; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath();
  if (start > first) { g.moveTo(x0 + 0.5, 0); g.lineTo(x0 + 0.5, h); }
  g.moveTo(x1 + 0.5, 0); g.lineTo(x1 + 0.5, h); g.stroke(); g.setLineDash([]);
  bars(g, sample, b, up, down);
  if (form) {
    bars(g, form, end + 0.5, up, down);
    const p = Math.round(y(form[3])) + 0.5;
    if (p > 0 && p < h) { g.globalAlpha = 0.72; g.strokeStyle = main; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, p); g.lineTo(w, p); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
  }
  // Giá cao nhất và thấp nhất trong những nến đang thấy trọn, ghi ngay cạnh cây nến đó: vuốt về quá khứ vẫn biết đang xem vùng giá nào.
  const seen = Array.from({ length: Math.max(0, Math.min(end, Math.floor(left + vis)) - Math.ceil(left)) }, (_, i) => Math.ceil(left) + i);
  g.fillStyle = soft; g.font = '11px Inter, sans-serif';
  if (digits !== undefined && seen.length > 1) for (const [j, sign] of [[1, 1], [2, -1]]) {
    const at = seen.reduce((best, i) => (rows[i - first].px[j] - rows[best - first].px[j]) * sign > 0 ? i : best), x = mid(at), side = x < w / 2 ? 1 : -1, p = Math.round(y(rows[at - first].px[j]));
    g.fillRect(side > 0 ? x + 3 : x - 13, p, 10, 1); g.textAlign = side > 0 ? 'left' : 'right'; g.fillText(price(rows[at - first].px[j], digits), x + 16 * side, p + 4);
  }
  g.textAlign = 'left';
  const close = i => rows[i - first].px[3];
  foot(g, view, h, { mid, time: i => rows[i - first].t, last: end, lines: [[first, end, close, soft], [start, end, close, main]], soft, main });
}

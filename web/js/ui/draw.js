export const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// Màu đã phân giải theo giao diện sáng/tối (canvas không hiểu light-dark()). Nhớ lại cho các lần vẽ sau; đổi giao diện thì gọi newInk().
let inks = new Map();
export const newInk = () => { inks = new Map(); };
export function ink(names) {
  if (names.every(n => inks.has(n))) return names.map(n => inks.get(n));
  const probe = document.createElement('i');
  probe.style.forcedColorAdjust = 'none'; // không thì ở chế độ tương phản cao, màu nào cũng thành màu chữ và biểu đồ là một khối đen
  document.body.append(probe);
  for (const n of names) { probe.style.color = `var(${n})`; inks.set(n, getComputedStyle(probe).color); }
  probe.remove();
  return names.map(n => inks.get(n));
}
export function fit(canvas, height) {
  const k = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = height ?? canvas.clientHeight;
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  return { g, w, h };
}

// Hình nhỏ của một mẫu, vẽ bằng SVG: màu tự theo giao diện sáng tối, và có cả trăm hình cũng không ăn vào phần bộ nhớ mà điện thoại dành cho canvas.
const NS = 'http://www.w3.org/2000/svg', TALL = 48;
const node = (name, props, ...kids) => { const el = document.createElementNS(NS, name); for (const k in props) el.setAttribute(k, props[k]); el.append(...kids); return el; };
export function picture(px) {
  const n = px.length / 4, all = Array.from({ length: n }, (_, k) => px.slice(4 * k, 4 * k + 4)), hi = Math.max(...all.map(c => c[1])), lo = Math.min(...all.map(c => c[2])), y = v => +(1 + (hi - v) / (hi - lo) * (TALL - 2)).toFixed(1);
  const side = up => all.flatMap(([o, h, l, c], k) => (c >= o) === up ? [{ x: k, h: y(h), l: y(l), top: y(Math.max(o, c)), bot: y(Math.min(o, c)) }] : []);
  const paths = [true, false].flatMap(up => [
    node('path', { class: up ? 'u' : 'd', 'vector-effect': 'non-scaling-stroke', d: side(up).map(s => `M${s.x + 0.5} ${s.h}V${s.l}`).join('') }),
    node('path', { class: up ? 'u' : 'd', d: side(up).map(s => `M${s.x + 0.14} ${s.top}h.72v${Math.max(1, s.bot - s.top).toFixed(1)}h-.72z`).join('') })]);
  return node('svg', { viewBox: `0 0 ${n} ${TALL}`, preserveAspectRatio: 'none', 'aria-hidden': true }, ...paths);
}

// Trục giá cho các dãy nến, và hàm vẽ một dãy bắt đầu từ ô thứ at.
function axis(h, step, lists) {
  let hi = -Infinity, lo = Infinity;
  for (const a of lists) for (let j = 0; j < a.length; j += 4) { hi = Math.max(hi, a[j + 1]); lo = Math.min(lo, a[j + 2]); }
  const pad = 6, y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad), bw = Math.max(1, Math.floor(step * 0.72)), t = Math.min(1.2, Math.max(0.6, bw / 4));
  const bars = (g, a, at, up, down) => {
    for (let j = 0, x = (at + 0.5) * step; j < a.length; j += 4, x += step) {
      const o = a[j], c = a[j + 3];
      g.fillStyle = c >= o ? up : down;
      g.fillRect(x - t / 2, y(a[j + 1]), t, Math.max(1, y(a[j + 2]) - y(a[j + 1])));
      g.fillRect(x - bw / 2, y(Math.max(o, c)), bw, Math.max(1, Math.abs(y(o) - y(c))));
    }
  };
  return { y, bars };
}

// Đoạn khớp, phần sau đó trên nền sẫm hơn và sau một vạch chia, và đường giá đóng của mẫu chồng lên. Vạch dưới đáy: nến trái dáng với mẫu.
export function drawHit(canvas, hit, sample) {
  const { g, w, h } = fit(canvas), { px, n, after } = hit, step = w / (n + Math.max(hit.ahead, after.length / 4));
  const [up, down, main, veil, soft, line] = ink(['--up', '--down', '--ink', '--veil', '--soft', '--line']), { y, bars } = axis(h, step, [px, after]);
  g.fillStyle = veil; g.fillRect(n * step, 0, w - n * step, h);
  g.fillStyle = line; g.fillRect(n * step, 0, 1, h);
  bars(g, px, 0, up, down);
  bars(g, after, n, up, down);
  g.fillStyle = main; for (const k of hit.odd) g.fillRect((k + 0.14) * step, h - 4, Math.max(1, 0.72 * step), 4);
  // Co giãn mẫu cho khít nhất theo bình phương tối thiểu.
  let sq = 0, sp = 0, qq = 0, qp = 0;
  const m = 4 * n;
  for (let j = 0; j < m; j++) { sq += sample[j]; sp += px[j]; }
  sq /= m; sp /= m;
  for (let j = 0; j < m; j++) { qq += (sample[j] - sq) ** 2; qp += (sample[j] - sq) * (px[j] - sp); }
  g.strokeStyle = main; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
  for (let k = 0; k < n; k++) g.lineTo((k + 0.5) * step, y(sp + (sample[4 * k + 3] - sq) * qp / qq));
  g.stroke();
  if (w - n * step > 60) { g.fillStyle = soft; g.font = '13px Inter, sans-serif'; g.fillText('sau đó', n * step + 6, 15); }
}

// Nến trực tiếp: mẫu trên nền trắng, phần không đem so (nến trước mẫu, nến đang chạy) trên nền sẫm hơn.
export function drawLive(canvas, before, sample, form) {
  const { g, w, h } = fit(canvas), a = before.length / 4, n = sample.length / 4, step = w / (a + n + 2.5);
  const [up, down, main, veil, panel] = ink(['--up', '--down', '--ink', '--veil', '--panel']), { y, bars } = axis(h, step, [before, sample, form ?? []]);
  g.fillStyle = veil; g.fillRect(0, 0, w, h);
  g.fillStyle = panel; g.fillRect(a * step, 0, n * step, h);
  g.globalAlpha = 0.45; bars(g, before, 0, up, down); g.globalAlpha = 1;
  bars(g, sample, a, up, down);
  if (!form) return;
  bars(g, form, a + n + 0.5, up, down);
  const p = Math.round(y(form[3])) + 0.5;
  g.strokeStyle = main; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, p); g.lineTo(w, p); g.stroke(); g.setLineDash([]);
}

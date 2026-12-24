// Mọi hình vẽ bằng canvas và SVG. Màu lấy từ bảng giá trị chung trong style.css.
export const FONT = '14px Inter, sans-serif';
// Màu trên ảnh của người dùng: cố định, vì nền là ảnh chứ không phải trang. dim: phủ lên phần không dùng làm mẫu; paper: lót dưới ảnh trong suốt.
export const MARKS = { read: '#c800c8', guess: '#ff8a00', chosen: '#101214', text: '#ffffff', dim: 'rgba(16,18,20,.55)', paper: '#ffffff' };

// Màu đã phân giải theo giao diện sáng/tối (canvas không hiểu light-dark()). Nhớ lại cho các lần vẽ sau; đổi giao diện thì gọi newInk().
let inks = new Map(), open = null;
export const newInk = () => { inks = new Map(); open = null; };
// Nến tăng có vẽ rỗng không (chế độ nến dễ phân biệt).
export const hollow = () => open ??= getComputedStyle(document.documentElement).getPropertyValue('--hollow').trim() === '1';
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
  return node('svg', { class: 'thumb', viewBox: `0 0 ${n} ${TALL}`, preserveAspectRatio: 'none', 'aria-hidden': true }, ...paths);
}

// Trục giá cho các dãy nến, và hàm vẽ một dãy bắt đầu từ ô thứ at, trên nền màu back.
// Nến vẽ theo điểm ảnh thật của màn hình, cạnh nào cũng khít vào điểm ảnh, thân và râu cùng chẵn hoặc cùng lẻ để râu đứng đúng giữa. Không thì nến bé nhoè ra, khó nhìn dáng.
function axis(g, h, step, lists) {
  let hi = -Infinity, lo = Infinity;
  for (const a of lists) for (let j = 0; j < a.length; j += 4) { hi = Math.max(hi, a[j + 1]); lo = Math.min(lo, a[j + 2]); }
  const pad = 6, y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad), [up, down] = ink(['--up', '--down']);
  const k = g.getTransform().a, thin = Math.max(1, Math.round(k * Math.min(1.2, Math.max(0.6, step * 0.18)))), room = Math.max(1, Math.floor(step * 0.72 * k)), wide = (room - thin) % 2 ? room + (room + 1.5 <= step * k ? 1 : -1) : room;
  const bars = (a, at, back) => {
    g.save(); g.resetTransform();
    for (let j = 0; j < a.length; j += 4) {
      const o = a[j], c = a[j + 3], [high, top, end, low] = [a[j + 1], Math.max(o, c), Math.min(o, c), a[j + 2]].map(v => Math.round(y(v) * k)), tall = Math.max(Math.round(k), end - top), left = Math.round((at + j / 4 + 0.5) * step * k - wide / 2);
      g.fillStyle = c >= o ? up : down;
      g.fillRect(left + (wide - thin) / 2, high, thin, Math.max(1, low - high));
      g.fillRect(left, top, wide, tall);
      const rim = Math.round(k), alpha = g.globalAlpha;
      if (c < o || !hollow() || Math.min(wide, tall) < 3 * rim) continue;
      g.globalAlpha = 1; g.fillStyle = back; g.fillRect(left + rim, top + rim, wide - 2 * rim, tall - 2 * rim); g.globalAlpha = alpha; // khoét ruột nến tăng
    }
    g.restore();
  };
  return { y, bars };
}

// Đoạn khớp, phần sau đó trên nền sẫm hơn và sau một vạch chia, và đường giá đóng của mẫu. Vạch dưới đáy: nến trái dáng với mẫu.
export function drawHit(canvas, hit, sample) {
  const { g, w, h } = fit(canvas), { px, n, after } = hit, step = w / (n + Math.max(hit.ahead, after.length / 4)), edge = n * step, tag = 'sau đó';
  const [main, veil, panel, soft, line] = ink(['--ink', '--veil', '--panel', '--soft', '--line']), { y, bars } = axis(g, h, step, [px, after]);
  g.fillStyle = veil; g.fillRect(edge, 0, w - edge, h);
  g.fillStyle = line; g.fillRect(edge, 0, 1, h);
  // Co giãn mẫu cho khít nhất theo bình phương tối thiểu.
  let sq = 0, sp = 0, qq = 0, qp = 0;
  const m = 4 * n;
  for (let j = 0; j < m; j++) { sq += sample[j]; sp += px[j]; }
  sq /= m; sp /= m;
  for (let j = 0; j < m; j++) { qq += (sample[j] - sq) ** 2; qp += (sample[j] - sq) * (px[j] - sp); }
  // Đường của mẫu nằm dưới nến, để không che mất dáng nến nào.
  g.strokeStyle = main; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
  for (let k = 0; k < n; k++) g.lineTo((k + 0.5) * step, y(sp + (sample[4 * k + 3] - sq) * qp / qq));
  g.stroke();
  bars(px, 0, panel); bars(after, n, veil);
  g.fillStyle = main; for (const k of hit.odd) g.fillRect((k + 0.14) * step, h - 4, Math.max(1, 0.72 * step), 4);
  if (w - edge < 60) return;
  g.fillStyle = soft; g.font = FONT; // chữ đứng trên hay dưới, bên nào nến không chạm tới
  const near = 4 * Math.ceil((g.measureText(tag).width + 12) / step), busy = [...after].slice(0, near).some((v, j) => j % 4 === 1 && y(v) < 20);
  g.fillText(tag, edge + 8, busy ? h - 8 : 16);
}

// Nến trực tiếp: mẫu trên nền trắng, phần không đem so (nến trước mẫu, nến đang chạy) trên nền sẫm hơn.
export function drawLive(canvas, before, sample, form) {
  const { g, w, h } = fit(canvas), a = before.length / 4, n = sample.length / 4, step = w / (a + n + 2.5);
  const [main, veil, panel] = ink(['--ink', '--veil', '--panel']), { y, bars } = axis(g, h, step, [before, sample, form ?? []]);
  g.fillStyle = veil; g.fillRect(0, 0, w, h);
  g.fillStyle = panel; g.fillRect(a * step, 0, n * step, h);
  g.globalAlpha = 0.45; bars(before, 0, veil); g.globalAlpha = 1;
  bars(sample, a, panel);
  if (!form) return;
  bars(form, a + n + 0.5, veil);
  const p = Math.round(y(form[3])) + 0.5;
  g.strokeStyle = main; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, p); g.lineTo(w, p); g.stroke(); g.setLineDash([]);
}

export const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// Màu đã phân giải theo giao diện sáng/tối (canvas không hiểu light-dark()).
export function ink(names) {
  const probe = document.createElement('i');
  document.body.append(probe);
  const out = names.map(n => { probe.style.color = `var(${n})`; return getComputedStyle(probe).color; });
  probe.remove();
  return out;
}
export function fit(canvas, height) {
  const k = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = height ?? canvas.clientHeight;
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const g = canvas.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  return { g, w, h };
}

// Đoạn khớp, phần sau đó trên nền sẫm hơn, và đường giá đóng của mẫu chồng lên.
export function drawHit(canvas, hit, sample) {
  const { g, w, h } = fit(canvas), { px, n, after } = hit, all = n + after.length / 4 + Math.max(0, hit.ahead - after.length / 4);
  const [up, down, main, veil, soft] = ink(['--up', '--down', '--ink', '--veil', '--soft']);
  let hi = -Infinity, lo = Infinity;
  for (const a of [px, after]) for (let j = 0; j < a.length; j += 4) { hi = Math.max(hi, a[j + 1]); lo = Math.min(lo, a[j + 2]); }
  const pad = 6, step = w / all, y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad), bw = Math.max(1, Math.floor(step * 0.72));
  g.fillStyle = veil; g.fillRect(n * step, 0, w - n * step, h);
  const one = (a, k, at) => {
    const [o, H, L, c] = [a[4 * k], a[4 * k + 1], a[4 * k + 2], a[4 * k + 3]], x = (at + 0.5) * step;
    g.fillStyle = c >= o ? up : down;
    const t = Math.min(1.2, Math.max(0.6, bw / 4));
    g.fillRect(x - t / 2, y(H), t, Math.max(1, y(L) - y(H)));
    g.fillRect(x - bw / 2, y(Math.max(o, c)), bw, Math.max(1, Math.abs(y(o) - y(c))));
  };
  for (let k = 0; k < n; k++) one(px, k, k);
  for (let k = 0; k < after.length / 4; k++) one(after, k, n + k);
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

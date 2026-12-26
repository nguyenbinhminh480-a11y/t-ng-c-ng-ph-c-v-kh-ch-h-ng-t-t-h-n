// Mọi thứ vẽ trên canvas: màu, một dãy nến, đoạn giống, biểu đồ trực tiếp, và khung nến vẽ đè lên ảnh chart.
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

// Trục giá cho các dãy nến, và hàm vẽ một dãy bắt đầu từ ô thứ at. k: một đơn vị của trang bằng mấy điểm ảnh thật.
// Cạnh nến nào cũng khít vào điểm ảnh thật, thân và râu cùng chẵn hoặc cùng lẻ để râu đứng đúng giữa. Không thì nến bé nhoè thành vệt mờ, không ra doji hay búa nữa.
function axis(k, h, step, lists) {
  let hi = -Infinity, lo = Infinity;
  for (const a of lists) for (let j = 0; j < a.length; j += 4) { hi = Math.max(hi, a[j + 1]); lo = Math.min(lo, a[j + 2]); }
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) { hi = 1; lo = 0; }
  const pad = 6, y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad), dot = Math.max(1, Math.round(k)), room = step * k, most = Math.round(18 * k);
  let wide = Math.min(most, Math.max(1, Math.floor(0.72 * room))), thin = Math.max(1, Math.round(k * Math.min(1.5, Math.max(0.8, wide / k / 5))));
  if ((wide - thin) % 2) { if (wide < most && wide + 1.5 <= room) wide++; else if (thin > 1) thin--; else if (wide > 3) wide--; }
  const left = at => Math.round((at + 0.5) * room - wide / 2), row = v => Math.round(y(v) * k), rect = (g, x, top, w, tall) => g.fillRect(x / k, top / k, w / k, tall / k);
  const bars = (g, a, at, up, down) => {
    if (step >= 1) {
      for (let j = 0; j < a.length; j += 4) {
        const o = a[j], c = a[j + 3], x = left(at + j / 4), high = row(a[j + 1]), top = row(Math.max(o, c));
        g.fillStyle = c >= o ? up : down;
        rect(g, x + (wide - thin >> 1), high, thin, Math.max(1, row(a[j + 2]) - high));
        rect(g, x, top, wide, Math.max(dot, row(Math.min(o, c)) - top));
      }
      return;
    }
    // Khi hàng nghìn nến nằm gọn trong một khung hẹp (step < 1px), gộp theo từng cột điểm ảnh để vẽ tức thời O(width).
    for (let j = 0, n = 0; j < a.length;) {
      const col = Math.floor((at + n + 0.5) * step), o = a[j];
      let hi = a[j + 1], lo = a[j + 2], c = a[j + 3];
      for (j += 4, n++; j < a.length && Math.floor((at + n + 0.5) * step) === col; j += 4, n++) {
        if (a[j + 1] > hi) hi = a[j + 1];
        if (a[j + 2] < lo) lo = a[j + 2];
        c = a[j + 3];
      }
      const x = Math.round(col * k), w = Math.round((col + 1) * k) - x, high = row(hi), top = row(Math.max(o, c));
      g.fillStyle = c >= o ? up : down;
      rect(g, x, high, w, Math.max(dot, row(lo) - high));
      rect(g, x, top, w, Math.max(dot, row(Math.min(o, c)) - top));
    }
  };
  return { y, bars, bw: wide / k, mid: at => (left(at) + wide / 2) / k }; // mid: giữa cây nến ở ô thứ at
}

// Đoạn khớp, phần sau đó trên nền sẫm hơn, và đường giá đóng của mẫu luồn dưới nến.
export function drawHit(canvas, hit, sample) {
  const { g, w, h, k: dots } = fit(canvas);
  if (!w || !h) return;
  g.clearRect?.(0, 0, w, h);
  const { px, n, after } = hit, step = w / (n + Math.max(hit.ahead, after.length / 4));
  const [up, down, main, veil, soft, sep] = ink(['--up', '--down', '--ink', '--veil', '--soft', '--line-hi']);
  // Với mẫu 1 nến: ở chế độ giá thật giữ nguyên tỷ lệ biên độ % thật quanh tâm nến khớp; ở chế độ ảnh co giãn dương theo tổng biên độ (không bao giờ lật ngược râu).
  let ghost = null;
  if (n === 1) {
    const sm = (sample[1] + sample[2]) / 2, hm = (px[1] + px[2]) / 2;
    const k = hit.realPrice && sm > 0 && hm > 0 ? hm / sm : sample[1] > sample[2] ? (px[1] - px[2]) / (sample[1] - sample[2]) : 0;
    ghost = [hm + (sample[0] - sm) * k, hm + (sample[1] - sm) * k, hm + (sample[2] - sm) * k, hm + (sample[3] - sm) * k];
  }
  const { y, bars, bw, mid } = axis(dots, h, step, ghost ? [px, after, ghost] : [px, after]);
  const cut = Math.round(n * step) + 0.5;
  g.fillStyle = veil; g.fillRect(n * step, 0, w - n * step, h);
  g.strokeStyle = sep; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(cut, 0); g.lineTo(cut, h); g.stroke(); g.setLineDash([]);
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
    // Co giãn mẫu cho khít nhất theo bình phương tối thiểu (mẫu nhiều nến).
    let sq = 0, sp = 0, qq = 0, qp = 0;
    const m = 4 * n;
    for (let j = 0; j < m; j++) { sq += sample[j]; sp += px[j]; }
    sq /= m; sp /= m;
    for (let j = 0; j < m; j++) { qq += (sample[j] - sq) ** 2; qp += (sample[j] - sq) * (px[j] - sp); }
    const slope = qq > 1e-12 ? qp / qq : 0;
    g.strokeStyle = main; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
    for (let k = 0; k < n; k++) g.lineTo((k + 0.5) * step, y(sp + (sample[4 * k + 3] - sq) * slope));
    g.stroke();
    candles(); // nến là thứ cần xem nên vẽ sau cùng: đường mẫu đè lên thì xoá mất doji và nến bé
  }
  g.fillStyle = soft; for (const j of hit.odd ?? []) g.fillRect(mid(j) - bw / 2, h - 3, bw, 3); // vạch dưới đáy: nến khác dáng hẳn với mẫu
  if (w - n * step <= 60) return;
  let top = h, low = 0; // chữ "sau đó" đứng ở góc trên, chỗ đó vướng nến mà góc dưới trống thì xuống góc dưới
  for (let j = 0; j < after.length && mid(n + j / 4) - bw / 2 < cut + 44; j += 4) { top = Math.min(top, y(after[j + 1])); low = Math.max(low, y(after[j + 2])); }
  g.font = '12px Inter, sans-serif'; g.fillText('sau đó', n * step + 7, top < 19 && low < h - 18 ? h - 6 : 15);
}

// Nến trực tiếp: mẫu trên nền đen chuẩn, phần không đem so (nến trước mẫu, nến đang chạy) trên nền phụ.
export function drawLive(canvas, before, sample, form) {
  const { g, w, h, k } = fit(canvas);
  if (!w || !h) return;
  const a = before.length / 4, n = sample.length / 4, step = w / (a + n + 2.5);
  const [up, down, main, veil, panel, sep] = ink(['--up', '--down', '--ink', '--veil', '--panel', '--line-hi']);
  g.fillStyle = veil; g.fillRect(0, 0, w, h);
  if (!a && !n && !form) return;
  const { y, bars } = axis(k, h, step, [before, sample, form ?? []]);
  g.fillStyle = panel; g.fillRect(a * step, 0, n * step, h);
  g.strokeStyle = sep; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath();
  if (a) { const x0 = Math.round(a * step) + 0.5; g.moveTo(x0, 0); g.lineTo(x0, h); }
  const x1 = Math.round((a + n) * step) + 0.5; g.moveTo(x1, 0); g.lineTo(x1, h); g.stroke(); g.setLineDash([]);
  g.globalAlpha = 0.45; bars(g, before, 0, up, down); g.globalAlpha = 1;
  bars(g, sample, a, up, down);
  if (!form) return;
  bars(g, form, a + n + 0.5, up, down);
  const p = Math.round(y(form[3])) + 0.5;
  g.globalAlpha = 0.72; g.strokeStyle = main; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, p); g.lineTo(w, p); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
}

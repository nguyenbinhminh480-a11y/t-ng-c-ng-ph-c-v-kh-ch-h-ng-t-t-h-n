// Vẽ trên canvas: màu, dãy nến, đoạn giống, biểu đồ trực tiếp, và khung nến trên ảnh chart.
const PLAIN = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?)\([^)]+\))$/i;
/** @type {Record<'dark' | 'light', Record<string, string>>} */
const FALLBACK = {
  dark: { '--bg': '#000000', '--panel': '#0a0a0c', '--veil': '#17171b', '--ink': '#f5f5f7', '--soft': '#8e929b', '--line': '#202026', '--line-hi': '#35353e', '--up': '#00c087', '--down': '#f6465d' },
  light: { '--bg': '#f4f5f7', '--panel': '#ffffff', '--veil': '#eceef2', '--ink': '#0d0e11', '--soft': '#525864', '--line': '#dfe2e8', '--line-hi': '#bfc5cf', '--up': '#008a64', '--down': '#d92d43' },
};
/** @param {readonly string[]} names */
export function ink(names) {
  const root = getComputedStyle(document.documentElement);
  const pal = FALLBACK[document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark'];
  const raw = names.map(n => root.getPropertyValue(n).trim() || pal[n] || '');
  if (raw.every(v => PLAIN.test(v))) return raw;
  const probes = names.map((n, i) => {
    if (PLAIN.test(raw[i] ?? '')) return null;
    const el = document.createElement('i'); el.style.color = `var(${n})`; return el;
  });
  const live = probes.filter(el => el !== null);
  document.body.append(...live);
  const out = raw.map((v, i) => (probes[i] ? getComputedStyle(probes[i]).color : v) || pal[names[i] ?? ''] || '#f5f5f7');
  for (const el of live) el.remove();
  return out;
}
export const MARKS = { read: '#d400d4', guess: '#ff8a00', chosen: '#101214', text: '#fff', dim: 'rgba(16,18,20,.5)' };
export const FONT = '13px Inter, sans-serif';
/** @param {CanvasRenderingContext2D} g @param {ReadChartCandle} c @param {number} wide @param {{ k: number, ox?: number, oy?: number, line?: number }} opts */
export function outline(g, c, wide, { k, ox = 0, oy = 0, line = 1 }) {
  const x = (c.x - ox) * k;
  /** @param {number} v */
  const y = v => (-v - oy) * k;
  const bw = Math.max(2, wide * k), top = Math.max(c.o, c.c), bot = Math.min(c.o, c.c);
  g.strokeStyle = c.guess ? MARKS.guess : MARKS.read; g.lineWidth = line;
  g.beginPath(); g.moveTo(x, y(c.h)); g.lineTo(x, y(top)); g.moveTo(x, y(bot)); g.lineTo(x, y(c.l)); g.stroke();
  g.strokeRect(x - bw / 2, y(top), bw, Math.max(1, y(bot) - y(top)));
}
/** @param {HTMLCanvasElement} canvas @param {number} [height] */
export function fit(canvas, height) {
  const k = Math.min(3, devicePixelRatio || 1), w = canvas.clientWidth, h = height ?? canvas.clientHeight;
  const pw = Math.round(w * k), ph = Math.round(h * k);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Không thể khởi tạo khung vẽ biểu đồ');
  g.setTransform(k, 0, 0, k, 0, 0);
  return { g, w, h, k };
}
/** @param {number} k @param {number} h @param {number} step @param {readonly PriceSeries[]} lists */
function axis(k, h, step, lists) {
  let hi = -Infinity, lo = Infinity;
  for (const a of lists) for (let j = 0; j < a.length; j += 4) { hi = Math.max(hi, a[j + 1] ?? 0); lo = Math.min(lo, a[j + 2] ?? 0); }
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) { hi = 1; lo = 0; }
  const pad = 6;
  /** @param {number} v */
  const y = v => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad);
  const dot = Math.max(1, Math.round(k)), room = step * k, most = Math.round(18 * k);
  let wide = Math.min(most, Math.max(1, Math.floor(0.72 * room))), thin = Math.max(1, Math.round(k * Math.min(1.5, Math.max(0.8, wide / k / 5))));
  if ((wide - thin) % 2) { if (wide < most && wide + 1.5 <= room) wide++; else if (thin > 1) thin--; else if (wide > 3) wide--; }
  /** @param {number} at */
  const left = at => Math.round((at + 0.5) * room - wide / 2);
  /** @param {number} v */
  const row = v => Math.round(y(v) * k);
  /** @param {CanvasRenderingContext2D} g @param {number} x @param {number} top @param {number} w @param {number} tall */
  const rect = (g, x, top, w, tall) => g.fillRect(x / k, top / k, w / k, tall / k);
  /** @param {CanvasRenderingContext2D} g @param {PriceSeries} a @param {number} at @param {string} up @param {string} down */
  const bars = (g, a, at, up, down) => {
    if (step >= 1) {
      for (let j = 0; j < a.length; j += 4) {
        const o = a[j] ?? 0, c = a[j + 3] ?? 0, x = left(at + j / 4), high = row(a[j + 1] ?? 0), top = row(Math.max(o, c));
        g.fillStyle = c >= o ? up : down;
        rect(g, x + (wide - thin >> 1), high, thin, Math.max(1, row(a[j + 2] ?? 0) - high));
        rect(g, x, top, wide, Math.max(dot, row(Math.min(o, c)) - top));
      }
      return;
    }
    for (let j = 0, n = 0; j < a.length;) {
      const col = Math.floor((at + n + 0.5) * step), o = a[j] ?? 0;
      let hiBar = a[j + 1] ?? 0, loBar = a[j + 2] ?? 0, c = a[j + 3] ?? 0;
      for (j += 4, n++; j < a.length && Math.floor((at + n + 0.5) * step) === col; j += 4, n++) {
        if ((a[j + 1] ?? 0) > hiBar) hiBar = a[j + 1] ?? 0;
        if ((a[j + 2] ?? 0) < loBar) loBar = a[j + 2] ?? 0;
        c = a[j + 3] ?? 0;
      }
      const x = Math.round(col * k), w = Math.round((col + 1) * k) - x, high = row(hiBar), top = row(Math.max(o, c));
      g.fillStyle = c >= o ? up : down;
      rect(g, x, high, w, Math.max(dot, row(loBar) - high));
      rect(g, x, top, w, Math.max(dot, row(Math.min(o, c)) - top));
    }
  };
  return { y, bars, bw: wide / k, mid: (/** @type {number} */ at) => (left(at) + wide / 2) / k };
}
/** @param {HTMLCanvasElement} canvas @param {DisplayHit} hit @param {PriceSeries} sample */
export function drawHit(canvas, hit, sample) {
  const { g, w, h, k: dots } = fit(canvas);
  if (!w || !h) return;
  g.clearRect?.(0, 0, w, h);
  const { px, n, after } = hit, step = w / (n + Math.max(hit.ahead, after.length / 4));
  const [up = '', down = '', main = '', veil = '', soft = '', sep = ''] = ink(['--up', '--down', '--ink', '--veil', '--soft', '--line-hi']);
  /** @type {OhlcTuple | null} */
  let ghost = null;
  if (n === 1) {
    const s0 = sample[0] ?? 0, s1 = sample[1] ?? 0, s2 = sample[2] ?? 0, s3 = sample[3] ?? 0;
    const p1 = px[1] ?? 0, p2 = px[2] ?? 0, sm = (s1 + s2) / 2, hm = (p1 + p2) / 2;
    const k = hit.realPrice && sm > 0 && hm > 0 ? hm / sm : s1 > s2 ? (p1 - p2) / (s1 - s2) : 0;
    ghost = [hm + (s0 - sm) * k, hm + (s1 - sm) * k, hm + (s2 - sm) * k, hm + (s3 - sm) * k];
  }
  const { y, bars, bw, mid } = axis(dots, h, step, ghost ? [px, after, ghost] : [px, after]);
  const cut = Math.round(n * step) + 0.5;
  g.fillStyle = veil; g.fillRect(n * step, 0, w - n * step, h);
  g.strokeStyle = sep; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(cut, 0); g.lineTo(cut, h); g.stroke(); g.setLineDash([]);
  const candles = () => { bars(g, px, 0, up, down); bars(g, after, n, up, down); };
  if (ghost) {
    candles();
    const x = mid(0), fw = bw + 6, yh = y(ghost[1]), yl = y(ghost[2]), yt = y(Math.max(ghost[0], ghost[3])), yb = y(Math.min(ghost[0], ghost[3])), yc = y(ghost[3]);
    const prevAlpha = g.globalAlpha;
    g.globalAlpha = 0.78; g.strokeStyle = main; g.lineWidth = 1.25; g.setLineDash([3, 2]);
    g.beginPath(); g.moveTo(x, yh); g.lineTo(x, yt); g.moveTo(x, yb); g.lineTo(x, yl);
    g.moveTo(x - fw / 2, yt); g.lineTo(x + fw / 2, yt); g.lineTo(x + fw / 2, Math.max(yt + 1, yb)); g.lineTo(x - fw / 2, Math.max(yt + 1, yb)); g.lineTo(x - fw / 2, yt);
    g.stroke(); g.setLineDash([]); g.globalAlpha = prevAlpha ?? 1;
    g.fillStyle = main; g.fillRect(x - 2, yc - 2, 4, 4);
  } else {
    let sq = 0, sp = 0, qq = 0, qp = 0;
    const m = 4 * n;
    for (let j = 0; j < m; j++) { sq += sample[j] ?? 0; sp += px[j] ?? 0; }
    sq /= m; sp /= m;
    for (let j = 0; j < m; j++) { const ds = (sample[j] ?? 0) - sq; qq += ds * ds; qp += ds * ((px[j] ?? 0) - sp); }
    const slope = qq > 1e-12 ? qp / qq : 0;
    g.strokeStyle = main; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
    for (let k = 0; k < n; k++) g.lineTo((k + 0.5) * step, y(sp + ((sample[4 * k + 3] ?? 0) - sq) * slope));
    g.stroke();
    candles();
  }
  g.fillStyle = soft; for (const j of hit.odd ?? []) g.fillRect(mid(j) - bw / 2, h - 3, bw, 3);
  if (w - n * step <= 60) return;
  let top = h, low = 0;
  for (let j = 0; j < after.length && mid(n + j / 4) - bw / 2 < cut + 44; j += 4) { top = Math.min(top, y(after[j + 1] ?? 0)); low = Math.max(low, y(after[j + 2] ?? 0)); }
  g.font = '12px Inter, sans-serif'; g.fillText('sau đó', n * step + 7, top < 19 && low < h - 18 ? h - 6 : 15);
}
/** @param {HTMLCanvasElement} canvas @param {PriceSeries} before @param {PriceSeries} sample @param {OhlcTuple | null | undefined} form */
export function drawLive(canvas, before, sample, form) {
  const { g, w, h, k } = fit(canvas);
  if (!w || !h) return;
  const a = before.length / 4, n = sample.length / 4, step = w / (a + n + 2.5);
  const [up = '', down = '', main = '', veil = '', panel = '', sep = ''] = ink(['--up', '--down', '--ink', '--veil', '--panel', '--line-hi']);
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

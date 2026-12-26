// Đọc nến từ ảnh chart. Đầu vào là ImageData, đầu ra là nến theo đơn vị pixel (giá = -y).
//
// Ý chính: tìm hai màu nến -> tô nhãn từng pixel -> suy ra nhịp đều của các nến theo chiều ngang
// -> đo thân và râu trong từng ô nhịp. BTC giao dịch 24/7 nên giá mở luôn sát giá đóng trước đó;
// dựa vào đó để tự biết màu nào là tăng và chọn cách đọc hợp lý nhất.

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const chroma = c => Math.max(...c) - Math.min(...c);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
function hue([r, g, b]) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const hueGap = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };

export class ReadError extends Error {}

function view(img, crop) {
  const rx = crop?.x ?? 0, ry = crop?.y ?? 0, rw = crop?.w ?? img.width, rh = crop?.h ?? img.height;
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || Number.isNaN(rw) || Number.isNaN(rh)) {
    return { x: 0, y: 0, w: 0, h: 0, stride: img.width, d: img.data };
  }
  const x = Math.max(0, Math.round(rx)), y = Math.max(0, Math.round(ry));
  const w = Math.max(0, Math.min(img.width - x, Math.round(rw))), h = Math.max(0, Math.min(img.height - y, Math.round(rh)));
  return { x, y, w, h, stride: img.width, d: img.data };
}

// Các cụm màu trong vùng ảnh, nhiều pixel trước.
export function palette(img, crop) {
  const v = view(img, crop), bins = new Map();
  for (let y = 0; y < v.h; y++) for (let x = 0, p = ((v.y + y) * v.stride + v.x) * 4; x < v.w; x++, p += 4) {
    const key = (v.d[p] >> 4) << 8 | (v.d[p + 1] >> 4) << 4 | v.d[p + 2] >> 4;
    let b = bins.get(key);
    if (!b) bins.set(key, b = [0, 0, 0, 0]);
    b[0]++; b[1] += v.d[p]; b[2] += v.d[p + 1]; b[3] += v.d[p + 2];
  }
  const out = [];
  for (const [n, r, g, b] of [...bins.values()].sort((a, b) => b[0] - a[0]).slice(0, 400)) {
    const c = [r / n, g / n, b / n], near = out.find(o => dist(o.c, c) < 34);
    if (near) near.n += n; else out.push({ c, n });
  }
  return out.sort((a, b) => b.n - a.n);
}

// Những cặp màu có thể là màu nến, cặp hợp lý nhất trước.
function colorPairs(pal, area) {
  const bg = pal[0].c;
  const inks = pal.slice(1).filter(p => p.n > Math.max(12, area * 2e-5) && dist(p.c, bg) > 60);
  const vivid = inks.filter(p => chroma(p.c) >= 45).slice(0, 12);
  // Cùng một màu nhưng nhạt hơn thường là cột khối lượng trong suốt: gộp theo sắc độ, giữ bản đậm nhất còn đáng kể.
  const hues = [];
  for (const p of vivid) {
    const g = hues.find(h => hueGap(h[0].c, p.c) < 22);
    if (g) g.push(p); else hues.push([p]);
  }
  const strong = (g, share) => { // bản đậm nhất trong nhóm mà vẫn chiếm ít nhất share so với bản phổ biến nhất
    const most = Math.max(...g.map(p => p.n));
    return g.filter(p => p.n >= most * share).sort((a, b) => dist(b.c, bg) - dist(a.c, bg))[0];
  };
  const groups = hues.sort((a, b) => Math.max(...b.map(p => p.n)) - Math.max(...a.map(p => p.n))).slice(0, 4);
  const reps = groups.map(g => strong(g, 0.15));
  const gray = inks.filter(p => chroma(p.c) < 45 && dist(p.c, bg) > 110).slice(0, 2);
  const pairs = [];
  for (let i = 0; i < reps.length; i++) for (let j = i + 1; j < reps.length; j++) pairs.push([reps[i].c, reps[j].c]);
  for (const r of reps.slice(0, 2)) for (const g of gray) pairs.push([r.c, g.c]);
  // Nến rỗng chỉ có viền mảnh nên ít pixel hơn hẳn cột khối lượng cùng màu: thử thêm bản đậm hơn.
  const faint = groups.slice(0, 3).map(g => strong(g, 0.015));
  for (let i = 0; i < faint.length; i++) for (let j = i + 1; j < faint.length; j++)
    if (faint[i] !== reps[i] || faint[j] !== reps[j]) pairs.push([faint[i].c, faint[j].c]);
  if (gray.length === 2 && !reps.length) pairs.push([gray[0].c, gray[1].c]);
  // Viền nến rỗng quá mảnh nên màu đo được luôn nhạt hơn màu thật, và cột khối lượng (cũng là màu nến pha loãng) trông thành nến.
  // Cột thì rộng nên đo màu được chính xác, và cột của hai màu pha loãng như nhau: màu nào có nến đặc sẽ cho biết
  // độ pha loãng, từ đó suy ra màu thật của viền bên kia. Cột thật to không kém nến đặc; nhỏ hơn thì chỉ là rìa nhoè.
  const top = g => g.reduce((a, b) => b.n > a.n ? b : a), most = Math.max(0, ...inks.map(p => p.n)), grays = inks.filter(p => chroma(p.c.map((x, k) => x - bg[k])) < dist(p.c, bg) * 0.25);
  const toward = (c, t) => c.map((x, k) => bg[k] + (x - bg[k]) * t);
  for (const g of groups) {
    const full = strong(g, 0.15), pale = g.filter(p => dist(p.c, bg) < dist(full.c, bg) * 0.8), vol = pale.length && top(pale);
    if (!vol || vol.n < Math.max(full.n * 0.8, most * 0.3)) continue;
    const share = dist(vol.c, bg) / dist(full.c, bg);
    if (share < 0.25 || dist(vol.c, toward(full.c, share)) > 20) continue;
    for (const o of [...groups.filter(o => o !== g), grays].filter(o => o.length).map(top)) {
      if (o.n < vol.n * 0.3 || o.n > vol.n * 3.3) continue;
      const c = toward(o.c, 1 / share), real = c.map(x => Math.max(0, Math.min(255, x)));
      if (dist(c, real) < 30 && !pairs.some(p => Math.min(dist(p[0], full.c) + dist(p[1], real), dist(p[1], full.c) + dist(p[0], real)) < 24)) pairs.push([full.c, real]);
    }
  }
  return { bg, pairs: pairs.slice(0, 24), vivid: vivid.map(p => p.c) };
}

// lab: 0 không phải nến, 1/2 theo màu; ink: độ khác nền 0..255 (so với độ tương phản của nến).
function label(v, bg, pair, vivid) {
  const { w, h } = v, lab = new Uint8Array(w * h), ink = new Uint8Array(w * h);
  const vec = pair.map(c => c.map((x, k) => x - bg[k])), len2 = vec.map(u => u[0] ** 2 + u[1] ** 2 + u[2] ** 2);
  const ref = Math.sqrt(Math.min(...len2));
  // Màu khác trong ảnh (đường MA...): pixel gần chúng hơn thì không tính là nến.
  const rivals = vivid.filter(c => pair.every(q => dist(q, c) > 70 && hueGap(q, c) > 14))
    .map(c => c.map((x, k) => x - bg[k])).map(u => [u, u[0] ** 2 + u[1] ** 2 + u[2] ** 2]);
  let pure = 0, all = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, p = ((v.y + y) * v.stride + v.x) * 4; x < w; x++, p += 4, i++) {
    const a = v.d[p] - bg[0], b = v.d[p + 1] - bg[1], c = v.d[p + 2] - bg[2], far = Math.sqrt(a * a + b * b + c * c);
    if (far < 12) continue;
    ink[i] = Math.min(255, far / ref * 200);
    let best = 0, score = 1;
    for (let k = 0; k < 2; k++) {
      const u = vec[k], t = (a * u[0] + b * u[1] + c * u[2]) / len2[k];
      if (t < 0.6 || t > 1.5) continue;
      const res = Math.sqrt(Math.max(0, far * far - t * t * len2[k])) / Math.sqrt(len2[k]);
      const s = res / 0.33 + Math.max(0, t - 1.15);
      if (s < score) { score = s; best = k + 1; }
    }
    if (best && rivals.length) {
      const own = vec[best - 1], t0 = (a * own[0] + b * own[1] + c * own[2]) / len2[best - 1];
      const mine = far * far - t0 * t0 * len2[best - 1];
      if (mine > len2[best - 1] * 0.02) for (const [u, l2] of rivals) {
        const t = (a * u[0] + b * u[1] + c * u[2]) / l2;
        if (t > 0.35 && far * far - t * t * l2 < mine * 0.4) { best = 0; break; }
      }
    }
    lab[i] = best;
    if (best) {
      const u = vec[best - 1];
      all++; if (Math.abs(a - u[0]) + Math.abs(b - u[1]) + Math.abs(c - u[2]) < 60) pure++;
    }
  }
  return { w, h, lab, ink, purity: all ? pure / all : 0 };
}

// Xoá đường giá hiện tại (nét đứt hoặc liền, cùng màu nến) để nó không nối các nến lại hay tạo nến giả.
// Dấu hiệu: một hàng có nhiều mẩu mỏng nằm ở những cột vốn đã có nến ở độ cao khác.
function dropPriceLine({ w, h, lab, ink }) {
  const tall = new Uint8Array(w), run = new Uint16Array(w * h);
  const T = Math.max(4, Math.round(h / 250));
  for (let x = 0; x < w; x++) for (let y = 0; y < h;) {
    const k = lab[y * w + x];
    if (!k) { y++; continue; }
    let e = y; while (e < h && lab[e * w + x]) e++;
    for (let q = y; q < e; q++) run[q * w + x] = e - y;
    if (e - y > T) tall[x] = 1;
    y = e;
  }
  let busy = 0; for (const t of tall) busy += t;
  const hit = [];
  for (let y = 0; y < h; y++) {
    let thin = 0, over = 0;
    for (let x = 0; x < w; x++) { const r = run[y * w + x]; if (r && r <= T) { thin++; over += tall[x]; } }
    if (thin > w * 0.12 && over > busy * 0.12 && over > thin * 0.2) hit.push(y);
  }
  // Một đường thật chỉ dày vài pixel.
  for (let i = 0; i < hit.length;) {
    let j = i; while (j + 1 < hit.length && hit[j + 1] - hit[j] <= 1) j++;
    if (hit[j] - hit[i] < T + 1) for (let y = Math.max(0, hit[i] - 1); y <= Math.min(h - 1, hit[j] + 1); y++)
      for (let x = 0; x < w; x++) { const q = y * w + x; if (run[q] && run[q] <= T) { lab[q] = 0; ink[q] = 0; } }
    i = j + 1;
  }
}

// Trục giá là vạch dọc đậm chạy hết chiều cao ở phía phải: bỏ mọi thứ từ vạch trở đi.
function cutAxis({ w, h, lab, ink }) {
  for (let x = w - 1; x > w * 0.6; x--) {
    let n = 0;
    for (let y = 0; y < h; y++) n += ink[y * w + x] >= 90;
    if (n < h * 0.85) continue;
    for (let y = 0; y < h; y++) for (let q = x - 1; q < w; q++) lab[y * w + q] = ink[y * w + q] = 0;
  }
}

function blobs({ w, h, lab }) {
  const seen = new Uint8Array(w * h), out = [], stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!lab[s] || seen[s]) continue;
    const k = lab[s], b = { k, x0: w, x1: -1, y0: h, y1: -1, n: 0 };
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      b.n++;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      if (x && lab[i - 1] === k && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && lab[i + 1] === k && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y && lab[i - w] === k && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && lab[i + w] === k && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w); }
    }
    b.w = b.x1 - b.x0 + 1; b.h = b.y1 - b.y0 + 1;
    out.push(b);
  }
  return out;
}

// Dải ngang chứa nến: tách các ô (panel), bỏ ô khối lượng vì các cột của nó chung một đáy.
function candleBand(m) {
  const rows = new Int32Array(m.h);
  for (let y = 0, i = 0; y < m.h; y++) for (let x = 0; x < m.w; x++, i++) if (m.lab[i]) rows[y]++;
  const bands = [], gap = Math.max(2, Math.round(m.h * 0.006));
  for (let y = 0, empty = gap, cur = null; y < m.h; y++) {
    if (!rows[y]) { empty++; continue; }
    if (empty >= gap) bands.push(cur = { y0: y, y1: y, n: 0 });
    cur.y1 = y; cur.n += rows[y]; empty = 0;
  }
  for (const b of bands) {
    const parts = m.blobs.filter(c => c.y0 >= b.y0 && c.y1 <= b.y1 && c.n >= 4);
    b.parts = parts.length;
    b.volume = parts.length >= 6 && parts.filter(c => b.y1 - c.y1 <= 2).length > parts.length * 0.7;
  }
  const usable = bands.filter(b => !b.volume && b.parts >= 3);
  return usable.sort((a, b) => b.n * (b.y1 - b.y0 + 1) - a.n * (a.y1 - a.y0 + 1))[0] || null;
}

// Cột khối lượng sát ngay dưới nến: nhiều mảnh chung một đáy. Xoá chúng rồi tính lại.
function dropVolume(m, band) {
  const parts = m.blobs.filter(b => b.y1 <= band.y1 && b.y0 >= band.y0 && b.n >= 4);
  const feet = parts.filter(b => band.y1 - b.y1 <= 1);
  const width = median(feet.map(b => b.w));
  if (feet.length < 8 || feet.reduce((a, b) => a + b.w, 0) < m.w * 0.2 || width < 2) return false;
  for (const f of feet) for (let x = f.x0; x <= f.x1; x++)
    for (let y = band.y1, miss = 0; y >= 0 && miss < 2; y--) {
      const i = y * m.w + x;
      if (m.ink[i] < 40) miss++; else miss = 0;
      m.lab[i] = 0; m.ink[i] = 0;
    }
  return true;
}

// Nhịp ngang: tâm nến = x0 + p·k. Dò p cộng hưởng mạnh nhất với tâm các mảnh (mảnh lớn nặng ký hơn),
// nên vài mảnh lạc hay nến thiếu không làm lệch pha.
function grids(m, parts) {
  const tally = new Map();
  for (const b of parts) if (b.w >= 2 && b.w < m.w / 6) tally.set(b.w, (tally.get(b.w) || 0) + Math.min(b.n, b.w * 60));
  if (!tally.size) return [];
  const at = w => (tally.get(w - 1) || 0) + (tally.get(w) || 0) * 1.5 + (tally.get(w + 1) || 0);
  const widths = [...tally.keys()].sort((a, b) => at(b) - at(a)), out = [];
  for (const bw of new Set([widths[0], widths.find(w => Math.abs(w - widths[0]) > 2) ?? widths[0]])) {
    const good = parts.filter(b => b.w >= bw * 0.7 && b.w <= bw * 1.3 + 1);
    if (good.length < 4) continue;
    const cs = good.map(b => (b.x0 + b.x1 + 1) / 2), ws = good.map(b => Math.min(b.n, bw * 20));
    const sum = ws.reduce((a, b) => a + b, 0), left = Math.min(...cs), span = Math.max(...cs) - left;
    if (span < bw * 4) continue;
    const wave = p => {
      let re = 0, im = 0;
      for (let i = 0; i < cs.length; i++) { const t = 2 * Math.PI * (cs[i] - left) / p; re += ws[i] * Math.cos(t); im += ws[i] * Math.sin(t); }
      return [Math.hypot(re, im) / sum, Math.atan2(im, re)];
    };
    const found = [];
    for (let p = Math.max(2.5, bw * 0.95); p < Math.min(bw * 6 + 4, span / 3); p += 0.12 * p * p / span) found.push([wave(p)[0], p]);
    const top = Math.max(...found.map(f => f[0]));
    let p = found.filter(f => f[0] > top * 0.9).pop()?.[1]; // nhịp lớn nhất; ước số của nó cũng cộng hưởng
    if (!p) continue;
    for (let d = 0.06 * p * p / span; d > 1e-4; d /= 2) for (const q of [p - d, p + d]) if (wave(q)[0] > wave(p)[0]) p = q;
    out.push({ p, x0: left + wave(p)[1] / (2 * Math.PI) * p, bw });
  }
  return out;
}

// Đo một nến trong ô nhịp có tâm cx.
function measure(m, band, cx, bw, parts) {
  const own = parts.filter(b => Math.abs((b.x0 + b.x1 + 1) / 2 - cx) < bw * 0.45 + 0.6 && b.w <= bw * 1.35 + 1).sort((a, b) => b.n - a.n)[0];
  let L = own && own.w >= bw * 0.7 ? own.x0 : Math.round(cx - bw / 2);
  let R = own && own.w >= bw * 0.7 ? own.x1 : L + bw - 1;
  L = Math.max(0, L); R = Math.min(m.w - 1, R);
  const W = R - L + 1, sum = [0, 0, 0];
  for (let y = band.y0; y <= band.y1; y++) for (let x = L; x <= R; x++) sum[m.lab[y * m.w + x]]++;
  const k = sum[1] >= sum[2] ? 1 : 2;
  if (sum[k] < Math.max(2, W * 0.6)) return null;
  const count = y => { let n = 0; for (let x = L; x <= R; x++) n += m.lab[y * m.w + x] === k; return n; };
  const inky = (y, x, min = 60) => m.ink[y * m.w + x] >= min;
  const need = Math.max(2, W * 0.62);
  // Các đoạn dọc đủ rộng để là thân nến.
  const runs = [];
  for (let y = band.y0, cur = null; y <= band.y1; y++) {
    if (count(y) >= need) { if (cur) cur.y1 = y; else runs.push(cur = { y0: y, y1: y }); } else cur = null;
  }
  // Nối hai đoạn nếu ở giữa bị đường khác che, hoặc nến rỗng chỉ có viền.
  for (let r = 0; r + 1 < runs.length;) {
    const a = runs[r], b = runs[r + 1];
    let covered = true, hollow = W >= 5;
    for (let y = a.y1 + 1; y < b.y0; y++) {
      let n = 0;
      for (let x = L; x <= R; x++) n += inky(y, x, 40);
      if (n < W * 0.6) covered = false;
      const side = x => m.lab[y * m.w + x] === k;
      if (!((side(L) || side(L + 1)) && (side(R) || side(R - 1)))) hollow = false;
    }
    if ((covered && b.y0 - a.y1 <= Math.max(8, W)) || hollow) { a.y1 = b.y1; runs.splice(r + 1, 1); } else r++;
  }
  const third = Math.max(1, Math.round(W / 3)), M0 = L + Math.floor((W - third) / 2), M1 = M0 + third - 1;
  const spine = y => { for (let x = M0; x <= M1; x++) if (m.lab[y * m.w + x] === k) return true; return false; };
  const thin = y => { // nét mảnh nhạt màu (râu bị JPEG làm phai), không phải mảng rộng
    let on = false;
    for (let x = M0; x <= M1; x++) if (inky(y, x, 66)) on = true;
    return on && !(inky(y, L, 40) && inky(y, R, 40));
  };
  const walk = (y, dir) => {
    let end = y, miss = 0;
    for (let q = y + dir; q >= band.y0 - 3 && q <= band.y1 + 3 && q >= 0 && q < m.h; q += dir) {
      if (spine(q)) { end = q; miss = 0; continue; }
      if (thin(q)) { if (!miss) end = q; continue; }
      let blank = true;
      for (let x = M0; x <= M1; x++) if (inky(q, x, 40)) blank = false;
      miss += blank ? 2 : 1;
      if (miss > 5) break;
    }
    return end;
  };
  let body = runs.sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0], sure = true;
  if (body && body.y0 === body.y1 && runs.length > 1) {
    // Nhiều vạch 1px: chọn vạch nằm trên râu dài nhất.
    body = runs.map(r => ({ ...r, len: walk(r.y1, 1) - walk(r.y0, -1) })).sort((a, b) => b.len - a.len)[0];
  }
  if (!body) { // chỉ thấy râu: coi như thân phẳng ở hàng rộng nhất
    let best = -1, y = band.y0;
    for (let q = band.y0; q <= band.y1; q++) { const c = count(q); if (c > best) { best = c; y = q; } }
    body = { y0: y, y1: y }; sure = false;
  }
  const hi = walk(body.y0, -1), lo = walk(body.y1, 1);
  const veil = (y, dir) => { // số hàng ngay sát mép thân bị nét khác màu phủ lên
    let n = 0;
    for (let q = y + dir; q >= 0 && q < m.h && n < 12; q += dir, n++) {
      let c = 0;
      for (let x = L; x <= R; x++) c += inky(q, x, 40) && m.lab[q * m.w + x] !== k;
      if (c < Math.max(2, W * 0.45)) break;
    }
    return n;
  };
  const veilTop = veil(body.y0, -1), veilBottom = veil(body.y1, 1);
  return { k, veilTop, veilBottom, x: (L + R + 1) / 2, L, R, top: body.y0, bottom: body.y1 + 1, high: hi, low: lo + 1, sure };
}

// Chuỗi nến dài nhất mà nến sau nối liền nến trước theo chiều dọc. Chữ, nhãn, nét lạc không nối được nên bị loại,
// kể cả khi nằm giữa chuỗi (chỗ đó thành nến đoán).
function chain(cs) {
  const span = median(cs.map(c => c.low - c.high)) + 2;
  const best = cs.map(() => 1), from = cs.map(() => -1);
  for (let i = 1; i < cs.length; i++) for (let j = i - 1; j >= 0 && cs[i].slot - cs[j].slot <= 9; j--) {
    const a = cs[j], b = cs[i], step = b.slot - a.slot;
    const body = Math.max(0, b.top - a.bottom, a.top - b.bottom), range = Math.max(b.high - a.low, a.high - b.low);
    if (range > span * (0.3 + 0.5 * (step - 1)) + 2 || body > span * (1 + 0.5 * (step - 1)) + 3) continue;
    const v = best[j] + 1 - 0.5 * (step - 1) - 0.5 * Math.min(1, body / span);
    if (v > best[i]) { best[i] = v; from[i] = j; }
  }
  const out = [];
  for (let i = best.indexOf(Math.max(...best)); i >= 0; i = from[i]) out.unshift(cs[i]);
  return out;
}

function extract(m, band, grid) {
  const inBand = m.blobs.filter(b => b.y1 >= band.y0 && b.y0 <= band.y1);
  const from = Math.ceil((grid.bw / 2 - grid.x0) / grid.p - 0.35), to = Math.floor((m.w - grid.bw / 2 - grid.x0) / grid.p + 0.35);
  if (to - from > 3000) return null;
  let cs = [];
  for (let k = from; k <= to; k++) {
    const cx = grid.x0 + k * grid.p, c = measure(m, band, cx, grid.bw, inBand);
    if (c && c.L > 0 && c.R < m.w - 1) cs.push({ ...c, slot: k });
  }
  if (cs.length < 3) return null;
  // Nhãn giá là một khối chữ nhật đặc cùng màu nến: từ mép trái của nó trở đi không còn nến.
  for (const b of inBand) {
    if (b.w < grid.bw * 2.5 || b.h < 7 || b.n < b.w * b.h * 0.5) continue;
    const row = y => { let n = 0; for (let x = b.x0; x <= b.x1; x++) n += m.lab[y * m.w + x] === b.k; return n; };
    const edge = Math.max(2, Math.round(b.h * 0.25)), full = (y0, y1) => { for (let y = y0; y <= y1; y++) if (row(y) > b.w * 0.85) return true; return false; };
    if (full(b.y0, b.y0 + edge) && full(b.y1 - edge, b.y1)) cs = cs.filter(c => c.x < b.x0 || c.x > b.x1 + 4 * grid.p);
  }
  if (cs.length < 3) return null;
  cs = chain(cs);
  // Đường giá chỉ kéo sang phải nến cuối: một dãy "nến" mỏng cùng một độ cao.
  const flat = c => c.low - c.high <= Math.max(4, m.h / 250);
  let tail = 0;
  while (tail < cs.length - 3) {
    const c = cs[cs.length - 1 - tail], q = cs[cs.length - 1];
    if (!flat(c) || Math.abs(c.top - q.top) > 1) break;
    tail++;
  }
  if (tail) cs.length -= tail;
  while (cs.length > 5 && !cs[cs.length - 1].sure) cs.pop(); // chữ số trên trục giá
  return cs;
}

// Mép thân bị che thì lấy theo nến bên cạnh: giá mở nến này = giá đóng nến trước.
function unveil(cs, up) {
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i];
    if (b.slot !== a.slot + 1) continue;
    const ka = a.k === up ? 'top' : 'bottom', kb = b.k === up ? 'bottom' : 'top';
    const ra = ka === 'top' ? [a.top - a.veilTop, a.top] : [a.bottom, a.bottom + a.veilBottom];
    const rb = kb === 'top' ? [b.top - b.veilTop, b.top] : [b.bottom, b.bottom + b.veilBottom];
    if (a[ka] === b[kb]) continue;
    if (b[kb] >= ra[0] && b[kb] <= ra[1]) a[ka] = b[kb];
    else if (a[ka] >= rb[0] && a[ka] <= rb[1]) b[kb] = a[ka];
    for (const c of [a, b]) { c.high = Math.min(c.high, c.top); c.low = Math.max(c.low, c.bottom); }
  }
}

const edges = (c, up) => c.k === up ? [c.bottom, c.top] : [c.top, c.bottom]; // [y mở, y đóng]
function continuity(cs, up) {
  const e = [];
  for (let i = 1; i < cs.length; i++) if (cs[i].slot === cs[i - 1].slot + 1) e.push(Math.abs(edges(cs[i], up)[0] - edges(cs[i - 1], up)[1]));
  return e.length ? e.reduce((a, b) => a + Math.min(b, 60), 0) / e.length : 60;
}

// colors (tuỳ chọn): [[r,g,b],[r,g,b]] do người dùng chỉ, màu tăng trước.
export function readChart(img, crop, colors) {
  const v = view(img, crop);
  if (!(v.w >= 20 && v.h >= 20)) throw new ReadError('Vùng chọn quá nhỏ.');
  const pal = palette(img, crop);
  if (!pal.length) throw new ReadError('Vùng chọn quá nhỏ.');
  const { bg, pairs, vivid } = colorPairs(pal, v.w * v.h);
  const tries = colors ? [colors] : pairs;
  if (!tries.length) throw new ReadError('Không thấy hai màu nến trong ảnh. Hãy khoanh sát phần nến, hoặc tự chỉ màu nến.');
  let best = null;
  for (const pair of tries) {
    const m = label(v, bg, pair, vivid);
    cutAxis(m);
    dropPriceLine(m);
    m.blobs = blobs(m);
    let band = candleBand(m);
    if (band && dropVolume(m, band)) { m.blobs = blobs(m); band = candleBand(m); }
    if (!band) continue;
    const parts = m.blobs.filter(b => b.y0 >= band.y0 && b.y1 <= band.y1 && b.n >= 3);
    for (const grid of grids(m, parts)) {
      const cs = extract(m, band, grid);
      if (!cs) continue;
      const slots = cs[cs.length - 1].slot - cs[0].slot + 1, fill = cs.length / slots;
      const e1 = continuity(cs, 1), e2 = continuity(cs, 2), up = e1 <= e2 ? 1 : 2;
      const range = cs.reduce((a, c) => a + c.low - c.high, 0) / cs.length;
      const smooth = Math.exp(-3 * Math.max(0, Math.min(e1, e2) - 0.5) / Math.max(3, range));
      const both = Math.min(cs.filter(c => c.k === 1).length, cs.filter(c => c.k === 2).length) / cs.length;
      const mass = parts.reduce((a, b) => a + b.n, 0);
      const area = cs.reduce((a, c) => a + (c.R - c.L + 1) * (c.bottom - c.top) + (c.low - c.high), 0), cover = Math.min(1, 1.6 * area / (mass + 1));
      const quality = cover * m.purity ** 2 * fill * smooth * Math.min(1, 0.4 + both * 3) * Math.min(1, cs.length / 12) * Math.sqrt(cs.length) * Math.log(mass + 1);
      if (!best || quality > best.quality) best = { quality, cover, cs, grid, up, pair, fill, smooth, sureUp: Math.abs(e1 - e2) > 1 };
    }
  }
  if (!best || best.cs.length < 5 || best.fill < 0.6 || best.smooth < 0.15 || best.cover < 0.3)
    throw new ReadError('Không đọc được dãy nến đều nhau. Hãy khoanh sát phần nến, dùng ảnh rõ hơn, hoặc tự chỉ màu nến.');
  let { cs, up, pair } = best;
  if (colors) up = 1; else if (!best.sureUp) { // gần như không phân biệt được: theo thói quen xanh tăng, đỏ giảm
    const red = c => { const h = hue(c); return chroma(c) > 45 && (h < 45 || h > 315); };
    if (red(pair[0]) !== red(pair[1])) up = red(pair[0]) ? 2 : 1;
  }
  unveil(cs, up);
  const out = [], warnings = [];
  for (const c of cs) {
    const prev = out[out.length - 1];
    for (let s = prev ? prev.slot + 1 : c.slot; s < c.slot; s++) { // ô trống: nến phẳng nối hai bên, để người dùng kiểm tra
      const y = prev.c;
      out.push({ slot: s, x: best.grid.x0 + s * best.grid.p, o: y, h: y, l: y, c: y, guess: true });
    }
    const [o, cl] = edges(c, up);
    out.push({ slot: c.slot, x: c.x, o: -o, h: -c.high, l: -c.low, c: -cl, guess: !c.sure });
  }
  const guessed = out.filter(c => c.guess).length;
  if (guessed) warnings.push(`${guessed} nến không rõ, đang đoán`);
  if (best.grid.bw < 4) warnings.push('Nến trong ảnh rất nhỏ, râu và thân có thể lệch');
  return {
    candles: out.map(c => ({ x: c.x + v.x, o: c.o - v.y, h: c.h - v.y, l: c.l - v.y, c: c.c - v.y, guess: c.guess })),
    pitch: best.grid.p, width: best.grid.bw, colors: { bg, up: pair[up - 1], down: pair[2 - up] }, warnings,
  };
}

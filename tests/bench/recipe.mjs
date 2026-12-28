// Mỗi ảnh đo vẽ những gì: đoạn nến, sàn, màu, khung, độ nét, mức nén đều do cặp số (bộ, ảnh) quyết định. Đổi thứ tự các lần gọi r() là đổi mọi ảnh.
// Vẽ ra sao là việc của page.html; đọc rồi chấm là việc của run.mjs.
const UNTIL = { '1h-00': 134000, '4h-00': 33000, '1d-00': 5600 }; // khối cuối dài ra theo thời gian: chốt lại để các lần đo dùng cùng bộ ảnh
export const BLOCKS = ['1h-00', '4h-00', '1d-00', '15m-01'];
const THEMES = {
  tvLight: { bg: '#ffffff', grid: '#f0f3fa', text: '#131722', up: '#089981', down: '#f23645' },
  tvDark: { bg: '#131722', grid: '#1e222d', text: '#d1d4dc', up: '#26a69a', down: '#ef5350' },
  bnDark: { bg: '#181a20', grid: '#22262d', text: '#848e9c', up: '#0ecb81', down: '#f6465d' },
  bnLight: { bg: '#ffffff', grid: '#eaecef', text: '#707a8a', up: '#2ebd85', down: '#f6465d' },
  blueRed: { bg: '#ffffff', grid: '#eeeeee', text: '#333333', up: '#2962ff', down: '#e91e63' },
  whiteBlue: { bg: '#0c0e15', grid: '#1a1d26', text: '#aaaaaa', up: '#ffffff', down: '#2962ff' },
}, { tvLight, tvDark, bnDark, bnLight } = THEMES;
const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pick = (r, a) => a[Math.floor(r() * a.length)];

// Đoạn n nến bất kỳ của khối f. -> { i, bars }
function slice(r, f, B, n, id) {
  const from = f === '1d-00' ? 900 : f === '4h-00' ? 6000 : 30000, i = from + Math.floor(r() * ((UNTIL[f] ?? B.n) - from - n)), v = rng(id);
  return { i, bars: [...Array(n)].map((_, k) => { const j = 4 * (i + k), p = B.px; return { time: 1.6e9 + k * 3600, open: p[j] / 100, high: p[j + 1] / 100, low: p[j + 2] / 100, close: p[j + 3] / 100, volume: (p[j + 1] - p[j + 2]) * (0.5 + v()) }; }) };
}
const marks = (c, names) => names.filter(k => c[k]).map(k => ' ' + k).join('');

/** Ảnh thường gặp: chart của TradingView và Binance với bộ màu của chính họ. */
export function common(blocks, seed, id) {
  const r = rng(id * 7919 + seed * 104729), f = pick(r, BLOCKS), phone = r() < .4;
  const w = phone ? 390 : pick(r, [700, 1000, 1280, 1600]), h = phone ? pick(r, [420, 560]) : pick(r, [420, 600, 800]);
  const lib = r() < .65 ? 'lwc' : 'kl', n = Math.min(Math.floor((w - 90) / pick(r, [6, 8, 10, 14, 20])), 220), { i, bars } = slice(r, f, blocks[f], n, id);
  const theme = pick(r, lib === 'lwc' ? ['tvLight', 'tvDark', 'bnDark', 'bnLight', 'blueRed', 'whiteBlue'] : ['bnDark', 'bnLight', 'tvLight', 'tvDark']);
  const dpr = phone ? pick(r, [2, 3]) : pick(r, [1, 1, 1.5, 2]), deg = r();
  const c = { id, seed, f, i, n, w, h, lib, dpr, bars, ma: r() < .5, vol: r() < .6, line: r() < .7, hollow: lib === 'lwc' && r() < .12, scale: deg < .2 && dpr >= 2 ? .6 : 1, q: deg < .45 ? pick(r, [.6, .75, .85]) : 0 };
  const t = THEMES[theme], tag = `${lib} ${theme} ${w}x${h}@${dpr}${c.scale < 1 ? '×' + c.scale : ''}${c.q ? ' jpg' + c.q : ''}${marks(c, ['ma', 'vol', 'line', 'hollow'])} n=${n}`;
  return { ...c, t: c.hollow ? { ...t, upBody: t.bg } : t, border: c.hollow, tag, key: `${seed}-${id}` };
}

/** Ảnh kiểu lạ, tám loại chia đều: nến tí hon; nền chuyển sắc; mực đen trắng; viền khác màu ruột; chụp cả màn hình điện thoại; dải Bollinger và chữ chìm; bộ màu lạ, có kiểu MT4; độ nét lẻ, bị thu nhỏ. */
export function odd(blocks, seed, id) {
  const KINDS = ['nhỏ', 'sắc', 'đen trắng', 'viền', 'máy', 'dải', 'màu', 'lẻ'], kind = KINDS[id % KINDS.length], r = rng(id * 7919 + seed * 104729 + 77), f = pick(r, BLOCKS);
  const phone = kind === 'máy' || r() < .45, w = phone ? pick(r, [375, 390, 402, 430]) : pick(r, [700, 1000, 1280, 1600]), h = kind === 'máy' ? pick(r, [812, 844, 874]) : phone ? pick(r, [420, 560]) : pick(r, [420, 600, 800]);
  let lib = r() < .6 ? 'lwc' : 'kl', gap = pick(r, [6, 8, 10, 14, 20]), dpr = phone ? pick(r, [2, 3, 3]) : pick(r, [1, 1, 1.5, 2]), t = { ...pick(r, [tvLight, tvDark, bnDark, bnLight]) };
  const c = { ma: r() < .5, vol: r() < .5, line: r() < .7, scale: 1, q: r() < .25 ? pick(r, [.7, .8, .9]) : 0 };
  if (kind === 'nhỏ') { gap = pick(r, [3, 4, 5]); c.q = 0; }
  if (kind === 'sắc') {
    const [a, b] = pick(r, [['#131722', '#2a3350'], ['#0b0e11', '#23303f'], ['#ffffff', '#dfe8f5'], ['#1b1030', '#0b1a2b'], ['#f7f2e8', '#e4dcc8'], ['#181c27', '#131722']]), dark = Number.parseInt(a.slice(1, 3), 16) < 128;
    lib = 'lwc'; t = { ...(dark ? tvDark : tvLight), bg: a, bg2: b, grid: dark ? '#ffffff14' : '#00000012' };
  }
  if (kind === 'đen trắng') {
    c.look = pick(r, ['rỗng sáng', 'rỗng tối', 'trắng tối', 'xám sáng']); c.border = true; c.q &&= .9; lib = 'lwc';
    t = { 'rỗng sáng': { ...tvLight, up: '#131722', down: '#131722', upBody: '#ffffff' }, 'rỗng tối': { ...tvDark, up: '#d1d4dc', down: '#d1d4dc', upBody: tvDark.bg }, 'trắng tối': { ...tvDark, up: '#ffffff', down: '#787b86' }, 'xám sáng': { ...tvLight, up: '#b2b5be', down: '#131722' } }[c.look];
  }
  if (kind === 'viền') {
    const black = { upEdge: '#000000', downEdge: '#000000', upWick: '#000000', downWick: '#000000' }; c.border = true;
    t = pick(r, [{ ...tvLight, up: '#6ba583', down: '#d75442', upEdge: '#225437', downEdge: '#5b1a13', upWick: '#737375', downWick: '#737375' }, { ...tvDark, upEdge: '#378658', downEdge: '#7f323f', upWick: '#b5b5b8', downWick: '#b5b5b8' },
      { ...tvDark, upWick: '#787b86', downWick: '#787b86' }, { ...tvLight, up: '#26a69a', down: '#ef5350', ...black }, { ...tvLight, up: '#ffffff', down: '#000000', ...black }]);
  }
  if (kind === 'máy') {
    dpr = pick(r, [2, 3, 3]); c.shell = { top: pick(r, [176, 200, 240]), bottom: pick(r, [110, 150, 190]), name: pick(r, ['BTC/USDT', 'ETH/USDT', 'BTCUSDT Perp']), tf: pick(r, ['15m', '1h', '4h', '1D']) };
    t = { ...pick(r, [tvLight, tvDark, bnDark, bnLight, { ...bnDark, bg: '#000000', grid: '#16181c' }]) };
  }
  if (kind === 'dải') { c.boll = true; c.ma = false; c.mark = r() < .6 ? pick(r, ['BTCUSDT, 60', 'ETHUSDT, 240', 'BINANCE']) : null; }
  if (kind === 'màu') {
    t = { ...(r() < .5 ? tvDark : tvLight), ...pick(r, [{ up: '#ff9800', down: '#2962ff' }, { up: '#00e5ff', down: '#ff4081' }, { up: '#f23645', down: '#089981' }, { up: '#4caf50', down: '#ff5252' }, { up: '#ab47bc', down: '#ffb300' }, { up: '#2196f3', down: '#ff9800' }, { up: '#5b9cf6', down: '#7e57c2' }]) };
    if (r() < .25) { c.border = true; t = { ...tvDark, bg: '#000000', grid: '#1a1a1a', up: '#00ff00', down: '#ffffff', upBody: '#000000', downEdge: '#00ff00', downWick: '#00ff00' }; }
  }
  if (kind === 'lẻ') { dpr = pick(r, [.8, .9, 1.1, 1.25, 1.75, 2.6]); if (r() < .6) { c.scale = pick(r, [.45, .55, .7, .8, .9]); if (dpr * c.scale < .8) c.scale = 1; } c.q = r() < .6 ? pick(r, [.6, .7, .8, .9]) : 0; }
  const n = Math.min(Math.floor((w - 90) / gap), 320), { i, bars } = slice(r, f, blocks[f], n, id);
  Object.assign(c, { id, seed, f, i, n, w, h, lib, t, dpr, bars, cross: lib === 'lwc' && r() < .35 ? Math.floor(r() * n) : null, nogrid: r() < .25 });
  const tag = `${kind}${c.look ? ' ' + c.look : ''} ${lib} ${t.bg}${t.bg2 ? '→' + t.bg2 : ''} ${t.up}/${t.down} ${w}x${h}@${dpr}${c.scale < 1 ? '×' + c.scale : ''}${c.q ? ' jpg' + c.q : ''}${marks(c, ['ma', 'vol', 'line', 'boll', 'border', 'nogrid', 'mark'])}${c.cross === null ? '' : ' ngắm' + c.cross} n=${n} ô=${gap}`;
  return { ...c, tag, key: `la${seed}-${id}` };
}

/** Ảnh phóng to chỉ còn 5 đến 15 nến, một nửa thường gặp một nửa kiểu lạ. Càng ít nến thì càng ít chỗ dựa để đoán màu, nhịp và mép. */
export function few(blocks, seed, id) {
  const c = (id % 2 ? odd : common)(blocks, seed, id >> 1), n = Math.min(c.n, 5 + Math.floor(rng(id * 7919 + seed * 104729 + 5)() * 11)), w = Math.min(c.w, 700), cross = Number.isInteger(c.cross) ? c.cross % n : null; // ảnh thường gặp không có cross
  return { ...c, id, n, w, cross, bars: c.bars.slice(0, n), tag: c.tag.replace(/ \d+x/, ` ${w}x`).replace(/ngắm\d+/, `ngắm${cross}`).replace(/n=\d+/, `n=${n}`), key: `it${seed}-${id}` };
}

const FIB = [[0, '#787b86'], [.236, '#f23645'], [.382, '#ff9800'], [.5, '#4caf50'], [.618, '#089981'], [.786, '#00bcd4'], [1, '#787b86']], SAYS = ['BOS', 'CHoCH', 'FVG', 'HH', 'HL', 'LL', 'EQH', 'Entry', 'Sweep'];
const glass = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, '0');
/** Ảnh thường gặp có hình người dùng kẻ lên hay chỉ báo phủ màu, mười ba loại chia đều. shapes: những nét phải vẽ, chỗ nào cũng ghi bằng [nến thứ mấy, giá]; under: nằm dưới nến. */
export function drawn(blocks, seed, id) {
  const KINDS = ['mức', 'tia', 'xu hướng', 'kênh', 'vùng', 'fib', 'vị thế', 'lệnh', 'chữ', 'cột', 'bút', 'mây', 'hồ sơ'], kind = KINDS[id % KINDS.length], base = common(blocks, seed, id), { bars, n, t } = base, r = rng(id * 7919 + seed * 104729 + 131);
  const top = Math.max(...bars.map(b => b.high)), bot = Math.min(...bars.map(b => b.low)), all = top - bot, any = (a = 0, b = n) => a + Math.floor(r() * (b - a)), many = (a, b) => a + Math.floor(r() * (b - a + 1)), shapes = [], put = (type, x) => { shapes.push({ type, ...x }); };
  const color = () => pick(r, [t.up, t.down, t.up, t.down, '#2962ff', '#2962ff', '#ff9800', '#9c27b0', '#fdd835', '#00bcd4', t.text]), pen = () => pick(r, [1, 1, 2, 2, 3]), dash = () => pick(r, ['', '', '', 'gạch', 'chấm']), edge = (j, up = r() < .5) => [j, up ? bars[j].high : bars[j].low];
  const level = () => { const [, p] = edge(any()); return r() < .7 ? p : bot + all * r(); }, two = () => { const i = any(0, Math.ceil(n * .6)), up = r() < .5, best = (a, b) => { let k = a; for (let j = a; j < b; j++) if (up ? bars[j].high > bars[k].high : bars[j].low < bars[k].low) k = j; return edge(k, up); }, cut = Math.min(n - 2, i + Math.ceil(n * .15)); return [best(i, cut), best(cut, Math.min(n, cut + Math.ceil(n * .3)))]; };
  if (kind === 'mức') for (let k = many(1, 4); k; k--) { const p = level(), c = color(); put('nét', { a: [-1e4, p], b: [1e4, p], w: pen(), color: c, dash: dash() }); if (r() < .6) put('nhãn giá', { p, color: c }); if (r() < .3) put('chữ', { at: [any(0, Math.ceil(n * .7)), p], dy: -5, s: pick(r, ['Kháng cự', 'Support', 'Resistance', 'PDH', '4H level']), color: c }); }
  if (kind === 'tia') for (let k = many(1, 3); k; k--) { const a = edge(any(0, Math.ceil(n * .8))); put('nét', { a, b: [1e4, a[1]], w: pen(), color: color(), dash: dash() }); }
  if (kind === 'xu hướng') for (let k = many(1, 3); k; k--) { const [a, b] = two(), far = r() < .5; put('nét', { a, b: far ? [b[0] + 3 * (b[0] - a[0]), b[1] + 3 * (b[1] - a[1])] : b, w: pen(), color: color(), dash: dash() }); if (r() < .25) for (const at of [a, b]) put('núm', { at }); }
  if (kind === 'kênh') { const [a, b] = two(), d = all * (.15 + .35 * r()) * (r() < .5 ? 1 : -1), c = color(), w = pen(), off = (p, k) => [p[0], p[1] + d * k]; put('mảng', { pts: [a, b, off(b, 1), off(a, 1)], fill: glass(c, pick(r, [.1, .2, .2])) }); for (const k of [0, 1]) put('nét', { a: off(a, k), b: off(b, k), w, color: c, dash: '' }); if (r() < .6) put('nét', { a: off(a, .5), b: off(b, .5), w: 1, color: c, dash: 'gạch' }); }
  if (kind === 'vùng') for (let k = many(1, 3); k; k--) { const c = color(), a = edge(any(0, Math.ceil(n * .8))), b = [r() < .5 ? 1e4 : Math.min(n, a[0] + many(3, Math.ceil(n * .5))), a[1] + all * (.04 + .2 * r()) * (r() < .5 ? 1 : -1)]; put('ô', { a, b, fill: glass(c, pick(r, [.1, .2, .2, .3])), color: r() < .6 ? c : null, w: pick(r, [1, 1, 2]) }); if (r() < .4) put('chữ', { at: [a[0], (a[1] + b[1]) / 2], dy: 4, s: pick(r, ['Supply', 'Demand', 'OB', 'FVG', 'Vùng mua']), color: c }); }
  if (kind === 'fib') {
    const wide = Math.max(4, Math.ceil(n * (.3 + .5 * r()))), i0 = any(0, n - wide + 1), wave = [...Array(wide).keys()].map(k => i0 + k), high = wave.reduce((a, j) => bars[j].high > bars[a].high ? j : a), low = wave.reduce((a, j) => bars[j].low < bars[a].low ? j : a); // kẻ từ đáy tới đỉnh của cả một con sóng
    const [a, b] = [edge(high, true), edge(low, false)].sort((x, y) => x[0] - y[0]), end = r() < .5 ? 1e4 : b[0] + many(2, Math.ceil(n * .4)), from = Math.min(a[0], b[0]), at = v => b[1] + (a[1] - b[1]) * v, al = pick(r, [0, .1, .15, .25]);
    FIB.forEach(([v, c], k) => { if (k && al) put('ô', { a: [from, at(FIB[k - 1][0])], b: [end, at(v)], fill: glass(c, al), color: null, w: 1 }); }); FIB.forEach(([v, c]) => { put('nét', { a: [from, at(v)], b: [end, at(v)], w: 1, color: c, dash: '' }); put('chữ', { at: [from, at(v)], dy: r() < .5 ? -4 : 4, s: `${v}(${at(v).toFixed(1)})`, color: c, size: 11, left: true }); }); put('nét', { a, b, w: 1, color: '#787b86', dash: 'gạch' });
  }
  if (kind === 'vị thế') {
    const j = any(0, Math.ceil(n * .75)), e = bars[j].close, up = r() < .5 ? 1 : -1, to = j + many(4, Math.ceil(n * .35)), win = all * (.1 + .3 * r()), risk = all * (.05 + .15 * r()), zone = (d, c) => { put('ô', { a: [j, e], b: [to, e + d], fill: glass(c, .2), color: null, w: 1 }); }, box = (p, dy, s, c) => { put('chữ', { at: [(j + to) / 2, p], dy, s, color: '#ffffff', size: 11, box: c, mid: true }); };
    zone(up * win, '#089981'); zone(-up * risk, '#f23645'); put('nét', { a: [j, e], b: [to, e], w: 1, color: '#787b86', dash: '' });
    if (r() < .7) { box(e + up * win, -up * 12, `Target: ${(e + up * win).toFixed(1)} (${(win / e * 100).toFixed(2)}%)`, '#089981'); box(e - up * risk, up * 12, `Stop: ${(e - up * risk).toFixed(1)} (${(risk / e * 100).toFixed(2)}%)`, '#f23645'); box(e, 0, `Risk/Reward: ${(win / risk).toFixed(2)}`, up > 0 ? '#089981' : '#f23645'); }
  }
  if (kind === 'lệnh') for (let k = many(1, 3); k; k--) { const p = level(), c = pick(r, [t.up, t.down, '#2962ff', '#ff9800']), at = n * (.2 + .6 * r()); put('nét', { a: [-1e4, p], b: [1e4, p], w: 1, color: c, dash: pick(r, ['', 'gạch', 'chấm']) }); put('nhãn giá', { p, color: c }); put('chữ', { at: [at, p], dy: 0, s: pick(r, ['Limit 0.5', 'TP 1.25  +3.4%', 'SL 0.80', 'Long 2.0  +12.50 USDT']), color: '#ffffff', size: 11, box: c }); }
  if (kind === 'chữ') for (let k = many(3, 8); k; k--) { const j = any(), up = r() < .5, c = up ? t.up : t.down, at = edge(j, !up); if (r() < .4) put('chữ', { at, dy: up ? 14 : -10, s: pick(r, SAYS), color: color(), size: pick(r, [10, 12]), mid: true }); else if (r() < .5) put('mũi tên', { at, up, color: c }); else put('chữ', { at, dy: up ? 20 : -18, s: up ? pick(r, ['Buy', 'B', 'Long']) : pick(r, ['Sell', 'S', 'Short']), color: '#ffffff', size: 11, box: c, mid: true }); }
  if (kind === 'cột') { if (r() < .6) for (let k = many(1, 3); k; k--) put('nét', { a: [any(), 1e9], b: [0, -1e9], dọc: true, w: pick(r, [1, 1, 2]), color: color(), dash: dash() }); else { const c = color(), al = pick(r, [.06, .1, .15]), wide = many(3, Math.max(4, Math.ceil(n / 6))); for (let j = any(0, wide); j < n; j += 2 * wide) put('ô', { a: [j - .5, 1e9], b: [j + wide - .5, -1e9], fill: glass(c, al), color: null, w: 1 }); } }
  if (kind === 'bút') for (let k = many(1, 2); k; k--) {
    const j = any(1, n - 2), wide = many(2, Math.max(3, Math.ceil(n * .12))), some = bars.slice(Math.max(0, j - wide), j + wide), hi = Math.max(...some.map(b => b.high)), lo = Math.min(...some.map(b => b.low)), mid = (hi + lo) / 2, tall = (hi - lo) * (.45 + .3 * r()) + all * .02, turn = r() * 6, c = pick(r, ['#ff3b30', '#ff3b30', '#ffcc00', '#007aff', '#ff2d55']), w = pick(r, [3, 4, 6]);
    put('bút', { pts: r() < .7 ? [...Array(41)].map((_, q) => { const g = turn + q / 38 * 6.283, f = 1 + .06 * Math.sin(3 * g + turn); return [j + wide * 1.2 * f * Math.cos(g), mid + tall * f * Math.sin(g)]; }) : [[j - wide * 2, mid + tall * 1.6], [j - wide, mid + tall * 1.1], [j, hi]], w, color: c });
  }
  if (kind === 'mây') {
    const m = (a, b, q) => bars.map((_, i) => { const s = bars.slice(Math.max(0, i - q + 1), i + 1); return a * Math.max(...s.map(x => x.high)) + b * Math.min(...s.map(x => x.low)); }), al = pick(r, [.1, .15, .2]);
    const [A, B, whole] = r() < .5 ? [m(.5, .5, 9), m(.5, .5, 26), 1] : [bars.map(b => (b.open + b.close) / 2), m(.5, .5, 10).map((v, i) => v + (i % 40 < 20 ? -1 : 1) * all * .12), 0]; // mây Ichimoku liền một dải; SuperTrend thì đảo chiều là ngắt nét, bắt đầu lại ở phía bên kia
    for (let i = 1, from = 0; i <= n; i++) if (i === n || (A[i] >= B[i]) !== (A[from] >= B[from])) { const some = [...Array(Math.min(n, i + whole) - from)].map((_, k) => from + k); put('mảng', { pts: [...some.map(k => [k, A[k]]), ...some.toReversed().map(k => [k, B[k]])], fill: glass(A[from] >= B[from] ? t.up : t.down, al) }); put('đường', { pts: some.map(k => [k, B[k]]), w: pick(r, [1, 2]), color: A[from] >= B[from] ? t.up : t.down }); from = i; }
  }
  if (kind === 'hồ sơ') { const rows = many(16, 40), sum = Array(rows).fill(0), c = pick(r, [['#2962ff', '#fdd835'], [t.up, t.down], ['#787b86', '#787b86']]), al = pick(r, [.3, .4, .5]); for (const b of bars) for (let k = 0; k < rows; k++) if (b.low <= bot + all * (k + 1) / rows && b.high >= bot + all * k / rows) sum[k] += b.volume; const most = Math.max(...sum), part = .15 + .25 * r(); sum.forEach((v, k) => { const q = v / most * part, cut = .3 + .4 * r(); put('thanh', { p: [bot + all * k / rows, bot + all * (k + 1) / rows], from: 0, to: q * cut, fill: glass(c[0], al) }); put('thanh', { p: [bot + all * k / rows, bot + all * (k + 1) / rows], from: q * cut, to: q, fill: glass(c[1], al) }); }); if (r() < .6) { const p = bot + all * (sum.indexOf(most) + .5) / rows; put('nét', { a: [-1e4, p], b: [1e4, p], w: 1, color: pick(r, ['#f23645', t.text, '#ff9800']), dash: '' }); } }
  const under = ['vùng', 'cột', 'mây', 'hồ sơ', 'kênh', 'fib'].includes(kind) && r() < .5, c = { ...base, cross: null, shapes, under };
  return { ...c, tag: `${kind}${under ? ' dưới' : ''} ${base.tag}`, key: `ve${seed}-${id}` };
}

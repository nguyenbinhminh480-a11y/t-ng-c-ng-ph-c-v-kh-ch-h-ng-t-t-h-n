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

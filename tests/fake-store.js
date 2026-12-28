// Kho nến giả, nhỏ, nằm trong bộ nhớ: danh mục và tệp nén dựng từ một dãy nến.
import { encode } from '../tools/codec.mjs';

// rows: [[mở, cao, thấp, đóng, 1 nếu không có giao dịch], ...], giá là số nguyên
export const pack = rows => Buffer.from(encode({ n: rows.length, px: rows.flatMap(r => r.slice(0, 4)), idle: Uint8Array.from(rows, r => r[4] ?? 0) }));

export const START = Date.UTC(2024, 0, 1), HOUR = 36e5, DAY = 24 * HOUR;
// Một dãy nến của kho. -> { meta: mục trong danh mục, files: { 'btc/1h-00.bin': Buffer } }
export function series(name, rows, { block, overlap, start = START, step = HOUR, end = start + rows.length * step, derivedFrom }) {
  const files = {}, blocks = [];
  if (!derivedFrom) {
    for (let at = 0; at < rows.length; at += block) {
      const data = pack(rows.slice(at, at + block + overlap)), file = `btc/${name.replace('1M', '1mo')}-${String(blocks.length).padStart(2, '0')}.bin`;
      files[file] = data;
      blocks.push({ file, bytes: data.length, hash: data.toString('hex', 0, 8) });
    }
  }
  return { meta: { start, step, count: rows.length, binanceFrom: 0, end, close: rows.at(-1)[3], idle: rows.filter(r => r[4]).length, ...(derivedFrom ? { derivedFrom } : {}), blocks }, files };
}
// Một bản của kho, chỉ có BTC. more: các khung khác ngoài khung 1 giờ, { '4h': { rows, start, step, end }, ... }. -> { manifest, files }
export function edition(rows, { block = 500, overlap = 40, more = {}, ...rest } = {}) {
  const all = Object.entries({ '1h': { rows, ...rest }, ...more }).map(([tf, { rows, ...at }]) => [tf, series(tf, rows, { block, overlap, ...at })]);
  return { manifest: { format: 2, block, overlap, built: rows.length, assets: { BTC: { digits: 2, tf: Object.fromEntries(all.map(([tf, s]) => [tf, s.meta])) } } }, files: Object.assign({}, ...all.map(([, s]) => s.files)) };
}

export function candles(n, price, seed = 3) {
  let s = seed, p = price;
  const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => { const o = p, c = p = Math.round(o + (r() - 0.5) * price / 60); return [o, Math.max(o, c) + Math.round(r() * price / 200), Math.min(o, c) - Math.round(r() * price / 200), c]; });
}
// Vài quãng sàn ngừng: nến phẳng ở giá đóng trước đó.
export const halt = (rows, ...spans) => { for (const [a, b] of spans) for (let i = a; i < b; i++) { const c = rows[i - 1][3]; rows[i] = [c, c, c, c, 1]; } return rows; };

// Gộp theo đúng định nghĩa, từng nến một, để đối chiếu với web/js/core/frame.js. next(ms): giờ mở của ô nến lớn kế tiếp ô chứa ms.
export function gather(rows, start, step, next) {
  const out = [];
  let end = -Infinity;
  rows.forEach(([o, h, l, c, idle = 0], i) => {
    const t = start + i * step, last = out.at(-1);
    if (t >= end) { out.push([o, h, l, c, idle]); end = next(t); return; }
    if (idle) return;
    if (last[4]) out[out.length - 1] = [o, h, l, c, 0]; else { last[1] = Math.max(last[1], h); last[2] = Math.min(last[2], l); last[3] = c; }
  });
  return { rows: end > start + rows.length * step ? out.slice(0, -1) : out, last: end }; // ô cuối chưa đủ nến thì chưa đóng
}

const every = (step, phase = 0) => t => t - (((t - phase) % step) + step) % step + step, month = t => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const GRIDS = { '15m': [HOUR / 4, 0], '30m': [HOUR / 2, 0], '1h': [HOUR, 0], '2h': [2 * HOUR, 0], '4h': [4 * HOUR, 0], '6h': [6 * HOUR, 0], '8h': [8 * HOUR, 0], '12h': [12 * HOUR, 0], '1d': [DAY, 0], '3d': [3 * DAY, DAY], '1w': [7 * DAY, 4 * DAY], '1M': [0, 0] }; // độ dài nến, lệch so với mốc 0
// Khung lớn dựng theo định nghĩa từ dãy nhỏ hơn, mỗi nến dài base. -> { '4h': { rows, start, step, end }, ... }
export function coarser(rows, start = START, names = Object.keys(GRIDS).slice(3), base = HOUR) {
  return Object.fromEntries(names.map(tf => {
    const [step, phase] = GRIDS[tf], next = step ? every(step, phase) : month, { rows: out, last } = gather(rows, start, base, next);
    const first = step ? next(start) - step : Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), 1), short = last > start + rows.length * base;
    return [tf, { rows: out, start: first, step, end: short ? (step ? last - step : Date.UTC(new Date(last - 1).getUTCFullYear(), new Date(last - 1).getUTCMonth(), 1)) : last }];
  }));
}

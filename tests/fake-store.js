// Kho nến giả, nhỏ, nằm trong bộ nhớ: danh mục và tệp nén dựng từ một dãy nến.
import { encode } from '../tools/codec.mjs';

// rows: [[mở, cao, thấp, đóng, 1 nếu không có giao dịch], ...], giá là số nguyên
export const pack = rows => Buffer.from(encode({ n: rows.length, px: rows.flatMap(r => r.slice(0, 4)), idle: Uint8Array.from(rows, r => r[4] ?? 0) }));

export const START = Date.UTC(2024, 0, 1), HOUR = 36e5;
// Một dãy nến của kho. -> { meta: mục trong danh mục, files: { 'btc/1h-00.bin': Buffer } }
export function series(name, rows, { block, overlap, start = START, step = HOUR, end = start + rows.length * step }) {
  const files = {}, blocks = [];
  for (let at = 0; at < rows.length; at += block) {
    const data = pack(rows.slice(at, at + block + overlap)), file = `btc/${name.replace('1M', '1mo')}-${String(blocks.length).padStart(2, '0')}.bin`;
    files[file] = data;
    blocks.push({ file, bytes: data.length, hash: data.toString('hex', 0, 8) });
  }
  return { meta: { start, step, count: rows.length, binanceFrom: 0, end, close: rows.at(-1)[3], idle: rows.filter(r => r[4]).length, blocks }, files };
}
// Một bản của kho, chỉ có BTC. more: các khung khác ngoài khung 1 giờ, { '4h': { rows, start, step, end }, ... }. -> { manifest, files }
export function edition(rows, { block = 500, overlap = 40, more = {}, ...rest } = {}) {
  const all = Object.entries({ '1h': { rows, ...rest }, ...more }).map(([tf, { rows, ...at }]) => [tf, series(tf, rows, { block, overlap, ...at })]);
  return { manifest: { block, overlap, built: rows.length, assets: { BTC: { digits: 2, tf: Object.fromEntries(all.map(([tf, s]) => [tf, s.meta])) } } }, files: Object.assign({}, ...all.map(([, s]) => s.files)) };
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

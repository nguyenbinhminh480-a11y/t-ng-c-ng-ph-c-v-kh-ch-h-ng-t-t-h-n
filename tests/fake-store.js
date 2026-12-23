// Kho nến giả, nhỏ, nằm trong bộ nhớ: danh mục và tệp nén dựng từ một dãy nến, đúng định dạng của tools/codec.py.
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';

const varint = v => { const out = []; while (v > 127) { out.push(v % 128 | 128); v = Math.floor(v / 128); } return [...out, v]; };
const zigzag = x => x < 0 ? -2 * x - 1 : 2 * x;

// rows: [[mở, cao, thấp, đóng], ...], số nguyên
export function pack(rows) {
  const cols = [[], [], [], []];
  rows.forEach(([o, h, l, c], k) => [zigzag(o - (rows[k - 1]?.[3] ?? o)), zigzag(c - o), (h - Math.max(o, c)) * 2, Math.min(o, c) - l].forEach((v, j) => cols[j].push(...varint(v))));
  const head = Buffer.alloc(24);
  head.writeUInt32LE(rows.length, 0); head.writeInt32LE(rows[0][0], 4);
  cols.forEach((c, j) => head.writeUInt32LE(c.length, 8 + 4 * j));
  return zlib.gzipSync(Buffer.concat([head, ...cols.map(c => Buffer.from(c))]));
}

// Một bản của kho, chỉ có BTC khung 1 giờ. -> { manifest, files: { 'btc/1h-00.bin': Buffer } }
export const START = Date.UTC(2024, 0, 1), HOUR = 36e5;
export function edition(rows, { block = 500, overlap = 40 } = {}) {
  const files = {}, blocks = [];
  for (let at = 0; at < rows.length; at += block) {
    const data = pack(rows.slice(at, at + block + overlap)), file = `btc/1h-0${blocks.length}.bin`;
    files[file] = data;
    blocks.push({ file, bytes: data.length, hash: createHash('sha256').update(data).digest('hex').slice(0, 10) });
  }
  const tf = { start: START, step: HOUR, count: rows.length, binanceFrom: 0, end: START + rows.length * HOUR, close: rows.at(-1)[3], idle: 0, blocks };
  return { manifest: { block, overlap, built: rows.length, assets: { BTC: { digits: 2, tf: { '1h': tf } } } }, files };
}

export function candles(n, price, seed = 3) {
  let s = seed, p = price;
  const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => { const o = p, c = p = Math.round(o + (r() - 0.5) * price / 60); return [o, Math.max(o, c) + Math.round(r() * price / 200), Math.min(o, c) - Math.round(r() * price / 200), c]; });
}

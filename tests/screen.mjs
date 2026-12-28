// Nhìn vào màn hình của iPhone giả lập từ bên ngoài Safari: chụp lại, rồi so hai ảnh chụp xem nội dung đã trôi đi bao xa. Để biết trang có cuộn thật không khi Safari đang bận theo ngón tay và không trả lời gì.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const CELLS = 24; // mỗi hàng điểm ảnh gọn lại thành độ sáng trung bình của chừng này ô

/** Ảnh PNG 8 hay 16 bit mỗi kênh, không đan dòng, thành độ sáng của từng điểm. */
export function decode(png) {
  let w = 0, h = 0, size = 0, step = 1; const parts = [];
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p), kind = png.toString('latin1', p + 4, p + 8), b = png.subarray(p + 8, p + 8 + n); p += n + 12;
    if (kind === 'IHDR') { const many = { 0: 1, 2: 3, 4: 2, 6: 4 }[b[9]]; if (!many || b[8] < 8 || b[12]) throw new Error(`ảnh chụp có định dạng lạ: ${[...b]}`); w = b.readUInt32BE(0); h = b.readUInt32BE(4); step = b[8] / 8; size = many * step; }
    if (kind === 'IDAT') parts.push(b);
  }
  const d = inflateSync(Buffer.concat(parts)), wide = w * size, light = new Uint8Array(w * h), color = size / step > 2;
  let up = new Uint8Array(wide);
  for (let y = 0; y < h; y++) {
    const at = y * (wide + 1), f = d[at], row = d.subarray(at + 1, at + 1 + wide);
    for (let i = 0; i < wide; i++) {
      const a = i < size ? 0 : row[i - size], b = up[i], c = i < size ? 0 : up[i - size], q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
      row[i] += [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
    }
    for (let x = 0; x < w; x++) { const i = x * size; light[y * w + x] = color ? (row[i] + 2 * row[i + step] + row[i + 2 * step]) >> 2 : row[i]; }
    up = row;
  }
  return { w, h, light };
}

/** Chụp màn hình của máy giả lập udid. */
export function shoot(udid) {
  const dir = mkdtempSync(path.join(tmpdir(), 'man-hinh-')), file = path.join(dir, 'chup.png');
  try { execFileSync('xcrun', ['simctl', 'io', udid, 'screenshot', file], { stdio: 'ignore', timeout: 60000 }); return decode(readFileSync(file)); } finally { rmSync(dir, { recursive: true }); }
}

const gist = ({ w, h, light }) => Array.from({ length: h }, (_, y) => Array.from({ length: CELLS }, (_, c) => {
  let sum = 0; const from = Math.floor(c * w / CELLS), to = Math.floor((c + 1) * w / CELLS); for (let x = from; x < to; x++) sum += light[y * w + x]; return sum / (to - from);
}));
/** Màn hình đã trôi lên bao nhiêu điểm ảnh từ ảnh a sang ảnh b, số âm là trôi xuống. off: chỗ khớp nhất còn lệch bao nhiêu mức sáng, still: đứng yên thì lệch bao nhiêu. Chỗ khớp nhất chỉ là chỗ thật khi off nhỏ hẳn so với still: hai ảnh chẳng liên quan gì thì vẫn có một chỗ khớp nhất. */
export function slide(a, b) {
  const A = gist(a), B = gist(b), from = Math.round(a.h * 0.07), to = Math.round(a.h * 0.88), rows = []; // bỏ thanh giờ ở trên và thanh địa chỉ ở dưới
  for (let y = from; y < to; y += 2) if (Math.max(...A[y]) - Math.min(...A[y]) > 8) rows.push(y); // hàng có chữ hay nến; hàng trống thì trôi đi đâu cũng khớp
  const miss = by => { let sum = 0, n = 0; for (const y of rows) if (y - by >= from && y - by < to) { n++; for (let c = 0; c < CELLS; c++) sum += Math.abs(A[y][c] - B[y - by][c]); } return n > rows.length / 8 ? sum / n / CELLS : Infinity; }; // cú vuốt nhanh trôi theo đà cả hơn nửa màn hình, nên phần còn thấy ở cả hai ảnh có thể chỉ là một mẩu
  let best = 0, off = miss(0); const still = off;
  for (let by = from - to; by <= to - from; by++) { const t = miss(by); if (t < off) { off = t; best = by; } }
  return { by: best, off, still };
}

/** Ảnh chụp thu nhỏ còn wide điểm bề ngang, viết thành một dòng chữ để dán vào nhật ký: máy Mac của GitHub chạy xong là xoá. */
export function small({ w, h, light }, wide = 160) {
  const k = w / wide, tall = Math.floor(h / k), out = Buffer.alloc((wide + 1) * tall);
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    let sum = 0, n = 0; for (let j = Math.floor(y * k); j < Math.floor((y + 1) * k); j++) for (let i = Math.floor(x * k); i < Math.floor((x + 1) * k); i++) { sum += light[j * w + i]; n++; }
    out[y * (wide + 1) + x + 1] = Math.round(sum / n / 16) * 16;
  }
  const part = (kind, b) => { const body = Buffer.concat([Buffer.from(kind, 'latin1'), b]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(b.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(wide, 0); head.writeUInt32BE(tall, 4); head[8] = 8;
  return `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', deflateSync(out, { level: 9 })), part('IEND', Buffer.alloc(0))]).toString('base64')}`;
}

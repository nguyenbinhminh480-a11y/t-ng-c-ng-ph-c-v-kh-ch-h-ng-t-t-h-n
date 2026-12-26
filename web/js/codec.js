/* Đọc tệp nến. Phần nén ở tools/codec.mjs; đổi bên này thì phải đổi cả bên kia.

   Giá là số nguyên của 10^-n USD (n theo từng đồng), giải ra đúng từng số. Mỗi nến có bốn số, số nào cũng chỉ ghi phần
   chưa đoán được từ những gì đã biết:
     biên độ = cao - thấp       đoán theo biên độ các nến vừa qua
     thân = |đóng - mở|         không quá biên độ, nên ghi xem gần 0 hay gần biên độ hơn, và cách bao xa
     râu trên                   không quá phần biên độ mà thân chừa lại, ghi như thân
     hở = |mở - đóng trước|     đoán theo độ hở các nến vừa qua, và nến trước có đóng đúng ở đỉnh hay đáy không
   Số được chia thành mức, càng lớn mức càng thưa, cộng vài bit lẻ. Mức nén bằng bộ mã rANS, mỗi hoàn cảnh một bảng tần số;
   bit lẻ và chiều tăng giảm gần như ngẫu nhiên nên ghi thẳng. Nến không có giao dịch luôn phẳng ở giá đóng trước đó nên
   chỉ ghi chỗ của nó. Sàn từng đổi bước giá, nên giá được chia cho bước giá theo từng quãng.

   Tệp: 2 x u32 mã kiểm | u32 số nến | i32 giá mở đầu tiên | u32 trạng thái rANS | u32 số bit lẻ | bit lẻ | ký hiệu, mỗi từ 16 bit */
import { pull, stale } from './net.js';

// Float32 giữ đúng mọi số nguyên đến mức này (BTC: 167.772,16 USD) mà chỉ tốn nửa bộ nhớ. Khối có giá cao hơn dùng Float64.
const EXACT = 2 ** 24;

const clz = Math.clz32;
export const HEAD = 6, SLOTS = 1024, LOW = 32768, LEVELS = 120, CAP = 2 ** 22 - 1; // CAP: hoàn cảnh không phân biệt những số lớn hơn mức này
export const GROUPS = 5; // các nhóm hoàn cảnh: biên độ, thân, râu, hở, hở sau nến đóng ở đỉnh hay đáy
export const level = v => { const k = 29 - clz(v | 4); return (k << 2) + (v >> k); }; // 0 đến 7 giữ nguyên, sau đó mỗi lần gấp đôi chia bốn mức
export const spare = t => t < 8 ? 0 : (t >> 2) - 1; // số bit lẻ của một mức
export const base = t => t < 8 ? t : 4 + (t & 3) << spare(t); // số nhỏ nhất thuộc mức đó

// Tần số trong tệp chỉ ghi áng chừng bằng một trong 45 nấc, bốn nấc là gấp đôi. Mọi phép tính ở đây là số nguyên nên máy nào cũng ra như nhau.
export const GRADES = [0, ...Array.from({ length: 44 }, (_, k) => [16, 19, 23, 27][k & 3] << (k >> 2))];
export const spread = w => { // trọng số -> tần số có tổng đúng bằng SLOTS, ký hiệu nào có mặt cũng được ít nhất 1
  const sum = w.reduce((a, b) => a + b, 0), f = w.map(v => v && Math.max(1, Math.floor(v * SLOTS / sum)));
  for (let left = SLOTS - f.reduce((a, b) => a + b, 0); left;) { const k = f.indexOf(Math.max(...f)), d = left > 0 ? left : Math.max(left, -(f[k] >> 2) || -1); f[k] += d; left -= d; }
  return f;
};
const fade = [1000]; while (fade.length < 46) fade.push(fade.at(-1) * 5 >> 3);
export const FLAG = spread([3, 1]), STEP = spread(Array.from({ length: 90 }, (_, k) => 2 + fade[k + 1 >> 1])); // hai bảng cố định: mức này có bảng mới không, và lệch bao nhiêu nấc

// Mã kiểm 64 bit của mọi thứ đứng sau nó. Danh mục kho ghi lại đúng 8 byte này, nên biết được cả tệp hỏng lẫn tệp của bản khác.
export function checksum(words) {
  let a = words.length, b = ~a;
  for (let i = 2; i < words.length; i++) { // chỉ dùng xor và nhân: thêm một phép cộng thì chậm gấp ba
    const v = words[i];
    a = Math.imul(a ^ v, 0x9e3779b1); a = a ^ a >>> 15;
    b = Math.imul(b ^ v, 0x85ebca77); b = b ^ b >>> 13;
  }
  return [a, b];
}

// Ký hiệu -> số nhỏ nhất của mức, và số bit lẻ. PAIR: ký hiệu có thêm một bit cuối cho biết phía. SIGN: như PAIR, bit lẻ kèm chiều tăng giảm nếu khác 0.
const symbols = two => { const all = Array.from({ length: LEVELS << two }, (_, s) => s); return [Int32Array.from(all, s => base(s >> two) << two | s & two), Uint8Array.from(all, s => spare(s >> two))]; };
const ONE = symbols(0), PAIR = symbols(1), SIGN = [PAIR[0], PAIR[1].map((k, s) => s && k + 1)];

// buf: ArrayBuffer hoặc mảng byte. hash: mã kiểm trong danh mục, 16 chữ số. -> { n, px: Float32Array | Float64Array [o,h,l,c, o,h,l,c, ...], idle: Uint8Array }
export function decode(buf, hash) {
  const file = ArrayBuffer.isView(buf) && buf.byteOffset % 4 === 0 ? buf : new Uint8Array(buf), { buffer, byteOffset: from, byteLength: size } = file;
  const head = size % 4 || size < 4 * HEAD ? [] : new Int32Array(buffer, from, size / 4), sum = checksum(head);
  if (!head.length || sum.some((v, k) => v !== head[k]) || (hash && hash !== Array.from(new Uint8Array(buffer, from, 8), b => b.toString(16).padStart(2, '0')).join(''))) throw new Error('Tệp nến bị hỏng');
  const [, , n, first, state, bits] = head, at = from + 4 * HEAD, bodyBytes = size - 4 * HEAD, rLen = (bits >>> 5) + 2, rBytes = 4 * rLen;
  if (n <= 0 || bits < 0 || (state >>> 0) < LOW || rBytes >= bodyBytes) throw new Error('Tệp nến bị hỏng');
  const R = new Uint32Array(buffer, at, rLen), W = new Uint16Array(buffer, at + rBytes, (bodyBytes - rBytes) / 2);
  const S = Int32Array.of(state, 0, 0); // trạng thái rANS, đã đọc tới từ nào của W, tới bit nào của R

  const symbol = f => { let s = 0, x = S[0], b = x & SLOTS - 1; while (b >= f[s]) b -= f[s++]; x = Math.imul(f[s], x >>> 10) + b; S[0] = x < LOW ? x << 16 | W[S[1]++] : x; return s; };
  const take = k => { const q = S[2] >> 5, v = (R[q] >>> S[2] | R[q + 1] << 1 << ~S[2]) & (1 << k) - 1; S[2] += k; return v; }, number = () => take(take(5));

  // Bảng tần số: mức nào không có bảng mới thì dùng chung bảng với mức ngay dưới. T: mỗi ô là tần số << 20 | độ lệch << 8 | ký hiệu.
  const tables = [], map = new Int32Array(GROUPS * LEVELS);
  for (let g = 0, i = 0; g < GROUPS; g++) for (let old = [], end = i + LEVELS; i < end; i++) {
    if (symbol(FLAG)) {
      const now = [];
      for (let k = take(8), last = 0; k--;) { const z = symbol(STEP); now.push(last = (old[now.length] || last) + (z >>> 1 ^ -(z & 1))); }
      tables.push(spread((old = now).map(k => GRADES[k])));
    }
    map[i] = (tables.length - 1) * SLOTS;
  }
  const T = new Int32Array(tables.length * SLOTS);
  tables.forEach((f, t) => { let a = t * SLOTS; f.forEach((k, s) => { for (let b = 0; b < k; b++) T[a++] = k << 20 | b << 8 | s; }); });
  const steps = Array.from({ length: number() }, () => ({ at: number(), unit: 10 ** take(3), open: number() })), runs = Array.from({ length: number() }, number); // runs: xen kẽ số nến có giao dịch và không

  const live = runs.reduce((s, k, i) => i & 1 ? s : s + k, 0), room = new Int32Array(live), body = new Int32Array(live), up = new Int32Array(live), group = g => map.subarray(g * LEVELS);
  ranges(T, ...ONE, group(0), W, R, S, room);
  within(T, ...SIGN, group(1), W, R, S, room, body, 1);
  within(T, ...PAIR, group(2), W, R, S, room, up, 0);
  const mark = S.slice(), fill = px => { S.set(mark); const E = [0, 0]; return steps.reduce((most, { at, unit, open }, k) => Math.max(most, gaps(T, ...PAIR, group(3), W, R, S, body, up, room, at, steps[k + 1]?.at ?? live, open, unit, px, E)), first); };
  let px = new Float32Array(4 * n);
  if (fill(px) > EXACT) fill(px = new Float64Array(4 * n));
  if (S[0] !== LOW) throw new Error('Tệp nến bị hỏng');

  const idle = new Uint8Array(n);
  for (let k = runs.length - 1, to = n, a = live; to > a; k--) { // dời nến về đúng chỗ, từ cuối lên, chừa chỗ cho nến không giao dịch
    const len = runs[k];
    if (k & 1) { idle.fill(1, to - len, to); px.fill(a ? px[4 * a - 1] : first, 4 * (to - len), 4 * to); } else { px.copyWithin(4 * (to - len), 4 * (a - len), 4 * a); a -= len; }
    to -= len;
  }
  return { n, px, idle };
}

/* Ba vòng dưới đây là nơi tốn thời gian nhất, viết để máy chạy nhanh: mỗi vòng một cột, không rẽ nhánh theo dữ liệu, bảng nhỏ
   nằm gọn trong bộ nhớ đệm. Gộp chúng vào một vòng thì chậm gần gấp đôi. Vòng nào cũng đọc một ký hiệu theo cùng ba bước:
     e = ô của bảng mà 10 bit thấp của trạng thái x chỉ vào; x = tần số * (x >>> 10) + độ lệch
     z = -1 nếu x đã cạn (dưới LOW), khi đó nạp thêm 16 bit từ W; không thì z = 0 và không có gì đổi
     số = số nhỏ nhất của mức + l bit lẻ, lấy từ bit at của R */
function ranges(T, V, L, map, W, R, S, out) {
  let x = S[0], p = S[1], at = S[2], fast = 0, mid = 0, slow = 0; // trung bình biên độ (x 16) của khoảng 4, 16 và 64 nến vừa qua
  for (let i = 0; i < out.length; i++) {
    const v = Math.imul(9, fast) + Math.imul(5, mid) + (slow << 1) >> 4, k = 29 - clz(v | 4), e = T[map[(k << 2) + (v >> k)] + (x & 1023)];
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | W[p] & z; p = p - z | 0;
    const a = V[e & 255], l = L[e & 255], w = at >> 5; out[i] = a + ((R[w] >>> at | R[w + 1] << 1 << ~at) & (1 << l) - 1); at = at + l | 0;
    const r = (a < CAP ? a : CAP) << 4; fast = fast + (r - fast >> 2) | 0; mid = mid + (r - mid >> 4) | 0; slow = slow + (r - slow >> 6) | 0;
  }
  S[0] = x; S[1] = p; S[2] = at;
}
// Số nằm trong [0, room]. Đọc xong thì room còn lại phần dư: thân để lại chỗ cho hai râu, râu trên để lại râu dưới. sign = 1: bit lẻ cuối là chiều.
function within(T, V, L, map, W, R, S, room, out, sign) {
  let x = S[0], p = S[1], at = S[2];
  for (let i = 0; i < out.length; i++) {
    const v = room[i], k = 29 - clz(v | 4), e = T[map[(k << 2) + (v >> k)] + (x & 1023)];
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | W[p] & z; p = p - z | 0;
    const a = V[e & 255], l = L[e & 255], w = at >> 5, b = (R[w] >>> at | R[w + 1] << 1 << ~at) & (1 << l) - 1; at = at + l | 0;
    const d = (a >> 1) + (b >> sign) | 0, y = d + (v - (d << 1) & -(a & 1)) | 0, g = -(b & sign);
    out[i] = (y ^ g) - g; room[i] = v - y;
  }
  S[0] = x; S[1] = p; S[2] = at;
}
// Độ hở, rồi ghép bốn số thành giá. Chiều hở được đoán là quay vào trong nến trước. -> giá cao nhất. E: những gì phải nhớ sang quãng sau.
function gaps(T, V, L, map, W, R, S, body, up, down, from, to, open, unit, px, E) {
  let x = S[0], p = S[1], at = S[2], mean = E[0], edge = E[1], close = open | 0, most = 0; // edge: nến trước đóng ở đỉnh -1, ở đáy 1, còn lại 0
  for (let i = from, j = 4 * from; i < to; i++, j += 4) {
    const k = 29 - clz(mean | 4), e = T[map[(k << 2) + (mean >> k) + Math.imul(edge & 1, LEVELS)] + (x & 1023)];
    x = Math.imul(e >>> 20, x >>> 10) + (e >>> 8 & 4095) | 0; const z = x - 32768 >> 31; x = x << (z & 16) | W[p] & z; p = p - z | 0;
    const v = V[e & 255], l = L[e & 255], w = at >> 5, a = v >> 1, g = a + ((R[w] >>> at | R[w + 1] << 1 << ~at) & (1 << l) - 1) | 0; at = at + l | 0;
    const f = -(v & 1) ^ edge >> 31, o = close + ((g ^ f) - f) | 0, t = body[i], c = o + t | 0, h = o + (t & ~(t >> 31)) + up[i] | 0, b = o + (t & t >> 31) - down[i] | 0;
    px[j] = o * unit; px[j + 1] = h * unit; px[j + 2] = b * unit; px[j + 3] = c * unit; if (h > most) most = h;
    mean = mean + (((a < CAP ? a : CAP) << 4) - mean >> 3) | 0; edge = (h - c - 1 >> 31) - (c - b - 1 >> 31) | 0; close = c;
  }
  S[0] = x; S[1] = p; S[2] = at; E[0] = mean; E[1] = edge; return most * unit;
}

// Nối phần nến mới (giá Float64) vào sau một khối.
export function join(block, tail) {
  const n = block.n + tail.idle.length, Kind = tail.px.some(v => v > EXACT) ? Float64Array : block.px.constructor;
  const px = new Kind(4 * n), idle = new Uint8Array(n);
  px.set(block.px); px.set(tail.px, 4 * block.n);
  idle.set(block.idle); idle.set(tail.idle, block.n);
  return { n, px, idle };
}

// Tải và giải một khối. Địa chỉ khối có mã kiểm nên nội dung không bao giờ cũ: giữ trong Cache Storage để các lần
// tìm sau (nhất là khi tự tìm lại theo nến trực tiếp) khỏi tải lại. Khung nào cấm lưu trữ thì tải thẳng.
// n: số nến phải có. Tệp thiếu nến mà vẫn dùng thì nến thiếu thành giá 0, thừa nến thì các đoạn bị ghi lệch ngày.
let box = null;
const shelf = () => box ??= (async () => { try { return await caches.open('nen'); } catch { return null; } })();
export async function block({ url, hash, n }) {
  const c = await shelf(), hit = await c?.match(url).catch(() => null);
  const open = buf => { try { const out = decode(buf, hash); return out.n === n ? out : null; } catch { return null; } };
  if (hit) {
    try {
      const out = open(await hit.arrayBuffer());
      if (out) return { ...out, stored: true };
    } catch { /* bản lưu hỏng thì tải lại */ }
    await c.delete(url).catch(() => {}); // bản lưu hỏng thì tải lại
  }
  for (const cache of ['default', 'reload']) { // reload: phòng khi trình duyệt hay trạm trung chuyển còn giữ bản cũ
    const buf = await pull(url, { cache }), out = open(buf);
    if (!out) continue;
    let stored = false;
    if (c) {
      try { await c.put(url, new Response(buf)); stored = true; } catch { /* hết chỗ: không đánh dấu đã lưu */ }
    }
    return { ...out, stored };
  }
  throw stale();
}
// Bỏ các bản lưu không còn trong danh mục hiện tại; trả về tập địa chỉ đang có sẵn.
export async function prune(urls) {
  const c = await shelf(), keep = new Set(urls), have = new Set();
  if (!c) return null;
  try {
    for (const r of await c.keys()) if (keep.has(r.url)) have.add(r.url); else c.delete(r).catch(() => {});
    return have;
  } catch {
    return null;
  }
}

// Khung nến: nến thứ mấy mở lúc nào, và gộp nến khung nhỏ thành nến khung lớn. Không phụ thuộc trình duyệt.
//
// Sàn dựng mọi khung từ cùng những giao dịch, nên nến 1 giờ đúng bằng 60 nến 1 phút gộp lại. Nhờ vậy ai đã tải khung nhỏ
// thì khỏi tải khung lớn. tests/data.test.js gộp lại cả kho để chắc rằng nến nào cũng đúng như thế.
//
// Khung là một mục của danh mục kho: { start: giờ mở nến đầu, step: độ dài nến, 0 nếu là khung tháng, end: giờ đóng nến cuối }.
// Dãy nến là { first: thứ tự của nến đầu trong khung, px: [o,h,l,c, ...], idle }.
const DAY = 864e5;
const month = ms => { const d = new Date(ms); return (d.getUTCFullYear() - 1970) * 12 + d.getUTCMonth(); };

export const timeOf = ({ start, step }, i) => { if (step) return start + i * step; const m = month(start) + i; return Date.UTC(1970 + Math.floor(m / 12), m % 12, 1); };
export const slot = ({ start, step }, ms) => step ? Math.floor((ms - start) / step) : month(ms) - month(start);

// Khung c có gộp được từ khung f không: nến của c phải gồm trọn những nến của f, và f phải phủ hết c.
export const nests = (f, c) => f.step > 0 && f.step !== c.step && (c.step || DAY) % f.step === 0 && (timeOf(c, 1) - f.start) % f.step === 0 && slot(c, f.start) === 0 && f.end >= c.end;

// Gộp một dãy nến khung f thành nến khung c. Hai nến ở hai đầu có thể mới được một phần, weave sẽ ghép nốt với dãy bên cạnh.
export function fold({ first, px, idle }, f, c) {
  const n = idle.length, at = slot(c, timeOf(f, first)), m = slot(c, timeOf(f, first + n - 1)) - at + 1, out = new px.constructor(4 * m), quiet = new Uint8Array(m);
  for (let k = 0, i = 0; k < m; k++) {
    const end = Math.min(n, (timeOf(c, at + k + 1) - f.start) / f.step - first);
    while (i < end - 1 && idle[i]) i++; // giá mở là của giao dịch đầu tiên, nên bỏ những nến không giao dịch đứng trước nó
    let j = 4 * i, h = px[j + 1], l = px[j + 2];
    out[4 * k] = px[j]; quiet[k] = idle[i];
    for (i++; i < end; i++) { j += 4; if (px[j + 1] > h) h = px[j + 1]; if (px[j + 2] < l) l = px[j + 2]; } // sau đó thì nến không giao dịch không đổi gì
    out[4 * k + 1] = h; out[4 * k + 2] = l; out[4 * k + 3] = px[j + 3];
  }
  return { first: at, px: out, idle: quiet };
}

// Ghép các dãy, theo thứ tự thời gian, thành đúng những nến [first, first + n). Nến nằm vắt qua hai dãy thì gộp hai phần; hai dãy chồng lên nhau cũng không sao.
// seam: { at, px } nến phải lấy theo danh mục chứ không gộp, vì nó chứa lúc đổi sàn.
export function weave(parts, first, n, seam) {
  const px = new (parts.some(p => p.px instanceof Float64Array) ? Float64Array : Float32Array)(4 * n), idle = new Uint8Array(n);
  let have = 0;
  for (const p of parts) {
    let i = Math.max(0, first - p.first), k = p.first + i - first, size = Math.min(p.idle.length - i, n - k);
    if (k > have) break;
    if (size <= 0) continue;
    if (k < have && !idle[k]) {
      px[4 * k + 1] = Math.max(px[4 * k + 1], p.px[4 * i + 1]); px[4 * k + 2] = Math.min(px[4 * k + 2], p.px[4 * i + 2]); px[4 * k + 3] = p.px[4 * i + 3];
      i++; k++; size--;
    }
    if (size > 0) {
      px.set(p.px.subarray(4 * i, 4 * (i + size)), 4 * k); idle.set(p.idle.subarray(i, i + size), k);
      have = Math.max(have, k + size);
    }
  }
  if (have < n) throw new Error('Thiếu nến để gộp thành khung lớn');
  if (seam?.at >= first && seam.at < first + n) { px.set(seam.px, 4 * (seam.at - first)); idle[seam.at - first] = 0; }
  return { n, px, idle };
}

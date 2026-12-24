// Dãy nến trong bộ nhớ: { n, px: Int32Array [mở, cao, thấp, đóng, mở, ...], idle: Uint8Array }. Giá là số nguyên của 10^-n USD (n theo từng đồng).

export const MOST = 2 ** 30 - 1; // giá lớn nhất mà tệp nến chứa được
// Bốn giá này có thể là một cây nến không. Viết xuôi để NaN cũng bị loại.
export const sane = (o, h, l, c) => l > 0 && h <= MOST && h >= o && h >= c && l <= o && l <= c;

// Nối phần nến mới vào sau một khối.
export function join(block, tail) {
  const n = block.n + tail.idle.length, px = new Int32Array(4 * n), idle = new Uint8Array(n);
  px.set(block.px); px.set(tail.px, 4 * block.n);
  idle.set(block.idle); idle.set(tail.idle, block.n);
  return { n, px, idle };
}

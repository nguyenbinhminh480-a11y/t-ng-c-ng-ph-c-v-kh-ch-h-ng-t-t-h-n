// Vẽ một ảnh chart đơn giản từ những cây nến cho trước, để thử bộ đọc ngay trong Node. Ảnh nào cũng sắc nét và sạch, nên đây chỉ canh cho bộ đọc
// khỏi hỏng; đọc giỏi đến đâu thì đo bằng 240 ảnh như thật trong tests/bench.
const DARK = { bg: [19, 23, 34], grid: [32, 38, 52], up: [8, 153, 129], down: [242, 54, 69] }, LIGHT = { bg: [255, 255, 255], grid: [240, 243, 250], up: [38, 166, 154], down: [239, 83, 80] };

// candles: [{ o, h, l, c }] theo điểm ảnh, số nguyên, càng lớn càng cao. -> { img, truth }: truth là nến theo toạ độ trên ảnh, giá = -y như bộ đọc trả về.
export function drawChart(candles, { pitch = 12, body = 7, dark = true, hollow = false, pad = 40 } = {}) {
  const { bg, grid, up, down } = dark ? DARK : LIGHT, top = Math.max(...candles.map(c => c.h)), low = Math.min(...candles.map(c => c.l));
  const width = 2 * pad + candles.length * pitch, height = 2 * pad + top - low, data = new Uint8ClampedArray(width * height * 4);
  const fill = (x, y, w, h, c) => { for (let j = Math.max(0, y); j < Math.min(height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(width, x + w); i++) data.set([...c, 255], 4 * (j * width + i)); };
  fill(0, 0, width, height, bg);
  for (let y = 25; y < height; y += 50) fill(0, y, width, 1, grid);
  const at = v => pad + top - v; // giá -> hàng trên cùng của mức đó
  const truth = candles.map(({ o, h, l, c }, i) => {
    const x = pad + i * pitch, mid = x + (body >> 1), ink = c >= o ? up : down, [t, b] = [at(Math.max(o, c)), at(Math.min(o, c))];
    fill(mid, at(h), 1, at(l) - at(h), ink); fill(x, t, body, Math.max(1, b - t), ink);
    if (hollow && c > o && b - t > 2 && body > 2) fill(x + 1, t + 1, body - 2, b - t - 2, bg);
    return { x: x + body / 2, o: -at(o), h: -at(h), l: -at(l), c: -at(c) };
  });
  return { img: { width, height, data }, truth };
}

// Dãy số ngẫu nhiên lặp lại được.
export const dice = seed => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

// n nến nối liền nhau như chart tiền điện tử (mở ở giá đóng trước), xen những dáng dễ nhầm. -> [{ o, h, l, c, name? }]
export function market(n, rnd = dice(7)) {
  const out = [], put = (body, up, down, name) => { const o = out.at(-1)?.c ?? 300, c = o + body; out.push({ o, c, h: Math.max(o, c) + up, l: Math.min(o, c) - down, name }); };
  const int = (a, b) => Math.round(a + (b - a) * rnd());
  const shapes = [
    () => { put(-9, 5, 5); put(15, 3, 3, 'nhấn chìm tăng'); }, () => { put(9, 5, 5); put(-15, 3, 3, 'nhấn chìm giảm'); },
    () => { put(24, 6, 6); put(-7, 2, 3, 'nằm trong'); }, () => { put(-24, 6, 6); put(7, 3, 2, 'nằm trong'); },
    () => put(1, 12, 12, 'doji'), () => put(-1, 10, 11, 'doji'), () => put(34, 1, 1, 'nến lớn'), () => put(-34, 1, 1, 'nến lớn'),
    () => put(4, 1, 20, 'búa'), () => put(-4, 20, 1, 'sao băng'),
  ];
  while (out.length < n) if (out.length % 4 === 3) shapes[Math.floor(out.length / 4) % shapes.length](); else put(int(4, 13) * (rnd() < 0.5 ? -1 : 1), int(1, 8), int(1, 8));
  return out.slice(0, n);
}

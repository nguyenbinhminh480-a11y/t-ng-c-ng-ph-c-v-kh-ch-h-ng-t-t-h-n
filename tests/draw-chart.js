// Vẽ một ảnh chart đơn giản từ những cây nến cho trước, để thử bộ đọc ngay trong Node. Ảnh nào cũng sắc nét và sạch, nên đây chỉ canh cho bộ đọc
// khỏi hỏng; đọc giỏi đến đâu thì đo bằng những ảnh như thật trong tests/bench.
const DARK = { bg: [19, 23, 34], grid: [32, 38, 52], up: [8, 153, 129], down: [242, 54, 69] }, LIGHT = { bg: [255, 255, 255], grid: [240, 243, 250], up: [38, 166, 154], down: [239, 83, 80] };

// candles: [{ o, h, l, c }] theo điểm ảnh, số nguyên, càng lớn càng cao. -> { img, truth }: truth là nến theo toạ độ trên ảnh, giá = -y như bộ đọc trả về.
// look: màu riêng của nến tăng và nến giảm, mỗi loại { fill: ruột, bỏ trống là rỗng, rim: viền, wick: râu }. pen: bề dày của viền và râu. ground: [màu nền ở đỉnh, màu nền ở đáy].
// line: có vạch giá đứt nét ở giá đóng cuối cùng; ghi số thì mỗi nét và mỗi khoảng hở dài chừng đó điểm, ghi Infinity thì vạch liền. blot: { slot, y, h }, một mảng cùng màu nến tăng nằm lạc ở cột của nến thứ slot. text: { ink, n, x, y }, n chữ màu ink bắt đầu ở điểm x, y, không ghi thì là góc trên bên trái.
// volume: { gap, tall, up, down, sheer, wide }: ô cột khối lượng nằm dưới nến gap điểm, âm thì lấn vào khung nến; cột cao nhất tall điểm, không ghi thì là 60; up, down: màu cột, không ghi thì là màu nến; mỗi bên rộng hơn thân nến wide điểm.
// sheer: cột trong suốt một nửa, vẽ 'sau nến' hay 'trước nến'.
// lean: (i) -> râu của nến thứ i lệch mấy cột so với giữa thân, như khi màn hình phóng to thu nhỏ theo số lẻ.
// shift: (i) -> nến thứ i bị đẩy sang phải mấy cột, như khi chart làm tròn chỗ đứng của từng nến.
// marks: màu của hai mũi tên chỉ vào đầu râu cao nhất và thấp nhất, thẳng hàng với râu và cách đầu râu một nét, như chart kiểu Binance.
export function drawChart(candles, { pitch = 12, body = 7, pen = 1, dark = true, hollow = false, pad = 40, look, ground, line = false, blot, text, volume, marks, lean = () => 0, shift = () => 0 } = {}) {
  const { bg, grid, up, down } = dark ? DARK : LIGHT, top = Math.max(...candles.map(c => c.h)), low = Math.min(...candles.map(c => c.l));
  const width = 2 * pad + candles.length * pitch, height = 2 * pad + top - low + (volume ? volume.gap + (volume.tall ?? 60) : 0), data = new Uint8ClampedArray(width * height * 4), [sky, soil] = ground ?? [bg, bg];
  const back = y => sky.map((v, i) => v + (soil[i] - v) * y / height), ways = look ?? { up: hollow ? { rim: up } : { fill: up }, down: { fill: down } };
  const fill = (x, y, w, h, c) => { for (let j = Math.max(0, y); j < Math.min(height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(width, x + w); i++) data.set([...c ?? back(j), 255], 4 * (j * width + i)); };
  fill(0, 0, width, height);
  if (!ground) for (let y = 25; y < height; y += 50) fill(0, y, width, 1, grid);
  const at = v => pad + top - v, ink = way => way.fill ?? way.rim; // at: giá -> hàng trên cùng của mức đó
  const columns = () => {
    const rnd = dice(11), foot = height - pad;
    candles.forEach(({ o, c }, i) => {
      const tall = Math.round(5 + ((volume.tall ?? 60) - 5) * rnd() ** 3), color = c >= o ? volume.up ?? ink(ways.up) : volume.down ?? ink(ways.down), more = volume.wide ?? 0, x0 = pad + i * pitch - more, x1 = x0 + body + 2 * more;
      if (!volume.sheer) return fill(x0, foot - tall, x1 - x0, tall, color);
      for (let y = foot - tall; y < foot; y++) for (let x = x0; x < x1; x++) { const q = 4 * (y * width + x); for (let j = 0; j < 3; j++) data[q + j] = (data[q + j] + color[j]) / 2; }
    });
  };
  if (volume && volume.sheer !== 'trước nến') columns();
  const truth = candles.map(({ o, h, l, c }, i) => {
    const x = pad + i * pitch + shift(i), mid = x + ((body - pen) >> 1) + lean(i), way = c >= o ? ways.up : ways.down, rim = way.rim ?? way.fill, [t, b] = [at(Math.max(o, c)), at(Math.min(o, c))];
    fill(mid, at(h), pen, at(l) - at(h), way.wick ?? rim); fill(x, t, body, Math.max(1, b - t), rim);
    if (c !== o && b - t > 2 * pen && body > 2 * pen) fill(x + pen, t + pen, body - 2 * pen, b - t - 2 * pen, way.fill);
    return { x: x + body / 2, o: -at(o), h: -at(h), l: -at(l), c: -at(c) };
  });
  if (volume?.sheer === 'trước nến') columns();
  const last = candles.at(-1);
  const dash = line === true ? 2 : line || width;
  if (line) for (let x = 0; x < width; x += 2 * dash) fill(x, at(last.c), Math.min(dash, width), 1, ink(last.c >= last.o ? ways.up : ways.down));
  if (marks) for (const [way, price] of [[-1, 'h'], [1, 'l']]) {
    const i = candles.reduce((a, c, j) => (way < 0 ? c[price] > candles[a][price] : c[price] < candles[a][price]) ? j : a, 0), mid = pad + i * pitch + ((body - pen) >> 1), end = at(candles[i][price]) + (way < 0 ? -1 : 0);
    for (let k = pen; k < 9 * pen; k++) for (const x of k < 3 * pen ? [pen - k, 0, k - pen] : [0]) fill(mid + x, end + way * k, pen, 1, marks);
    fill(mid, end + way * 9 * pen - (way < 0 ? 0 : pen - 1), 6 * pen, pen, marks);
  }
  if (blot) fill(pad + blot.slot * pitch, blot.y, body, blot.h, ink(ways.up));
  if (text) for (let k = 0; k < text.n; k++) { // chữ L, chữ C, chữ E xen nhau, 40 chữ một dòng
    const x = (text.x ?? 6) + k % 40 * 8, y = (text.y ?? 4) + Math.floor(k / 40) * 11;
    fill(x, y, 1, 8, text.ink); fill(x, y + 7, 5, 1, text.ink); if (k % 3) fill(x, y, 5, 1, text.ink); if (k % 3 === 2) fill(x, y + 4, 4, 1, text.ink);
  }
  return { img: { width, height, data }, truth };
}

// Tờ giấy một màu: box vẽ một ô đặc, digits vẽ một dòng n chữ số to gấp m lần, mỗi số cao 8 điểm và các số không hoàn toàn giống nhau.
export function sheet(width, height, bg = DARK.bg) {
  const data = new Uint8ClampedArray(4 * width * height);
  const box = (x, y, w, h, c) => { for (let j = Math.max(0, y); j < Math.min(height, y + h); j++) for (let i = Math.max(0, x); i < Math.min(width, x + w); i++) data.set([...c, 255], 4 * (j * width + i)); };
  const digits = (x, y, n, ink, m = 1) => { for (let i = 0; i < n; i++) [[0, 0, 5, 1], [0, 7, 5, 1], [0, 0, 1, 8], [4, 0, 1, 8], [0, 3, 5, 1]].forEach(([a, b, w, h], j) => { if (j < 2 || (y + 5 * i) % 29 >> (j - 2) & 1) box(x + (7 * i + a) * m, y + b * m, w * m, h * m, ink); }); };
  box(0, 0, width, height, bg); return { img: { width, height, data }, box, digits };
}

// Cả màn hình ứng dụng sàn trên điện thoại: chart, trục giá có số, nhãn giá ở giá đóng cuối cùng, và bên dưới là nút Bán màu đỏ bắt đầu cách trục giá button nhịp nến về bên trái (0 là không có nút).
export function phone(candles, how, button) {
  const m = how.pen ?? 1, pad = 40, { img, truth } = drawChart(candles, { ...how, pad, line: 2 * m }), right = pad + (candles.length - 1) * how.pitch + how.body + 2, height = img.height + 150 * m, { img: out, box, digits } = sheet(right + 62 * m, height);
  for (let y = 0; y < img.height; y++) out.data.set(img.data.subarray(4 * y * img.width, 4 * (y * img.width + right)), 4 * y * out.width);
  for (let y = 25; y < img.height - 10 * m; y += 50) digits(right + 8 * m, y - 4 * m, 6, [178, 181, 190], m);
  const last = truth.at(-1), at = Math.round(-last.c); box(right, at - 9 * m, 56 * m, 18 * m, last.c >= last.o ? DARK.up : DARK.down); digits(right + 8 * m, at - 4 * m, 6, LIGHT.bg, m);
  if (button) { const x = right - Math.round(button * how.pitch); box(x, height - 40 * m, out.width - 8 * m - x, 30 * m, DARK.down); digits((x + out.width) >> 1, height - 29 * m, 4, LIGHT.bg, m); }
  return { img: out, truth };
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

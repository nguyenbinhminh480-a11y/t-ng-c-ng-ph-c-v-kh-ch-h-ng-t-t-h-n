// Khung và bảng màu vẽ đè lên ảnh chart (chỉ nạp khi mở màn đọc ảnh và trình chỉnh nến).
// Màu phải nổi trên ảnh nền sáng lẫn nền tối nên không đổi theo giao diện.
export const MARKS = { read: '#d400d4', guess: '#ff8a00', chosen: '#101214', text: '#fff', dim: 'rgba(16,18,20,.5)' };
export const FONT = '13px Inter, sans-serif';

/** Khung của một nến đọc được, vẽ lên ảnh hoặc lên kính phóng to. wide: bề rộng thân; k: tỉ lệ; (ox, oy): góc trên trái; line: nét dày mấy điểm.
 * @param {CanvasRenderingContext2D} g @param {ReadChartCandle} c @param {number} wide @param {{ k: number, ox?: number, oy?: number, line?: number }} opts */
export function outline(g, c, wide, { k, ox = 0, oy = 0, line = 1 }) {
  const x = (c.x - ox) * k;
  /** @param {number} v */
  const y = v => (-v - oy) * k;
  const bw = Math.max(2, wide * k);
  const top = Math.max(c.o, c.c);
  const bot = Math.min(c.o, c.c);
  g.strokeStyle = c.guess ? MARKS.guess : MARKS.read;
  g.lineWidth = line;
  g.beginPath();
  g.moveTo(x, y(c.h));
  g.lineTo(x, y(top));
  g.moveTo(x, y(bot));
  g.lineTo(x, y(c.l));
  g.stroke();
  g.strokeRect(x - bw / 2, y(top), bw, Math.max(1, y(bot) - y(top)));
}

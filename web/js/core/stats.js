// Mốc để so cho phần "sau đó": nếu chọn bừa thì bao nhiêu đoạn tăng? Không có mốc này thì "13 tăng, 7 giảm" dễ bị hiểu là dự báo.

// Năm đồng hay chạy cùng lúc, nên những đoạn có phần sau trùng nhau quá nửa thật ra chỉ là một lần quan sát.
// spans: [[từ, đến], ...] -> số thứ tự nhóm của từng đoạn
export function groups(spans) {
  const seen = [];
  return spans.map(([a, b]) => {
    const near = ([c, d]) => 2 * (Math.min(b, d) - Math.max(a, c)) > Math.max(b - a, d - c), k = seen.findIndex(g => g.some(near));
    if (k >= 0) { seen[k].push([a, b]); return k; }
    return seen.push([[a, b]]) - 1;
  });
}

// p[k]: tỉ lệ tăng của một đoạn bất kỳ cùng đồng, cùng khung với đoạn k. Các đoạn cùng nhóm tăng giảm cùng nhau.
// -> [a, b]: hơn 9 trên 10 lần chọn bừa có từ a đến b đoạn tăng (mỗi đầu bỏ không quá 5%)
export function byChance(p, group) {
  let odds = [1]; // odds[k]: khả năng có đúng k đoạn tăng
  for (const g of new Set(group)) {
    const in_ = p.filter((_, k) => group[k] === g), size = in_.length, rate = in_.reduce((s, v) => s + v, 0) / size;
    const next = Array(odds.length + size).fill(0);
    odds.forEach((v, k) => { next[k] += v * (1 - rate); next[k + size] += v * rate; });
    odds = next;
  }
  let a = 0, b = odds.length - 1;
  for (let sum = odds[a]; sum <= 0.05; sum += odds[++a]);
  for (let sum = odds[b]; sum <= 0.05; sum += odds[--b]);
  return [a, b];
}

// Từ mức này trở lên là giống bất thường. Đo trên hàng triệu cặp đoạn ngẫu nhiên của BTC 5 phút và 4 giờ: với mẫu n nến,
// cả bảng 20 ô chỉ khoảng 5% khả năng tình cờ có một ô chạm tới. Mẫu càng ngắn càng dễ giống nhau tình cờ.
export const hot = n => 0.56 + 0.72 / Math.sqrt(n);

// Hợp đồng của bộ 100 bài kiểm định chuỗi 0/1: nến tăng là 1, nến giảm là 0, nến đứng giá bị bỏ.

/** Một nến đã đóng; KlineRow có khối lượng là dùng được. */
interface BitCandle {
  t: number;
  closed: boolean;
  px: ArrayLike<number>;
  vol?: number | undefined;
}

interface BitSeries {
  t: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  v: Float64Array;
}

/** Chuỗi đã bóc sẵn những thứ nhiều bài cùng cần. */
interface BitView extends BitSeries {
  n: number;
  /** khoảng cách giữa hai nến liền nhau, mili giây */
  step: number;
  /** 0 hoặc 1 */
  x: Uint8Array;
  /** -1 hoặc 1 */
  z: Float64Array;
  /** nhịp: 1 khi cùng màu nến trước, -1 khi đổi màu; nến đầu là 0 */
  d: Float64Array;
  /** x trừ tỉ lệ nến tăng của cả chuỗi */
  m: Float64Array;
  /** tỉ lệ nến tăng */
  rate: number;
  /** lợi suất từng nến, ln(đóng / mở) */
  r: Float64Array;
  /** cỡ thân nến, |r| */
  size: Float64Array;
}

/** run() trả một số, càng nhỏ càng lạ so với tung đồng xu. */
interface BitTest {
  id: number;
  name: string;
  run: (v: BitView) => number;
}

interface BitGroup {
  name: string;
  tests: readonly BitTest[];
}

interface BitGrade {
  /** số bài đạt trên 100 */
  pass: number;
  /** trung bình tỉ lệ đạt của các nhóm, thang 100 */
  score: number;
  /** số bài đạt của từng nhóm, cùng thứ tự với BitVerdict.groups */
  groups: number[];
  /** số hiệu các bài không đạt, tăng dần */
  fails: number[];
}

/** by 'score': hơn điểm nhóm; 'lean': bằng điểm, hơn ở số bài nghiêng về. */
interface BitChoice {
  bit: 0 | 1;
  by: 'score' | 'lean';
}

interface BitVerdict {
  /** tên các nhóm và các bài, để nơi đọc kết quả không phải nạp mã chấm */
  groups: readonly BitGroup[];
  now: BitGrade;
  up: BitGrade;
  down: BitGrade;
  choice: BitChoice | null;
}

/** Chọn đúng bao nhiêu trên bao nhiêu lần. */
interface BitTally {
  right: number;
  total: number;
}

/** Ảnh chụp dãy nến thật mà con AI đang theo. */
interface AiLiveView {
  asset: string;
  tf: string;
  digits: number;
  /** nến đã đóng, cũ tới mới */
  rows: KlineRow[];
  /** nến đang chạy */
  form: KlineRow | null;
  /** giờ mở của nến đang chọn 0/1 */
  next: number;
  /** khác null: giá dừng từ lúc này, không chọn */
  old: number | null;
  /** còn bao nhiêu mili giây tới giờ đóng */
  left: number | null;
  /** số nến có màu đang giữ */
  have: number;
  bits: BitVerdict | null;
  /** những lần đã chọn từ lúc mở */
  tally: BitTally;
}

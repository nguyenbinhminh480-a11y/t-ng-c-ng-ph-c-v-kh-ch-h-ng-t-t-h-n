// Hợp đồng bộ đọc ảnh biểu đồ nến (reader) và bảng chụp chỉnh sửa nến (editor).

interface ReaderView {
  x: number;
  y: number;
  w: number;
  h: number;
  d: Uint8ClampedArray;
}

/** Những điểm ảnh của một vùng, chưa cần biết vùng đó nằm đâu trong ảnh. */
type Pixels = Pick<ReaderView, 'w' | 'h' | 'd'>;

interface ImagePixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PaletteEntry {
  c: RgbTuple;
  n: number;
}

/** Một cách hiểu màu nến. edges: màu viền của từng loại, null khi trùng màu ruột. shared: hai loại chung một màu viền, loại 1 ruột rỗng, loại 2 ruột đặc. */
interface PairGuess {
  pair: ColorPair;
  edges: [RgbTuple | null, RgbTuple | null];
  shared: boolean;
}

interface ColorPairsResult {
  bg: RgbTuple;
  pairs: PairGuess[];
  vivid: RgbTuple[];
  gray: RgbTuple[];
}

interface MaskBlob {
  k: number;
  n: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  w: number;
  h: number;
}

interface MaskBand {
  y0: number;
  y1: number;
  n: number;
  parts: number;
  volume: boolean;
  others?: MaskBand[];
}

interface MaskState {
  w: number;
  h: number;
  at: Int32Array;
  tone: Int32Array;
  tints: Int32Array;
  many: Uint32Array;
  on: Int32Array;
  n: number;
  lab: Uint8Array;
  ink: Uint8Array;
  run: Uint16Array;
  rows: Int32Array;
  head: Int32Array;
  foot: Int32Array;
  blobs: MaskBlob[] | null;
  drop: Int32Array | null;
  purity: number;
  shared: boolean;
}

interface GridSpec {
  p: number;
  x0: number;
  bw: number;
}

interface GridCandle {
  k: 1 | 2;
  x: number;
  L: number;
  R: number;
  top: number;
  bottom: number;
  high: number;
  low: number;
  sure: boolean;
  slot: number;
  /** Mảnh mực của ô, hàng đầu và hàng cuối. */
  y0: number;
  y1: number;
}

interface ReadingCandidate {
  quality: number;
  rank: number;
  cover: number;
  fill: number;
  smooth: number;
  cs: GridCandle[];
  grid: GridSpec;
  band: MaskBand & { others: MaskBand[] };
  pair: ColorPair;
  edges?: PairGuess['edges'];
  shared?: boolean;
  up: 1 | 2;
  sureUp: boolean;
  drop: Int32Array | null;
}

interface FittedCandle {
  slot: number;
  x: number;
  k: 1 | 2;
  top: number;
  bottom: number;
  high: number;
  low: number;
  score: number;
  sure: boolean;
}

/** Một cách đọc đã đo hẳn. sum: tổng bằng chứng, đã trừ giá của mỗi màu; clear: bao nhiêu phần nến đọc rõ; joined: các nến nối liền nhau tới đâu, từ 0 tới 1. ev: cách cân đã học được từ ảnh này. */
interface Measured {
  r: ReadingCandidate;
  cs: FittedCandle[];
  bare: boolean;
  ev: import('../../web/js/core/reader/evidence.js').Evidence;
  sum: number;
  clear: number;
  joined: number;
}

/** Nến hợp lý nhất của một ô nhịp: t là điểm, thân ở các hàng [b, c), đầu râu ở a và d. */
interface PeakCandle {
  t: number;
  k: 1 | 2;
  b: number;
  c: number;
  a: number;
  d: number;
}

/** Bằng chứng của một màu trong một ô nhịp, đánh số theo hàng.
 * out, wick, body: tổng điểm cộng dồn tới từng hàng. up[b], high[b]: râu trên tốt nhất và đầu râu nếu thân bắt đầu ở hàng b.
 * down[c], low[c]: râu dưới tốt nhất và đầu râu nếu thân hết trước hàng c. slimUp, slimDown: như up, down, cho nến rỗng mà thân thấp hơn Evidence.tall(). */
interface ChannelEvidence {
  out: F64;
  wick: F64;
  body: F64;
  up: F64;
  down: F64;
  slimUp: F64;
  slimDown: F64;
  high: I32;
  low: I32;
}

/** Màu của một nét vẽ, đã trừ nền; l2 là bình phương độ dài. rivals: những màu khác có thể che lên nét này. */
interface InkSpec {
  u: RgbTuple;
  l2: number;
  rivals?: RivalInk[];
}

/** Vạch con trỏ dọc: đi qua cây ở ô slot, on là những hàng bị nét đứt che, ink là mực của râu dưới hàng ấy, 0,5 là không biết. */
interface Veil {
  slot: number;
  on: Uint8Array;
  ink: Float64Array;
}

/** Màu của thứ khác có thể che lên nến. dim: màu xám, như chữ hay đường ngắm, thì luôn che kín. */
interface RivalInk {
  u: RgbTuple;
  l2: number;
  dim: boolean;
}

interface ReadChartCandle {
  x: number;
  o: number;
  h: number;
  l: number;
  c: number;
  guess: boolean;
  score?: number;
}

interface ReadChartResult {
  candles: ReadChartCandle[];
  pitch: number;
  width: number;
  colors: {
    bg: RgbTuple;
    up: RgbTuple;
    down: RgbTuple;
  };
  warnings?: string[] | undefined;
}

/** Một cây đã đọc được, theo hàng và cột của vùng đang đọc. */
interface LocalCandle {
  x: number;
  high: number;
  top: number;
  bottom: number;
  low: number;
  up: boolean;
}

/** Khe giữa các cây. gaps[i]: cột nằm giữa cây thứ from + i và cây sau nó; last: số thứ tự của cây cuối, cây đầu là 0; cells: cây đọc được ở từng số thứ tự. */
interface GapGrid {
  from: number;
  last: number;
  gaps: number[];
  cells: Map<number, LocalCandle>;
}

/** Màu của một mảng tô trong mờ. n: bao nhiêu điểm ở các khe mang màu ấy; wide: bao nhiêu hàng kín màu ấy từ khe này sang khe kế; cols: ở những khe nào. */
interface Shade {
  c: RgbTuple;
  n: number;
  wide: number;
  cols: Set<number>;
}

/** Mảng nằm trên nến (over) thì nến lộ ra rho phần, nằm dưới thì nến giữ nguyên màu. */
interface ShadeLayer {
  over: boolean;
  rho: number;
}

/** Một khối các vệt cùng màu xếp chồng lên nhau. from, to: mép trái, mép phải từng hàng; full: những hàng kín màu; head, foot: bao nhiêu hàng kín liền nhau ở trên cùng, ở dưới cùng. */
interface CoverBox {
  tone: RgbTuple;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  head: number;
  foot: number;
  from: number[];
  to: number[];
  full: Set<number>;
}

interface CandleDocSnapshot {
  candles: ReadChartCandle[];
  sel: number;
}

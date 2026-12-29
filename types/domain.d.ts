// Shared domain contracts across core, io, service, ui, worker, and tools.
// Pure ambient declarations (zero runtime footprint, checked with skipLibCheck: false).

// Kiểu định danh không phát sinh mã chạy (Branded Types — Poka-Yoke TS 7.0)
declare const BRAND_PRICE_INT: unique symbol;
declare const BRAND_EPOCH_MS: unique symbol;
declare const BRAND_BAR_INDEX: unique symbol;
declare const BRAND_PIXEL_COORD: unique symbol;

type PriceInt = number & { readonly [BRAND_PRICE_INT]: 'PriceInt' };
type EpochMs = number & { readonly [BRAND_EPOCH_MS]: 'EpochMs' };
type BarIndex = number & { readonly [BRAND_BAR_INDEX]: 'BarIndex' };
type PixelCoord = number & { readonly [BRAND_PIXEL_COORD]: 'PixelCoord' };

type TfId =
  | '1m' | '3m' | '5m' | '15m' | '30m'
  | '1h' | '2h' | '4h' | '6h' | '8h' | '12h'
  | '1d' | '3d' | '1w' | '1M';

type AssetId = 'BTC' | 'ETH' | 'BNB' | 'SOL' | 'LINK';

interface SymbolConstructor {
  readonly dispose: unique symbol;
}

interface Disposable {
  destroy?(): void;
  [Symbol.dispose](): void;
}

interface ScopeDisposable extends Disposable {
  destroy(): void;
}

type CryptoRoundTripVerifier = (
  plaintext: string,
) => Promise<{ readonly cipher: string; readonly roundTrip: string; readonly distinct: boolean }>;

type OhlcTuple = [number, number, number, number];
type RgbTuple = [number, number, number];
type ColorPair = [RgbTuple, RgbTuple];
type PriceSeries = Int32Array | Float64Array | readonly number[];

interface CandleBlock {
  n: number;
  px: Int32Array;
  idle: Uint8Array;
  where?: ContextPlace | null | undefined;
  kernel?: KernelLike | null | undefined;
}

interface CandleTail {
  px: Int32Array;
  idle: Uint8Array;
  form?: boolean;
}

interface FrameGrid {
  start: number;
  step: number;
}

interface FoldRun {
  first: number;
  px: Int32Array;
  idle: Uint8Array;
}

interface SeamCandle {
  at: number;
  px: OhlcTuple;
}

interface ManifestBlock {
  file: string;
  hash: string;
  bytes: number;
}

interface ManifestTf extends FrameGrid {
  count: number;
  idle?: number;
  end: number;
  binanceFrom: number;
  close: number;
  seam?: OhlcTuple;
  derivedFrom?: string;
  blocks: ManifestBlock[];
}

interface ManifestAsset {
  digits: number;
  tf: Record<string, ManifestTf>;
}

interface Manifest {
  format?: number;
  block: number;
  overlap: number;
  built: number;
  assets: Record<string, ManifestAsset>;
}

interface BlockPart {
  url: string;
  hash: string;
  n: number;
}

interface BlockCutSpan {
  a: number;
  z: number;
  first: number;
  grid?: FrameGrid;
  into?: FrameGrid;
}

interface BlockCutResult {
  kept: boolean | 'full';
  runs: FoldRun[];
}

interface CodecStep {
  at: number;
  end: number;
  unit: number;
  close: number;
}

interface CodecHeader {
  n: number;
  first: number;
  bits: number;
  R: Uint32Array;
  W: Uint16Array;
  T: Int32Array;
  map: Int32Array;
  steps: CodecStep[];
  runs: number[];
  live: number;
  S: Int32Array;
}

interface EightSessions {
  start: number;
  px: Int32Array;
}

interface ContextStand {
  tf: string;
  start: number;
  step: number;
  first?: number;
  eight?: EightSessions | null;
}

interface ContextPlace {
  step: number;
  eight: EightSessions | null;
  ups: FrameGrid[];
  time: (i: number) => number;
}

interface UpperSignalValue {
  k: number;
  m: number;
  dir: number;
  at: number;
}

interface IbsSignalValue {
  at: number;
  up: number;
  low: number;
}

interface SweepSignalValue {
  side: number;
  at: number;
}

type SignalValue = number | UpperSignalValue | IbsSignalValue | SweepSignalValue;

interface ContextFacts {
  hour?: number | null;
  streak?: number | null;
  ibs?: IbsSignalValue | null;
  fvg?: number | null;
  session?: number | null;
  day?: number | null;
  atr?: number | null;
  sweep?: SweepSignalValue | null;
  er?: number | null;
  up1?: UpperSignalValue | null;
  up2?: UpperSignalValue | null;
  round?: number | null;
  pace?: number | null;
  [key: string]: SignalValue | null | undefined;
}

interface ContextSignal<T = SignalValue> {
  at: (px: PriceSeries, e: number, where: ContextPlace, want?: T) => T | null;
  same: (a: T, b: T) => boolean;
}

interface ContextAimItem {
  name: string;
  want: SignalValue;
  signal: ContextSignal<SignalValue>;
}

interface ContextMeta {
  amp: number;
  rel: number;
}

interface BodyRules {
  at: Int32Array;
  low: Float64Array;
  high: Float64Array;
  bare: Float64Array;
}

interface PreparedQuery {
  n: number;
  path: Float64Array;
  shape: Float64Array;
  geo: number[] | null;
  amp: number;
  rel: number;
  weight: number;
  marks: Uint16Array;
  ban: Uint16Array;
  body: BodyRules;
  fine: number;
  aim: ContextAimItem[] | null;
  blame: number;
}

interface FeatureVector {
  readonly schema: number;
  readonly bars: number;
  readonly values: Float64Array;
  readonly normL2: number;
  readonly idleRatio: number;
  readonly tooIdle: boolean;
}

interface EngineCapabilities {
  readonly wasm: boolean;
  readonly contextSignals: number;
  readonly featureDims: number;
  readonly async?: boolean;
}

interface AnalysisEngineSpec {
  readonly id: string;
  readonly version: string;
  readonly schema: number;
  readonly capabilities: EngineCapabilities;
  extractFeatures(px: PriceSeries, meta?: ContextMeta | null, idle?: Uint8Array | readonly number[] | null): FeatureVector;
  prepare(px: PriceSeries, meta?: ContextMeta | null, facts?: ContextFacts | null): PreparedQuery;
  scan(q: PreparedQuery, block: CandleBlock, starts: number, keep?: number, floor?: number, edges?: ScanHit[] | null, begin?: number, open?: number): ScanHit[];
  score(q: PreparedQuery, px: PriceSeries, i: number, cut?: number, where?: ContextPlace | null, left?: number): number;
  leadBars(q: PreparedQuery, hasAround: boolean): number;
  explainMisses(q: PreparedQuery, px: PriceSeries, endIndex: number, where: ContextPlace | null | undefined): string[] | undefined;
}

/** Hợp đồng bất đồng bộ tùy chọn cho động cơ AI suy luận ngoài luồng/WebGPU (không gắn Promise vào đường đồng bộ). */
interface AsyncAnalysisEngineSpec {
  readonly id: string;
  readonly version: string;
  readonly schema: number;
  readonly capabilities: EngineCapabilities & { readonly async: true };
  extractFeatures(px: PriceSeries, meta?: ContextMeta | null, idle?: Uint8Array | readonly number[] | null, signal?: AbortSignal): Promise<FeatureVector>;
  prepare(px: PriceSeries, meta?: ContextMeta | null, facts?: ContextFacts | null, signal?: AbortSignal): Promise<PreparedQuery>;
  scan(q: PreparedQuery, block: CandleBlock, starts: number, keep?: number, floor?: number, edges?: ScanHit[] | null, begin?: number, open?: number, signal?: AbortSignal): Promise<ScanHit[]>;
  score(q: PreparedQuery, px: PriceSeries, i: number, cut?: number, where?: ContextPlace | null, left?: number, signal?: AbortSignal): Promise<number>;
  leadBars(q: PreparedQuery, hasAround: boolean): number;
  explainMisses(q: PreparedQuery, px: PriceSeries, endIndex: number, where: ContextPlace | null | undefined): string[] | undefined;
}

interface EngineRegistryLike {
  register(spec: AnalysisEngineSpec): AnalysisEngineSpec;
  get(id: string): AnalysisEngineSpec | null;
  has(id: string): boolean;
  list(): readonly AnalysisEngineSpec[];
}

interface EngineRunMeta {
  readonly id: string;
  readonly version: string;
  readonly schema: number;
  readonly accelerated: boolean;
  readonly candidatesScanned: number;
  readonly hitsReturned: number;
  readonly featureDims: number;
}

interface ScanMatchSummary {
  readonly totalScanned: number;
  readonly hitCount: number;
  readonly bestScore: number;
  readonly medianScore: number;
  readonly aheadBars: number;
  readonly upCount: number;
  readonly downCount: number;
  readonly flatCount: number;
  readonly medianChangePct: number | null;
  readonly topPair: string;
}

interface ScanSnapshot {
  readonly candles: readonly ReadChartCandle[];
  readonly span: readonly [number, number];
  readonly warnings?: readonly string[] | undefined;
  readonly note?: string | null | undefined;
  readonly error?: string | null | undefined;
  readonly matches?: ScanMatchSummary | null | undefined;
}

interface ScanReasoningStep {
  readonly title: string;
  readonly detail: string;
}

interface ScanMetric {
  readonly label: string;
  readonly value: string;
}

interface ScanHistoryItem {
  readonly role: 'user' | 'ai';
  readonly text: string;
  readonly intent?: string | undefined;
}

interface ScanReply {
  readonly intent: string;
  readonly engineId: string;
  readonly steps: readonly ScanReasoningStep[];
  readonly answer: string;
  readonly bullets?: readonly string[] | undefined;
  readonly metrics: readonly ScanMetric[];
  readonly suggestions: readonly string[];
  readonly action?: 'search' | 'inspect' | null | undefined;
  readonly disclaimer: string;
}

interface ScanEngineLike {
  readonly id: string;
  readonly capabilities: Pick<EngineCapabilities, 'featureDims'>;
  extractFeatures(px: PriceSeries, meta?: ContextMeta | null, idle?: Uint8Array | readonly number[] | null): FeatureVector;
}

interface ScanAdvisor {
  readonly engine: ScanEngineLike;
  reason(snapshot: ScanSnapshot | null, question?: string, history?: readonly ScanHistoryItem[]): ScanReply;
}

interface KernelLike {
  unpack(words: Int32Array): CandleBlock;
  hold(block: CandleBlock, tail?: CandleTail | null): CandleBlock;
  fold(px: PriceSeries, head: number, many: number, count: number): CandleTail;
  fits(n: number): boolean;
  sift(
    q: PreparedQuery,
    block: CandleBlock,
    first: number,
    last: number,
    quiet: number,
    cut: number,
    offer: (i: number, most: number) => number,
  ): void;
}

interface ScanHit {
  i: number;
  score: number;
  near?: Int32Array | null;
  miss?: string[];
}

interface SearchHit extends ScanHit {
  store: StoreLike;
  tf: string;
}

/** Diễn biến sau đoạn khớp; change, high và low tính theo điểm phần trăm (%, ví dụ 1.4 nghĩa là +1.40%). */
interface OutcomeSummary {
  bars: number;
  change: number;
  high: number;
  low: number;
}

interface AftermathHit extends SearchHit {
  n: number;
  ahead: number;
  px: Int32Array;
  after: Int32Array;
  then: OutcomeSummary | null;
  near: Int32Array;
}

interface KlineRow {
  t: number;
  closed: boolean;
  idle: number;
  px: OhlcTuple;
}

interface RawKlinesResponse {
  raw: unknown;
  asked: number;
}

interface StoreRange {
  i: number;
  n: number;
  px: Int32Array;
  idle: Uint8Array;
}

interface TailSnapshot {
  px: number[];
  idle: number[];
  form: KlineRow | null;
}

interface StoreTailState {
  px: number[];
  idle: number[];
  form: KlineRow | null;
  job: Promise<void> | null;
  past: Promise<void> | null;
  kept: number;
  asked: number;
  readonly closedCount?: number;
  readonly totalCount?: number;
}

interface FoldTarget extends FrameGrid {
  tf: string;
  of: string;
}

interface ScanJobSpec {
  store: StoreLike;
  tf: string;
  first: number;
  n: number;
  starts: number | undefined;
  open: number;
  tail: CandleTail | undefined;
  url?: string | undefined;
  hash?: string | undefined;
  grid?: FrameGrid | undefined;
  into?: FoldTarget[] | undefined;
  root?: string | undefined;
  under?: number[] | undefined;
  seam?: SeamCandle | undefined;
  begin?: number | undefined;
  scanStarts?: number | undefined;
  stand?: ContextStand | undefined;
  parts?: FoldRun[] | null | undefined;
  cuts?: Array<[number, number]> | undefined;
  feedOnly?: boolean | undefined;
}

/** Chỗ nối hai khối: quét những đoạn bắt đầu trong [from, from + starts). at: nến đầu của khối sau, không có thì đọc khúc này từ kho. */
interface SeamSpec {
  store: StoreLike;
  tf: string;
  from: number;
  starts: number;
  at?: number | undefined;
}

interface ShelfLike {
  full: boolean;
  onChange: () => void;
  look(sizes?: Map<string, number>): Promise<void>;
  has(url: string): boolean;
  near(url: string): boolean;
  readonly used: number;
  readonly able: boolean;
  ready(urls: string[]): Promise<void>;
  note(url: string, kept: boolean | 'full' | undefined, urls?: string[]): Promise<void>;
  hold(): Promise<void>;
  clear(): Promise<void>;
  tell(): void;
  destroy?(): void;
}

interface StoreLike {
  base: string | URL;
  asset: string;
  block: number;
  overlap: number;
  built: number;
  digits: number;
  tf: Record<string, ManifestTf>;
  tail: Record<string, StoreTailState>;
  shelf?: ShelfLike | undefined;
  open: (part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>;
  renew: (seen: number) => Promise<boolean>;
  count(tf: string): number;
  size(tf: string): number;
  timeOf(tf: string, i: number): number;
  slot(tf: string, ms: number): number;
  source(tf: string, i: number): string;
  url(tf: string, b: number): string;
  bytes(tf: string): number;
  needs(tfs: string[]): string[];
  left(tfs: string[], wide?: boolean): number;
  load(tf: string, b: number, a?: number, z?: number, into?: string): Promise<FoldRun & { n: number }>;
  range(tf: string, i: number, n: number, signal?: AbortSignal): Promise<StoreRange>;
  sessions(ms: number, signal?: AbortSignal): Promise<EightSessions | null>;
  refresh(tf: string, wait?: number): Promise<void>;
  catchUp(tf: string, wait: number, running: boolean): Promise<boolean>;
  read(tf: string, got: RawKlinesResponse): KlineRow[];
  recall(tf: string): Promise<void>;
  jobs(tf: string, tfs?: string[]): ScanJobSpec[];
}

interface CodedError extends Error {
  code?: string | undefined;
  status?: number | undefined;
  userFacing?: boolean | undefined;
}

interface JournalEntry {
  at: number;
  text: string;
  times: number;
  bad?: boolean;
  laps?: Array<[string, number]>;
  ms?: number;
  more?: Record<string, unknown> | undefined;
}

interface StopwatchLike {
  lap(part: string): void;
  done(text: string, more?: Record<string, unknown>): void;
}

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
  ev: import('../web/js/core/reader/evidence.js').Evidence;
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

interface AroundInput {
  store: StoreLike;
  tf: string;
  first: number;
  px: PriceSeries;
}

interface ScanTaskInput {
  url?: string | undefined;
  hash?: string | undefined;
  first?: number | undefined;
  n?: number | undefined;
  parts?: FoldRun[] | null | undefined;
  raw?: CandleBlock | undefined;
  seam?: SeamCandle | null | undefined;
  grid?: FrameGrid | undefined;
  into?: FoldTarget[] | undefined;
  tail?: CandleTail | undefined;
  feedOnly?: boolean | undefined;
  sample: PriceSeries;
  meta?: ContextMeta | null | undefined;
  facts?: ContextFacts | null | undefined;
  stand?: ContextStand | undefined;
  begin?: number | undefined;
  starts?: number | undefined;
  scanStarts?: number | undefined;
  cuts?: Array<[number, number]> | undefined;
  open?: number | undefined;
  keep: number;
  floor: number;
  aheads: number[];
  ahead?: number | undefined;
  engineId?: string | undefined;
}

interface ScanBlockResult {
  kept: boolean | 'full' | undefined;
  folds: Record<string, FoldRun>;
  cuts: CandleTail[];
  hits: ScanHit[];
  rise: Array<[number, number]>;
  fast: boolean;
  spent: number[];
}

type ScanWorkerArgs = [ScanTaskInput];
type CutWorkerArgs = [BlockPart, BlockCutSpan[]];
type ReadWorkerArgs = [ImagePixels, CropRect | null | undefined, ColorPair | null | undefined];

interface WorkerScanRequest {
  id?: number | undefined;
  call?: false | undefined;
  op: 'scan';
  args: ScanWorkerArgs;
}

interface WorkerCutRequest {
  id?: number | undefined;
  call?: false | undefined;
  op: 'cut';
  args: CutWorkerArgs;
}

interface WorkerReadRequest {
  id?: number | undefined;
  call?: false | undefined;
  op: 'read';
  args: ReadWorkerArgs;
}

type WorkerRequest = WorkerScanRequest | WorkerCutRequest | WorkerReadRequest;

type WorkerMessage = { call: true; id?: number | undefined } | WorkerRequest;

interface WorkerPoolLike {
  run<T = unknown>(op: 'scan' | 'cut' | 'read', args: unknown[] | (() => unknown[]), soon?: boolean): Promise<T>;
  stop(op?: 'scan' | 'cut' | 'read'): void;
}

interface SearchOptions {
  before?: number | undefined;
  keep?: number | undefined;
  aheads?: number[] | undefined;
  ahead?: number | undefined;
  meta?: ContextMeta | null | undefined;
  around?: AroundInput | null | undefined;
  watch?: StopwatchLike | null | undefined;
  engineId?: string | undefined;
}

interface SearchResult {
  hits: SearchHit[];
  facts: ContextFacts | null;
  /** số dãy hỏi sàn không được */
  stale: number;
  /** số dãy khỏi hỏi sàn vì chưa thể có gì mới */
  spared: number;
  total: number;
  spent: Record<string, number>;
  fast?: boolean | undefined;
  engine?: EngineRunMeta | undefined;
  rise: (store: StoreLike, tf: string, ahead: number) => [number, number] | undefined;
}

interface PrefsLike {
  get<T>(k: string, ok: (v: unknown) => boolean, d: T): T;
  set(k: string, v: unknown): void;
}

interface SampleTaken {
  px: number[];
  meta: ContextMeta | null;
  realPrice: boolean;
  before?: number | undefined;
  key?: string | undefined;
  around?: AroundInput | undefined;
}

interface SampleSourceLike {
  readonly ready: boolean;
  readonly summary: string;
  readonly key?: string | undefined;
  load?: () => Promise<boolean>;
  take(): SampleTaken | null;
}

interface DisplayHit extends AftermathHit {
  realPrice: boolean;
  odd: number[] | null;
}

interface FoundPayload {
  hits: SearchHit[];
  facts: ContextFacts | null;
  sample: PriceSeries;
  n: number;
  realPrice: boolean;
  around?: AroundInput | undefined;
}

interface DisplayedFound {
  hits: DisplayHit[];
  facts: ContextFacts | null;
  sample: PriceSeries;
  n: number;
  realPrice: boolean;
  around?: AroundInput | undefined;
}

type ChipItem = readonly [string | number, string, (string | undefined)?];
type ChipGroup = readonly [string, readonly ChipItem[]];
type ScopeSet = readonly [string, readonly string[], (string | undefined)?];

interface LiveFeedLike {
  store: StoreLike;
  tf: string;
  rows: KlineRow[];
  form: KlineRow | null;
  live: boolean;
  stale: boolean;
  storedErr: unknown;
  shared: number;
  readonly latest: KlineRow | undefined;
  readonly dated: number | null;
  readonly left: number | null;
  poll(): Promise<void>;
  stored(): Promise<void>;
  ensure(want: number, opts?: { refresh?: boolean; onRateLimit?: () => void; signal?: AbortSignal | undefined }): Promise<boolean>;
}

type F64 = Float64Array;
type I32 = Int32Array;
type U8 = Uint8Array;
type U16 = Uint16Array;
type U32 = Uint32Array;

interface ScratchRoom {
  Or: F64; Hi: F64; Lr: F64; Ci: F64;
  Tr: F64; Ti: F64; Zr: F64; Zi: F64;
  SUM: F64; SQ: F64; EN: F64; RANGE: F64;
  QUIET: I32; BODY: F64;
}
type ComplexPair = [F64, F64];
type MixedSpectrum = [F64, F64, F64, F64, F64, F64, F64, F64, F64, F64];
interface CandidateHit { i: number; most: number; score: number | undefined; left?: number; }
interface MergeableHit { store?: StoreLike | string; tf?: string; i: number; score: number; }

interface WasmExports {
  memory: { readonly buffer: ArrayBuffer; grow(delta: number): number };
  heap(): number;
  slot(slot: number): number;
  block(px: number, quiet: number, n: number): void;
  begin(state: number, bitPos: number, wPtr: number, rPtr: number, tables: number, maps: number): void;
  ranges(live: number, room: number): void;
  within(live: number, room: number, out: number, sign: number): void;
  gaps(body: number, up: number, room: number, at: number, end: number, close: number, unit: number, px: number): void;
  state(): number;
  fold(head: number, many: number, count: number, out: number, quiet: number): void;
  sample(n: number, quiet: number, fine: number, size: number): void;
  sieve(from: number, last: number, cut: number): number;
}

type CodecRangesFn = (T: I32, V: I32, L: U8, map: I32, W: U16, R: U32, S: I32, out: I32, bits: number) => void;
type CodecWithinFn = (T: I32, V: I32, L: U8, map: I32, W: U16, R: U32, S: I32, room: I32, out: I32, sign: number, bits: number) => void;
type CodecGapsFn = (T: I32, V: I32, L: U8, map: I32, W: U16, R: U32, S: I32, body: I32, up: I32, down: I32, from: number, to: number, open: number, unit: number, px: I32, E: [number, number], bits: number) => void;

type PoolOp = 'scan' | 'cut' | 'read';

type SearchTarget = { store: StoreLike; tf: string };
type StandFn = (store: StoreLike, tf: string, first: number, size: number) => ContextStand;
type SearchFn = (list: SearchTarget[], pool: WorkerPoolLike, sample: PriceSeries, onProgress: (done: number, total: number) => void, signal?: AbortSignal | null, opts?: SearchOptions) => Promise<SearchResult>;
type SignSpec = [string | ((tf: string) => string), string | null, (v: SignalValue, closed: number) => string];
type PhotoSourceLike = SampleSourceLike & {
  blank: boolean;
  filled: boolean;
  err: unknown;
  show(): void;
  quit(): boolean;
  open?(blob: Blob, note?: string | null): Promise<void>;
  setMatches?(found: DisplayedFound | null, total?: number): void;
  setSearchState?(busy: boolean, label?: string, ratio?: number): void;
  clear?(): void;
  destroy?(): void;
};
interface PhotoSampleCallbacks {
  onChange: (err: unknown, fresh: boolean) => void;
  onSpan: () => void;
  onWait: () => void;
  onFind?: () => void;
  onStop?: () => void;
  onOpenScope?: () => void;
  onViewHits?: () => void;
}
type PhotoSampleCtor = new (pool: WorkerPoolLike, callbacks: PhotoSampleCallbacks) => PhotoSourceLike;
interface MatchScreenOpts {
  pool: WorkerPoolLike;
  reader: WorkerPoolLike;
  prefs: PrefsLike;
  demo: () => Promise<Blob | null>;
  free: () => number;
  onFollow: () => void;
  loadPhoto?: (attempt: number) => Promise<{ PhotoSample: PhotoSampleCtor }>;
}

interface FinderScopeLike {
  list: SearchTarget[];
  bytes: number;
  shelf: ShelfLike | undefined;
}

interface FinderResultsLike {
  show(found: FoundPayload, ahead: number, signal?: AbortSignal): Promise<boolean>;
  clear(): void;
}

interface FinderOpts {
  pool: WorkerPoolLike;
  scope: FinderScopeLike;
  results: FinderResultsLike;
  prefs: PrefsLike;
  source: () => SampleSourceLike | null;
  ahead: () => number;
  free: () => number;
  onIdle: () => void;
  onFound?: (total: number) => void;
  onProgress?: (busy: boolean, label: string, ratio: number) => void;
}

interface CandleDocSnapshot {
  candles: ReadChartCandle[];
  sel: number;
}

interface LivePick {
  asset: string;
  tf: string;
  len: number;
}

interface LivePickInput {
  asset?: unknown;
  tf?: unknown;
  len?: unknown;
}

interface LiveSampleAsk {
  canRefresh?: () => boolean;
  onRateLimit?: () => void;
}

interface AuthLockState {
  fails: number;
  lockedUntil: number;
}

type AuthLockReason = 'manual' | 'idle' | 'tab' | 'wipe';

interface AuthSignInResult {
  ok: boolean;
  message?: string;
  warning?: string;
  lockedMs?: number;
}

interface AuthServiceLike {
  readonly signedIn: boolean;
  readonly username: string;
  readonly idleMs: number;
  remainingLockMs(): number;
  signIn(username: string, password: string): Promise<AuthSignInResult>;
  recordStrike?(): AuthSignInResult;
  signOut(reason?: AuthLockReason, broadcast?: boolean): Promise<void>;
  flushPrefs?(): Promise<void>;
  wipeAll(): Promise<void>;
  touch(): void;
}

interface PrewarmedMatchData {
  pool: WorkerPoolLike & { stop(): void };
  reader: WorkerPoolLike & { stop(): void };
  openBlock: (part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>;
  stores: Record<string, StoreLike>;
  feeds: { of(asset: string, tf: string): LiveFeedLike; destroy?: () => void };
}

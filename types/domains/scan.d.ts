// Hợp đồng động cơ AI, tìm kiếm 20 đoạn giống nhất và không gian tư vấn AI Scan cục bộ.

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
  /** có thì candles là nến thật, không phải nến đọc từ ảnh */
  readonly live?: ScanLive | null | undefined;
}

/** Dãy nến thật mà con AI đang theo. Giờ giấc là chữ do tầng giao diện viết sẵn, vì lõi không đụng tới múi giờ. */
interface ScanLive {
  readonly asset: string;
  readonly tf: string;
  /** "BTC 5 phút" */
  readonly name: string;
  /** giờ mở của nến đang chọn 0/1 */
  readonly at: string;
  /** khác null: giá dừng từ lúc này nên không chọn */
  readonly old: string | null;
  /** số nến có màu đang giữ */
  readonly have: number;
  readonly bits: BitVerdict | null;
  readonly tally: BitTally;
  /** câu gợi ý để sang đồng hoặc khung khác */
  readonly more: readonly string[];
}

/** Bối cảnh để hiểu câu hỏi nhắc đồng nào, khung nào. */
interface ScanMarket {
  readonly assets: readonly string[];
  readonly frames: readonly string[];
  /** đồng và khung đang xem, cũng là thứ lấy khi câu hỏi không nhắc */
  readonly asset: string;
  readonly tf: string;
  /** đang xem nến thật */
  readonly live: boolean;
  /** đã có ảnh đọc được */
  readonly photo: boolean;
}

/** Đi theo dãy nến thật; đồng không có trong kho; hoặc quay về ảnh đã gửi. */
type ScanTarget = { readonly asset: string; readonly tf: string } | { readonly missing: string } | { readonly photo: true } | null;

interface ScanTable {
  readonly title: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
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
  readonly table?: ScanTable | null | undefined;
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

type SearchTarget = { store: StoreLike; tf: string };
type SearchFn = (list: SearchTarget[], pool: WorkerPoolLike, sample: PriceSeries, onProgress: (done: number, total: number) => void, signal?: AbortSignal | null, opts?: SearchOptions) => Promise<SearchResult>;

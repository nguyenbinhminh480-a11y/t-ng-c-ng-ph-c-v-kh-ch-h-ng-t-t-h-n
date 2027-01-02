// Hợp đồng kho nến (Store), kệ đệm (Shelf), luồng trực tiếp (LiveFeed) và nạp ấm trước đăng nhập.

interface KlineRow {
  t: number;
  closed: boolean;
  idle: number;
  px: OhlcTuple;
  /** khối lượng khớp; nến lấy từ kho hay nến phẳng nối vào chỗ sàn nghỉ thì không có */
  vol?: number | undefined;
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

interface LiveFeedLike {
  store: StoreLike;
  tf: string;
  rows: KlineRow[];
  form: KlineRow | null;
  live: boolean;
  stale: boolean;
  storedErr: unknown;
  shared: number;
  keep: number;
  readonly latest: KlineRow | undefined;
  readonly dated: number | null;
  readonly left: number | null;
  poll(): Promise<void>;
  stored(): Promise<void>;
  ensure(want: number, opts?: { refresh?: boolean; onRateLimit?: () => void; signal?: AbortSignal | undefined }): Promise<boolean>;
}

interface PrewarmedMatchData {
  pool: WorkerPoolLike & { stop(): void };
  reader: WorkerPoolLike & { stop(): void };
  openBlock: (part: BlockPart, spans: BlockCutSpan[]) => Promise<BlockCutResult>;
  stores: Record<string, StoreLike>;
  feeds: { of(asset: string, tf: string): LiveFeedLike; destroy?: () => void };
}

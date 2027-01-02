// Hợp đồng tầng giao diện UI: MatchScreen, Finder, PhotoSample, LiveSample và bộ chọn phạm vi.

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
  /** dãy nến thật mà con AI đang theo */
  readonly feed?: LiveFeedLike | null;
  beat?(ok: boolean | null): Promise<void>;
  tick?(): void;
};

interface ScanLiveOpts {
  /** kho nến đang mở */
  stores: () => Record<string, StoreLike> | null;
  /** đồng đang xem ở mục Trực tiếp */
  asset: () => string | null;
  /** đã có ảnh đọc được */
  hasPhoto: () => boolean;
  /** dãy nến cần hỏi sàn vừa đổi */
  onFollow: () => void;
  /** người dùng muốn quay về ảnh đã gửi */
  onPhoto: () => void;
}

interface PhotoSampleCallbacks {
  onChange: (err: unknown, fresh: boolean) => void;
  onSpan: () => void;
  onWait: () => void;
  onFind?: () => void;
  onStop?: () => void;
  onOpenScope?: () => void;
  onViewHits?: () => void;
  stores?: ScanLiveOpts['stores'];
  asset?: ScanLiveOpts['asset'];
  onFollow?: ScanLiveOpts['onFollow'];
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

// Hợp đồng giao tiếp Worker Pool (scan, cut, read) giữa luồng chính và Web Worker.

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

type PoolOp = 'scan' | 'cut' | 'read';

interface WorkerPoolLike {
  run<T = unknown>(op: 'scan' | 'cut' | 'read', args: unknown[] | (() => unknown[]), soon?: boolean): Promise<T>;
  stop(op?: 'scan' | 'cut' | 'read'): void;
}

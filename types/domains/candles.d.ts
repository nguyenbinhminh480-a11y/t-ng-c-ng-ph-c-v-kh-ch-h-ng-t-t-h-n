// Hợp đồng miền nến, danh mục khối, bộ giải mã rANS và nhân WASM SIMD.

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

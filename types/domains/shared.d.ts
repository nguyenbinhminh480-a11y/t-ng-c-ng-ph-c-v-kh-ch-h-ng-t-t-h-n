// Hợp đồng kiểu nền dùng chung giữa mọi miền (core, io, service, ui, worker, tools).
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

type OhlcTuple = [number, number, number, number];
type RgbTuple = [number, number, number];
type ColorPair = [RgbTuple, RgbTuple];
type PriceSeries = Int32Array | Float64Array | readonly number[];

type F64 = Float64Array;
type I32 = Int32Array;
type U8 = Uint8Array;
type U16 = Uint16Array;
type U32 = Uint32Array;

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

interface PrefsLike {
  get<T>(k: string, ok: (v: unknown) => boolean, d: T): T;
  set(k: string, v: unknown): void;
}

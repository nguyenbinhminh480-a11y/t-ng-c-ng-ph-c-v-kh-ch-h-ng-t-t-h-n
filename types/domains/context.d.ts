// Hợp đồng 13 tín hiệu bối cảnh, truy vấn khớp chuẩn hoá và đầu vào ngữ cảnh xung quanh.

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

interface AroundInput {
  store: StoreLike;
  tf: string;
  first: number;
  px: PriceSeries;
}

type StandFn = (store: StoreLike, tf: string, first: number, size: number) => ContextStand;
type SignSpec = [string | ((tf: string) => string), string | null, (v: SignalValue, closed: number) => string];

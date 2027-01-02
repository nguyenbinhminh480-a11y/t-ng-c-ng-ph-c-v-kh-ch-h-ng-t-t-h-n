// Mở rộng kiểu tối thiểu riêng cho tầng web/js/service/ (Worker, Pool, Performance.measure).
// Kết hợp cùng types/io.d.ts (chỉ phục vụ nhánh import ../io/*) và .oxlintrc.json (env.browser: false cho web/js/service/**):
// Cấm tuyệt đối window, HTMLElement, querySelector, createElement, innerHTML ở TS và cấm document/localStorage/fetch ở Oxlint + rules.test.js.

interface Event {
  preventDefault(): void;
}

interface ErrorEvent extends Event {
  readonly message: string;
  readonly error: unknown;
}

type Transferable = ArrayBuffer | unknown;

interface Worker extends EventTarget {
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onerror: ((ev: ErrorEvent) => unknown) | null;
  onmessageerror: ((ev: MessageEvent) => unknown) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

declare var Worker: {
  prototype: Worker;
  new (scriptURL: string | URL | TrustedScriptURL, options?: { type?: 'classic' | 'module'; name?: string }): Worker;
};

interface Performance {
  measure(name: string, options?: { start?: number; end?: number; detail?: unknown }): void;
  clearMeasures(name?: string): void;
}

interface IoNavigator {
  readonly hardwareConcurrency?: number;
}

/** Nhường luồng chính rồi được chạy tiếp ngay; trình duyệt cũ chưa có thì dùng setTimeout. */
declare var scheduler: { yield?: () => Promise<void> } | undefined;

interface PoolJob {
  op: PoolOp;
  args: unknown[] | (() => unknown[]);
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  ill: number;
  w?: Worker;
}

interface PoolOpts {
  url: string | URL | TrustedScriptURL;
  here: () => Promise<(req: WorkerRequest) => Promise<unknown>>;
  rescue?: boolean;
  every?: number;
  misses?: number;
  deep?: number;
}

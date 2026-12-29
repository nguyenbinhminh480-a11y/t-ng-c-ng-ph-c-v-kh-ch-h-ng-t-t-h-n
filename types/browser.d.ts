// Browser-only global extensions used by guard.js, io/trust.js, io/page.js, and main.js.

interface TrustedScriptURL {
  toString(): string;
}

interface TrustedTypePolicy {
  readonly name: string;
  createScriptURL(input: string): TrustedScriptURL;
}

interface TrustedTypePolicyFactory {
  createPolicy(name: string, options: { createScriptURL?: (input: string) => string }): TrustedTypePolicy;
}

interface ServiceWorkerContainer {
  register(scriptURL: string | URL | TrustedScriptURL, options?: RegistrationOptions): Promise<ServiceWorkerRegistration>;
}

interface NetworkInformation {
  readonly saveData?: boolean;
}

interface Navigator {
  readonly connection?: NetworkInformation;
  readonly deviceMemory?: number;
}

interface DOMStringMap {
  next?: string;
}

interface Window {
  early?: Record<string, Promise<Response | null>>;
  started?: () => void;
  trustedTypes?: TrustedTypePolicyFactory;
}

declare var early: Record<string, Promise<Response | null>> | undefined;
declare var trustedTypes: TrustedTypePolicyFactory | undefined;

interface PhotoSheetLike {
  image: HTMLCanvasElement | null;
  candles: ReadChartCandle[];
  pitch: number;
  width: number;
}

interface PopoverApi {
  trigger: HTMLElement;
  panel: HTMLElement;
  openNow: boolean;
  place(): void;
  open(): void;
  close(refocus?: boolean): void;
  toggle(): void;
  destroy(): void;
  [Symbol.dispose](): void;
}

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


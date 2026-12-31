// API nền tảng Web cho tầng io: hẹn giờ, sự kiện, AbortSignal, Streams/Blob, Fetch/URL và WebCrypto.
// CẤM mở thao tác cây DOM (querySelector, createElement, innerHTML, window).

declare function atob(data: string): string;
declare function btoa(data: string): string;

declare function setTimeout(handler: (...args: never[]) => void, timeout?: number): number;
declare function clearTimeout(id?: number): void;
declare function setInterval(handler: (...args: never[]) => void, timeout?: number): number;
declare function clearInterval(id?: number): void;

interface ImportMeta {
  readonly url: string;
}

interface AddEventListenerOptions {
  capture?: boolean;
  once?: boolean;
  passive?: boolean;
  signal?: AbortSignal;
}

interface Event {
  readonly type: string;
  readonly target: EventTarget | null;
}

interface EventListenerObject {
  handleEvent(evt: Event): void;
}

type EventListenerOrEventListenerObject = ((evt: Event) => void) | EventListenerObject;

interface EventTarget {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | { capture?: boolean }): void;
}

interface AbortSignal extends EventTarget {
  readonly aborted: boolean;
  readonly reason: unknown;
  onabort: ((ev: Event) => unknown) | null;
  throwIfAborted(): void;
}

declare var AbortSignal: {
  prototype: AbortSignal;
  timeout(ms: number): AbortSignal;
  any(signals: readonly AbortSignal[]): AbortSignal;
};

interface AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}

declare var AbortController: {
  prototype: AbortController;
  new (): AbortController;
};

interface IoReadableStreamReader<R = Uint8Array<ArrayBuffer>> {
  read(): Promise<{ done: true; value: undefined } | { done: false; value: R }>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

interface ReadableStream<R = Uint8Array<ArrayBuffer>> {
  getReader(): IoReadableStreamReader<R>;
  pipeThrough<T>(transform: { writable: unknown; readable: ReadableStream<T> }): ReadableStream<T>;
  cancel(reason?: unknown): Promise<void>;
}

interface Blob {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  stream(): ReadableStream<Uint8Array<ArrayBuffer>>;
  text(): Promise<string>;
}

declare var Blob: {
  prototype: Blob;
  new (blobParts?: readonly (ArrayBufferView | ArrayBuffer | string)[], options?: { type?: string }): Blob;
};

interface DecompressionStream {
  readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
  readonly writable: unknown;
}

declare var DecompressionStream: {
  prototype: DecompressionStream;
  new (format: 'deflate' | 'gzip' | 'deflate-raw'): DecompressionStream;
};

interface Headers {
  get(name: string): string | null;
  has(name: string): boolean;
}

declare var Headers: {
  prototype: Headers;
  new (init?: Record<string, string> | readonly [string, string][]): Headers;
};

interface Response {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>> | null;
  readonly url: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
  text(): Promise<string>;
  clone(): Response;
}

declare var Response: {
  prototype: Response;
  new (body?: BodyInit | ReadableStream<Uint8Array<ArrayBuffer>> | null, init?: { status?: number; headers?: Record<string, string> | Headers }): Response;
};

type BodyInit = ArrayBuffer | ArrayBufferView | Blob | string;

interface RequestInit {
  method?: string;
  headers?: Record<string, string> | Headers;
  body?: BodyInit | null;
  cache?: 'default' | 'no-store' | 'reload' | 'no-cache' | 'force-cache' | 'only-if-cached';
  credentials?: 'omit' | 'same-origin' | 'include';
  redirect?: 'follow' | 'error' | 'manual';
  referrerPolicy?: '' | 'no-referrer' | 'same-origin' | 'strict-origin-when-cross-origin';
  signal?: AbortSignal | null;
}

declare function fetch(input: string | URL, init?: RequestInit): Promise<Response>;

interface URL {
  href: string;
  origin: string;
  pathname: string;
  protocol: string;
  search: string;
  toString(): string;
}

declare var URL: {
  prototype: URL;
  new (url: string | URL, base?: string | URL): URL;
  createObjectURL(obj: Blob): string;
  revokeObjectURL(url: string): void;
};

interface TextEncoder {
  encode(input?: string): Uint8Array<ArrayBuffer>;
}

declare var TextEncoder: {
  prototype: TextEncoder;
  new (): TextEncoder;
};

interface TextDecoder {
  decode(input?: BufferSource): string;
}

declare var TextDecoder: {
  prototype: TextDecoder;
  new (label?: string): TextDecoder;
};

type BufferSource = ArrayBufferView | ArrayBuffer;

interface CryptoKey {
  readonly type: 'secret' | 'public' | 'private';
  readonly extractable: boolean;
  readonly algorithm: { readonly name: string };
  readonly usages: readonly string[];
}

interface SubtleCrypto {
  digest(algorithm: string | { name: string }, data: BufferSource): Promise<ArrayBuffer>;
  importKey(
    format: 'raw' | 'pkcs8' | 'spki' | 'jwk',
    keyData: BufferSource,
    algorithm: string | { name: string },
    extractable: boolean,
    keyUsages: readonly string[],
  ): Promise<CryptoKey>;
  deriveBits(
    algorithm:
      | { name: 'PBKDF2'; salt: BufferSource; iterations: number; hash: string }
      | { name: 'HKDF'; salt: BufferSource; info: BufferSource; hash: string },
    baseKey: CryptoKey,
    length: number,
  ): Promise<ArrayBuffer>;
  deriveKey(
    algorithm: { name: 'HKDF'; salt: BufferSource; info: BufferSource; hash: string },
    baseKey: CryptoKey,
    derivedKeyType: { name: 'AES-GCM'; length: number },
    extractable: boolean,
    keyUsages: readonly string[],
  ): Promise<CryptoKey>;
  encrypt(algorithm: { name: 'AES-GCM'; iv: BufferSource; additionalData?: BufferSource }, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;
  decrypt(algorithm: { name: 'AES-GCM'; iv: BufferSource; additionalData?: BufferSource }, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;
}

interface Crypto {
  readonly subtle: SubtleCrypto;
  getRandomValues<T extends ArrayBufferView>(array: T): T;
}

declare var crypto: Crypto;

interface Performance {
  now(): number;
}

declare var performance: Performance;

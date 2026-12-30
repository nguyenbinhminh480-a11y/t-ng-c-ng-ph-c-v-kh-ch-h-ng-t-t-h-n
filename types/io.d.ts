// Khai báo chuẩn Web tối thiểu cho tsconfig.io.json:
// Chỉ mở đúng các API trình duyệt/mạng mà tầng web/js/io/ bọc; CẤM thao tác cây DOM (querySelector, createElement, innerHTML, window).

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

interface Storage {
  readonly length: number;
  clear(): void;
  getItem(key: string): string | null;
  key(index: number): string | null;
  removeItem(key: string): void;
  setItem(key: string, value: string): void;
}

declare var localStorage: Storage;

interface CacheRequestLike {
  readonly url: string;
}

interface Cache {
  match(request: string | URL | CacheRequestLike): Promise<Response | undefined>;
  put(request: string | URL | CacheRequestLike, response: Response): Promise<void>;
  delete(request: string | URL | CacheRequestLike): Promise<boolean>;
  keys(): Promise<readonly CacheRequestLike[]>;
}

interface CacheStorage {
  open(cacheName: string): Promise<Cache>;
  delete(cacheName: string): Promise<boolean>;
  keys(): Promise<string[]>;
}

declare var caches: CacheStorage;

type IDBTransactionMode = 'readonly' | 'readwrite' | 'versionchange';
type IDBValidKey = number | string | Date | BufferSource | readonly IDBValidKey[];

interface IDBVersionChangeEvent extends Event {
  readonly oldVersion: number;
  readonly newVersion: number | null;
}

interface IDBRequest<T = unknown> {
  readonly result: T;
  readonly error: Error | null;
  readonly transaction: IDBTransaction | null;
  onsuccess: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
}

interface IDBOpenDBRequest extends IDBRequest<IDBDatabase> {
  onupgradeneeded: ((ev: IDBVersionChangeEvent) => unknown) | null;
  onblocked: ((ev: Event) => unknown) | null;
}

interface IDBObjectStore {
  get(key: IDBValidKey): IDBRequest<unknown>;
  put(value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey>;
  delete(key: IDBValidKey): IDBRequest<undefined>;
  clear(): IDBRequest<undefined>;
}

interface IDBTransaction {
  readonly error: Error | null;
  oncomplete: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  onabort: ((ev: Event) => unknown) | null;
  objectStore(name: string): IDBObjectStore;
  abort(): void;
}

interface IDBDatabase {
  onversionchange: ((ev: Event) => unknown) | null;
  onclose: ((ev: Event) => unknown) | null;
  createObjectStore(name: string, options?: { keyPath?: string }): IDBObjectStore;
  transaction(storeNames: string | readonly string[], mode?: IDBTransactionMode): IDBTransaction;
  close(): void;
}

interface IDBFactory {
  open(name: string, version?: number): IDBOpenDBRequest;
  deleteDatabase(name: string): IDBOpenDBRequest;
}

declare var indexedDB: IDBFactory;

interface MessageEvent<T = unknown> extends Event {
  readonly data: T;
}

interface BroadcastChannel extends EventTarget {
  readonly name: string;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  postMessage(message: unknown): void;
  close(): void;
}

declare var BroadcastChannel: {
  prototype: BroadcastChannel;
  new (name: string): BroadcastChannel;
};

interface MessagePort {
  onmessage: ((ev: MessageEvent) => unknown) | null;
  postMessage(message: unknown): void;
  close(): void;
}

interface MessageChannel {
  readonly port1: MessagePort;
  readonly port2: MessagePort;
}

declare var MessageChannel: {
  prototype: MessageChannel;
  new (): MessageChannel;
};

type ServiceWorkerState = 'parsed' | 'installing' | 'installed' | 'activating' | 'activated' | 'redundant';

interface ServiceWorker extends EventTarget {
  readonly state: ServiceWorkerState;
  postMessage(message: unknown, transfer?: readonly MessagePort[]): void;
}

interface ServiceWorkerRegistration extends EventTarget {
  readonly waiting: ServiceWorker | null;
  readonly installing: ServiceWorker | null;
  readonly active: ServiceWorker | null;
  update(): Promise<void>;
  unregister(): Promise<boolean>;
}

interface ServiceWorkerContainer extends EventTarget {
  readonly controller: ServiceWorker | null;
  register(scriptURL: string | URL | TrustedScriptURL, options?: { scope?: string; updateViaCache?: 'imports' | 'all' | 'none' }): Promise<ServiceWorkerRegistration>;
  getRegistration(scope?: string): Promise<ServiceWorkerRegistration | undefined>;
  getRegistrations(): Promise<readonly ServiceWorkerRegistration[]>;
}

interface LockManager {
  request<T>(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => T | Promise<T>): Promise<T>;
  request<T>(name: string, callback: (lock: unknown) => T | Promise<T>): Promise<T>;
}

interface StorageManager {
  estimate(): Promise<{ usage?: number; quota?: number }>;
  persisted?(): Promise<boolean>;
  persist?(): Promise<boolean>;
  getDirectory?(): Promise<unknown>;
}

interface NetworkInformation {
  readonly saveData?: boolean;
}

interface IoNavigator {
  readonly onLine: boolean;
  readonly locks: LockManager;
  readonly storage: StorageManager;
  readonly serviceWorker?: ServiceWorkerContainer;
  readonly connection?: NetworkInformation;
  readonly deviceMemory?: number;
}

declare var navigator: IoNavigator;

interface IoLocation {
  readonly href: string;
  readonly origin: string;
  readonly protocol: string;
  reload(): void;
}

declare var location: IoLocation;

interface IoHistory {
  readonly state: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

declare var history: IoHistory;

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

declare var trustedTypes: TrustedTypePolicyFactory | undefined;
declare var early: Record<string, Promise<Response | null>> | undefined;

// Chỉ mở sự kiện vòng đời trang và baseURI/version tối giản (cấm querySelector/createElement/innerHTML)
interface IoDocument extends EventTarget {
  readonly hidden: boolean;
  readonly baseURI: string;
  readonly documentElement: { readonly dataset: { readonly version?: string } };
}

declare var document: IoDocument;

declare function addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
declare function removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | { capture?: boolean }): void;

interface DOMException extends Error {
  readonly code: number;
}

declare var DOMException: {
  prototype: DOMException;
  new (message?: string, name?: string): DOMException;
};

declare namespace WebAssembly {
  type Exports = Record<string, unknown>;
  class Memory {
    readonly buffer: ArrayBuffer;
    grow(delta: number): number;
  }
  interface Instance {
    readonly exports: Exports;
  }
  interface WebAssemblyInstantiatedSource {
    readonly instance: Instance;
  }
  function instantiate(bytes: ArrayBuffer | ArrayBufferView): Promise<WebAssemblyInstantiatedSource>;
  function instantiateStreaming(source: Response): Promise<WebAssemblyInstantiatedSource>;
}

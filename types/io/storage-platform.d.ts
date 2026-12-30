// API lưu trữ, liên tab, Service Worker, Trusted Types và WebAssembly cho tầng io.
// CẤM mở thao tác cây DOM (querySelector, createElement, innerHTML, window).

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

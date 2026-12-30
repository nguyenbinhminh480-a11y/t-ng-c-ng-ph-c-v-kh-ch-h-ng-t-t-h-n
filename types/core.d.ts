// Khai báo chuẩn Web tối thiểu cho tsconfig.core.json (thuần ES2024, cấm DOM/window/fetch/Storage/Timer/Worker/Node).
// Chỉ mở đúng các hàm thuần xác định mà web/js/core/auth.js và web/js/core/kernel.js cần ở runtime,
// cùng các kiểu danh nghĩa dùng trong chữ ký chia sẻ của types/domain.d.ts.

declare function atob(data: string): string;
declare function btoa(data: string): string;

interface CoreReadableStream<R = Uint8Array> {
  pipeThrough<T>(transform: { writable: unknown; readable: CoreReadableStream<T> }): CoreReadableStream<T>;
}

interface Blob {
  stream(): CoreReadableStream;
}

declare var Blob: {
  prototype: Blob;
  new (blobParts?: readonly (ArrayBufferView | ArrayBuffer | string)[]): Blob;
};

interface CoreDecompressionStream {
  readonly readable: CoreReadableStream;
  readonly writable: unknown;
}

declare var DecompressionStream: {
  prototype: CoreDecompressionStream;
  new (format: 'deflate' | 'gzip' | 'deflate-raw'): CoreDecompressionStream;
};

interface CoreResponse {
  arrayBuffer(): Promise<ArrayBuffer>;
}

declare var Response: {
  prototype: CoreResponse;
  new (body?: CoreReadableStream, init?: { headers?: Record<string, string> }): CoreResponse;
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
  function instantiateStreaming(source: CoreResponse): Promise<WebAssemblyInstantiatedSource>;
}

// Các kiểu danh nghĩa chỉ để types/domain.d.ts tự nhất quán trong phạm vi core (không có giá trị runtime).
interface AbortSignal { readonly aborted: boolean; }
interface URL { readonly href: string; }

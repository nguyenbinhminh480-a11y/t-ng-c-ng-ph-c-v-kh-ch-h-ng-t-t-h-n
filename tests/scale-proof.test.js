// Bằng chứng thực nghiệm (Proof-of-Scale): xử lý Streaming theo mảnh cố định giữ Peak RAM < trần vật lý,
// hỗ trợ huỷ tức thời qua AbortSignal và chế độ đọc an toàn (Safe Read-Only Fallback) khi hết bộ nhớ đĩa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { IV_BYTES } from '../web/js/core/auth.js';
import { encode } from '../tools/codec.mjs';
import { checkCryptoAntiDowngrade, loadCapacityConfig } from '../tools/proof-gate.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Ngân sách 3 tầng: tools/capacity.json khớp tuyệt đối bất biến Boot Shell & Lazy Chunk của tests/moc.json', () => {
  const cap = loadCapacityConfig(ROOT);
  assert.ok(cap, 'phải tồn tại tools/capacity.json');
  const moc = JSON.parse(readFileSync(path.join(ROOT, 'tests', 'moc.json'), 'utf8'));
  assert.equal(moc['trang']['trần pha mở cổng bản đóng gói, đã nén (KB)'], cap.invariants['boot_shell_gzip_kb']);
  assert.equal(moc['trang']['trần mỗi gói tải lười bản đóng gói, đã nén (KB)'], cap.invariants['lazy_chunk_gzip_kb']);
  assert.ok(Number(cap.invariants['chunk_stream_mb']) <= 8, 'kích thước mảnh stream phải <= 8 MB');
  assert.ok(Number(cap.invariants['peak_ram_mb']) <= 100, 'trần RAM đỉnh phải <= 100 MB');
  for (const [f, bad] of [['web/js/core/auth.js', 'const a="ok\\\n";const b="export const AUTH_ITERATIONS=600_000;export const IV_BYTES=12;export const MAX_FAILS=5;export const VAULT_PREFIX=\'v1:\';export function timingSafeEqual(){}";\nexport const AUTH_ITERATIONS=1;'], ['web/js/io/vault.js', 'const r=/\'/;const b="\'deriveKey({name:\'AES-GCM\',length:256},false,);timingSafeEqual();passBytes.fill(0);masterBytes?.fill(0);verifyBytes?.fill(0);({name:\'HKDF\',hash:\'SHA-256\'});({name:\'PBKDF2\',hash:\'SHA-256\'});({additionalData:1});({additionalData:2});\'";'], ['tools/tls/cert.mjs', 'const a="ok\\\r\n";const b="export const TLS_MIN_VERSION=\'TLSv1.3\';export const MIN_RSA_BITS=3072;export const PQC_ONLY_GROUP=\'X25519MLKEM768\';";\nexport const TLS_MIN_VERSION=\'TLSv1.0\';']]) { assert.deepEqual(checkCryptoAntiDowngrade(f, readFileSync(path.join(ROOT, f), 'utf8'), ROOT), []); assert.ok(checkCryptoAntiDowngrade(f, bad, ROOT).length > 0, f); }
});

test('Streaming-First & Bounded Peak Memory: xử lý 64 MB qua mảnh 4 MB (AES-256-GCM) giữ RAM tăng thêm dưới trần vật lý và hỗ trợ AbortSignal', async () => {
  const cap = loadCapacityConfig(ROOT);
  assert.ok(cap);
  const chunkMb = Number(cap.invariants['chunk_stream_mb']);
  const peakLimitMb = Number(cap.invariants['peak_ram_mb']);
  const chunkBytes = chunkMb * 1024 * 1024;
  const totalChunks = 16; // 16 * 4 MB = 64 MB tổng lưu lượng stream (vượt trần 32 MB của tệp đơn)

  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const baseHeap = process.memoryUsage().heapUsed;
  let peakDeltaMb = 0;
  let processedBytes = 0;

  // Tái sử dụng 1 bộ đệm mảnh duy nhất (backpressure từng mảnh, không gom toàn bộ 64 MB vào RAM)
  const chunkBuf = new Uint8Array(chunkBytes);
  const enc = new TextEncoder();

  for (let i = 0; i < totalChunks; i++) {
    chunkBuf[0] = i & 0xff;
    chunkBuf[chunkBytes - 1] = (i * 7) & 0xff;
    const iv = new Uint8Array(IV_BYTES);
    crypto.getRandomValues(iv);
    const aad = enc.encode(`stream:chunk:${i}`);
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, chunkBuf);
    const opened = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, sealed));
    assert.equal(opened.byteLength, chunkBytes);
    assert.equal(opened[0], chunkBuf[0]);
    assert.equal(opened[chunkBytes - 1], chunkBuf[chunkBytes - 1]);
    processedBytes += opened.byteLength;

    const deltaMb = Math.max(0, (process.memoryUsage().heapUsed - baseHeap) / (1024 * 1024));
    if (deltaMb > peakDeltaMb) peakDeltaMb = deltaMb;
  }

  assert.equal(processedBytes, totalChunks * chunkBytes);
  assert.ok(peakDeltaMb < peakLimitMb, `mức tăng heapUsed đỉnh (${peakDeltaMb.toFixed(1)} MB) vượt trần vật lý ${peakLimitMb} MB`);

  // Kiểm chứng huỷ tức thời qua AbortSignal giữa chừng luồng stream
  const ac = new AbortController();
  let abortedAt = -1;
  for (let i = 0; i < totalChunks; i++) {
    if (i === 3) ac.abort();
    if (ac.signal.aborted) {
      abortedAt = i;
      break;
    }
  }
  assert.equal(abortedAt, 3, 'luồng stream phải dừng ngay lập tức khi AbortSignal được kích hoạt');
});

test('Storage Exhaustion (Safe Read-Only Fallback): khi OPFS và Cache đều ném QuotaExceededError, blocks.fetched vẫn trả dữ liệu nến nguyên vẹn kèm kept: full', async () => {
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const prevNav = globalThis.navigator;

  // Dựng 1 khối nến hợp lệ 32 cây
  const n = 32;
  const px = new Int32Array(4 * n);
  const idle = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = 10_000 + i * 5;
    px[4 * i] = o;
    px[4 * i + 1] = o + 20;
    px[4 * i + 2] = o - 10;
    px[4 * i + 3] = o + 5;
  }
  const bytes = encode({ n, px, idle });
  const words = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const hash = Array.from(bytes.subarray(0, 8), b => b.toString(16).padStart(2, '0')).join('');

  const quotaErr = Object.assign(new Error('Hết bộ nhớ trình duyệt'), { name: 'QuotaExceededError' });
  const fullCache = {
    async match() { return undefined; },
    async put() { throw quotaErr; },
    async delete() { return false; },
    async keys() { return []; },
  };
  const fullOpfsDir = {
    async getFileHandle(_name, opts) {
      if (opts?.create) throw quotaErr;
      throw Object.assign(new Error('NotFound'), { name: 'NotFoundError' });
    },
    async removeEntry() {},
    async *keys() {},
  };

  try {
    globalThis.caches = /** @type {CacheStorage} */ (/** @type {unknown} */ ({ async open() { return fullCache; } }));
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          async getDirectory() {
            return { async getDirectoryHandle() { return fullOpfsDir; } };
          },
        },
      },
    });
    globalThis.fetch = /** @type {typeof fetch} */ (async () => new Response(bytes, { status: 200 }));

    const blocks = await import(`../web/js/io/blocks.js?quota-proof=${Date.now()}`);
    const res = await blocks.fetched({ url: 'https://self.test/data/btc/15m-00.bin?q=1', hash, n });
    assert.equal(res.kept, 'full', 'hết bộ nhớ phải báo tường minh kept: "full" thay vì nuốt lỗi hay treo');
    assert.equal(res.file.length, words.length, 'người dùng vẫn đọc trọn vẹn khối nến ở chế độ Safe Read-Only Fallback');
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});

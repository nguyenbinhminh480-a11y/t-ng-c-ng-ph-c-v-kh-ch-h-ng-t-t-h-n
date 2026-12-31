// Đối chiếu đa ngôn ngữ 0-crate: 200 chuỗi nến biên hiểm từ Mulberry32 cố định (JS ↔ C WASM ↔ Oracle ↔ Python ↔ Rust WASM).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { check, decode } from '../web/js/core/codec.js';
import { make } from '../web/js/core/kernel.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { encode } from '../tools/codec.mjs';
import { allScores, best } from './oracle.js';

export const POLYGLOT_SEED = 0x2026_1230;
export const POLYGLOT_CASES = 200;
// Khóa SHA-256 đối chiếu chéo từng byte với tests/py/test_diff_polyglot.py (cùng seed & bộ sinh 32-bit).
export const EXPECTED_CORPUS_SHA256 = '0f31620a8a21bb164fce44e014b2c0b07e0362ace0fa55d1df7511302740c75a';

const PRICE_MAX = 1_073_741_823; // 2^30 - 1

/** Bộ sinh số giả ngẫu nhiên Mulberry32 thuần nguyên 32-bit không dấu (khớp từng bit giữa JS và Python).
 * @param {number} seed */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b_79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
    t = (t + (Math.imul(t ^ (t >>> 7), 61 | t) >>> 0)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Sinh chuỗi nến biên hiểm xác định theo chỉ số ca `idx` (0..199).
 * @param {() => number} nextU32 @param {number} idx */
export function makeEdgeCase(nextU32, idx) {
  const family = idx % 8;
  const n = family === 3 ? 2 + (nextU32() % 17) : 18 + (nextU32() % 48);
  const px = new Int32Array(4 * n);
  const idle = new Uint8Array(n);

  let unit = 1;
  let price = 50_000 + (nextU32() % 100_000);
  if (family === 0) price = PRICE_MAX - 80_000 - (nextU32() % 200_000);
  else if (family === 5) {
    unit = 100;
    price = (100 + (nextU32() % 500)) * unit;
  } else if (family === 7) {
    price = 5 + (nextU32() % 30);
  }

  for (let i = 0; i < n; i++) {
    const r0 = nextU32();
    const r1 = nextU32();
    const r2 = nextU32();
    const r3 = nextU32();

    if (family === 5 && i === (n >> 1)) {
      unit = 1000;
      price = Math.max(unit, Math.floor(price / unit) * unit);
    }

    const isIdle = i > 0 && (
      (family === 1 && (r0 % 3) !== 0)
      || (family === 3 && (r0 % 6) === 0)
    );
    if (isIdle) {
      idle[i] = 1;
      px[4 * i] = price;
      px[4 * i + 1] = price;
      px[4 * i + 2] = price;
      px[4 * i + 3] = price;
      continue;
    }

    if (family === 2 && (r0 % 4) !== 0) {
      px[4 * i] = price;
      px[4 * i + 1] = price;
      px[4 * i + 2] = price;
      px[4 * i + 3] = price;
      continue;
    }

    const maxStep = family === 4 ? 250_000 : family === 7 ? 8 : family === 5 ? 40 : 4000;
    const gapRaw = (family === 4 && (r0 % 5) === 0)
      ? ((r1 % 100_001) - 50_000)
      : (family === 5 ? ((r1 % 5) - 2) * unit : ((r1 % 21) - 10));
    const o = clamp(price + gapRaw, unit, PRICE_MAX - unit);
    const delta = ((r2 % (2 * maxStep + 1)) - maxStep) * unit;
    const c = clamp(o + delta, unit, PRICE_MAX - unit);
    const wickScale = family === 6 ? 6000 : family === 7 ? 6 : family === 5 ? 15 : 1500;
    const up = (r3 % (wickScale + 1)) * unit;
    const dn = ((r3 >>> 16) % (wickScale + 1)) * unit;
    const hi = clamp(Math.max(o, c) + up, Math.max(o, c), PRICE_MAX);
    const lo = clamp(Math.min(o, c) - dn, unit, Math.min(o, c));

    px[4 * i] = o;
    px[4 * i + 1] = hi;
    px[4 * i + 2] = lo;
    px[4 * i + 3] = c;
    price = c;
  }

  return { family, n, px, idle };
}

/** Tạo trọn bộ 200 chuỗi nến biên hiểm xác định và băm SHA-256 tổng hợp. */
export function buildPolyglotCorpus() {
  const nextU32 = mulberry32(POLYGLOT_SEED);
  const hash = createHash('sha256');
  const lenBuf = Buffer.alloc(4);
  const cases = [];
  for (let i = 0; i < POLYGLOT_CASES; i++) {
    const blk = makeEdgeCase(nextU32, i);
    const encoded = encode({ n: blk.n, px: blk.px, idle: blk.idle });
    lenBuf.writeUInt32LE(encoded.byteLength, 0);
    hash.update(lenBuf);
    hash.update(encoded);
    cases.push({ idx: i, ...blk, encoded });
  }
  return { cases, sha256: hash.digest('hex') };
}

/** Nạp thực thể WASM từ nhị phân thô (dùng khi `MINHNO1_RUST_WASM` được truyền từ `rust-build.mjs --parity`).
 * @param {Uint8Array} raw */
async function instantiateRawWasm(raw) {
  const orig = WebAssembly.instantiate;
  const origStream = WebAssembly.instantiateStreaming;
  WebAssembly.instantiate = (_buf, imports) => orig(raw, imports);
  WebAssembly.instantiateStreaming = (_res, imports) => orig(raw, imports);
  try {
    return await make();
  } finally {
    WebAssembly.instantiate = orig;
    WebAssembly.instantiateStreaming = origStream;
  }
}

/** Chọn một đoạn mẫu hợp lệ (không phẳng) để quét đối chiếu Oracle.
 * @param {{ n: number, px: Int32Array, idle: Uint8Array }} blk @param {number} len */
function pickSample(blk, len) {
  if (blk.n < len) return null;
  for (let start = 0; start <= blk.n - len; start++) {
    const sample = Array.from(blk.px.subarray(4 * start, 4 * (start + len)));
    const hi = Math.max(...sample);
    const lo = Math.min(...sample);
    if (hi > lo) return { start, sample };
  }
  return null;
}

test('Đối chiếu đa ngôn ngữ 200 chuỗi biên hiểm: SHA-256 khớp Python, JS ↔ C WASM (↔ Rust WASM) khớp từng byte', async () => {
  const { cases, sha256 } = buildPolyglotCorpus();
  assert.equal(cases.length, POLYGLOT_CASES);
  assert.equal(
    sha256,
    EXPECTED_CORPUS_SHA256,
    `SHA-256 tổng hợp 200 khối nến bị lệch (đang là ${sha256}, cần đồng bộ với tests/py/test_diff_polyglot.py)`,
  );

  const cWasm = await make();
  const rustWasmPath = process.env['MINHNO1_RUST_WASM'];
  const rustWasm = rustWasmPath ? await instantiateRawWasm(readFileSync(rustWasmPath)) : null;

  for (const item of cases) {
    const words = check(item.encoded);
    assert.ok(words, `ca #${item.idx} (nhóm ${item.family}) không qua được check()`);

    const decJs = decode(item.encoded);
    assert.equal(decJs.n, item.n);
    assert.deepEqual(decJs.px, item.px, `ca #${item.idx}: JS decode px lệch`);
    assert.deepEqual(decJs.idle, item.idle, `ca #${item.idx}: JS decode idle lệch`);

    const decC = cWasm.unpack(words);
    assert.equal(decC.n, item.n);
    assert.deepEqual(decC.px, item.px, `ca #${item.idx}: C WASM unpack px lệch`);
    assert.deepEqual(decC.idle, item.idle, `ca #${item.idx}: C WASM unpack idle lệch`);

    if (rustWasm) {
      const decRs = rustWasm.unpack(words);
      assert.equal(decRs.n, item.n);
      assert.deepEqual(decRs.px, item.px, `ca #${item.idx}: Rust WASM unpack px lệch`);
      assert.deepEqual(decRs.idle, item.idle, `ca #${item.idx}: Rust WASM unpack idle lệch`);
    }
  }
});

test('Đối chiếu quét top-20 giữa JS, C WASM (và Rust WASM khi có) với Oracle trên các ca biên hiểm (gồm mẫu 1–4 nến đầu khối)', async () => {
  const { cases } = buildPolyglotCorpus();
  const cWasm = await make();
  const rustWasmPath = process.env['MINHNO1_RUST_WASM'];
  const rustWasm = rustWasmPath ? await instantiateRawWasm(readFileSync(rustWasmPath)) : null;

  const sampleLens = [1, 2, 3, 4, 7, 12];
  let checked = 0;

  for (let i = 0; i < cases.length; i += 4) {
    const blk = cases[i];
    if (!blk) continue;
    const len = sampleLens[i % sampleLens.length] ?? 4;
    const picked = pickSample(blk, len);
    if (!picked) continue;

    const query = prepare(picked.sample);
    const scores = allScores(picked.sample, blk);
    const want = best(scores, len, 20, 0);

    const ways = [
      ['JS', blk],
      ['C-WASM', cWasm.hold(blk)],
      ...(rustWasm ? [['Rust-WASM', rustWasm.hold(blk)]] : []),
    ];

    for (const [label, target] of ways) {
      const got = scan(query, target, blk.n, 20, 0);
      assert.equal(got.length, want.length, `ca #${blk.idx} (${label}, n=${len}): số kết quả lệch`);
      for (let k = 0; k < got.length; k++) {
        const g = got[k];
        const w = want[k];
        assert.ok(g && w);
        const sameIdx = len < 3 && Math.abs((scores[g.i] ?? 0) - w.score) < 1e-9 ? w.i : g.i;
        assert.equal(sameIdx, w.i, `ca #${blk.idx} (${label}, n=${len}) hạng #${k}: vị trí ${g.i} !== ${w.i}`);
        assert.ok(
          Math.abs(g.score - w.score) < 1e-9,
          `ca #${blk.idx} (${label}, n=${len}) hạng #${k}: điểm ${g.score} !== ${w.score}`,
        );
      }
    }
    checked++;
  }

  assert.ok(checked >= 35, `cần kiểm ít nhất 35 ca quét biên hiểm, thực tế ${checked}`);
});

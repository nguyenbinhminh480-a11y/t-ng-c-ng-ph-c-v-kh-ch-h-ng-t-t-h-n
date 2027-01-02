// Kiểm định tĩnh, SAST, kiến trúc Hexagonal/Vertical Slice và biên FFI của nhân Rust Edition 2024 (tools/kernel/rust/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import './fake-browser.js';
import { CODE } from '../web/js/core/kernel-code.js';
import { make } from '../web/js/core/kernel.js';
import { prepare } from '../web/js/core/score.js';
import { resolveScratchRoot } from '../tools/kernel/build.mjs';
import { assertNoRelaxedSimdWasm, auditRustCrate, auditRustKernelSource, auditRustManifest } from '../tools/kernel/rust-build.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('tools/kernel/build.mjs: resolveScratchRoot dùng $HOME/.cache/minhno1-scratch và chặn tuyệt đối /tmp', () => {
  const dir = resolveScratchRoot({ env: {}, homeDir: '/home/demo' });
  assert.equal(dir, '/home/demo/.cache/minhno1-scratch');
  assert.equal(resolveScratchRoot({ env: { MINHNO1_SCRATCH: '/home/demo/scratch' }, homeDir: '/home/demo' }), '/home/demo/scratch');
  assert.throws(() => resolveScratchRoot({ env: { MINHNO1_SCRATCH: '/tmp/bad-scratch' }, homeDir: '/home/demo' }), /Cấm dùng \/tmp/);
});

test('nhân Rust Edition 2024 (tools/kernel/rust/) đạt SAST 0 đường tắt, 0 phụ thuộc ngoài và chặn Relaxed SIMD (BIT_EXACT_GUARD)', () => {
  const audited = auditRustCrate();
  assert.ok(audited.files >= 11, `crate Rust phải tách đủ các mô-đun Hexagonal/Vertical Slice (lib, types, simd, state, abi, 6 lát cắt), hiện có ${audited.files}`);

  // Kiểm âm tính SAST Rust: chặn allow/expect, unwrap/panic, thuộc tính tiền 2024, Relaxed SIMD và unsafe thiếu SAFETY
  assert.throws(() => auditRustKernelSource(['#[al', 'low(clippy::all)]\npub fn f() {}'].join('')), /thuộc tính né kiểm tra/);
  assert.throws(() => auditRustKernelSource(['#[ex', 'pect(warnings)]\npub fn f() {}'].join('')), /thuộc tính né kiểm tra/);
  assert.throws(() => auditRustKernelSource(['pub fn f(x: Option<i32>) -> i32 { x.un', 'wrap() }'].join('')), /hoảng loạn/);
  assert.throws(() => auditRustKernelSource(['#[ex', 'port_name = "x"] pub extern "C" fn x() {}'].join('')), /tiền Edition 2024/);
  assert.throws(() => auditRustKernelSource('pub fn f() { f32x4_relaxed_madd(); }'), /Relaxed SIMD/);
  assert.throws(() => auditRustKernelSource('pub fn f(p: *const i32) -> i32 { unsafe { *p } }'), /SAFETY:/);
  assert.throws(
    () => auditRustKernelSource('pub fn f(p: *const i32) -> i32 {\n  for _ in 0..1 {\n    // SAFETY: valid\n    let _ = unsafe { *p };\n  }\n  unsafe { *p }\n}'),
    /SAFETY:/,
    'cấm kế thừa chú thích // SAFETY: xuyên qua dấu đóng khối } của khối trước',
  );
  assert.doesNotThrow(() => auditRustKernelSource('// SAFETY: caller guarantees valid pointer\npub fn f(p: *const i32) -> i32 { unsafe { *p } }'));

  // Kiểm âm tính Cargo.toml: bắt buộc edition 2024, lto+abort và 0 dependencies
  assert.throws(() => auditRustManifest('[package]\nedition = "2021"\n'), /edition = "2024"/);
  assert.throws(() => auditRustManifest('[package]\nedition = "2024"\n[dependencies]\nserde = "1"\n[profile.release]\nlto = true\npanic = "abort"\n'), /crate phụ thuộc ngoài/);

  // Kiểm BIT_EXACT_GUARD trên nhị phân WASM thật trong kho và ca giả chứa Relaxed SIMD / chuỗi panic
  const repoWasm = inflateSync(Buffer.from(CODE, 'base64'));
  const repoCheck = assertNoRelaxedSimdWasm(repoWasm);
  assert.ok(repoCheck.rawBytes > 1000 && repoCheck.simdMarkers > 100);
  const fakeRelaxed = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 10, 4, 0xfd, 0x85, 0x02, 0x0b]);
  assert.throws(() => assertNoRelaxedSimdWasm(fakeRelaxed), /Relaxed SIMD/);
  const fakePanic = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), Buffer.from('panicked at')]);
  assert.throws(() => assertNoRelaxedSimdWasm(fakePanic), /chuỗi panic Rust/);
});

test('kiến trúc Modular Monolith + Hexagonal/Vertical Slice của nhân Rust: phụ thuộc một chiều, cô lập state/ABI và chống God-file', async () => {
  const srcDir = path.join(ROOT, 'tools/kernel/rust/src');
  const ALLOWED_DEPS = {
    'types.rs': [],
    'simd.rs': ['types'],
    'state.rs': ['types', 'simd'],
    'fft_wasm.rs': ['types', 'simd'],
    'fold_wasm.rs': ['simd', 'state'],
    'codec_wasm.rs': ['types', 'simd', 'state'],
    'chunk_wasm.rs': ['types', 'simd', 'state'],
    'brief_wasm.rs': ['types', 'simd', 'state'],
    'sieve_wasm.rs': ['types', 'simd', 'state', 'fft_wasm', 'chunk_wasm', 'brief_wasm'],
    'abi.rs': ['types', 'simd', 'state', 'codec_wasm', 'fold_wasm', 'sieve_wasm'],
  };
  const files = (await readdir(srcDir)).filter(f => f.endsWith('.rs')).sort();
  assert.deepEqual(files, ['lib.rs', ...Object.keys(ALLOWED_DEPS)].sort(), 'danh sách mô-đun trong tools/kernel/rust/src/ phải khớp sơ đồ kiến trúc');

  const violations = [];
  const exportedAbis = [];
  for (const name of files) {
    const src = await readFile(path.join(srcDir, name), 'utf8');
    const lines = src.split('\n').length;
    if (lines > 500) violations.push(`${name} dài ${lines} dòng (vượt trần chống God-file 500 dòng)`);
    if (name === 'types.rs') {
      assert.ok(src.includes('#![forbid(unsafe_code)]'), 'types.rs phải khoá #![forbid(unsafe_code)]');
      if (src.includes('core::arch::wasm32')) violations.push('types.rs không được chạm core::arch::wasm32');
    }
    const exportsHere = [...src.matchAll(/#\[unsafe\(export_name\s*=\s*"([^"]+)"\)\]/g)].map(m => m[1]);
    if (name !== 'abi.rs' && exportsHere.length) violations.push(`${name} rò rỉ export_name: ${exportsHere.join(', ')}`);
    if (name === 'abi.rs') exportedAbis.push(...exportsHere);
    if (name !== 'state.rs' && /\b(?:struct WasmCell|static\s+(?:BUF|META|__heap_base))\b/.test(src)) {
      violations.push(`${name} khai báo trạng thái toàn cục ngoài state.rs`);
    }
    if (name !== 'lib.rs') {
      const allowed = new Set(ALLOWED_DEPS[name]);
      for (const [, dep] of src.matchAll(/\buse\s+crate::([a-z0-9_]+)\b/g)) {
        if (!allowed.has(dep)) violations.push(`${name} vi phạm luồng phụ thuộc một chiều khi gọi crate::${dep}`);
      }
    }
  }
  assert.deepEqual(violations, [], `vi phạm kiến trúc nhân Rust:\n${violations.join('\n')}`);
  assert.deepEqual(
    exportedAbis.sort(),
    ['begin', 'block', 'fold', 'gaps', 'heap', 'ranges', 'sample', 'sieve', 'slot', 'state', 'within'],
    'abi.rs phải xuất đúng 11 hàm ABI khớp kernel.js',
  );
});

test('biên FFI nhân Rust chuẩn hoá fine vô cực/NaN, khoá FftSize tại biên dịch và chặn vượt biên fold/sieve', async () => {
  const rustSrc = name => readFile(path.join(ROOT, 'tools/kernel/rust/src', name), 'utf8');
  const [typesSrc, abiSrc, fftSrc, sieveSrc, foldSrc] = await Promise.all([
    rustSrc('types.rs'),
    rustSrc('abi.rs'),
    rustSrc('fft_wasm.rs'),
    rustSrc('sieve_wasm.rs'),
    rustSrc('fold_wasm.rs'),
  ]);
  assert.match(typesSrc, /pub const fn sanitize_fine\(/, 'types.rs phải có sanitize_fine() chuẩn hoá cost ở biên FFI');
  assert.match(typesSrc, /pub const fn fold_group_limit\(/, 'types.rs phải có fold_group_limit() chặn số nhóm fold');
  assert.match(abiSrc, /meta\.fine\s*=\s*sanitize_fine\(/, 'abi.rs::sample() phải chuẩn hoá meta.fine qua sanitize_fine()');
  assert.match(fftSrc, /fn fft_forward\([^)]*fft:\s*FftSize\)/, 'fft_forward() phải khoá kiểu FftSize thay vì usize trần');
  assert.match(fftSrc, /fn fft_inverse\([^)]*fft:\s*FftSize\)/, 'fft_inverse() phải khoá kiểu FftSize thay vì usize trần');
  assert.match(sieveSrc, /i32_to_usize\(sample_n\)\.min\(MARKED\)/, 'weigh_shape() phải kẹp sample_u <= MARKED');
  assert.match(foldSrc, /fold_groups\(/, 'fold_wasm.rs phải giới hạn vòng lặp qua fold_groups()');

  // Khi chạy qua `node tools/kernel/rust-build.mjs --parity`, CODE đã được tiêm nhị phân Rust WASM -> bắn probe FFI trực tiếp.
  if (process.execArgv.some(arg => arg.includes('rust-parity-'))) {
    const wasm = await make();
    const { instance } = await WebAssembly.instantiate(inflateSync(Buffer.from(CODE, 'base64')));
    const exp = instance.exports;
    const mem = exp.memory;
    const heap = exp.heap();
    const n = 40;
    const needBytes = heap + 4096;
    if (mem.buffer.byteLength < needBytes) mem.grow(Math.ceil((needBytes - mem.buffer.byteLength) / 65536));
    const pxOff = heap;
    const idleOff = pxOff + 4 * n * 4;
    const outOff = ((idleOff + n + 15) & ~15);
    const quietOff = outOff + 4 * 16 * 4;
    const px = new Int32Array(mem.buffer, pxOff, 4 * n);
    const idle = new Uint8Array(mem.buffer, idleOff, n);
    for (let i = 0, p = 10_000; i < n; i++) {
      const o = p, c = p + ((i % 2 === 0) ? 40 : -30);
      px.set([o, Math.max(o, c) + 20, Math.min(o, c) - 20, c], 4 * i);
      p = c;
    }
    idle.fill(0);
    exp.block(pxOff, idleOff, n);

    // 1. sample_len > fft_n không treo vòng lặp sieve
    exp.sample(1025, 0, 0, 1024);
    assert.equal(exp.sieve(0, 10, 0.5), 0, 'sieve với sample_len > fft_n phải dừng ngay trả 0');

    // 2. last > total - sample_len + 1 được kẹp an toàn không văng OOB
    exp.sample(20, 0, 0, 1024);
    assert.doesNotThrow(() => exp.sieve(0, 500, 0.99), 'last vượt biên phải được kẹp theo total - sample_len + 1');

    // 3. fine = Infinity / NaN không được gây NaN làm rớt ứng viên ở weigh_shape
    const q = prepare(Array.from(px.subarray(0, 4 * 20)));
    const held = wasm.hold({ n, px: px.slice(), idle: idle.slice() });
    const countSift = fine => {
      let hits = 0;
      wasm.sift({ ...q, fine }, held, 0, n - 20 + 1, 20, 0.5, () => { hits++; return 0.5; });
      return hits;
    };
    const baseHits = countSift(0.0);
    assert.ok(baseHits > 0, 'mẫu tự khớp phải lọt sàng với fine = 0');
    assert.equal(countSift(Number.POSITIVE_INFINITY), baseHits, 'fine = Infinity phải được chuẩn hoá thành 0, không sinh NaN loại ứng viên');
    assert.equal(countSift(Number.NaN), baseHits, 'fine = NaN phải được chuẩn hoá thành 0');

    // 4. fold với count vượt số nhóm thật (10 nến, head=4, many=4 -> tối đa 3 nhóm) không ghi lấn ô canh ở nhóm thứ 4
    exp.block(pxOff, idleOff, 10);
    const outView = new Int32Array(mem.buffer, outOff, 4 * 6);
    const quietView = new Uint8Array(mem.buffer, quietOff, 6);
    outView.fill(0x1234567);
    quietView.fill(0x7f);
    exp.fold(4, 4, 6, outOff, quietOff);
    assert.equal(outView[4 * 3], 0x1234567, 'fold không được ghi lấn nhóm thứ 4 ngoài biên total');
    assert.equal(quietView[3], 0x7f, 'fold không được ghi lấn cờ idle ngoài biên total');
  }
});

test('auditRustKernelSource dung nạp khoảng trắng trong #[ cfg(test) ] nhưng vẫn chặn .unwrap() ở mã sản xuất', () => {
  const spacedOk = 'pub fn f(x: Option<i32>) -> i32 { x.unwrap_or(0) }\n#[ cfg( test ) ]\nmod t { fn ok() { let _ = Some(1).unwrap(); } }\n';
  assert.doesNotThrow(() => auditRustKernelSource(spacedOk, 'spaced.rs'));
  const prodBad = 'pub fn f() { let _ = Some(1).unwrap(); }\n#[ cfg( test ) ]\nmod t { fn ok() {} }\n';
  assert.throws(() => auditRustKernelSource(prodBad, 'bad.rs'), /\.unwrap\(/);
});

// Kiểm định SAST, dựng tái lập từng byte và đối chiếu nhân Rust Edition 2024 WASM SIMD128 (tools/kernel/rust/).
//     node tools/kernel/rust-build.mjs --audit    kiểm định SAST 0 phụ thuộc (chạy cả khi máy chưa cài rustc)
//     node tools/kernel/rust-build.mjs --check    chạy rustfmt, clippy (host + wasm32), cargo test, dựng 2 lần so SHA-256 và chặn Relaxed SIMD
//     node tools/kernel/rust-build.mjs --bench    đo đối chứng xen kẽ C scan.c vs Rust Edition 2024 WASM trên kho nến thật
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveScratchRoot } from './build.mjs';

export const RUST_DIR = path.join(import.meta.dirname, 'rust');
export const RUST_MANIFEST = path.join(RUST_DIR, 'Cargo.toml');
export const RUST_SRC_DIR = path.join(RUST_DIR, 'src');

// Ghép động các mẫu đường tắt bị cấm để bản thân tệp SAST không chứa từ khoá cấm nguyên văn.
const RUST_ALLOW_OR_EXPECT_RE = new RegExp(
  ['#\\s*!?\\s*\\[\\s*(?:cfg_attr\\s*\\([^\\]]*,\\s*)?(?:[\\w:]+::)?(?:(?:al', 'low|ex', 'pect)\\s*\\(|al', 'low_internal_unsafe\\b)'].join(''),
);
const RUST_PANIC_TRAP_RE = new RegExp(
  [
    ['\\.(?:un', 'wrap|ex', 'pect)(?:_unchecked)?\\s*\\('].join(''),
    ['\\b(?:(?:pa', 'nic|to', 'do|unim', 'plemented|unreach', 'able|asm|global_asm|naked_asm)!\\s*[({\\[]|unreach', 'able_unchecked\\s*\\()'].join(''),
  ].join('|'),
);
const RUST_LEGACY_ATTR_RE = new RegExp(
  ['#\\s*\\[\\s*(?:cfg_attr\\s*\\([^\\]]*,\\s*)?(?:no_m', 'angle|export_', 'name)\\b'].join(''),
);
const RUST_RELAXED_SIMD_RE = /\b(?:[fi](?:8x16|16x8|32x4|64x2)_relaxed_\w+|relaxed[-_]simd\b)/;
const RUST_UNSAFE_BLOCK_RE = /\bunsafe\s*(?:\{|(?:impl|extern|trait)\b)/;

/** Tách phần mã sản xuất (trước khối `#[cfg(test)]`) để áp quy tắc 0 đường tắt cho mã ngoài kiểm thử.
 * @param {string} src @returns {string} */
export function stripRustCfgTest(src) {
  const rawRe = /[bc]?r(#*)"/y, chrRe = /b?'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\}|.)|[^'\\\n])'/y, cfgRe = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/y;
  const skip = (/** @type {number} */ i) => { const c = src[i], nx = src[i + 1], idPrev = /[A-Za-z0-9_]/.test(src[i - 1] ?? '');
    if (c === '/' && nx === '/') { const e = src.indexOf('\n', i + 2); return e === -1 ? src.length : e; }
    if (c === '/' && nx === '*') { let p = i + 2; for (let bd = 1; p < src.length && bd > 0;) { if (src[p] === '/' && src[p + 1] === '*') { bd++; p += 2; } else if (src[p] === '*' && src[p + 1] === '/') { bd--; p += 2; } else p++; } return p; }
    if (!idPrev && (c === 'r' || ((c === 'b' || c === 'c') && nx === 'r'))) { rawRe.lastIndex = i; const m = rawRe.exec(src); if (m) { const e = src.indexOf('"' + (m[1] ?? ''), i + m[0].length); return e === -1 ? src.length : e + 1 + (m[1]?.length ?? 0); } } if (c === '"' || (!idPrev && (c === 'b' || c === 'c') && nx === '"')) { let p = i + (c === '"' ? 1 : 2); while (p < src.length && src[p] !== '"') p += src[p] === '\\' ? 2 : 1; return Math.min(src.length, p + 1); } if (c === "'" || (!idPrev && c === 'b' && nx === "'")) { chrRe.lastIndex = i; const m = chrRe.exec(src); if (m) return i + m[0].length; } return 0; };
  let out = '', i = 0; while (i < src.length) { const nxt = skip(i); if (nxt) { out += src.slice(i, nxt); i = nxt; continue; } cfgRe.lastIndex = i; const m = cfgRe.exec(src); if (!m) { out += src[i++]; continue; } const start = i; i += m[0].length; for (let d = 0, n = 0; i < src.length;) { const sk = skip(i); if (sk) { i = sk; continue; } const c = src[i++]; if (c === '{') d++; else if (c === '}' && d > 0 && --d === 0) break; else if (c === '[' || c === '(') n++; else if (c === ']' || c === ')') n = Math.max(0, n - 1); else if (c === ';' && d === 0 && n === 0) break; } out += src.slice(start, i).replaceAll(/[^\n]/g, ' '); } return out;
}

/** Kiểm định SAST mã nguồn Rust Edition 2024 (không cần `rustc`, fail-closed):
 * - Cấm mọi thuộc tính né cảnh báo (`allow`/`expect`), cấm `.unwrap`/`.expect`/macro hoảng loạn trong mã sản xuất.
 * - Cấm Relaxed SIMD (`BIT_EXACT_GUARD`) và thuộc tính FFI cũ trước Edition 2024.
 * - Bắt buộc chú thích `// SAFETY:` trong 4 dòng liền trước mỗi khối `unsafe {` hoặc `unsafe impl`.
 * @param {string} src @param {string} [label] */
export function auditRustKernelSource(src, label = 'rust') {
  const prod = stripRustCfgTest(src);
  const allowHit = prod.match(RUST_ALLOW_OR_EXPECT_RE);
  if (allowHit) {
    throw new Error(`${label} chứa thuộc tính né kiểm tra Rust bị cấm: ${allowHit[0]}`);
  }
  const trapHit = prod.match(RUST_PANIC_TRAP_RE);
  if (trapHit) {
    throw new Error(`${label} chứa lời gọi có thể gây hoảng loạn bị cấm trong mã sản xuất: ${trapHit[0]}`);
  }
  const legacyHit = prod.match(RUST_LEGACY_ATTR_RE);
  if (legacyHit) {
    throw new Error(`${label} dùng thuộc tính tiền Edition 2024 bị cấm (${legacyHit[0]}); phải dùng #[unsafe(...)].`);
  }
  const relaxedHit = prod.match(RUST_RELAXED_SIMD_RE);
  if (relaxedHit) {
    throw new Error(`${label} dùng lệnh Relaxed SIMD bị cấm (${relaxedHit[0]}) — vi phạm BIT_EXACT_GUARD.`);
  }

  const lines = prod.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || !(RUST_UNSAFE_BLOCK_RE.test(line) || (/\bunsafe\s*$/.test(trimmed.replace(/\/\/.*$/, '').trim()) && /^\s*(?:\{|(?:impl|extern|trait)\b)/.test(lines[i + 1] ?? '')))) continue;
    let hasSafety = /\/\/\s*SAFETY:/.test(line);
    for (let j = i - 1; !hasSafety && j >= Math.max(0, i - 4); j--) {
      const prev = (lines[j] ?? '').trim();
      if (/\/\/\s*SAFETY:/.test(prev)) {
        hasSafety = true;
        break;
      }
      if (prev.includes('}') || RUST_UNSAFE_BLOCK_RE.test(prev)) break;
    }
    if (!hasSafety) {
      throw new Error(`${label}:${i + 1} chứa khối unsafe nhưng thiếu chú thích // SAFETY: ngay trước đó.`);
    }
  }
}

/** Kiểm định manifest `Cargo.toml` của nhân Rust (Edition 2024+, 0 crate ngoài, cấu hình release gọn).
 * @param {string} tomlSrc */
export function auditRustManifest(tomlSrc) {
  const secs = new Map(['package', 'lib', 'profile.release'].map(s => [s, /** @type {Map<string, string>} */ (new Map())]));
  tomlSrc.split(/\r?\n/).map(l => l.replace(/^\s*#.*$/, '').trim()).filter(Boolean).reduce((sec, line) => {
    const hdr = /^\[\s*([A-Za-z0-9_.-]+)\s*\](?:\s*#.*)?$/.exec(line), kv = /^([A-Za-z0-9_-]+)\s*=\s*([^\n{}#]+?)\s*(?:#.*)?$/.exec(line);
    if (hdr) { const next = secs.get(hdr[1] ?? ''); if (!next) throw new Error(`Cargo.toml của nhân WASM không được thêm crate phụ thuộc ngoài hay mục [${hdr[1]}].`); return next; }
    if (!kv || !sec || /"""|'''|\\/.test(line) || sec.has(kv[1] ?? '') || /^(?:(?:(?:dev|build)[-_])?dependencies|patch|replace|workspace|proc[-_]macro|path)$/.test(kv[1] ?? '')) throw new Error(`Cargo.toml của nhân WASM không được thêm crate phụ thuộc ngoài: ${line}`);
    return sec.set(kv[1] ?? '', kv[2] ?? '');
  }, secs.get(''));
  if (secs.get('package')?.get('edition') !== '"2024"') throw new Error('Cargo.toml phải khoá edition = "2024".');
  if (secs.get('package')?.get('build') !== 'false' || secs.get('profile.release')?.get('lto') !== 'true' || secs.get('profile.release')?.get('panic') !== '"abort"') throw new Error('Cargo.toml phải khoá build = false, lto = true và panic = "abort".');
}

/** Kiểm tra nhị phân `.wasm` bảo đảm 0 opcode Relaxed SIMD (`0xfd 0x100..=0x113`) và 0 chuỗi hoảng loạn Rust.
 * @param {Uint8Array | Buffer} bytes @returns {{ rawBytes: number, simdMarkers: number }} */
export function assertNoRelaxedSimdWasm(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 8 || buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) {
    throw new Error('Tệp nhị phân không phải mô-đun WebAssembly hợp lệ.');
  }
  if (buf.includes(Buffer.from('panicked')) || buf.includes(Buffer.from('index out of bounds'))) {
    throw new Error('Nhị phân WASM chứa chuỗi panic Rust ngoài ý muốn.');
  }
  let pos = 8;
  const readVarU32 = () => {
    let val = 0;
    let shift = 0;
    while (pos < buf.length) {
      const b = buf[pos++] ?? 0;
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return val >>> 0;
  };
  let simdMarkers = 0;
  while (pos < buf.length) {
    const sectionId = buf[pos++] ?? 0;
    const sectionLen = readVarU32();
    const end = Math.min(buf.length, pos + sectionLen);
    if (sectionId === 10) {
      for (let p = pos; p + 2 < end; p++) {
        if (buf[p] !== 0xfd) continue;
        const b1 = buf[p + 1] ?? 0;
        const b2 = buf[p + 2] ?? 0;
        if ((b1 & 0x80) !== 0) {
          const op = (b1 & 0x7f) | ((b2 & 0x7f) << 7);
          if (op >= 0x100 && op <= 0x113) {
            throw new Error(`Phát hiện opcode WebAssembly Relaxed SIMD (0x${op.toString(16)}) — vi phạm BIT_EXACT_GUARD.`);
          }
          if (op <= 0xff) simdMarkers++;
        } else {
          simdMarkers++;
        }
      }
    }
    pos = end;
  }
  return { rawBytes: buf.length, simdMarkers };
}

/** Thu thập đệ quy mọi tệp `.rs` trong `dir` (trả về đường dẫn tương đối chuẩn POSIX đã sắp xếp).
 * @param {string} dir @param {string} [prefix] @returns {string[]} */
function collectRustFiles(dir, prefix = '') {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...collectRustFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith('.rs')) {
      out.push(rel);
    }
  }
  return out.sort();
}

/** Chạy kiểm định SAST đầy đủ lên toàn bộ tệp của crate `tools/kernel/rust/`.
 * @returns {{ files: number }} */
export function auditRustCrate() {
  auditRustManifest(readFileSync(RUST_MANIFEST, 'utf8'));
  if (existsSync(path.join(RUST_DIR, 'build.rs'))) throw new Error('Cấm đặt build.rs trong crate nhân Rust WASM.');
  const rsFiles = collectRustFiles(RUST_SRC_DIR);
  if (!rsFiles.includes('lib.rs') || !rsFiles.includes('types.rs')) {
    throw new Error('Crate Rust thiếu src/lib.rs hoặc src/types.rs.');
  }
  for (const name of rsFiles) {
    const full = path.join(RUST_SRC_DIR, name);
    const src = readFileSync(full, 'utf8');
    auditRustKernelSource(src, `tools/kernel/rust/src/${name}`);
    if (name === 'lib.rs' && !/^\s*#!\[deny\(warnings,\s*clippy::all,\s*clippy::pedantic\)\]\s*$/m.test(src)) {
      throw new Error('src/lib.rs phải khoá #![deny(warnings, clippy::all, clippy::pedantic)].');
    }
    if (name === 'types.rs' && !/^\s*#!\[forbid\(unsafe_code\)\]\s*$/m.test(src)) {
      throw new Error('src/types.rs phải khoá #![forbid(unsafe_code)].');
    }
  }
  return { files: rsFiles.length };
}

/** @param {string} bin @param {readonly string[]} args @param {NodeJS.ProcessEnv} [extraEnv] */
function runStrict(bin, args, extraEnv) {
  return execFileSync(bin, args, {
    cwd: RUST_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
}

/** Dựng bản release `wasm32-unknown-unknown` vào thư mục scratch ngoài kho và trả về buffer nhị phân.
 * @param {string} targetDir @returns {Buffer} */
function buildReleaseWasm(targetDir) {
  const rustFlags = `-C target-feature=+simd128 -C link-arg=-zstack-size=16384 --remap-path-prefix=${RUST_DIR}=/src`;
  runStrict(
    'cargo',
    ['build', '--manifest-path', RUST_MANIFEST, '--target', 'wasm32-unknown-unknown', '--release', '--target-dir', targetDir],
    { RUSTFLAGS: rustFlags },
  );
  return readFileSync(path.join(targetDir, 'wasm32-unknown-unknown', 'release', 'minhno1_kernel.wasm'));
}

/** Kiểm định đầy đủ toolchain Rust Edition 2024: rustfmt, clippy (host + wasm32), cargo test/doc và tái lập từng byte WASM. */
function checkRustBuild() {
  const audited = auditRustCrate();
  const rsPaths = collectRustFiles(RUST_SRC_DIR).map(f => path.join(RUST_SRC_DIR, f));
  const scratchRoot = resolveScratchRoot();
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(path.join(scratchRoot, 'rust-check-'));
  try {
    runStrict('rustfmt', ['--edition', '2024', '--check', ...rsPaths]);
    runStrict('cargo', ['clippy', '--manifest-path', RUST_MANIFEST, '--all-targets', '--target-dir', path.join(dir, 'host'), '--', '-D', 'warnings']);
    runStrict(
      'cargo',
      ['clippy', '--manifest-path', RUST_MANIFEST, '--target', 'wasm32-unknown-unknown', '--all-targets', '--target-dir', path.join(dir, 'wasm-clippy'), '--', '-D', 'warnings'],
      { RUSTFLAGS: '-C target-feature=+simd128' },
    );
    runStrict('cargo', ['test', '--manifest-path', RUST_MANIFEST, '--target-dir', path.join(dir, 'host')]);
    runStrict('cargo', ['test', '--manifest-path', RUST_MANIFEST, '--doc', '--target-dir', path.join(dir, 'host')]);
    const wasmA = buildReleaseWasm(path.join(dir, 'repro-a'));
    const wasmB = buildReleaseWasm(path.join(dir, 'repro-b'));
    const hashA = createHash('sha256').update(wasmA).digest('hex');
    const hashB = createHash('sha256').update(wasmB).digest('hex');
    if (hashA !== hashB) {
      throw new Error(`Nhị phân Rust WASM không tái lập từng byte: ${hashA} !== ${hashB}`);
    }
    const info = assertNoRelaxedSimdWasm(wasmA);
    console.log(`Rust Edition 2024 đạt (${audited.files} tệp, ${info.rawBytes} byte WASM, SHA-256 ${hashA.slice(0, 12)}, 0 Relaxed SIMD).`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Chạy trọn 60 bài kiểm định `tests/kernel.test.js` + `tests/match.test.js` (`tests/oracle.js`) bằng nhị phân Rust WASM. */
function parityCheck() {
  const scratchRoot = resolveScratchRoot();
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(path.join(scratchRoot, 'rust-parity-'));
  try {
    const rsRaw = buildReleaseWasm(path.join(dir, 'target'));
    assertNoRelaxedSimdWasm(rsRaw);
    const wasmFile = path.join(dir, 'minhno1_kernel.wasm');
    const loaderFile = path.join(dir, 'inject.mjs');
    writeFileSync(wasmFile, rsRaw);
    writeFileSync(
      loaderFile,
      [
        "import { readFileSync } from 'node:fs';",
        `const bytes = readFileSync(${JSON.stringify(wasmFile)});`,
        'const realInst = WebAssembly.instantiate;',
        'WebAssembly.instantiate = (_buf, imports) => realInst(bytes, imports);',
        'WebAssembly.instantiateStreaming = (_res, imports) => realInst(bytes, imports);',
        '',
      ].join('\n'),
    );
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    execFileSync(
      process.execPath,
      ['--import', loaderFile, '--test', 'tests/kernel.test.js', 'tests/kernel-rust.test.js', 'tests/match.test.js', 'tests/diff-polyglot.test.js'],
      {
        cwd: repoRoot,
        stdio: 'inherit',
        env: { ...process.env, MINHNO1_RUST_WASM: wasmFile },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Đo đối chứng xen kẽ nhân C `scan.c` với nhân Rust Edition 2024 trên dữ liệu kho thật. */
function benchCompare() {
  const scratchRoot = resolveScratchRoot();
  mkdirSync(scratchRoot, { recursive: true });
  const dir = mkdtempSync(path.join(scratchRoot, 'rust-bench-'));
  try {
    const rsRaw = buildReleaseWasm(path.join(dir, 'target'));
    assertNoRelaxedSimdWasm(rsRaw);
    const wasmFile = path.join(dir, 'minhno1_kernel.wasm');
    const runnerFile = path.join(dir, 'bench.mjs');
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    writeFileSync(wasmFile, rsRaw);
    writeFileSync(
      runnerFile,
      [
        "import { readFileSync } from 'node:fs';",
        "import path from 'node:path';",
        "import { performance } from 'node:perf_hooks';",
        "import { inflateSync } from 'node:zlib';",
        `const REPO = ${JSON.stringify(repoRoot)};`,
        `const rsRaw = readFileSync(${JSON.stringify(wasmFile)});`,
        "const { CODE } = await import(path.join(REPO, 'web/js/core/kernel-code.js'));",
        "const { make } = await import(path.join(REPO, 'web/js/core/kernel.js'));",
        "const { check, unpack } = await import(path.join(REPO, 'web/js/core/codec.js'));",
        "const { fold } = await import(path.join(REPO, 'web/js/core/frame.js'));",
        "const { scan } = await import(path.join(REPO, 'web/js/core/match.js'));",
        "const { prepare } = await import(path.join(REPO, 'web/js/core/score.js'));",
        "const cRaw = inflateSync(Buffer.from(CODE, 'base64'));",
        'const instantiateRaw = async raw => {',
        '  const orig = WebAssembly.instantiate, origStream = WebAssembly.instantiateStreaming;',
        '  WebAssembly.instantiate = (_buf, imports) => orig(raw, imports);',
        '  WebAssembly.instantiateStreaming = (_res, imports) => orig(raw, imports);',
        '  try { return await make(); } finally { WebAssembly.instantiate = orig; WebAssembly.instantiateStreaming = origStream; }',
        '};',
        'const kC = await instantiateRaw(cRaw), kRs = await instantiateRaw(rsRaw);',
        "const manifest = JSON.parse(readFileSync(path.join(REPO, 'web/data/manifest.json'), 'utf8'));",
        "const rawBlocks = [['BTC', '1m', 0], ['BTC', '1m', 5], ['BTC', '5m', 0], ['ETH', '1m', 0], ['SOL', '1m', 9]].map(([a, tf, k]) => {",
        '  const b = manifest.assets[a].tf[tf].blocks[k];',
        "  return check(readFileSync(path.join(REPO, 'web/data', b.file)), b.hash);",
        '});',
        'const runAB = (label, rounds, fnC, fnRs) => {',
        '  fnC(); fnRs(); fnC(); fnRs();',
        '  const tC = [], tRs = [];',
        '  for (let r = 0; r < rounds; r++) {',
        '    if (r % 2 === 0) {',
        '      let t0 = performance.now(); fnC(); tC.push(performance.now() - t0);',
        '      t0 = performance.now(); fnRs(); tRs.push(performance.now() - t0);',
        '    } else {',
        '      let t0 = performance.now(); fnRs(); tRs.push(performance.now() - t0);',
        '      t0 = performance.now(); fnC(); tC.push(performance.now() - t0);',
        '    }',
        '  }',
        '  tC.sort((a, b) => a - b); tRs.sort((a, b) => a - b);',
        '  const mC = tC[Math.floor(rounds / 2)], mRs = tRs[Math.floor(rounds / 2)];',
        '  const pct = (((mRs - mC) / mC) * 100).toFixed(1);',
        "  console.log(label.padEnd(24) + ' C=' + mC.toFixed(2) + 'ms | Rust=' + mRs.toFixed(2) + 'ms | delta=' + pct + '%');",
        '};',
        "console.log('Kích thước: C=' + cRaw.length + 'B vs Rust=' + rsRaw.length + 'B');",
        "runAB('unpack (5 khối)', 7, () => { for (const f of rawBlocks) kC.unpack(f); }, () => { for (const f of rawBlocks) kRs.unpack(f); });",
        'const bC = kC.unpack(rawBlocks[1]), bRs = kRs.unpack(rawBlocks[1]), jsActive = unpack(rawBlocks[1]);',
        'const fine = { start: 0, step: 60_000 }, big15m = { start: 0, step: 15 * 60_000 }, big1h = { start: 0, step: 60 * 60_000 };',
        "runAB('fold 1m->15m+1h', 15, () => { fold({ first: 17, ...bC }, fine, big15m); fold({ first: 17, ...bC }, fine, big1h); }, () => { fold({ first: 17, ...bRs }, fine, big15m); fold({ first: 17, ...bRs }, fine, big1h); });",
        'let s = 50_000;',
        'while (s < jsActive.n && (jsActive.idle[s] || jsActive.px[4 * s + 1] <= jsActive.px[4 * s + 2])) s++;',
        'for (const n of [1, 4, 20, 60, 300, 600]) {',
        '  const q = prepare(Array.from(jsActive.px.subarray(4 * s, 4 * (s + n))));',
        "  runAB('scan n=' + n, 9, () => scan(q, bC, bC.n, 20, 0.7), () => scan(q, bRs, bRs.n, 20, 0.7));",
        '}',
        '',
      ].join('\n'),
    );
    execFileSync(process.execPath, [runnerFile], { cwd: repoRoot, stdio: 'inherit' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(import.meta.filename);
  } catch {
    return path.resolve(entry) === import.meta.filename;
  }
}

if (isDirectRun()) {
  const runCheck = process.argv.includes('--check');
  const runParity = process.argv.includes('--parity');
  const runBench = process.argv.includes('--bench');
  if (!runCheck && !runParity && !runBench) {
    const res = auditRustCrate();
    console.log(`SAST Rust Edition 2024 đạt: tools/kernel/rust/ (${res.files} tệp, 0 đường tắt, 0 Relaxed SIMD)`);
  } else {
    if (runCheck) checkRustBuild();
    if (runParity) parityCheck();
    if (runBench) benchCompare();
  }
}


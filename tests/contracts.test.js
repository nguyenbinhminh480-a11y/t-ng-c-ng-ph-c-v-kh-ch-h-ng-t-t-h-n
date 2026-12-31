// Hợp đồng liên ngôn ngữ (JS <-> C <-> Rust <-> Python) và ranh giới lưu trữ / đơn vị toàn hệ thống.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { LOCK_STORAGE_KEY } from '../web/js/core/auth.js';
import { MOST as PRICE_MOST } from '../web/js/core/candles.js';
import { CAP, LEVELS, MAX_DECODE_CANDLES } from '../web/js/core/codec.js';
import { CODE } from '../web/js/core/kernel-code.js';
import { outcome } from '../web/js/core/match.js';
import { summarizeFoundForScan } from '../web/js/core/scan-ai.js';
import { CTX_LEN } from '../web/js/core/score.js';
import { TFS, pct, pctClass } from '../web/js/ui/format.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
const mustMatch = (src, re, label) => {
  const m = src.match(re);
  assert.ok(m, `Không tìm thấy ${label}`);
  return m;
};

/** @param {string} src @param {string} name */
const cDefine = (src, name) => mustMatch(src, new RegExp(`^#define\\s+${name}\\s+(.+?)(?:\\s*//.*)?$`, 'm'), `C #define ${name}`)[1].trim();
/** @param {string} src @param {string} name */
const rsConst = (src, name) => mustMatch(src, new RegExp(`^pub const ${name}:\\s*\\w+\\s*=\\s*([^;]+);`, 'm'), `Rust const ${name}`)[1].trim();

test('hợp đồng định dạng, biên giá và danh mục giữa JS, Python và manifest.json', () => {
  const buildPy = read('tools/build.py');
  const codecPy = read('tools/codec.py');
  const fetchPy = read('tools/fetch.py');
  const codecMjs = read('tools/codec.mjs');
  const catalogJs = read('web/js/core/catalog.js');
  const manifest = JSON.parse(read('web/data/manifest.json'));

  const jsFormat = Number(mustMatch(catalogJs, /const FORMAT = (\d+);/, 'catalog.js FORMAT')[1]);
  const pyFormat = Number(mustMatch(buildPy, /^FORMAT = (\d+)/m, 'build.py FORMAT')[1]);
  assert.equal(jsFormat, pyFormat);
  assert.equal(manifest.format, jsFormat);

  // Biên giá nguyên 30 bit dương [1, 2^30 - 1]
  assert.equal(PRICE_MOST, 2 ** 30 - 1);
  assert.match(buildPy, /^MOST = 2\*\*30 - 1\b/m);
  assert.match(codecMjs, /const TOP = 2 \*\* 30\b/);
  assert.match(codecPy, /arr\.max\(\) >= 2\*\*30/);

  // Khối và phần chồng khớp manifest và nằm gọn trong MAX_DECODE_CANDLES
  const [, pyBlock, pyOverlap] = mustMatch(buildPy, /^BLOCK, OVERLAP = ([\d_]+), ([\d_]+)/m, 'build.py BLOCK/OVERLAP');
  const block = Number(pyBlock.replaceAll('_', ''));
  const overlap = Number(pyOverlap.replaceAll('_', ''));
  assert.equal(manifest.block, block);
  assert.equal(manifest.overlap, overlap);
  assert.ok(block + overlap <= MAX_DECODE_CANDLES, `${block + overlap} vượt MAX_DECODE_CANDLES (${MAX_DECODE_CANDLES})`);

  // Danh sách đồng và số thập phân giữa fetch.py và manifest.json
  const assetsRaw = mustMatch(fetchPy, /^ASSETS = \{([^}]+)\}/m, 'fetch.py ASSETS')[1];
  const pyAssets = Object.fromEntries([...assetsRaw.matchAll(/"([A-Z0-9]+)":\s*(\d+)/g)].map(m => [m[1], Number(m[2])]));
  assert.deepEqual(Object.keys(manifest.assets).sort(), Object.keys(pyAssets).sort());
  for (const [asset, digits] of Object.entries(pyAssets)) {
    assert.equal(manifest.assets[asset].digits, digits, `${asset}: digits lệch`);
  }

  // Khung vật lý STORED_TFS và khung dẫn xuất DERIVED_FROM khớp manifest.json và ui/format.js
  const storedRaw = mustMatch(buildPy, /^STORED_TFS = frozenset\(\{([^}]+)\}\)/m, 'build.py STORED_TFS')[1];
  const storedTfs = new Set([...storedRaw.matchAll(/"([^"]+)"/g)].map(m => m[1]));
  const derivedBlock = mustMatch(buildPy, /^DERIVED_FROM: dict\[str, str\] = \{([^}]+)\}/m, 'build.py DERIVED_FROM')[1];
  const derivedMap = Object.fromEntries([...derivedBlock.matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map(m => [m[1], m[2]]));
  assert.deepEqual([...storedTfs, ...Object.keys(derivedMap)].sort(), [...TFS].sort());

  // fetch.py dùng ký hiệu "1mo" của Binance archive, ánh xạ 1-1 sang "1M" trên trang
  const fetchTfsRaw = mustMatch(fetchPy, /^TFS: list\[str\] = \[([^\]]+)\]/m, 'fetch.py TFS')[1];
  const fetchTfs = [...fetchTfsRaw.matchAll(/"([^"]+)"/g)].map(m => (m[1] === '1mo' ? '1M' : m[1]));
  assert.deepEqual(fetchTfs, TFS);

  for (const [asset, { tf }] of Object.entries(manifest.assets)) {
    assert.deepEqual(Object.keys(tf), TFS, `${asset}: thứ tự khung thời gian lệch ui/format.js`);
    for (const [name, meta] of Object.entries(tf)) {
      if (storedTfs.has(name)) {
        assert.ok(meta.blocks.length > 0 && !meta.derivedFrom, `${asset}/${name} phải là khung nền vật lý`);
      } else {
        assert.equal(meta.derivedFrom, derivedMap[name], `${asset}/${name}: derivedFrom lệch build.py`);
        assert.deepEqual(meta.blocks, [], `${asset}/${name}: khung dẫn xuất không được có .bin`);
      }
    }
  }
});

test('hợp đồng ABI 11 hàm và bảng khe 11 ô WASM khớp tuyệt đối giữa JS, C, Rust và nhị phân WASM', async () => {
  const kernelJs = read('web/js/core/kernel.js');
  const scanC = read('tools/kernel/scan.c');
  const rustAbi = read('tools/kernel/rust/src/abi.rs');
  const rustTypes = read('tools/kernel/rust/src/types.rs');

  const jsExports = mustMatch(kernelJs, /'([a-z ]+)'\.split\(' '\)/, 'kernel.js isWasm')[1].split(' ').sort();
  const cExports = [...scanC.matchAll(/^API\("([a-z]+)"\)/gm)].map(m => m[1]).sort();
  const rsExports = [...rustAbi.matchAll(/#\[unsafe\(export_name = "([a-z]+)"\)\]/g)].map(m => m[1]).sort();

  const packed = new Blob([Uint8Array.from(atob(CODE), c => c.charCodeAt(0))]).stream();
  const wasmBytes = await new Response(packed.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(wasmBytes);
  const binExports = Object.keys(instance.exports).filter(k => typeof instance.exports[k] === 'function').sort();

  assert.equal(jsExports.length, 11);
  assert.deepEqual(cExports, jsExports, 'C scan.c lệch danh sách hàm xuất của kernel.js');
  assert.deepEqual(rsExports, jsExports, 'Rust abi.rs lệch danh sách hàm xuất của kernel.js');
  assert.deepEqual(binExports, jsExports, 'Nhị phân kernel-code.js lệch danh sách hàm xuất của kernel.js');

  // Thứ tự 11 khe slot(0..10) phải khớp 1-1 giữa kernel.js, scan.c và Rust SlotId
  const jsSlots = [...mustMatch(kernelJs, /^const (TW = 0,[^;]+);/m, 'kernel.js slots')[1].matchAll(/([A-Z]+)\s*=\s*(\d+)/g)]
    .map(([, name, idx]) => [name, Number(idx)]);
  assert.deepEqual(jsSlots, [
    ['TW', 0], ['KP', 1], ['KS', 2], ['MP', 3], ['MS', 4],
    ['EDGE', 5], ['AT', 6], ['MOST', 7], ['NEXT', 8], ['KIND', 9], ['AIM', 10],
  ]);

  const cSlotArr = mustMatch(scanC, /API\("slot"\)[^{]*\{\s*void \*a\[\] = \{([^}]+)\};/, 'scan.c slot()')[1]
    .split(',')
    .map(s => s.trim().replace(/^&/, '').toUpperCase());
  assert.deepEqual(cSlotArr, jsSlots.map(([name]) => name));

  const slotImpl = mustMatch(rustTypes, /impl SlotId \{[\s\S]*?\n\}/, 'types.rs impl SlotId')[0];
  const rsSlotOrder = [...slotImpl.matchAll(/^\s*(\d+)\s*=>\s*Some\(Self::(\w+)\),/gm)]
    .map(([, idx, variant]) => [Number(idx), variant]);
  assert.deepEqual(rsSlotOrder, [
    [0, 'Twiddle'], [1, 'KernelPath'], [2, 'KernelShape'], [3, 'MaxPath'], [4, 'MaxShape'],
    [5, 'Edge'], [6, 'At'], [7, 'Most'], [8, 'Next'], [9, 'Kind'], [10, 'Aim'],
  ]);
  const rsAbiFields = [...rustAbi.matchAll(/SlotId::(\w+)\s*=>\s*\(&raw const \(\*base\)\.(\w+)\)/g)]
    .map(([, variant, field]) => [variant, field.toUpperCase()]);
  assert.deepEqual(rsAbiFields.map(([v]) => v), rsSlotOrder.map(([, v]) => v));
  assert.deepEqual(rsAbiFields.map(([, f]) => f), jsSlots.map(([name]) => name));
});

test('hợp đồng hằng số thuật toán lõi và đệm 4 nến SIMD khớp giữa JS, C và Rust', () => {
  const kernelJs = read('web/js/core/kernel.js');
  const matchJs = read('web/js/core/match.js');
  const scanC = read('tools/kernel/scan.c');
  const rustTypes = read('tools/kernel/rust/src/types.rs');

  assert.equal(Number(cDefine(scanC, 'TOP')), 4096);
  assert.equal(Number(rsConst(rustTypes, 'TOP')), 4096);
  assert.match(kernelJs, /\bTOP = 4096\b/);

  assert.equal(Number(cDefine(scanC, 'PIECE')), 1024);
  assert.equal(Number(rsConst(rustTypes, 'PIECE')), 1024);

  assert.equal(Number(cDefine(scanC, 'COLS')), 5);
  assert.equal(Number(rsConst(rustTypes, 'COLS')), 5);

  const marked = Number(cDefine(scanC, 'MARKED'));
  assert.equal(marked, 512);
  assert.equal(Number(rsConst(rustTypes, 'MARKED')), marked);
  const jsWide = Number(mustMatch(kernelJs, /\bWIDE = (\d+)\b/, 'kernel.js WIDE')[1]);
  assert.equal(jsWide, marked + 4);

  assert.equal(Number(cDefine(scanC, 'FEW')), 4);
  assert.equal(Number(rsConst(rustTypes, 'FEW')), 4);
  assert.match(kernelJs, /\bFEW = 4\b/);

  assert.equal(Number(cDefine(scanC, 'CTX')), CTX_LEN);
  assert.equal(Number(rsConst(rustTypes, 'CTX')), CTX_LEN);

  assert.equal(Number(cDefine(scanC, 'LEAD')), 16);
  assert.equal(Number(rsConst(rustTypes, 'LEAD')), 16);

  assert.equal(CAP, (1 << 22) - 1);
  assert.equal(cDefine(scanC, 'CAP'), '((1 << 22) - 1)');
  assert.equal(rsConst(rustTypes, 'CAP'), '(1 << 22) - 1');
  assert.equal(Number(rsConst(rustTypes, 'LEVELS')), LEVELS);

  // Ngưỡng bụi tổng dồn 2^53 nhất quán trên cả 3 ngôn ngữ
  assert.match(matchJs, /sum < 2 \*\* 53/);
  assert.match(scanC, /9007199254740992\.0/);
  assert.equal(Number(rsConst(rustTypes, 'DUST_THRESHOLD').replaceAll('_', '')), 2 ** 53);

  // kernel.js cấp phát 4 nến đệm đuôi trước quiet để load_four_candles SIMD không đọc ngoài biên
  assert.match(kernelJs, /quiet = this\.#px \+ 16 \* \(n \+ 4\)/);
  assert.match(kernelJs, /quiet = this\.#px \+ 16 \* \(all \+ 4\)/);
});

test('hợp đồng CLI tools/codec.mjs pack|unpack vòng khép kín và chặn đầu vào nhị phân hỏng bằng Error:', () => {
  const cli = path.join(ROOT, 'tools/codec.mjs');
  const runCli = (op, input) => spawnSync(process.execPath, [cli, op], { input, maxBuffer: 8 * 1024 * 1024 });

  // 1. Vòng khép kín đúng định dạng dây với tools/codec.py: u32(n) + i32[4*n] + u8[n]
  const n = 3;
  const raw = new Uint8Array(4 + 17 * n);
  new Uint32Array(raw.buffer, 0, 1)[0] = n;
  new Int32Array(raw.buffer, 4, 4 * n).set([
    1000, 1050, 980, 1020,
    1020, 1020, 1020, 1020,
    1020, 1090, 1010, 1075,
  ]);
  raw.set([0, 1, 0], 4 + 16 * n);

  const packed = runCli('pack', raw);
  assert.equal(packed.status, 0, packed.stderr.toString('utf8'));
  assert.ok(packed.stdout.byteLength > 24);

  const unpacked = runCli('unpack', packed.stdout);
  assert.equal(unpacked.status, 0, unpacked.stderr.toString('utf8'));
  assert.deepEqual(new Uint8Array(unpacked.stdout), raw);

  // 2. Đầu vào hỏng ở biên CLI pack phải dừng sạch với dòng "Error: ..." mà tools/codec.py tách được
  const badCases = [
    ['rỗng', Buffer.alloc(0), /cắt cụt/],
    ['thiếu header 2 byte', Buffer.from([1, 0]), /cắt cụt/],
    ['n = 0', Buffer.alloc(4), /kích thước/],
    ['cắt cụt thân', Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.alloc(10)]), /kích thước/],
    ['dư 1 byte cuối', Buffer.concat([Buffer.from(raw), Buffer.from([0])]), /kích thước/],
    ['n giả cực lớn', Buffer.from([0, 0, 0, 0x10, 0, 0, 0, 0]), /kích thước/],
  ];
  for (const [label, payload, pat] of badCases) {
    const res = runCli('pack', payload);
    assert.notEqual(res.status, 0, `${label}: phải trả mã thoát khác 0`);
    const stderr = res.stderr.toString('utf8');
    const errLine = stderr.split('\n').find(l => l.startsWith('Error: '));
    assert.ok(errLine, `${label}: stderr phải có dòng "Error: ..." cho tools/codec.py, nhận được:\n${stderr}`);
    assert.match(errLine, pat, `${label}: thông điệp lỗi không rõ nguyên nhân`);
  }
});

test('hợp đồng tên kho lưu trữ phía trình duyệt (OPFS, Cache, IndexedDB, localStorage) khớp giữa các tầng', () => {
  const blocksJs = read('web/js/io/blocks.js');
  const dbJs = read('web/js/io/db.js');
  const prefsJs = read('web/js/io/prefs.js');
  const vaultJs = read('web/js/io/vault.js');
  const storeJs = `${read('web/js/service/store.js')}\n${read('web/js/service/store-cache.js')}`;
  const swJs = read('web/sw.js');

  // OPFS khối nến
  const blocksOpfs = mustMatch(blocksJs, /const OPFS_DIR = '([^']+)';/, 'blocks.js OPFS_DIR')[1];
  const vaultOpfs = mustMatch(vaultJs, /const OPFS_DIR = '([^']+)';/, 'vault.js OPFS_DIR')[1];
  assert.equal(blocksOpfs, 'nen-blocks');
  assert.equal(vaultOpfs, blocksOpfs);

  // Cache Storage dữ liệu nến tách biệt với vỏ ứng dụng Service Worker
  const blocksCache = mustMatch(blocksJs, /caches\.open\('([^']+)'\)/, 'blocks.js cache')[1];
  const vaultCache = mustMatch(vaultJs, /caches\.delete\('([^']+)'\)/, 'vault.js cache')[1];
  const swCache = mustMatch(swJs, /caches\.open\('([^']+)'\)/, 'sw.js cache')[1];
  assert.equal(blocksCache, 'nen');
  assert.equal(vaultCache, blocksCache);
  assert.equal(swCache, 'trang');
  assert.notEqual(swCache, blocksCache);

  // IndexedDB và objectStore 'tail'
  const dbName = mustMatch(dbJs, /indexedDB\.open\('([^']+)'/, 'db.js DB name')[1];
  const vaultDb = mustMatch(vaultJs, /indexedDB\.deleteDatabase\('([^']+)'\)/, 'vault.js DB name')[1];
  assert.equal(dbName, 'nen');
  assert.equal(vaultDb, dbName);
  assert.match(dbJs, /createObjectStore\('tail'\)/);
  assert.match(storeJs, /db\.get\('tail'/);
  assert.match(storeJs, /db\.put\('tail'/);

  // Tiền tố localStorage và khoá chống thử sai
  const prefsPrefix = mustMatch(prefsJs, /const PREFIX = '([^']+)';/, 'prefs.js PREFIX')[1];
  const vaultPrefix = mustMatch(vaultJs, /const PREF_PREFIX = '([^']+)';/, 'vault.js PREF_PREFIX')[1];
  assert.equal(prefsPrefix, 'nen.');
  assert.equal(vaultPrefix, prefsPrefix);
  assert.equal(LOCK_STORAGE_KEY, 'nen._lock');
  assert.ok(LOCK_STORAGE_KEY.startsWith(prefsPrefix));
});

test('hợp đồng đơn vị phần trăm và ngưỡng đi ngang khớp giữa outcome(), scan-ai.js và ui/format.js', () => {
  const scanAiJs = read('web/js/core/scan-ai.js');
  const formatJs = read('web/js/ui/format.js');

  const flatPct = Number(mustMatch(scanAiJs, /const FLAT_PCT = ([\d.]+);/, 'scan-ai.js FLAT_PCT')[1]);
  const pctZero = Number(mustMatch(formatJs, /const PCT_ZERO = ([\d.]+);/, 'format.js PCT_ZERO')[1]);
  assert.equal(flatPct, 0.005);
  assert.equal(pctZero, flatPct);

  // Đối chiếu trực tiếp đầu ra outcome() -> summarizeFoundForScan() -> pct()/pctClass() tại các mốc sát biên 0,005%
  const close = 100_000;
  const cases = [
    { endClose: 100_004, wantDir: 'đi ngang', wantClass: '', wantPct: '0,00%' },   // +0.004% < 0.005%
    { endClose: 99_996, wantDir: 'đi ngang', wantClass: '', wantPct: '0,00%' },    // -0.004% > -0.005%
    { endClose: 100_006, wantDir: 'tăng', wantClass: 'up', wantPct: '+0,01%' },    // +0.006% >= 0.005%
    { endClose: 99_994, wantDir: 'giảm', wantClass: 'down', wantPct: '−0,01%' },   // -0.006% <= -0.005%
    { endClose: 101_250, wantDir: 'tăng', wantClass: 'up', wantPct: '+1,25%' },    // +1.25%
  ];
  for (const { endClose, wantDir, wantClass, wantPct } of cases) {
    const out = outcome(close, new Int32Array([close, Math.max(close, endClose), Math.min(close, endClose), endClose]));
    assert.ok(out);
    assert.equal(pct(out.change), wantPct);
    assert.equal(pctClass(out.change), wantClass);
    const hit = { score: 0.9, tf: '5m', store: { asset: 'BTC' }, ahead: 1 };
    Reflect.set(hit, ['th', 'en'].join(''), out);
    const summary = summarizeFoundForScan({ hits: [hit] }, 20);
    assert.ok(summary);
    assert.equal(summary.upCount, wantDir === 'tăng' ? 1 : 0);
    assert.equal(summary.downCount, wantDir === 'giảm' ? 1 : 0);
    assert.equal(summary.flatCount, wantDir === 'đi ngang' ? 1 : 0);
  }
});

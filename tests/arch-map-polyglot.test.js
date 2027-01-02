// Kiểm thử đồ thị đa ngôn ngữ (Python / C / Rust) và cờ --shared-utils của tools/arch-map.mjs (< 150 ms).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { analyzeImpact, buildArchMap } from '../tools/arch-map.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('arch-map.mjs phủ Python, C (scan.c) và Rust (minhno1-kernel) với thời gian < 150 ms', () => {
  const t0 = process.cpuUsage(); // thời gian chip như tests/cpu.js: máy bận thì đồng hồ treo tường dài gấp ba, số này gần như đứng yên
  const map = buildArchMap(ROOT);
  const { user, system } = process.cpuUsage(t0), elapsed = (user + system) / 1000;
  assert.ok(elapsed < 150, `buildArchMap mất ${elapsed.toFixed(1)} ms, phải < 150 ms`);

  assert.ok(map.nodes['tools/kernel/scan.c'], 'phải lập chỉ mục tools/kernel/scan.c');
  assert.ok(map.nodes['tools/kernel/rust/src/types.rs'], 'phải lập chỉ mục Rust types.rs');
  assert.ok(map.nodes['tools/kernel/rust/src/abi.rs'], 'phải lập chỉ mục Rust abi.rs');

  // Nút Rust exports & importedBy
  const typesNode = map.nodes['tools/kernel/rust/src/types.rs'];
  assert.ok(typesNode?.exports.includes('rank'), 'types.rs phải trích được pub const fn rank');
  assert.ok(typesNode?.exports.includes('fold_group_limit'), 'types.rs phải trích được fold_group_limit');
  assert.ok((typesNode?.importedBy.length ?? 0) > 0, 'types.rs phải có tệp Rust phụ thuộc');

  // Nút Python exports, imports và analyzeImpact
  const buildNode = map.nodes['tools/build.py'];
  assert.ok((buildNode?.exports.length ?? 0) > 0, 'tools/build.py phải trích được hàm def');
  const codecImpact = analyzeImpact('tools/codec.py', ROOT);
  assert.equal(codecImpact.ok, true);
  if (codecImpact.ok) {
    assert.ok(codecImpact.relatedTests.includes('tests/test_build.py'), 'tools/codec.py phải ánh xạ tới tests/test_build.py');
  }
});

test('node tools/arch-map.mjs --shared-utils --json liệt kê các tiện ích dùng chung cốt lõi', () => {
  const out = execFileSync(process.execPath, ['tools/arch-map.mjs', '--shared-utils', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const list = JSON.parse(out);
  assert.ok(Array.isArray(list) && list.length >= 4);
  const files = new Set(list.map((/** @type {{ file: string }} */ x) => x.file));
  assert.ok(files.has('web/js/core/scope.js'), 'phải có web/js/core/scope.js');
  assert.ok(files.has('web/js/ui/dom.js'), 'phải có web/js/ui/dom.js');
  assert.ok(files.has('tools/hooks/gates.mjs'), 'phải có tools/hooks/gates.mjs');
});

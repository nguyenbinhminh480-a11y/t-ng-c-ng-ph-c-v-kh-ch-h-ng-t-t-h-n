// Kiểm thử chia lát (sharding) song song cho tools/check.mjs và gom kết quả tests/bench/run.mjs merge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseShardSpec, pickShardItems } from '../tools/check.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('parseShardSpec và pickShardItems chia trọn vẹn, không trùng không sót và chặn tham số sai', () => {
  assert.deepEqual(parseShardSpec('1/3'), { index: 1, total: 3 });
  assert.deepEqual(parseShardSpec('3/3'), { index: 3, total: 3 });
  for (const bad of ['0/2', '3/2', '1/0', '1', 'a/b', '-1/2']) {
    assert.throws(() => parseShardSpec(bad), /shard|lát/i, bad);
  }
  const items = Array.from({ length: 17 }, (_, i) => `item-${i}.test.js`);
  const s1 = pickShardItems(items, { index: 1, total: 3 });
  const s2 = pickShardItems(items, { index: 2, total: 3 });
  const s3 = pickShardItems(items, { index: 3, total: 3 });
  assert.deepEqual([...s1, ...s2, ...s3].sort(), [...items].sort());
  assert.equal(new Set([...s1, ...s2, ...s3]).size, items.length);
});

test('tests/bench/run.mjs merge gom đúng các lát và chặn thiếu hoặc trùng lát (fail-closed)', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'minhno1-bench-merge-'));
  try {
    const marks = JSON.parse(readFileSync(path.join(ROOT, 'tests/moc.json'), 'utf8'));
    const mkRes = (prefix, total, hitCount) => Array.from({ length: total }, (_, i) => ({
      key: `${prefix}${i + 1}`,
      tag: 't',
      ms: 10,
      err: null,
      hit: i < hitCount ? 1 : 0.5,
      extra: 0,
      rank: 0,
    }));
    const allRes = [
      ...mkRes('', marks['đọc ảnh']['số ảnh'], marks['đọc ảnh']['đọc đúng từ 95% số nến']),
      ...mkRes('la', marks['đọc ảnh kiểu lạ']['số ảnh'], marks['đọc ảnh kiểu lạ']['đọc đúng từ 95% số nến']),
      ...mkRes('it', marks['đọc ảnh ít nến']['số ảnh'], marks['đọc ảnh ít nến']['đọc đúng từ 95% số nến']),
      ...mkRes('ve', marks['đọc ảnh có hình kẻ']['số ảnh'], marks['đọc ảnh có hình kẻ']['đọc đúng từ 95% số nến']),
    ];
    const mkMore = (kind, total, okCount) => Array.from({ length: total }, (_, i) => ({
      kind,
      key: `${kind}-${i}`,
      ok: i < okCount,
      was: i < okCount,
    }));
    const allMore = [
      ...mkMore('khoanh sát vài nến', marks['khoanh sát vài nến']['đo bao nhiêu'], marks['khoanh sát vài nến']['đạt']),
      ...mkMore('vùng không có nến', marks['vùng không có nến']['đo bao nhiêu'], marks['vùng không có nến']['đạt']),
      ...mkMore('ảnh không phải chart nến', marks['ảnh không phải chart nến']['đo bao nhiêu'], marks['ảnh không phải chart nến']['đạt']),
    ];

    const f1 = path.join(tmpDir, 'shard1.json');
    const f2 = path.join(tmpDir, 'shard2.json');
    writeFileSync(f1, JSON.stringify({
      shard: '1/2',
      chrome: 'test',
      ms: 1000,
      res: allRes.filter((_, i) => i % 2 === 0),
      more: allMore.filter((_, i) => i % 2 === 0),
    }));
    writeFileSync(f2, JSON.stringify({
      shard: '2/2',
      chrome: 'test',
      ms: 1000,
      res: allRes.filter((_, i) => i % 2 === 1),
      more: allMore.filter((_, i) => i % 2 === 1),
    }));

    const out = execFileSync(process.execPath, [path.join(ROOT, 'tests/bench/run.mjs'), 'merge', f1, f2], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.match(out, /tìm lại đúng đoạn gốc: 536\/536 ảnh/);

    // Thiếu lát 2/2 phải báo lỗi
    assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'tests/bench/run.mjs'), 'merge', f1], {
      cwd: ROOT,
      stdio: 'pipe',
    }), 'thiếu lát phải thất bại');

    // Trùng lát 1/2 + 1/2 phải báo lỗi
    assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'tests/bench/run.mjs'), 'merge', f1, f1], {
      cwd: ROOT,
      stdio: 'pipe',
    }), 'trùng lát phải thất bại');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

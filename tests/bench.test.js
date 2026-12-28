// Bộ đo đọc ảnh: ảnh đã cất và công thức vẽ ảnh mới phải là một, nếu không thì con số trên ảnh mới không so được với mốc.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { decode } from '../web/js/core/codec.js';
import { BLOCKS, common, drawn, few, odd } from './bench/recipe.mjs';

test('bộ đo: công thức vẽ lại đúng 536 ảnh đã cất, con trỏ nằm trên một cây có thật', async () => {
  const saved = JSON.parse(await readFile(new URL('bench/anh/de.json', import.meta.url), 'utf8')), blocks = {};
  for (const f of BLOCKS) blocks[f] = decode(await readFile(new URL(`../web/data/btc/${f}.bin`, import.meta.url)));
  const kinds = [['la', odd], ['it', few], ['ve', drawn], ['', common]];
  for (const was of saved) {
    const [name, make] = kinds.find(([k]) => was.key.startsWith(k)), [seed, id] = was.key.slice(name.length).split('-').map(Number), now = make(blocks, seed, id);
    assert.deepEqual([now.key ?? `${seed}-${id}`, now.f, now.i, now.dpr * now.scale, now.n], [was.key, was.f, was.i, was.K, was.truth.length], was.key);
    assert.equal(now.tag, was.tag, was.key);
    assert.ok(now.cross === null || now.cross === undefined || now.bars[now.cross], `${was.key}: con trỏ ở cây ${now.cross}, ảnh chỉ có ${now.n} cây`);
  }
  assert.equal(saved.length, 536);
});

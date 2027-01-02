// 28 bài thêm vào 72 bài của tệp HTML: mỗi bài phải chứng minh nó bắt được một kiểu lệch mà các bài cũ hay bỏ sót. Tệp riêng vì phải chấm 840 chuỗi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIASES, chain } from './helpers/bit-chains.js';
import { BIT_GROUPS } from '../web/js/core/bits.js';
import { LEVELS } from '../web/js/core/bits/levels.js';
import { look } from '../web/js/core/bits/series.js';

const ROUNDS = 30, ENOUGH = 20, all = BIT_GROUPS.flatMap(g => g.tests), old = all.filter(x => x.id <= 72);
const caught = ({ id, run }, view) => (run(view) > LEVELS[id - 1] ? 0 : 1);

test('mỗi bài mới bắt được kiểu lệch của riêng nó ít nhất 20 trong 30 lần, bài cũ giỏi nhất với kiểu đó thì không tới 20', () => {
  const weak = [];
  for (const [key, rule] of Object.entries(BIASES)) {
    const id = Number(key), own = all.find(x => x.id === id), hits = new Array(old.length).fill(0); let mine = 0;
    for (let k = 0; k < ROUNDS; k++) { const view = look(chain(100 * id + k, { rule, tf: k % 2 ? 5 : 15 })); mine += caught(own, view); old.forEach((x, i) => { hits[i] += caught(x, view); }); }
    const best = Math.max(...hits);
    if (mine < ENOUGH || best >= ENOUGH) weak.push(`bài ${id} bắt ${mine}/${ROUNDS}, bài cũ giỏi nhất #${old[hits.indexOf(best)].id} bắt ${best}/${ROUNDS}`);
  }
  assert.deepEqual(weak, []);
});

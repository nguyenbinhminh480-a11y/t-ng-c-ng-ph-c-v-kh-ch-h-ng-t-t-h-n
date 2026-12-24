// Nhóm worker khi worker chết hay treo mà không báo gì.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from '../web/js/service/pool.js';

mock.timers.enable({ apis: ['setTimeout'] });
const rest = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); }, pass = async s => { for (let k = 0; k < s; k++) { mock.timers.tick(1000); await rest(); } };
let made = [], kind = [];
// kind[k]: worker thứ k làm gì. 'tốt' trả lời ngay, 'chậm' chỉ trả lời khi được gọi hỏi, 'chết' không trả lời gì nữa.
globalThis.Worker = class {
  constructor() { this.kind = kind[made.length] ?? 'tốt'; this.got = []; made.push(this); }
  terminate() { this.gone = true; }
  postMessage(m) {
    this.got.push(m);
    if (this.kind === 'chết') return;
    if (m.call) setImmediate(() => this.onmessage({ data: { call: true } }));
    else if (this.kind === 'tốt') setImmediate(() => this.onmessage({ data: { id: m.id, ok: m.args } }));
  }
};
const start = (...kinds) => { made = []; kind = kinds; return new Pool(2, { url: 'x', here: () => assert.fail('không cần tự làm') }); };

test('worker chết mà không báo: thay worker khác, việc vẫn xong', async () => {
  const p = start('chết', 'tốt', 'tốt'), all = Promise.all(['a', 'b', 'c'].map(x => p.run('scan', x)));
  await pass(40);
  assert.deepEqual(await all, ['a', 'b', 'c']);
  assert.ok(made[0].gone && !made[1].gone);
});

test('mỗi worker nhận sẵn hai việc để việc sau tải trong lúc việc trước tính, nhưng chưa đủ worker thì gọi thêm đã', async () => {
  const p = start('chậm', 'chậm'), jobs = [0, 1, 2, 3, 4].map(x => p.run('scan', x)), given = w => w.got.filter(m => !m.call).map(m => m.args);
  await rest();
  assert.deepEqual(made.map(given), [[0, 2], [1, 3]], 'chia đều, việc thứ năm phải chờ');
  made[1].onmessage({ data: { id: made[1].got[0].id, ok: 'xong' } });
  await rest();
  assert.deepEqual(made.map(given), [[0, 2], [1, 3, 4]]);
  assert.equal(await jobs[1], 'xong');
  p.stop(); for (const k of [0, 2, 3, 4]) await assert.rejects(jobs[k], { name: 'AbortError' });
});

test('worker đang bận tải hay tính lâu thì để yên, miễn là còn trả lời', async () => {
  const p = start('chậm'), job = p.run('scan', 'a');
  await pass(600);
  assert.equal(made.length, 1); assert.ok(!made[0].gone);
  made[0].onmessage({ data: { id: made[0].got[0].id, ok: 'xong' } });
  assert.equal(await job, 'xong');
  const calls = made[0].got.length; await pass(60);
  assert.equal(made[0].got.length, calls, 'hết việc thì thôi gọi');
});

test('việc nào làm treo cả hai worker thì báo lỗi, không chờ mãi', async () => {
  const p = start('chết', 'chết'), t = assert.rejects(p.run('read', 'ảnh lạ'), /quá lâu/);
  await pass(60); await t;
  assert.equal(await p.run('read', 'ảnh thường'), 'ảnh thường', 'việc sau vẫn chạy');
});

test('máy ngủ giữa chừng rồi dậy: không coi worker là đã chết', async () => {
  const p = start('chậm'), job = p.run('scan', 'a');
  await pass(12); mock.timers.tick(8 * 36e5); await rest(); await pass(3);
  assert.ok(!made[0].gone);
  p.stop(); await assert.rejects(job, { name: 'AbortError' });
});

// Nhóm worker đang chạy (web/js/pool.js): giới hạn số worker, ưu tiên việc gấp, tính tham số lúc chạy, dự phòng khi worker hỏng và huỷ sạch khi dừng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from '../web/js/pool.js';

const rest = () => new Promise(setImmediate);

function withFakeWorkers(makeBehavior, fn) {
  const prev = globalThis.Worker;
  const made = [];
  globalThis.Worker = class FakeWorker {
    constructor(url, opts) {
      this.url = url;
      this.opts = opts;
      this.got = [];
      this.terminated = false;
      this.index = made.length;
      made.push(this);
      this.behavior = makeBehavior(this);
    }
    postMessage(msg) {
      this.got.push(msg);
      this.behavior?.(this, msg);
    }
    terminate() { this.terminated = true; }
  };
  return Promise.resolve().then(() => fn(made)).finally(() => { globalThis.Worker = prev; });
}

test('Pool giới hạn số worker đúng size, tái sử dụng worker rảnh và chạy việc gấp (soon) trước hàng đợi', async () => {
  await withFakeWorkers(() => () => {}, async made => {
    const p = new Pool(2);
    const j1 = p.run('scan', 'a');
    const j2 = p.run('scan', 'b');
    const j3 = p.run('scan', 'c');
    const j4 = p.run('read', 'urgent', true);
    assert.equal(made.length, 2, 'không tạo vượt quá size worker');
    assert.deepEqual(made.map(w => w.got.map(m => m.args)), [['a'], ['b']]);

    made[0].onmessage({ data: { id: made[0].got[0].id, ok: 'done-a' } });
    assert.equal(await j1, 'done-a');
    assert.equal(made[0].got[1].args, 'urgent', 'việc soon=true phải nhảy lên đầu hàng đợi');

    made[1].onmessage({ data: { id: made[1].got[0].id, ok: 'done-b' } });
    assert.equal(await j2, 'done-b');
    assert.equal(made[1].got[1].args, 'c');

    made[0].onmessage({ data: { id: made[0].got[1].id, ok: 'done-urgent' } });
    made[1].onmessage({ data: { id: made[1].got[1].id, ok: 'done-c' } });
    assert.deepEqual([await j4, await j3], ['done-urgent', 'done-c']);
    assert.equal(made.length, 2, 'worker rảnh được dùng lại, không tạo thừa');
  });
});

test('Pool đánh giá hàm args() tại thời điểm phát việc để dùng ngưỡng điểm mới nhất và truyền mã lỗi từ worker', async () => {
  await withFakeWorkers(() => () => {}, async made => {
    const p = new Pool(1);
    let floor = 0.2;
    const j1 = p.run('scan', () => ({ floor }));
    const j2 = p.run('scan', () => ({ floor }));
    assert.equal(made[0].got[0].args.floor, 0.2);

    floor = 0.85; // ngưỡng tăng trước khi việc 2 được phát
    made[0].onmessage({ data: { id: made[0].got[0].id, ok: 'first' } });
    assert.equal(await j1, 'first');
    assert.equal(made[0].got[1].args.floor, 0.85, 'args() của việc đang đợi chỉ gọi khi phát việc');

    made[0].onmessage({ data: { id: made[0].got[1].id, error: 'Tệp hỏng', code: 'BAD_BLOCK' } });
    await assert.rejects(j2, err => err instanceof Error && err.message === 'Tệp hỏng' && err.code === 'BAD_BLOCK');
  });
});

test('worker báo onerror thì Pool chuyển việc sang chạy trực tiếp trên worker.js, xong rồi lượt sau thử worker lại', async () => {
  const sample = [100, 110, 95, 108, 108, 115, 102, 104, 104, 112, 100, 111, 111, 118, 107, 114, 114, 120, 110, 119];
  const px = Int32Array.from([...sample, ...sample]);
  const raw = { n: 10, px, idle: new Uint8Array(10) };

  let round = 0;
  await withFakeWorkers(w => (_, msg) => {
    if (round === 0) {
      let prevented = false;
      setImmediate(() => {
        w.onerror({ preventDefault() { prevented = true; } });
        assert.equal(prevented, true, 'phải gọi preventDefault trên sự kiện lỗi worker');
      });
    } else {
      setImmediate(() => w.onmessage({ data: { id: msg.id, ok: 'worker-recovered' } }));
    }
  }, async made => {
    const p = new Pool(1);
    const res = await p.run('scan', [{ raw, sample, starts: 6, keep: 2, floor: 0, aheads: [1] }]);
    assert.ok(Array.isArray(res.hits) && res.hits.length >= 1 && res.hits[0].score > 0.99, 'đường dự phòng phải trả đúng kết quả thật từ worker.js');
    assert.equal(p.broken, false, 'chạy xong đợt dự phòng phải reset broken để lượt sau thử worker lại');

    round = 1;
    assert.equal(await p.run('scan', 'next'), 'worker-recovered');
    assert.equal(made.length, 2, 'lượt sau phải tạo lại worker mới');
  });
});

test('stop() chấm dứt mọi worker đang chạy và từ chối cả việc đang xử lý lẫn việc chờ bằng AbortError', async () => {
  await withFakeWorkers(() => () => {}, async made => {
    const p = new Pool(2);
    const jobs = ['a', 'b', 'c'].map(x => p.run('scan', x));
    await rest();
    assert.equal(made.length, 2);

    p.stop();
    assert.ok(made.every(w => w.terminated), 'mọi worker phải bị terminate()');
    for (const j of jobs) await assert.rejects(j, { name: 'AbortError' });
    assert.equal(p.all.size, 0);
    assert.equal(p.queue.length, 0);
    assert.equal(p.wait.size, 0);
  });
});

const raceTimeout = (p, ms, msg) => {
  let t;
  return Promise.race([
    p,
    new Promise((_, no) => { t = setTimeout(() => no(new Error(msg)), ms); }),
  ]).finally(() => clearTimeout(t));
};

test('worker bị hệ điều hành giết ngầm (không onerror, không trả lời): hết thời gian chờ thì chấm dứt và chuyển sang chạy dự phòng', async () => {
  const sample = [100, 110, 95, 108, 108, 115, 102, 104, 104, 112, 100, 111, 111, 118, 107, 114, 114, 120, 110, 119];
  const px = Int32Array.from([...sample, ...sample]);
  const raw = { n: 10, px, idle: new Uint8Array(10) };

  await withFakeWorkers(w => (_, msg) => {
    // Worker 0 bị OS OOM-kill (im lặng hoàn toàn); worker 1 chạy sau 35ms và trả lời sau 60ms (t=95ms, sau khi worker 0 hết hạn lúc 80ms nhưng trước hạn 115ms của mình).
    if (w.index === 1) setTimeout(() => w.onmessage({ data: { id: msg.id, ok: 'sibling-ok' } }), 60);
  }, async made => {
    const p = new Pool(2, { timeoutMs: 80 });
    const stuck = p.run('scan', [{ raw, sample, starts: 6, keep: 2, floor: 0, aheads: [1] }]);
    await new Promise(r => setTimeout(r, 35));
    const healthy = p.run('scan', 'sibling');
    const [res, siblingRes] = await raceTimeout(
      Promise.all([stuck, healthy]),
      300,
      'Pool bị treo vĩnh viễn khi worker chết ngầm',
    );
    assert.equal(made[0].terminated, true, 'worker treo phải bị terminate()');
    assert.equal(made[1].terminated, false, 'worker khoẻ còn lại không bị chấm dứt oan');
    assert.ok(Array.isArray(res.hits) && res.hits[0].score > 0.99, 'việc trên worker chết phải hoàn tất qua đường dự phòng');
    assert.equal(siblingRes, 'sibling-ok', 'việc đang chạy trên worker khoẻ vẫn hoàn tất bình thường');
    assert.equal(p.wait.size, 0);
    // Tin nhắn đến muộn từ worker đã chết phải bị bỏ qua, không đẩy lại vào idle.
    made[0].onmessage?.({ data: { id: made[0].got[0].id, ok: 'late' } });
    assert.equal(p.idle.length, 1);
    assert.equal(p.idle[0], made[1]);
    p.stop();
  });
});

test('worker báo onmessageerror thì chấm dứt worker hỏng và hoàn tất việc qua đường dự phòng', async () => {
  const sample = [100, 110, 95, 108, 108, 115, 102, 104, 104, 112, 100, 111, 111, 118, 107, 114, 114, 120, 110, 119];
  const px = Int32Array.from([...sample, ...sample]);
  const raw = { n: 10, px, idle: new Uint8Array(10) };

  await withFakeWorkers(w => () => {
    setImmediate(() => w.onmessageerror?.({}));
  }, async made => {
    const p = new Pool(1, { timeoutMs: 200 });
    const res = await raceTimeout(
      p.run('scan', [{ raw, sample, starts: 6, keep: 2, floor: 0, aheads: [1] }]),
      150,
      'Pool bị treo khi gặp onmessageerror',
    );
    assert.equal(made[0].terminated, true);
    assert.ok(res.hits[0].score > 0.99);
    assert.equal(p.wait.size, 0);
  });
});

test('args() hoặc postMessage() ném lỗi chỉ từ chối việc đó, không làm treo hàng đợi hay rò rỉ worker', async () => {
  await withFakeWorkers(w => (_, msg) => {
    if (msg.args === 'uncloneable') throw new DOMException('Cannot clone', 'DataCloneError');
    setImmediate(() => w.onmessage({ data: { id: msg.id, ok: `ok:${msg.args}` } }));
  }, async () => {
    const p = new Pool(1, { timeoutMs: 200 });
    const badArgs = p.run('scan', () => { throw new RangeError('bad args'); });
    const badClone = p.run('scan', 'uncloneable');
    const good = p.run('scan', 'healthy');

    await assert.rejects(badArgs, { name: 'RangeError', message: 'bad args' });
    await assert.rejects(badClone, { name: 'DataCloneError' });
    assert.equal(await good, 'ok:healthy');
    assert.equal(p.wait.size, 0);
    assert.equal(p.idle.length, 1);
    p.stop();
  });
});

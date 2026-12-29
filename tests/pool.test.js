// Nhóm worker (web/js/service/pool.js): giới hạn số worker, ưu tiên việc gấp, tính tham số lúc giao, thay worker chết hay treo mà không báo,
// tự làm trên trang khi không có worker, và huỷ sạch khi dừng.
import test from 'node:test';
import assert from 'node:assert/strict';
import './fake-browser.js';
const { Pool } = await import('../web/js/service/pool.js');
const { run } = await import('../web/js/service/jobs.js');

const rest = () => new Promise(setImmediate);
// deep: 1: mỗi worker mỗi lúc một việc, để bài kiểm nói được chính xác việc nào ở đâu. Trang thật để mặc định, xem các bài cuối tệp.
const pool = (size, more) => new Pool(size, { url: 'x', here: async () => run, rescue: true, deep: 1, ...more });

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
    const p = pool(2);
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
    const p = pool(1);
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

test('worker báo onerror thì Pool chuyển việc sang chạy ngay trên trang bằng đúng mã của worker, xong rồi lượt sau thử worker lại', async () => {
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
    const p = pool(1);
    const res = await p.run('scan', [{ raw, sample, starts: 6, keep: 2, floor: 0, aheads: [1] }]);
    assert.ok(Array.isArray(res.hits) && res.hits.length >= 1 && res.hits[0].score > 0.99, 'đường dự phòng phải trả đúng kết quả thật từ jobs.js');
    assert.equal(p.broken, false, 'chạy xong đợt dự phòng phải reset broken để lượt sau thử worker lại');

    round = 1;
    assert.equal(await p.run('scan', 'next'), 'worker-recovered');
    assert.equal(made.length, 2, 'lượt sau phải tạo lại worker mới');
  });
});

test('stop() chấm dứt mọi worker đang chạy và từ chối cả việc đang xử lý lẫn việc chờ bằng AbortError', async () => {
  await withFakeWorkers(() => () => {}, async made => {
    const p = pool(2);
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

test('worker bị hệ điều hành giết ngầm (không onerror, không trả lời): gọi mãi không thưa thì chấm dứt và giao việc cho worker mới', async () => {
  const sample = [100, 110, 95, 108, 108, 115, 102, 104, 104, 112, 100, 111, 111, 118, 107, 114, 114, 120, 110, 119];
  const px = Int32Array.from([...sample, ...sample]);
  const raw = { n: 10, px, idle: new Uint8Array(10) };

  let releaseSibling = null;
  await withFakeWorkers(w => (_, msg) => {
    // Worker 0 bị hệ điều hành giết vì hết bộ nhớ (im lặng hoàn toàn); worker 1 bận chạy việc 'sibling' và vẫn thưa mỗi lần được gọi; worker thay thế chạy việc thật.
    if (w.index === 0) return;
    if (msg.call) setImmediate(() => w.onmessage?.({ data: { call: true } }));
    else if (msg.args === 'sibling') releaseSibling = () => w.onmessage?.({ data: { id: msg.id, ok: 'sibling-ok' } });
    else run(msg).then(ok => w.onmessage?.({ data: { id: msg.id, ok } }));
  }, async made => {
    const p = pool(2, { every: 15 });
    const stuck = p.run('scan', [{ raw, sample, starts: 6, keep: 2, floor: 0, aheads: [1] }]);
    const healthy = p.run('scan', 'sibling');
    const res = await raceTimeout(stuck, 1500, 'Pool bị treo vĩnh viễn khi worker chết ngầm');
    releaseSibling?.();
    const siblingRes = await raceTimeout(healthy, 1500, 'Worker khoẻ không hoàn tất việc sibling');
    assert.equal(made[0].terminated, true, 'worker treo phải bị terminate()');
    assert.equal(made[1].terminated, false, 'worker khoẻ còn lại không bị chấm dứt oan');
    assert.ok(Array.isArray(res.hits) && res.hits[0].score > 0.99, 'việc trên worker chết phải hoàn tất trên worker thay thế');
    assert.equal(siblingRes, 'sibling-ok', 'việc đang chạy trên worker khoẻ vẫn hoàn tất bình thường');
    assert.equal(p.wait.size, 0);
    // Tin nhắn đến muộn từ worker đã chết phải bị bỏ qua, không đưa nó trở lại nhóm.
    made[0].onmessage?.({ data: { id: made[0].got[0].id, ok: 'late' } });
    assert.deepEqual([...p.all.keys()], [made[1], made[2]]);
    assert.ok([...p.all.values()].every(w => w.jobs === 0), 'cả hai worker còn lại đều rảnh');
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
    const p = pool(1);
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
    const p = pool(1);
    const badArgs = p.run('scan', () => { throw new RangeError('bad args'); });
    const badClone = p.run('scan', 'uncloneable');
    const good = p.run('scan', 'healthy');

    await assert.rejects(badArgs, { name: 'RangeError', message: 'bad args' });
    await assert.rejects(badClone, { name: 'DataCloneError' });
    assert.equal(await good, 'ok:healthy');
    assert.equal(p.wait.size, 0);
    assert.deepEqual([...p.all.values()].map(w => w.jobs), [0], 'worker không bị bỏ, cũng không bị ghi là còn bận');
    p.stop();
  });
});

// Từ đây dùng giờ giả, để thử những khoảng chờ dài thật của trang. kinds[k]: worker thứ k làm gì. 'tốt' trả lời ngay, 'chậm' chỉ thưa khi được gọi, 'chết' không thưa gì.
const settle = async () => { for (let i = 0; i < 10; i++) await rest(); };
const pass = async (t, s) => { for (let k = 0; k < s; k++) { t.mock.timers.tick(1000); await settle(); } };
const crew = (t, kinds, fn) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return withFakeWorkers(w => (_, m) => {
    const kind = kinds[w.index] ?? 'tốt';
    if (kind === 'chết') return;
    if (m.call) setImmediate(() => w.onmessage?.({ data: { call: true } }));
    else if (kind === 'tốt') setImmediate(() => w.onmessage({ data: { id: m.id, ok: m.args } }));
  }, made => fn(new Pool(2, { url: 'x', here: () => assert.fail('không cần tự làm') }), made));
};
const given = w => w.got.filter(m => !m.call).map(m => m.args);

test('worker chết mà không báo: thay worker khác, mọi việc vẫn xong, worker còn sống thì để yên', t => crew(t, ['chết', 'tốt', 'tốt'], async (p, made) => {
  const all = Promise.all(['a', 'b', 'c'].map(x => p.run('scan', x)));
  await pass(t, 40);
  assert.deepEqual(await all, ['a', 'b', 'c']);
  assert.ok(made[0].terminated && !made[1].terminated);
}));

test('mỗi worker nhận sẵn hai việc để việc sau tải trong lúc việc trước tính, nhưng chưa đủ worker thì gọi thêm đã', t => crew(t, ['chậm', 'chậm'], async (p, made) => {
  const jobs = [0, 1, 2, 3, 4].map(x => p.run('scan', x));
  await settle();
  assert.deepEqual(made.map(given), [[0, 2], [1, 3]], 'chia đều, việc thứ năm phải chờ');
  made[1].onmessage({ data: { id: made[1].got[0].id, ok: 'xong' } });
  await settle();
  assert.deepEqual(made.map(given), [[0, 2], [1, 3, 4]]);
  assert.equal(await jobs[1], 'xong');
  p.stop(); for (const k of [0, 2, 3, 4]) await assert.rejects(jobs[k], { name: 'AbortError' });
}));

test('worker đang bận tải hay tính lâu thì để yên, miễn là còn thưa', t => crew(t, ['chậm'], async (p, made) => {
  const job = p.run('scan', 'a');
  await pass(t, 600);
  assert.equal(made.length, 1); assert.ok(!made[0].terminated);
  made[0].onmessage({ data: { id: made[0].got[0].id, ok: 'xong' } });
  assert.equal(await job, 'xong');
  const calls = made[0].got.length; await pass(t, 60);
  assert.equal(made[0].got.length, calls, 'hết việc thì thôi gọi');
}));

test('việc nào làm treo cả hai worker mà trang không được tự làm thì báo lỗi, không chờ mãi; việc sau vẫn chạy', t => crew(t, ['chết', 'chết'], async p => {
  const lost = assert.rejects(p.run('read', 'ảnh lạ'), { message: /quá lâu/, code: 'hung' });
  await pass(t, 60); await lost;
  assert.equal(await p.run('read', 'ảnh thường'), 'ảnh thường');
}));

test('máy ngủ giữa chừng rồi dậy: không coi worker là đã chết', t => crew(t, ['chậm'], async (p, made) => {
  const job = p.run('scan', 'a');
  await pass(t, 12); t.mock.timers.tick(8 * 36e5); await settle(); await pass(t, 3);
  assert.ok(!made[0].terminated);
  p.stop(); await assert.rejects(job, { name: 'AbortError' });
}));

test('bấm Dừng chỉ bỏ việc tìm: việc đọc nến đang dở thì giao lại cho worker mới', t => crew(t, ['chậm', 'chậm', 'tốt', 'tốt'], async (p, made) => {
  const find = p.run('scan', 'a'), look = p.run('cut', 'b'), wait = p.run('scan', 'c'), later = p.run('cut', 'd'); await settle();
  p.stop('scan'); for (const j of [find, wait]) await assert.rejects(j, { name: 'AbortError' });
  assert.deepEqual(await Promise.all([look, later]), ['b', 'd']); assert.ok(made[0].terminated && made[1].terminated && !made[2].terminated);
}));

test('worker đã bị stop() chấm dứt mà bắn onerror hay onmessageerror muộn thì bị bỏ qua, không đánh dấu hỏng cả nhóm', async () => {
  let fellBack = 0;
  await withFakeWorkers(w => (_, msg) => {
    if (w.index >= 2) setImmediate(() => w.onmessage?.({ data: { id: msg.id, ok: `worker:${msg.args}` } }));
  }, async made => {
    const p = pool(2, { here: async () => () => { fellBack++; return 'main-thread'; } });
    const scanJob = p.run('scan', 'a'), cut1 = p.run('cut', 'b'), cut2 = p.run('cut', 'c'), cut3 = p.run('cut', 'd');
    await rest();
    assert.equal(made.length, 2);

    p.stop('scan');
    await assert.rejects(scanJob, { name: 'AbortError' });
    // Khi stop('scan') xong: cut1 và cut2 chạy trên 2 worker mới, cut3 nằm chờ trong queue.
    // Sự kiện lỗi đến muộn từ worker cũ vừa bị terminate() phải hoàn toàn bị bỏ qua.
    made[0].onerror?.({ preventDefault() {} });
    made[1].onmessageerror?.({});

    assert.equal(p.broken, false, 'lỗi muộn từ worker đã dừng không được đánh dấu hỏng nhóm');
    assert.equal(made[1].onerror, null, 'stop() phải gỡ onerror của mọi worker cũ');
    assert.equal(made[1].onmessage, null, 'stop() phải gỡ onmessage của mọi worker cũ');
    assert.equal(made[1].onmessageerror, null, 'stop() phải gỡ onmessageerror của mọi worker cũ');
    assert.deepEqual(await Promise.all([cut1, cut2, cut3]), ['worker:b', 'worker:c', 'worker:d'], 'mọi việc còn lại phải chạy trên worker, không rơi về luồng chính');
    assert.equal(fellBack, 0, 'không được gọi đường dự phòng trên luồng chính');
    p.stop();
  });
});

test('số worker xin là 0, âm hay không phải số thì vẫn có một worker', () => {
  for (const [size, want] of [[0, 1], [-3, 1], [Number.NaN, 1], [undefined, 1], [2.9, 2], [6, 6]]) assert.equal(pool(size).size, want);
});

test('stop() khi Pool đang chạy dự phòng trên luồng chính (#alone) phải từ chối ngay việc đang chạy bằng AbortError và giữ nguyên việc khác loại', async () => {
  const prev = globalThis.Worker;
  globalThis.Worker = class BrokenWorker { constructor() { throw new Error('không tạo được worker'); } };
  try {
    // 1) #alone() đang chạy 'scan', stop('scan') phải từ chối ngay cả việc đang chạy lẫn việc chờ cùng loại, giữ lại 'cut'.
    let releaseScan;
    const ran = [];
    const p1 = new Pool(1, {
      url: 'x',
      rescue: true,
      here: async () => async ({ op, args }) => {
        ran.push(`${op}:${args}`);
        if (args === 'a') return new Promise(r => { releaseScan = () => r('stale-scan'); });
        return `ok:${args}`;
      },
    });
    const scan1 = p1.run('scan', 'a');
    const scan2 = p1.run('scan', 'b');
    const cut1 = p1.run('cut', 'c');
    while (!releaseScan) await rest();

    p1.stop('scan');
    await raceTimeout(
      Promise.all([
        assert.rejects(scan1, { name: 'AbortError' }),
        assert.rejects(scan2, { name: 'AbortError' }),
      ]),
      100,
      'stop() không từ chối ngay việc đang chạy trong #alone()',
    );

    releaseScan();
    assert.equal(await cut1, 'ok:c', 'việc khác loại (cut) phải chạy bình thường sau khi việc scan nhường');
    assert.deepEqual(ran, ['scan:a', 'cut:c']);
    assert.equal(p1.busy, false);
    assert.equal(p1.broken, false);

    // 2) #alone() đang chạy 'cut', stop('scan') chỉ bỏ 'scan' đang chờ, không huỷ hay chạy lặp 'cut'.
    let releaseCut;
    const ran2 = [];
    const p2 = new Pool(1, {
      url: 'x',
      rescue: true,
      here: async () => async ({ op, args }) => {
        ran2.push(`${op}:${args}`);
        if (args === 'c1') return new Promise(r => { releaseCut = () => r('done-cut'); });
        return `ok:${args}`;
      },
    });
    const activeCut = p2.run('cut', 'c1');
    const queuedScan = p2.run('scan', 's1');
    while (!releaseCut) await rest();

    p2.stop('scan');
    await assert.rejects(queuedScan, { name: 'AbortError' });
    releaseCut();
    assert.equal(await activeCut, 'done-cut', 'việc khác loại đang chạy trong #alone() phải hoàn tất nguyên vẹn');
    assert.deepEqual(ran2, ['cut:c1'], 'việc khác loại đang chạy không được đưa lại vào hàng đợi và chạy hai lần');

    // 3) stop() khi #alone() còn đang đợi here() nạp mã: bỏ luôn bước chạy, không gọi inputs() hay run().
    let releaseHere, calledRun = false, calledArgs = false;
    const p3 = new Pool(1, {
      url: 'x',
      here: () => new Promise(r => { releaseHere = () => r(async () => { calledRun = true; return 'never'; }); }),
    });
    const loading = p3.run('scan', () => { calledArgs = true; return 'x'; });
    while (!releaseHere) await rest();
    p3.stop('scan');
    await assert.rejects(loading, { name: 'AbortError' });
    releaseHere();
    while (p3.busy) await rest();
    assert.equal(calledArgs, false, 'không được tính đầu vào cho việc đã bị stop() trong lúc nạp here()');
    assert.equal(calledRun, false, 'không được thực thi việc đã bị stop() trong lúc nạp here()');
  } finally {
    globalThis.Worker = prev;
  }
});

test('worker không dọn bộ nhớ đệm khi việc thứ hai kết thúc sớm trong lúc việc đầu vẫn đang chạy song song', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prevSelf = globalThis.self;
  const prevFetch = globalThis.fetch;
  const prevCaches = globalThis.caches;
  const { fftCacheBytes, plan } = await import('../web/js/core/fft.js');

  /** @type {Array<Record<string, unknown>>} */
  const posted = [];
  /** @type {{ onmessage: ((ev: { data: unknown }) => Promise<void>) | null, postMessage: (msg: Record<string, unknown>) => void }} */
  const fakeSelf = {
    onmessage: null,
    postMessage(msg) { posted.push(msg); },
  };
  globalThis.self = /** @type {Window & typeof globalThis} */ (/** @type {unknown} */ (fakeSelf));
  globalThis.caches = undefined;

  /** @type {(() => void) | null} */
  let releaseFetch = null;
  globalThis.fetch = /** @type {typeof fetch} */ (() => new Promise(resolve => {
    releaseFetch = () => resolve(new Response('', { status: 404 }));
  }));

  try {
    await import('../web/js/worker.js');
    assert.equal(typeof fakeSelf.onmessage, 'function', 'worker.js phải gắn self.onmessage');

    // Nạp sẵn kế hoạch FFT để quan sát chính xác thời điểm clearJobCache() chạy.
    plan(1024);
    assert.ok(fftCacheBytes() > 0, 'bộ nhớ đệm FFT phải khác 0 trước khi chạy tác vụ');

    // Tác vụ 1 ('cut'): đang treo chờ tải khối qua fetch().
    const slowJob = fakeSelf.onmessage({
      data: { id: 1, op: 'cut', args: [{ url: 'https://example.test/btc.bin', hash: '0'.repeat(16), n: 10 }, [[0, 1]]] },
    });
    while (!releaseFetch) await rest();

    // Tác vụ 2 ('unknown'): kết thúc ngay trong lúc tác vụ 1 còn đang chạy song song (deep = 2).
    await fakeSelf.onmessage({ data: { id: 2, op: 'unknown', args: [] } });
    assert.equal(posted.some(m => m.id === 2 && typeof m.error === 'string'), true);

    // Tua vượt 30s nhàn rỗi của worker: vì tác vụ 1 chưa xong nên KHÔNG được xoá bộ nhớ đệm.
    t.mock.timers.tick(35_000);
    await settle();
    assert.ok(fftCacheBytes() > 0, 'không được dọn bộ nhớ đệm khi vẫn còn tác vụ đang chạy trong worker');

    // Kết thúc tác vụ 1 -> lúc này active về 0, qua 30s nhàn rỗi mới được dọn sạch bộ nhớ đệm.
    releaseFetch();
    await slowJob;
    assert.equal(posted.some(m => m.id === 1), true, 'tác vụ 1 phải hoàn tất trả lời');
    assert.ok(fftCacheBytes() > 0, 'chưa đủ 30s nhàn rỗi sau khi việc cuối xong thì chưa dọn');

    t.mock.timers.tick(30_000);
    await settle();
    assert.equal(fftCacheBytes(), 0, 'sau 30s nhàn rỗi kể từ lúc hết hẳn tác vụ phải giải phóng sạch bộ nhớ đệm');
  } finally {
    globalThis.self = prevSelf;
    globalThis.fetch = prevFetch;
    globalThis.caches = prevCaches;
  }
});

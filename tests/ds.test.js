// Kiểm thử cấu trúc dữ liệu thuật toán (web/js/core/ds.js): Deque O(1), TopKHeap O(log K), SpacingFilter O(1), JobGraph DAG.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Deque, JobGraph, SpacingFilter, TopKHeap } from '../web/js/core/ds.js';

const dice = seed => () => {
  seed |= 0;
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('Deque: thêm/rút hai đầu, vòng tròn qua nhiều lần mở rộng mảng khớp tuyệt đối với mảng tham chiếu', () => {
  const r = dice(101);
  const dq = new Deque();
  const ref = [];

  for (let step = 0; step < 4000; step++) {
    const op = r();
    if (op < 0.35) {
      dq.pushBack(step);
      ref.push(step);
    } else if (op < 0.65) {
      dq.pushFront(step);
      ref.unshift(step);
    } else if (op < 0.85) {
      assert.equal(dq.popFront(), ref.shift());
    } else {
      assert.equal(dq.popBack(), ref.pop());
    }
    assert.equal(dq.length, ref.length);
    assert.equal(dq.peekFront(), ref[0]);
  }
  assert.deepEqual([...dq], ref);

  dq.clear();
  assert.equal(dq.length, 0);
  assert.equal(dq.popFront(), undefined);
  assert.equal(dq.popBack(), undefined);
});

test('Deque.drain: lọc đúng phần tử cần rút và bảo toàn thứ tự FIFO ở cả hai phía', () => {
  const dq = new Deque();
  for (let i = 0; i < 40; i++) {
    if (i % 3 === 0) dq.pushFront(i);
    else dq.pushBack(i);
  }
  const snapshot = [...dq];
  const removed = dq.drain(x => x % 2 === 0);
  assert.deepEqual(removed, snapshot.filter(x => x % 2 === 0));
  assert.deepEqual([...dq], snapshot.filter(x => x % 2 !== 0));
  assert.equal(dq.length, snapshot.length - removed.length);
});

test('TopKHeap: khớp tuyệt đối lời giải sắp xếp toàn bộ trên mọi K kể cả trường hợp bằng điểm', () => {
  const r = dice(202);
  const isWorse = (a, b) => a.score < b.score || (a.score === b.score && a.i > b.i);

  for (const limit of [0, 1, 2, 5, 20, 80]) {
    for (let round = 0; round < 30; round++) {
      const heap = new TopKHeap(limit, isWorse);
      const all = [];
      for (let i = 0; i < 200; i++) {
        // Cố tình sinh nhiều điểm trùng nhau để kiểm tie-breaking theo chỉ số i.
        const item = { i, score: Math.floor(r() * 40) / 40 };
        all.push(item);
        heap.push(item);
      }
      const expected = [...all].sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit);
      assert.deepEqual(heap.toSortedArray(), expected, `limit=${limit}, round=${round}`);
      assert.equal(heap.size, expected.length);
      assert.equal(heap.full, limit > 0 && expected.length === limit);
      assert.deepEqual(heap.peek(), expected.at(-1));
    }
  }
});

test('SpacingFilter: lọc không chồng lấn O(1) khớp tuyệt đối với kiểm duyệt tuyến tính trên mọi n chẵn/lẻ và nhiều nhóm', () => {
  const r = dice(303);
  const stores = [{ asset: 'BTC' }, { asset: 'ETH' }, 'SOL', undefined];
  const tfs = ['1m', '5m', '1h', undefined];

  for (const n of [1, 2, 3, 4, 5, 19, 20, 41, 300]) {
    const gap = n / 2;
    const filter = new SpacingFilter(gap);
    const chosen = [];
    const expected = [];
    for (let k = 0; k < 400; k++) {
      const item = {
        store: stores[Math.floor(r() * stores.length)],
        tf: tfs[Math.floor(r() * tfs.length)],
        i: Math.floor(r() * 250),
      };
      const gotOk = filter.accept(item.store, item.tf, item.i);
      const wantOk = !expected.some(o => o.store === item.store && o.tf === item.tf && Math.abs(o.i - item.i) < gap);
      assert.equal(gotOk, wantOk, `n=${n}, item=${JSON.stringify(item)}`);
      if (gotOk) chosen.push(item);
      if (wantOk) expected.push(item);
    }
    assert.deepEqual(chosen, expected);
  }

  // minGap <= 0: không áp đặt khoảng cách; chỉ số không hữu hạn (NaN/Infinity) luôn bị từ chối.
  const free = new SpacingFilter(0);
  assert.equal(free.accept('BTC', '1h', 10), true);
  assert.equal(free.accept('BTC', '1h', 10), true);
  assert.equal(free.accept('BTC', '1h', Number.NaN), false);
  assert.equal(free.accept('BTC', '1h', Infinity), false);
  const strict = new SpacingFilter(5);
  assert.equal(strict.accept('BTC', '1h', Number.NaN), false);
  assert.equal(strict.accept('BTC', '1h', -Infinity), false);
});

test('JobGraph: nối phụ thuộc DAG O(V+E) và trả đủ mảng parts đúng thứ tự slot dù nút gốc xong bất kỳ', () => {
  const graph = new JobGraph();
  const r0 = { id: '1m#0' };
  const r1 = { id: '1m#1' };
  const r2 = { id: '1m#2' };
  const d5m = { id: '5m#0', tf: '5m' };
  const d15m = { id: '15m#0', tf: '15m' };
  const orphan = { id: 'orphan', tf: '1h' };

  graph.registerRoot(r0.id, r0);
  graph.registerRoot(r1.id, r1);
  graph.registerRoot(r2.id, r2);
  assert.equal(graph.addDependent(d5m, [r0.id, r1.id]), 2);
  assert.equal(graph.addDependent(d15m, [r0.id, r1.id, r2.id, 'missing']), 3);
  assert.equal(graph.addDependent(orphan, ['missing']), 0);

  // Hoàn tất r1 trước r0 và r2: chưa nút nào đủ đầu vào.
  assert.deepEqual(graph.complete(r1, dep => `${dep.tf}:from-1`), []);
  // Hoàn tất r0: d5m đủ cả 2 slot theo đúng thứ tự [0, 1]; d15m vẫn thiếu r2.
  const afterR0 = graph.complete(r0, dep => `${dep.tf}:from-0`);
  assert.equal(afterR0.length, 1);
  assert.equal(afterR0[0].node, d5m);
  assert.deepEqual(afterR0[0].parts, ['5m:from-0', '5m:from-1']);
  // Hoàn tất r2: d15m nhận đủ 3 nút gốc hiện hữu đúng vị trí [0, 1, 2].
  const afterR2 = graph.complete(r2, dep => `${dep.tf}:from-2`);
  assert.equal(afterR2.length, 1);
  assert.equal(afterR2[0].node, d15m);
  assert.deepEqual(afterR2[0].parts.slice(0, 3), ['15m:from-0', '15m:from-1', '15m:from-2']);
  // Gọi complete lần nữa trên cùng nút gốc trả rỗng (đã dọn cạnh).
  assert.deepEqual(graph.complete(r0, () => 'dup'), []);
});

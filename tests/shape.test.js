// Dáng nến: nhận đúng từng dáng, và đoạn sai dáng không được đứng trên đoạn đúng dáng.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TINY, BIG, UP, DOWN, SOLID, ENGULF, INSIDE, HAMMER, STAR, looks, banned, clashes, against, unlike } from '../web/js/core/shape.js';
import { scan } from '../web/js/core/match.js';
import { prepare } from '../web/js/core/score.js';
import { clashes as judge, shapes, named } from './oracle.js';

const NAMES = { doji: TINY, lớn: BIG, đặc: SOLID, 'nhấn chìm': ENGULF, 'nằm trong': INSIDE, búa: HAMMER, 'sao băng': STAR, tăng: UP, giảm: DOWN };
const say = f => Object.keys(NAMES).filter(k => f & NAMES[k]).join(', ');
const shapeName = f => [ // như named() của oracle.js, nhưng đọc từ cờ của core/shape.js
  f & ENGULF && `nhấn chìm ${f & UP ? 'tăng' : 'giảm'}`, f & INSIDE && 'nằm trong nến trước', f & TINY && 'doji',
  f & BIG ? 'thân rất lớn' : f & SOLID && 'thân lớn', f & HAMMER && 'râu dưới dài', f & STAR && 'râu trên dài',
].filter(Boolean).join(', ') || 'bình thường';
// Nến nền: biên độ 100, thân 50, để biên độ trung bình của đoạn xấp xỉ 100.
const FILL = [[1000, 1075, 975, 1050], [1050, 1125, 1025, 1100], [1100, 1125, 1025, 1050], [1050, 1075, 975, 1000]], plain = [...FILL, ...FILL];
const last = (...tail) => looks([...plain, ...tail].flat(), 0, plain.length + tail.length).at(-1);
const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// Nến nhỏ toàn số nguyên bé: rất nhiều ca nằm đúng ranh giới của các định nghĩa.
const tiny = (n, r) => { let p = 50; return Array.from({ length: n }, () => { const o = p + Math.floor(r() * 3) - 1, c = o + Math.floor(r() * 21) - 10; p = c; return [o, Math.max(o, c) + Math.floor(r() * 8), Math.min(o, c) - Math.floor(r() * 8), c]; }).flat(); };

test('gọi đúng tên từng dáng nến dựng tay', () => {
  for (const [name, ...candles] of [
    ['doji, tăng', [1000, 1040, 960, 1004]],
    ['doji, búa, tăng', [1000, 1012, 900, 1010]],
    ['doji, sao băng, tăng', [1000, 1110, 992, 1008]],
    ['nhấn chìm, giảm', [1000, 1030, 990, 1025], [1027, 1035, 985, 996]],
    ['lớn, đặc, nhấn chìm, tăng', [1000, 1110, 990, 1100]],
    ['nằm trong, giảm', [1000, 1110, 990, 1100], [1060, 1080, 1040, 1050]],
    ['giảm', [1000, 1200, 900, 1040], [1050, 1100, 950, 990]], // thân nhấn chìm thân mà râu lại nằm gọn trong nến trước: không gọi là gì cả
  ]) assert.equal(say(last(...candles)), name);
});

test('mỗi cây một tên, đúng với lời giải viết lại trong oracle.js: nhấn chìm không thành nằm trong, doji không thành nến lớn', () => {
  const r = dice(21), seen = new Set();
  for (let round = 0; round < 3000; round++) {
    const n = 5 + Math.floor(r() * 16), a = tiny(n, r), want = shapes(a).map(named), got = [...looks(a, 0, n)].map(shapeName);
    assert.deepEqual(got, want); got.forEach(s => seen.add(s));
  }
  for (const s of ['bình thường', 'doji', 'thân lớn', 'thân rất lớn', 'nhấn chìm tăng, thân rất lớn', 'nhấn chìm giảm, thân rất lớn', 'nằm trong nến trước', 'nằm trong nến trước, doji', 'râu dưới dài', 'doji, râu trên dài']) assert.ok(seen.has(s), s);
  for (const s of seen) assert.doesNotMatch(s, /nhấn chìm.*nằm trong|doji.*thân|râu dưới.*râu trên/);
});

test('đổi mức giá hay đơn vị thì dáng không đổi; lật ngược chart thì tăng thành giảm, búa thành sao băng, còn nhấn chìm vẫn là nhấn chìm', () => {
  const px = tiny(400, dice(3)), was = [...looks(px, 0, 400)];
  assert.deepEqual([...looks(px.map(v => 1e9 + 7 * v), 0, 400)], was);
  const flip = f => (f & ~(UP | DOWN | HAMMER | STAR)) | (f & UP ? DOWN : 0) | (f & DOWN ? UP : 0) | (f & HAMMER ? STAR : 0) | (f & STAR ? HAMMER : 0);
  assert.deepEqual([...looks(px.map((v, j) => -px[j - (j & 3) + [0, 2, 1, 3][j & 3]]), 0, 400)], was.map(flip));
});

test('số nến sai dáng đúng như định nghĩa viết lại trong oracle.js, kể cả những ca nằm đúng ranh giới', () => {
  const r = dice(8), seen = {};
  for (let round = 0; round < 4000; round++) {
    const n = 5 + Math.floor(r() * 12), a = tiny(n, r), b = tiny(n, r), px = Int32Array.from([...tiny(3, r), ...b]);
    const want = judge(a, b), marks = looks(a, 0, n), got = looks(b, 0, n);
    assert.equal(clashes(banned(marks), px, 3), want);
    assert.equal(marks.reduce((s, f, k) => s + against(f, got[k]), 0), want);
    assert.deepEqual(unlike(a, b, n), [...marks.keys()].filter(k => against(marks[k], got[k]))); // những nến được chỉ ra trên hình kết quả
    assert.equal(judge(b, a), want, 'nói ngược là chuyện của cả hai bên');
    assert.equal(judge(a, a), 0, 'không đoạn nào nói ngược với chính nó');
    seen[want] = (seen[want] ?? 0) + 1;
  }
  assert.ok(Object.keys(seen).length > 5, 'dữ liệu thử phải đủ kiểu');
});

test('đoạn có nhấn chìm đứng trên đoạn giống hơn về đường giá nhưng chỗ đó lại là nến nằm trong', () => {
  const sample = [[1000, 1040, 990, 1030], [1030, 1070, 1020, 1060], [1060, 1066, 1010, 1020], [1018, 1090, 1010, 1085], [1085, 1130, 1075, 1120], [1120, 1150, 1100, 1140]].flat();
  const right = sample.map((v, j) => v + [0, 22, -22, 0][j & 3]); // râu nào cũng dài hơn mẫu, nhưng nến thứ tư vẫn nhấn chìm
  const wrong = [...sample]; wrong.splice(12, 4, 1022, 1064, 1012, 1058); // nến thứ tư co lại, nằm gọn trong nến thứ ba
  assert.ok(looks(sample, 0, 6)[3] & ENGULF && looks(right, 0, 6)[3] & ENGULF && looks(wrong, 0, 6)[3] & INSIDE);
  const flat = Array.from({ length: 40 }, () => 1100), px = Int32Array.from([...flat, ...wrong, ...flat, ...right, ...flat]), block = { n: px.length / 4, px, idle: new Uint8Array(px.length / 4) }, q = prepare(sample);
  const order = x => scan(x, block, block.n, 2).map(h => ({ 10: 'sai dáng', 26: 'đúng dáng' })[h.i] ?? `chỗ khác ${h.i}`);
  assert.deepEqual([order({ ...q, fine: 1e-9 })[0], order(q)[0]], ['sai dáng', 'đúng dáng'], 'không trừ điểm thì đoạn sai dáng thắng');
});

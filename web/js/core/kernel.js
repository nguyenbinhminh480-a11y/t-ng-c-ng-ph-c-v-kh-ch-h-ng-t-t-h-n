// Nhân WebAssembly SIMD: giải mã khối và sàng các đoạn. Mã nguồn và lý lẽ về sai số: tools/kernel/scan.c.
// Trình duyệt không chạy được thì kernel() cho null và JavaScript làm thay, chậm hơn mà kết quả y hệt: bài kiểm nào cũng chạy cả hai đường.
import { ONE, PAIR, SIGN, header, place } from './codec.js';
import { SIZE, forward } from './fft.js';
import { CODE } from './kernel-code.js';
import { CTX_LEN } from './score.js';

const TW = 0, KP = 1, KS = 2, MP = 3, MS = 4, EDGE = 5, AT = 6, MOST = 7, NEXT = 8, KIND = 9, AIM = 10; // số hiệu các ô nhớ của nhân
const FEW = 4, LONGEST = 512, WIDE = LONGEST + 4; // như trong scan.c
const ORDER = Int32Array.from({ length: SIZE }, (_, k) => (k & ~15) | (k & 3) << 2 | (k >> 2 & 3)); // chỗ của tần số trong phổ của nhân, so với fft.js
const LARGE = 300_000, SPARE = 55e5; // chỗ xin trước: khối lớn nhất kèm nến mới, và chỗ tạm lúc giải nén
const even = x => (x + 15) & ~15;

const code = () => Uint8Array.from(atob(CODE), c => c.charCodeAt(0));
export const able = () => { try { return WebAssembly.validate(code()); } catch { return false; } }; // trình duyệt này có chạy được nhân không
let job;
export const kernel = () => job ??= make().catch(() => null); // dùng chung cho cả worker
export async function make() {
  const { instance } = await WebAssembly.instantiate(code());
  return new Kernel(instance.exports);
}

class Kernel {
  #run; #px; #aim; #now; // hàm của nhân, chỗ để khối, mẫu đang nạp, khối đang nạp
  constructor(run) {
    this.#run = run;
    this.#px = even(run.heap()) + 16;
    this.#room(this.#px + 17 * LARGE + SPARE);
    const tw = this.#floats(TW, 6 * 340);
    for (let q = SIZE / 4, at = 0; q >= 4; q >>= 2) for (const m of [1, 2, 3]) {
      for (let k = 0; k < q; k++) { const a = Math.PI * m * k / (2 * q); tw[at + k] = Math.cos(a); tw[at + q + k] = Math.sin(a); }
      at += 2 * q;
    }
    [ONE, SIGN, PAIR].forEach(([least, bits], k) => { const to = this.#ints(KIND, 3 * 480).subarray(480 * k); least.forEach((v, s) => { to[2 * s] = v; to[2 * s + 1] = bits[s]; }); });
  }
  #room(bytes) { const { memory } = this.#run, lack = bytes - memory.buffer.byteLength; if (lack > 0) memory.grow(Math.ceil(lack / 65536)); }
  // Bộ nhớ lớn lên thì mọi cửa sổ cũ nhìn vào nó đều hỏng, nên lần nào dùng cũng mở lại.
  #floats(slot, n) { return new Float32Array(this.#run.memory.buffer, this.#run.slot(slot), n); }
  #ints(slot, n) { return new Int32Array(this.#run.memory.buffer, this.#run.slot(slot), n); }

  // Khối đang nằm trong bộ nhớ của nhân. px và idle là cửa sổ nhìn vào đó, chỉ dùng được cho tới khi nạp khối khác.
  #open(n, quiet) {
    const { buffer } = this.#run.memory, px = new Int32Array(buffer, this.#px, 4 * n);
    this.#run.block(this.#px, quiet, n); this.#now = px;
    return { n, px, idle: new Uint8Array(buffer, quiet, n), kernel: this };
  }
  #mine({ px }) { if (px !== this.#now) throw new Error('Khối này không còn trong bộ nhớ của nhân'); }

  // Như unpack trong codec.js, ra khối nằm sẵn trong bộ nhớ của nhân.
  unpack(words) {
    const f = header(words), { n, live, S, R, W, T, map } = f, quiet = this.#px + 16 * (n + 4), run = this.#run;
    const file = even(quiet + n + 16), tables = even(file + words.byteLength + 8), maps = tables + T.byteLength, room = even(maps + map.byteLength), body = room + 4 * live, up = body + 4 * live;
    this.#room(up + 4 * live);
    const { buffer } = run.memory, inside = view => file + view.byteOffset - words.byteOffset;
    for (const [to, from] of [[file, words], [tables, T], [maps, map]]) new Int32Array(buffer, to, from.length).set(from);
    run.begin(S[0], S[2], inside(W) + 2 * S[1], inside(R), tables, maps);
    run.ranges(live, room); run.within(live, room, body, 1); run.within(live, room, up, 0);
    for (const { at, end, close, unit } of f.steps) run.gaps(body, up, room, at, end, close, unit, this.#px);
    place(f, run.state(), new Int32Array(buffer, this.#px, 4 * n), new Uint8Array(buffer, quiet, n).fill(0));
    return this.#open(n, quiet);
  }
  // Như join trong candles.js: đưa một khối vào bộ nhớ của nhân, nối thêm phần nến mới nếu có.
  hold(block, tail) {
    const { n, idle } = block, all = n + (tail?.idle.length ?? 0), quiet = this.#px + 16 * (all + 4), from = idle.byteOffset, here = block.px === this.#now;
    this.#room(quiet + all + 16);
    const { buffer } = this.#run.memory, px = new Int32Array(buffer, this.#px, 4 * all), out = new Uint8Array(buffer, quiet, all);
    if (here) new Uint8Array(buffer).copyWithin(quiet, from, from + n); else { px.set(block.px); out.set(idle); }
    if (tail) { px.set(tail.px, 4 * n); out.set(tail.idle, n); }
    return this.#open(all, quiet);
  }

  // Nạp mẫu: phổ của từng cột (tính bằng số thực 64 bit rồi mới rút gọn), đỉnh của từng phổ, và thân cỡ nào thì sai dáng ở từng nến.
  #load(q, quiet) {
    if (q === this.#aim) return;
    const { n, path, shape, body, fine } = q;
    this.#run.sample(n, quiet, fine);
    this.#aim = q;
    if (n <= FEW) {
      const { geo, weight, amp, rel } = q, aim = this.#floats(AIM, 36).fill(0);
      aim.set(path); aim.set(shape, 16); if (geo) aim.set(geo, 28);
      aim.set([weight, amp / 2, rel * n / CTX_LEN, ...amp && rel ? [0.55, 0.45] : amp ? [1, 0] : [0, 1]], 31);
      return;
    }
    const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
    const spectrum = (slot, tops, cols) => cols.forEach((value, j) => {
      re.fill(0); im.fill(0);
      for (let k = 0; k < n; k++) re[k] = value(k);
      forward(re, im);
      const a = this.#floats(slot, 2 * SIZE * (j + 1)).subarray(2 * SIZE * j);
      let top = 0;
      for (let f = 0; f < SIZE; f++) { a[ORDER[f]] = re[f] / SIZE; a[SIZE + ORDER[f]] = -im[f] / SIZE; top = Math.max(top, re[f] * re[f] + im[f] * im[f]); }
      this.#floats(tops, j + 1)[j] = Math.sqrt(top);
    });
    // Đường giá viết theo năm cột của nhân: đóng, thân, đỉnh thân - đóng, râu trên, râu dưới. Trừ cột đóng, cột nào cũng nhỏ nên sai số nhỏ.
    const [o, h, l, c] = [0, 1, 2, 3].map(j => k => path[4 * k + j]);
    spectrum(KP, MP, [k => o(k) + h(k) + l(k) + c(k), k => -o(k) - l(k), k => h(k) - l(k), h, k => -l(k)]);
    spectrum(KS, MS, [0, 1, 2].map(j => k => shape[3 * k + j]));
    const edge = this.#floats(EDGE, 3 * WIDE).fill(-Infinity, 0, WIDE).fill(Infinity, WIDE, 2 * WIDE).fill(-1, 2 * WIDE);
    body.at.forEach((k, j) => { edge[k] = body.low[j]; edge[WIDE + k] = body.high[j]; edge[2 * WIDE + k] = body.bare[j]; });
  }

  fits(n) { return n <= LONGEST; } // mẫu dài hơn thì để JavaScript sàng
  // Với mỗi đoạn bắt đầu trong [first, last) có thể vượt ngưỡng: gọi offer(vị trí, chặn trên của điểm). offer trả về ngưỡng mới nhất.
  // Chặn trên là Infinity khi nhân không biết: đoạn gần như phẳng, tới mức sai số không còn nhỏ so với chính nó, hoặc đầu dãy chưa đủ nến đứng trước.
  sift(q, block, first, last, quiet, cut, offer) {
    this.#mine(block); this.#load(q, quiet);
    // Đầu dãy chưa đủ CTX_LEN nến đứng trước: brief() trong scan.c lọc theo 14 ô BAR (còn giữ giá của khối trước)
    // trước khi đặt chặn trên Infinity, nên cắt nhầm khi ngưỡng cao. Tính thẳng đoạn đầu này trước khi vào nhân.
    if (q.n <= FEW && q.rel > 0 && first < CTX_LEN) {
      const stop = Math.min(last, CTX_LEN), { idle } = block;
      for (let i = first; i < stop; i++) {
        let bad = 0;
        for (let j = 0; j < q.n; j++) bad += idle[i + j];
        if (bad <= quiet) cut = offer(i, Infinity);
      }
      first = stop;
    }
    for (let from = first; from < last; from = this.#ints(NEXT, 1)[0]) {
      const got = this.#run.sieve(from, last, cut), at = this.#ints(AT, got), most = this.#floats(MOST, got);
      for (let k = 0; k < got; k++) cut = offer(at[k], most[k]);
    }
  }
}

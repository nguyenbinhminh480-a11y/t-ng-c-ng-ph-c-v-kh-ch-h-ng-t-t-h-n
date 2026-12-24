// Nhân WebAssembly SIMD: giải mã khối, sàng các đoạn, đếm mốc để so. Mã nguồn và lý lẽ về sai số: tools/kernel/scan.c.
// Trình duyệt không chạy được thì kernel() cho null và JavaScript làm thay, chậm hơn mà kết quả y hệt: bài kiểm nào cũng chạy cả hai đường.
import { count } from './candles.js';
import { SIZE, forward } from './fft.js';
import { CODE } from './kernel-code.js';

const TW = 0, KP = 1, KS = 2, MP = 3, MS = 4, EDGE = 5, AT = 6, MOST = 7, NEXT = 8; // số hiệu các ô nhớ của nhân
const ORDER = Int32Array.from({ length: SIZE }, (_, k) => (k & ~15) | (k & 3) << 2 | (k >> 2 & 3)); // chỗ của tần số trong phổ của nhân, so với fft.js
const LARGE = 300_000, FILE = 4e6; // chỗ xin trước: khối lớn nhất kèm nến mới, và tệp đã giải nén

let job;
export const kernel = () => job ??= make().catch(() => null); // dùng chung cho cả worker
export async function make() {
  const { instance } = await WebAssembly.instantiate(Uint8Array.from(atob(CODE), c => c.charCodeAt(0)));
  return new Kernel(instance.exports);
}

class Kernel {
  #run; #px; #aim; #now; // hàm của nhân, chỗ để khối, mẫu đang nạp, khối đang nạp
  constructor(run) {
    this.#run = run;
    this.#px = (run.heap() + 31) & ~15;
    this.#room(this.#px + 17 * LARGE + FILE);
    const tw = this.#floats(TW, 6 * 340);
    for (let q = SIZE / 4, at = 0; q >= 4; q >>= 2) for (const m of [1, 2, 3]) {
      for (let k = 0; k < q; k++) { const a = Math.PI * m * k / (2 * q); tw[at + k] = Math.cos(a); tw[at + q + k] = Math.sin(a); }
      at += 2 * q;
    }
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

  // Như decodeRaw trong candles.js.
  decode(raw, unit = 1) {
    const n = count(raw), quiet = this.#px + 16 * (n + 4), file = (quiet + n + 31) & ~15;
    if (!n) throw new Error('Tệp nến bị hỏng');
    this.#room(file + raw.length + 16);
    new Uint8Array(this.#run.memory.buffer).set(raw, file);
    if (this.#run.decode(file, raw.length, unit, this.#px, quiet) !== n) throw new Error('Tệp nến bị hỏng');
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
    const { n, path, shape, body, fine } = q, re = new Float64Array(SIZE), im = new Float64Array(SIZE);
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
    const edge = this.#floats(EDGE, 3 * 304).fill(-Infinity, 0, 304).fill(Infinity, 304, 608).fill(-1, 608);
    body.at.forEach((k, j) => { edge[k] = body.low[j]; edge[304 + k] = body.high[j]; edge[608 + k] = body.bare[j]; });
    this.#run.sample(n, quiet, fine);
    this.#aim = q;
  }

  // Với mỗi đoạn bắt đầu trong [0, last) có thể vượt ngưỡng: gọi offer(vị trí, chặn trên của điểm). offer trả về ngưỡng mới nhất.
  // Chặn trên là Infinity khi đoạn gần như phẳng, tới mức sai số không còn nhỏ so với chính nó.
  sift(q, block, last, quiet, cut, offer) {
    this.#mine(block); this.#load(q, quiet);
    for (let from = 0; from < last; from = this.#ints(NEXT, 1)[0]) {
      const got = this.#run.sieve(from, last, cut), at = this.#ints(AT, got), most = this.#floats(MOST, got);
      for (let k = 0; k < got; k++) cut = offer(at[k], most[k]);
    }
  }
  // Như rises trong match.js.
  rises(block, starts, ahead) {
    this.#mine(block);
    const both = BigInt.asUintN(64, this.#run.rises(block.n, Math.min(starts, block.n), ahead));
    return [Number(both & 0xffffffffn), Number(both >> 32n)];
  }
}

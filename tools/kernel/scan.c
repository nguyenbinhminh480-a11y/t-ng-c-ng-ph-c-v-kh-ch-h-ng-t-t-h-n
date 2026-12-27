// Nhân tính toán của một lượt quét, dịch sang WebAssembly SIMD bằng tools/kernel/build.mjs. Hai việc: giải mã tệp nến, sàng các đoạn.
// Nhân chỉ SÀNG: với mỗi đoạn nó đưa ra một chặn trên của điểm, đoạn nào chặn trên không vượt ngưỡng thì bỏ. Điểm thật của những đoạn
// còn lại do web/js/core/score.js tính, nên có nhân hay không thì danh sách cuối cùng vẫn y hệt nhau.
//
// Mẫu 1 đến 4 nến được so thẳng, xem brief(). Từ 5 nến trở lên thì tích của mẫu với mọi đoạn là phép tích chập, tính bằng biến đổi
// Fourier N điểm trên số thực 32 bit, bốn số một lúc. N là 1024 hay 4096, JavaScript chọn theo độ dài của mẫu. Lớn hơn nữa thì vô ích:
// giá trong một khúc 16384 nến trôi quá xa, sai số tính theo cả khúc lớn tới mức hàng chục nghìn đoạn lọt qua thay vì vài trăm.
// Sai số có chặn chứng minh được: một phép biến đổi 2^t điểm sai không quá t·(u + 4u·√2) phần của chuẩn, u = 2^-24
// (Higham, Accuracy and Stability of Numerical Algorithms, định lý 24.2). Đi, nhân, về cộng lại dưới 9e-7·t; ở đây lấy eps = 1e-6·t.
// Tổng dồn tính bằng số thực 64 bit: số nguyên đúng tuyệt đối tới 2^53, quá mức đó thì xem dust().
//
// JavaScript (web/js/core/kernel.js) lo bộ nhớ: khối nến, phổ của mẫu, hệ số xoay. Trước PX phải có chỗ cho một nến, sau PX và idle cho bốn.
#include <wasm_simd128.h>

typedef signed int i32; typedef unsigned int u32; typedef unsigned short u16; typedef unsigned char u8; typedef unsigned long long u64; typedef float f32; typedef double f64; typedef v128_t v;
#define TOP 4096    // cỡ biến đổi lớn nhất; mẫu phải ngắn hơn chừng này, dài tới đâu thì JavaScript quyết định
#define PIECE 1024  // so thẳng thì đi từng khúc chừng này nến
#define ROW __attribute__((aligned(16))) f32
#define API(name) __attribute__((export_name(name)))
#define COLS 5
#define MARKED 512  // mẫu dài hơn chừng này thì không xét dáng từng nến nữa (fine trong score.js bằng 0)
#define FEW 4       // mẫu tới chừng này nến thì so thẳng
#define CTX 14      // số nến liền trước dùng làm thước đo to nhỏ, như trong score.js

#define F wasm_f32x4_splat
#define L(p) wasm_v128_load(p)
#define S(p, x) wasm_v128_store(p, x)
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define AND wasm_v128_and
#define OR wasm_v128_or

extern u8 __heap_base;
static i32 *PX; static u8 *IDLE; static i32 total;         // khối đang quét
static i32 n, max_idle; static f32 fine;                   // mẫu: số nến, số nến im tối đa, mức trừ một nến sai dáng
static i32 N = 1024; static f32 eps;                       // cỡ biến đổi đang dùng, và sai số của nó
static ROW TW[2 * TOP];                                     // hệ số xoay, tầng lớn trước: cỡ N bắt đầu từ chỗ 2·(TOP - N). JavaScript điền
static ROW KP[2 * COLS * TOP], KS[2 * 3 * TOP]; static f32 MP[COLS], MS[3]; // phổ của mẫu với đường giá, với thân và râu; và đỉnh của từng phổ
static ROW X[2 * COLS * TOP], ZP[2 * TOP], ZS[2 * TOP];     // năm cột của hai khúc: đóng, thân, phần đỉnh thân trên giá đóng, râu trên, râu dưới
static __attribute__((aligned(16))) f64 SUM[2 * TOP + 16], SQ[2 * TOP + 16], EN[2 * TOP + 16], RANGE[2 * TOP + 16]; static i32 QUIET[2 * TOP + 16]; // tổng dồn
static ROW BODY[2 * TOP + 16]; // thân nến, bản để dành vì phép biến đổi ghi đè lên X
// Hai khúc (hay phần thực và phần ảo) của mỗi cột nằm sát nhau theo cỡ đang dùng, để cỡ nhỏ khỏi trải ra khắp bộ nhớ đệm.
#define COL(a, j, s) ((a) + (2 * (j) + (s)) * N)
#define OF(a, s) ((a) + (s) * (N + 8))
static ROW EDGE[3][MARKED + 4]; // với từng nến của mẫu: sai dáng khi thân <= EDGE[0]·u, >= EDGE[1]·u hay |thân| <= EDGE[2]·u, u là biên độ trung bình của đoạn
static i32 AT[2 * TOP]; static f32 MOST[2 * TOP]; static i32 next;

API("heap") u32 heap(void) { return (u32)&__heap_base; }
API("sample") void sample(i32 len, i32 quiet, f32 cost, i32 size) { n = len; max_idle = quiet; fine = cost; N = size; eps = 1e-6f * (31 - __builtin_clz(size)); }
API("block") void block(i32 *px, u8 *idle, i32 count) { PX = px; IDLE = idle; total = count; }

/* ---------- giải mã tệp nến ---------- */
// Định dạng tệp và phần đọc đầu tệp ở web/js/core/codec.js; ba hàm dưới đây là ba vòng lặp cùng tên ở đó, từng phép tính một.
#define CAP ((1 << 22) - 1)
typedef struct { i32 least, bits; } Kind; // của mỗi ký hiệu: số nhỏ nhất của mức, và số bit lẻ
static Kind KIND[3][240];                  // ONE, SIGN, PAIR trong codec.js, JavaScript điền
static u32 state, bit; static const u16 *word; static const u8 *BITS; static const i32 *T, *MAP;
static i32 mean, edge;                     // gaps() phải nhớ hai số này từ quãng bước giá này sang quãng sau
API("begin") void begin(u32 x, u32 at, const u16 *words, const u8 *bits, const i32 *tables, const i32 *map) { state = x; bit = at; word = words; BITS = bits; T = tables; MAP = map; mean = edge = 0; }
API("state") u32 now(void) { return state; }

static inline i32 rank(u32 a) { i32 k = 29 - __builtin_clz(a | 4); return (k << 2) + (a >> k); } // level() trong codec.js
#define SYMBOL(map, about) ({ const u32 e = T[(map)[about] + (x & 1023)]; x = (e >> 20) * (x >> 10) + (e >> 8 & 4095); const i32 z = (i32)(x - 32768) >> 31; x = x << (z & 16) | (*w & z); w -= z; e & 255; })
#define SPARE(k) ({ const u32 b = ((const struct { u64 v; } __attribute__((packed, aligned(1))) *)(BITS + (at >> 3)))->v >> (at & 7) & ((1u << (k)) - 1); at += (k); b; })
#define OPEN u32 x = state, at = bit; const u16 *w = word
#define SHUT state = x; bit = at; word = w

API("ranges") void ranges(i32 count, i32 *out) {
  OPEN; i32 fast = 0, mid = 0, slow = 0;
  for (i32 i = 0; i < count; i++) {
    const Kind k = KIND[0][SYMBOL(MAP, rank((9 * fast + 5 * mid + (slow << 1)) >> 4))];
    out[i] = k.least + SPARE(k.bits);
    const i32 r = (k.least < CAP ? k.least : CAP) << 4; fast += (r - fast) >> 2; mid += (r - mid) >> 4; slow += (r - slow) >> 6;
  }
  SHUT;
}
API("within") void within(i32 count, i32 *room, i32 *out, i32 sign) {
  OPEN; const Kind *kind = KIND[sign ? 1 : 2]; const i32 *map = MAP + (sign ? 120 : 240);
  for (i32 i = 0; i < count; i++) {
    const i32 v = room[i]; const Kind k = kind[SYMBOL(map, rank(v))]; const u32 b = SPARE(k.bits);
    const i32 d = (k.least >> 1) + (i32)(b >> sign), y = d + ((v - (d << 1)) & -(k.least & 1)), g = -(i32)(b & sign);
    out[i] = (y ^ g) - g; room[i] = v - y;
  }
  SHUT;
}
API("gaps") void gaps(const i32 *body, const i32 *up, const i32 *down, i32 from, i32 to, i32 close, i32 unit, i32 *px) {
  OPEN; i32 m = mean, s = edge; const i32 *map = MAP + 360;
  for (i32 i = from; i < to; i++) {
    const Kind k = KIND[2][SYMBOL(map, rank(m) + (s & 1) * 120)];
    const i32 a = k.least >> 1, g = a + (i32)SPARE(k.bits), f = -(k.least & 1) ^ s >> 31, o = close + ((g ^ f) - f), t = body[i], c = o + t, h = (t > 0 ? c : o) + up[i], b = (t < 0 ? c : o) - down[i];
    px[4 * i] = o * unit; px[4 * i + 1] = h * unit; px[4 * i + 2] = b * unit; px[4 * i + 3] = c * unit;
    m += (((a < CAP ? a : CAP) << 4) - m) >> 3; s = (c == b) - (c == h); close = c;
  }
  mean = m; edge = s;
  SHUT;
}

/* ---------- gộp khung ---------- */
// Vòng lặp của fold() trong web/js/core/frame.js, cho khối đang giữ: count nến ra, nến đầu gộp tới nến head, mỗi nến sau thêm many nến.
API("fold") void fold(i32 head, i32 many, i32 count, i32 *out, u8 *quiet) {
  for (i32 i = 0, next = head; count--; next += many, out += 4) {
    const i32 end = next < total ? next : total;
    while (i < end - 1 && IDLE[i]) i++;
    const i32 *p = PX + 4 * i, open = *p; v x = L(p), top = x, low = x; *quiet++ = IDLE[i];
    for (i = end, p += 4; p < PX + 4 * end; p += 4) { x = L(p); top = wasm_i32x4_max(top, x); low = wasm_i32x4_min(low, x); }
    S(out, wasm_i32x4_replace_lane(wasm_i32x4_shuffle(wasm_i32x4_shuffle(top, low, 1, 1, 6, 6), x, 0, 1, 2, 7), 0, open));
  }
}

/* ---------- biến đổi Fourier N điểm, cơ số 4 ---------- */
// Thứ tự ra của forward đảo lộn (đảo chữ số, và chuyển vị trong từng nhóm 16), inverse nhận đúng thứ tự đó nên không phải xếp lại.
#define TURN(a, b, c, d) { v t0 = wasm_i32x4_shuffle(a, b, 0, 4, 1, 5), t1 = wasm_i32x4_shuffle(a, b, 2, 6, 3, 7), t2 = wasm_i32x4_shuffle(c, d, 0, 4, 1, 5), t3 = wasm_i32x4_shuffle(c, d, 2, 6, 3, 7); \
  a = wasm_i32x4_shuffle(t0, t2, 0, 1, 4, 5); b = wasm_i32x4_shuffle(t0, t2, 2, 3, 6, 7); c = wasm_i32x4_shuffle(t1, t3, 0, 1, 4, 5); d = wasm_i32x4_shuffle(t1, t3, 2, 3, 6, 7); }

static void forward(f32 *re, f32 *im) {
  const f32 *w = TW + 2 * (TOP - N);
  for (int q = N / 4; q >= 4; w += 6 * q, q >>= 2) for (int s = 0; s < N; s += 4 * q) for (int k = 0; k < q; k += 4) {
    f32 *ra = re + s + k, *ia = im + s + k, *rb = ra + q, *ib = ia + q, *rc = rb + q, *ic = ib + q, *rd = rc + q, *id = ic + q;
    v a = L(ra), A = L(ia), b = L(rb), B = L(ib), c = L(rc), C = L(ic), d = L(rd), D = L(id);
    v r0 = ADD(a, c), i0 = ADD(A, C), r1 = SUB(a, c), i1 = SUB(A, C), r2 = ADD(b, d), i2 = ADD(B, D), r3 = SUB(B, D), i3 = SUB(d, b);
    S(ra, ADD(r0, r2)); S(ia, ADD(i0, i2));
    v x = ADD(r1, r3), y = ADD(i1, i3), g = L(w + k), h = L(w + q + k); S(rb, ADD(MUL(x, g), MUL(y, h))); S(ib, SUB(MUL(y, g), MUL(x, h)));
    x = SUB(r0, r2); y = SUB(i0, i2); g = L(w + 2 * q + k); h = L(w + 3 * q + k); S(rc, ADD(MUL(x, g), MUL(y, h))); S(ic, SUB(MUL(y, g), MUL(x, h)));
    x = SUB(r1, r3); y = SUB(i1, i3); g = L(w + 4 * q + k); h = L(w + 5 * q + k); S(rd, ADD(MUL(x, g), MUL(y, h))); S(id, SUB(MUL(y, g), MUL(x, h)));
  }
  for (int s = 0; s < N; s += 16) {
    v a = L(re + s), b = L(re + s + 4), c = L(re + s + 8), d = L(re + s + 12), A = L(im + s), B = L(im + s + 4), C = L(im + s + 8), D = L(im + s + 12);
    TURN(a, b, c, d) TURN(A, B, C, D)
    v r0 = ADD(a, c), i0 = ADD(A, C), r1 = SUB(a, c), i1 = SUB(A, C), r2 = ADD(b, d), i2 = ADD(B, D), r3 = SUB(B, D), i3 = SUB(d, b);
    S(re + s, ADD(r0, r2)); S(im + s, ADD(i0, i2)); S(re + s + 4, ADD(r1, r3)); S(im + s + 4, ADD(i1, i3));
    S(re + s + 8, SUB(r0, r2)); S(im + s + 8, SUB(i0, i2)); S(re + s + 12, SUB(r1, r3)); S(im + s + 12, SUB(i1, i3));
  }
}
static void inverse(f32 *re, f32 *im) {
  for (int s = 0; s < N; s += 16) {
    v a = L(re + s), b = L(re + s + 4), c = L(re + s + 8), d = L(re + s + 12), A = L(im + s), B = L(im + s + 4), C = L(im + s + 8), D = L(im + s + 12);
    v r0 = ADD(a, c), i0 = ADD(A, C), r1 = SUB(a, c), i1 = SUB(A, C), r2 = ADD(b, d), i2 = ADD(B, D), r3 = SUB(D, B), i3 = SUB(b, d);
    a = ADD(r0, r2); A = ADD(i0, i2); b = ADD(r1, r3); B = ADD(i1, i3); c = SUB(r0, r2); C = SUB(i0, i2); d = SUB(r1, r3); D = SUB(i1, i3);
    TURN(a, b, c, d) TURN(A, B, C, D)
    S(re + s, a); S(re + s + 4, b); S(re + s + 8, c); S(re + s + 12, d); S(im + s, A); S(im + s + 4, B); S(im + s + 8, C); S(im + s + 12, D);
  }
  const f32 *w = TW + 2 * (TOP - 4);
  for (int q = 4; q <= N / 4; q <<= 2) { w -= 6 * q; for (int s = 0; s < N; s += 4 * q) for (int k = 0; k < q; k += 4) {
    f32 *ra = re + s + k, *ia = im + s + k, *rb = ra + q, *ib = ia + q, *rc = rb + q, *ic = ib + q, *rd = rc + q, *id = ic + q;
    v x = L(rb), y = L(ib), g = L(w + k), h = L(w + q + k), b = SUB(MUL(x, g), MUL(y, h)), B = ADD(MUL(y, g), MUL(x, h));
    x = L(rc); y = L(ic); g = L(w + 2 * q + k); h = L(w + 3 * q + k); v c = SUB(MUL(x, g), MUL(y, h)), C = ADD(MUL(y, g), MUL(x, h));
    x = L(rd); y = L(id); g = L(w + 4 * q + k); h = L(w + 5 * q + k); v d = SUB(MUL(x, g), MUL(y, h)), D = ADD(MUL(y, g), MUL(x, h));
    v a = L(ra), A = L(ia), r0 = ADD(a, c), i0 = ADD(A, C), r1 = SUB(a, c), i1 = SUB(A, C), r2 = ADD(b, d), i2 = ADD(B, D), r3 = SUB(D, B), i3 = SUB(b, d);
    S(ra, ADD(r0, r2)); S(ia, ADD(i0, i2)); S(rb, ADD(r1, r3)); S(ib, ADD(i1, i3)); S(rc, SUB(r0, r2)); S(ic, SUB(i0, i2)); S(rd, SUB(r1, r3)); S(id, SUB(i1, i3));
  } }
}

/* ---------- nạp một khúc ---------- */
#define CANDLES(p, o, h, l, c) v o = L(p), h = L(p + 4), l = L(p + 8), c = L(p + 12); TURN(o, h, l, c)
static inline v half(v x, int hi) { return wasm_f64x2_convert_low_i32x4(hi ? wasm_i32x4_shuffle(x, x, 2, 3, 2, 3) : x); }
static inline v run(f64 *to, v x, v *acc) { // cộng dồn hai số
  v p = wasm_f64x2_add(wasm_f64x2_add(x, wasm_i64x2_shuffle(wasm_f64x2_splat(0), x, 0, 2)), *acc);
  S(to, p); return *acc = wasm_i64x2_shuffle(p, p, 1, 1);
}
static f32 norm[COLS]; // tổng bình phương từng cột của cả hai khúc

// Nạp size nến từ nến from vào khúc s (phần thực hoặc phần ảo). -> 0 nếu cả khúc không có đoạn nào đủ nến có giao dịch.
static int load(int s, i32 from, i32 size, i32 end) {
  const i32 *p = PX + 4 * from; i32 quiet = 0;
  v zero = wasm_f64x2_splat(0), a0 = zero, a1 = zero, a2 = zero, a3 = zero, m[COLS]; for (int j = 0; j < COLS; j++) m[j] = zero;
  long long all = 0; for (i32 k = 0; k < size; k++) all += p[4 * k + 3];
  v ref = wasm_i32x4_splat(size ? (i32)(all / size) : 0);
  f64 *sum = OF(SUM, s), *sq = OF(SQ, s), *en = OF(EN, s), *range = OF(RANGE, s); i32 *still = OF(QUIET, s); f32 *bodies = OF(BODY, s), *x[COLS];
  for (int j = 0; j < COLS; j++) x[j] = COL(X, j, s);
  sum[0] = sq[0] = en[0] = range[0] = 0; still[0] = 0;
  for (i32 k = 0; k < N; k += 4, p += 16) {
    if (k >= size) { for (int j = 0; j < COLS; j++) S(x[j] + k, zero); continue; }
    CANDLES(p, o, h, l, c)
    if (k + 4 > size) { // nến cuối dãy: phần thừa coi như đứng yên ở mốc
      v in = wasm_i32x4_lt(wasm_i32x4_make(0, 1, 2, 3), wasm_i32x4_splat(size - k));
      o = wasm_v128_bitselect(o, ref, in); h = wasm_v128_bitselect(h, ref, in); l = wasm_v128_bitselect(l, ref, in); c = wasm_v128_bitselect(c, ref, in);
    }
    v top = wasm_i32x4_max(o, c), bot = wasm_i32x4_min(o, c), body = wasm_i32x4_sub(c, o), up = wasm_i32x4_sub(h, top), low = wasm_i32x4_sub(bot, l);
    v col[COLS] = { wasm_f32x4_convert_i32x4(wasm_i32x4_sub(c, ref)), wasm_f32x4_convert_i32x4(body), wasm_f32x4_convert_i32x4(wasm_i32x4_sub(top, c)), wasm_f32x4_convert_i32x4(up), wasm_f32x4_convert_i32x4(low) };
    for (int j = 0; j < COLS; j++) { S(x[j] + k, col[j]); m[j] = ADD(m[j], MUL(col[j], col[j])); }
    S(bodies + k, col[1]);
    o = wasm_i32x4_sub(o, ref); h = wasm_i32x4_sub(h, ref); l = wasm_i32x4_sub(l, ref); c = wasm_i32x4_sub(c, ref);
    for (int t = 0; t < 2; t++) {
      v O = half(o, t), H = half(h, t), W = half(l, t), C = half(c, t), B = half(body, t), U = half(up, t), D = half(low, t);
      run(sum + k + 2 * t + 1, wasm_f64x2_add(wasm_f64x2_add(O, H), wasm_f64x2_add(W, C)), &a0);
      run(sq + k + 2 * t + 1, wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(O, O), wasm_f64x2_mul(H, H)), wasm_f64x2_add(wasm_f64x2_mul(W, W), wasm_f64x2_mul(C, C))), &a1);
      run(en + k + 2 * t + 1, wasm_f64x2_add(wasm_f64x2_mul(B, B), wasm_f64x2_add(wasm_f64x2_mul(U, U), wasm_f64x2_mul(D, D))), &a2);
      run(range + k + 2 * t + 1, wasm_f64x2_sub(H, W), &a3);
    }
  }
  for (int j = 0; j < COLS; j++) norm[j] += wasm_f32x4_extract_lane(m[j], 0) + wasm_f32x4_extract_lane(m[j], 1) + wasm_f32x4_extract_lane(m[j], 2) + wasm_f32x4_extract_lane(m[j], 3);
  for (i32 k = 0; k < size; k++) still[k + 1] = quiet += IDLE[from + k];
  if (quiet <= size - end + max_idle) return 1; // không đủ nến im để bỏ cả khúc
  for (i32 w = 0; w < end; w++) if (still[w + n] - still[w] <= max_idle) return 1;
  return 0;
}

/* ---------- đếm nến sai dáng ---------- */
// Chặn trên của điểm sau khi trừ những nến chắc chắn sai dáng của đoạn w, chỉ xét phần thân; -9 nếu không vượt nổi cut.
// Mọi phép so đều chặt hơn một phần triệu so với định nghĩa trong shape.js, nên làm tròn không bao giờ khiến nó đếm thừa.
static f32 weigh(int s, i32 w, f32 most, f32 cut) {
  const f64 *range = OF(RANGE, s); const f32 u = (f32)((range[w + n] - range[w]) / n), *body = OF(BODY, s) + w;
  const i32 enough = most - cut < fine * n ? (i32)((most - cut) / fine) + 1 : n + 1; // sai từng này nến là rớt
  const v wide = F(u * 1.000001f), tight = F(u * 0.999999f);
  i32 bad = 0;
  for (i32 k = 0; k < n;) {
    v count = wasm_i32x4_splat(0);
    for (const i32 stop = k + 32 < n ? k + 32 : n; k < stop; k += 4) {
      const v b = L(body + k);
      count = wasm_i32x4_sub(count, OR(OR(wasm_f32x4_le(b, MUL(L(&EDGE[0][k]), wide)), wasm_f32x4_ge(b, MUL(L(&EDGE[1][k]), wide))), wasm_f32x4_le(wasm_f32x4_abs(b), MUL(L(&EDGE[2][k]), tight))));
    }
    count = wasm_i32x4_add(count, wasm_i32x4_shuffle(count, count, 2, 3, 0, 1));
    bad += wasm_i32x4_extract_lane(count, 0) + wasm_i32x4_extract_lane(count, 1);
    if (bad >= enough) return -9;
  }
  most -= fine * bad;
  return most > cut ? most : -9;
}

/* ---------- sàng ---------- */
static inline v gap4(const f64 *a, i32 w, v *hi) { // a[w+n] - a[w] của bốn đoạn liền nhau
  *hi = wasm_f64x2_sub(L(a + w + n + 2), L(a + w + 2)); return wasm_f64x2_sub(L(a + w + n), L(a + w));
}
static inline v narrow(v lo, v hi) { return wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(lo), wasm_f32x4_demote_f64x2_zero(hi), 0, 2); }

// Cùng quy tắc với dust() trong web/js/core/match.js: dưới mức này thì sai số của tổng dồn không còn nhỏ so với chính con số.
static inline f32 dust(f64 sum) { return sum < 9007199254740992.0 ? 1e-30f : (f32)((n + 3) * 1.2e-10 * sum); }

static i32 pick(int s, i32 from, i32 size, i32 end, f32 cut, i32 got) {
  f32 np = 0, ns = 0; const int small[3] = { 1, 3, 4 };
  for (int j = 0; j < COLS; j++) np += __builtin_sqrtf(norm[j]) * MP[j];
  for (int j = 0; j < 3; j++) ns += __builtin_sqrtf(norm[small[j]]) * MS[j];
  const f32 need = (2 * cut - 1) * 0.99999f; // phần thân và râu cho nhiều nhất nửa điểm, nên phần đường giá phải đạt mức này
  const f64 *sum = OF(SUM, s), *sqs = OF(SQ, s), *en = OF(EN, s); const f32 *zp = COL(ZP, 0, s), *zs = COL(ZS, 0, s); const i32 *still = OF(QUIET, s);
  const v ep = F(eps * np * 1.01f), es = F(eps * ns * 1.01f), m = wasm_f64x2_splat(1.0 / (4 * n)), half5 = F(0.5f), low = F(cut), want = F(need * need), inf = F(__builtin_inff());
  const v flat = F(dust(sqs[size])), bare = F(dust(en[size])), rel = F(1e-9f);
  for (i32 w = 0; w < end; w += 4) {
    v hi, lo = gap4(sum, w, &hi), sqh, sql = gap4(sqs, w, &sqh);
    v sq = narrow(sql, sqh), spread = narrow(wasm_f64x2_sub(sql, wasm_f64x2_mul(wasm_f64x2_mul(lo, lo), m)), wasm_f64x2_sub(sqh, wasm_f64x2_mul(wasm_f64x2_mul(hi, hi), m)));
    v p = ADD(L(zp + w), ep), odd = OR(wasm_f32x4_le(spread, flat), wasm_f32x4_le(spread, MUL(sq, rel))); // odd: gần như phẳng, để JavaScript tính thẳng
    v pass = need > 0 ? OR(odd, AND(wasm_f32x4_gt(p, F(0)), wasm_f32x4_gt(MUL(p, p), MUL(want, spread)))) : wasm_i32x4_splat(-1);
    if (!wasm_v128_any_true(pass)) continue;
    v enh, enl = gap4(en, w, &enh), all = narrow(enl, enh);
    odd = OR(odd, wasm_f32x4_le(all, bare));
    v most = ADD(ADD(MUL(half5, wasm_f32x4_div(p, wasm_f32x4_sqrt(spread))), MUL(half5, wasm_f32x4_div(ADD(L(zs + w), es), wasm_f32x4_sqrt(all)))), F(2e-6f));
    most = wasm_v128_bitselect(inf, most, odd);
    u32 bits = wasm_i32x4_bitmask(AND(pass, wasm_f32x4_gt(most, low)));
    f32 four[4]; S(four, most);
    for (; bits; bits &= bits - 1) {
      const int k = __builtin_ctz(bits); const i32 i = w + k;
      if (i >= end || still[i + n] - still[i] > max_idle) continue;
      f32 x = four[k];
      if (fine > 0 && x < 9 && (x = weigh(s, i, x, cut)) < -8) continue;
      AT[got] = from + i; MOST[got++] = x;
    }
  }
  return got;
}

/* ---------- mẫu 1 đến 4 nến: so thẳng ---------- */
// Tính lại đúng các bước của score() trong score.js, bốn đoạn một lúc, trên số thực 32 bit. Hiệu giữa hai giá là số nguyên đúng tuyệt đối,
// mọi thứ sau đó sai vài phần 2^24: phần đường giá nhiều nhất là 1,3e-5, các phần khác dưới 1e-5 cộng lại. NEAR lớn hơn tổng đó ba lần.
// Độ khớp kích thước là trung bình nhân a^0,55·c^0,45, ở đây thay bằng trung bình cộng 0,55a + 0,45c, không bao giờ nhỏ hơn.
// Nến sai dáng thì để score() trừ: mẫu ngắn thế này mà điểm đã cao thì hiếm khi sai dáng.
#define NEAR 1e-4f
#define LEAD 16 // chỗ cho CTX nến đứng trước khúc
static struct { f32 path[4 * FEW], form[3 * FEW], geo[3], weight, amp, rel, both[2]; } AIM; // mẫu; JavaScript điền
static ROW BAR[4][PIECE + LEAD + 16]; // mở, cao, thấp, đóng của một khúc: số nguyên 32 bit, nến thứ k của khúc ở chỗ LEAD + k

static inline v diff(v a, v b) { return wasm_f32x4_convert_i32x4(wasm_i32x4_sub(a, b)); }
static inline v alike(v a, v b) { return wasm_f32x4_div(wasm_f32x4_pmin(b, a), wasm_f32x4_max(wasm_f32x4_max(a, b), F(1e-30f))); } // số nhỏ chia số lớn
static i32 brief(i32 from, i32 last, f32 cut) {
  i32 got = 0;
  for (const i32 many = 4 * n; from < last && !got; from += PIECE) {
    const i32 end = last - from < PIECE ? last - from : PIECE, lead = from < LEAD ? from : LEAD;
    const i32 *p = PX + 4 * (from - lead);
    for (i32 k = LEAD - lead; k < LEAD + end + n - 1; k += 4, p += 16) { CANDLES(p, o, h, l, c) S(&BAR[0][k], o); S(&BAR[1][k], h); S(&BAR[2][k], l); S(&BAR[3][k], c); }
    const v half = F(0.5f), low = F(cut), one = F(1), keep = F(1 - AIM.weight), part = F(AIM.weight), slack = F(NEAR), over = F(1.0f / many);
    for (i32 w = 0; w < end; w += 4) {
      const v first = L(&BAR[0][LEAD + w]);
      v sum = F(0), sq = sum, line = sum, form = sum, all = sum, range = sum, mid = sum, body = sum, up = sum, down = sum;
      for (i32 k = 0; k < n; k++) {
        const i32 at = LEAD + w + k; const v o = L(&BAR[0][at]), h = L(&BAR[1][at]), l = L(&BAR[2][at]), c = L(&BAR[3][at]);
        const v x[4] = { diff(o, first), diff(h, first), diff(l, first), diff(c, first) };
        for (int j = 0; j < 4; j++) { sum = ADD(sum, x[j]); sq = ADD(sq, MUL(x[j], x[j])); line = ADD(line, MUL(x[j], F(AIM.path[4 * k + j]))); }
        body = diff(c, o); up = diff(h, wasm_i32x4_max(o, c)); down = diff(wasm_i32x4_min(o, c), l);
        form = ADD(form, ADD(MUL(body, F(AIM.form[3 * k])), ADD(MUL(up, F(AIM.form[3 * k + 1])), MUL(down, F(AIM.form[3 * k + 2])))));
        all = ADD(all, ADD(MUL(body, body), ADD(MUL(up, up), MUL(down, down))));
        range = ADD(range, diff(h, l)); mid = ADD(mid, ADD(wasm_f32x4_convert_i32x4(h), wasm_f32x4_convert_i32x4(l)));
      }
      const v spread = SUB(sq, MUL(MUL(sum, sum), over)); // giá đứng yên thì 0, ra 0/0 là NaN: không lớn hơn ngưỡng nào nên bị bỏ. Còn không thì ít nhất là 0,75
      v most = ADD(MUL(half, wasm_f32x4_div(line, wasm_f32x4_sqrt(spread))), MUL(half, wasm_f32x4_div(form, wasm_f32x4_sqrt(wasm_f32x4_max(all, F(0.25f))))));
      if (n == 1) {
        const v per = wasm_f32x4_div(one, range);
        const v miss = ADD(wasm_f32x4_abs(SUB(MUL(body, per), F(AIM.geo[0]))), ADD(wasm_f32x4_abs(SUB(MUL(up, per), F(AIM.geo[1]))), wasm_f32x4_abs(SUB(MUL(down, per), F(AIM.geo[2])))));
        most = MUL(half, ADD(most, SUB(one, miss)));
      }
      most = ADD(most, slack);
      if (!wasm_v128_any_true(wasm_f32x4_gt(most, low))) continue;
      if (AIM.weight > 0) {
        v near = F(0);
        for (i32 k = LEAD + w - CTX; k < LEAD + w; k++) near = ADD(near, diff(L(&BAR[1][k]), L(&BAR[2][k])));
        const v fit = ADD(MUL(F(AIM.both[0]), alike(range, MUL(mid, F(AIM.amp)))), MUL(F(AIM.both[1]), alike(range, MUL(near, F(AIM.rel)))));
        most = wasm_v128_bitselect(ADD(MUL(most, ADD(keep, MUL(part, fit))), slack), most, wasm_f32x4_gt(most, F(0)));
      }
      f32 four[4]; S(four, most);
      for (u32 bits = wasm_i32x4_bitmask(wasm_f32x4_gt(most, low)); bits; bits &= bits - 1) {
        const int k = __builtin_ctz(bits); const i32 i = from + w + k;
        if (w + k >= end) break;
        i32 quiet = 0; for (i32 j = 0; j < n; j++) quiet += IDLE[i + j];
        if (quiet > max_idle) continue;
        AT[got] = i; MOST[got++] = AIM.rel > 0 && i < CTX ? __builtin_inff() : four[k]; // đầu dãy chưa đủ nến đứng trước: tính thẳng
      }
    }
  }
  next = from;
  return got;
}

// Sàng các đoạn bắt đầu trong [from, last) cho tới khi có đoạn có thể vượt ngưỡng cut. -> số đoạn, ghi ở AT và MOST; lần sau đi tiếp từ next.
API("sieve") i32 sieve(i32 from, i32 last, f64 cut) {
  if (n <= FEW) return brief(from, last, (f32)cut - 1e-6f);
  const i32 step = N - n + 1; i32 got = 0;
  while (from < last && !got) {
    i32 at[2], size[2], end[2]; int live[2];
    for (int j = 0; j < COLS; j++) norm[j] = 0;
    for (int s = 0; s < 2; s++) {
      at[s] = from + s * step; end[s] = last - at[s] < step ? last - at[s] : step; size[s] = total - at[s] < N ? total - at[s] : N;
      if (end[s] <= 0) end[s] = size[s] = 0;
      live[s] = load(s, at[s] < total ? at[s] : 0, size[s], end[s]);
      if (!end[s]) live[s] = 0;
    }
    from += 2 * step;
    if (!live[0] && !live[1]) continue;
    for (int j = 0; j < COLS; j++) forward(COL(X, j, 0), COL(X, j, 1));
    for (int f = 0; f < N; f += 4) {
      v pr = F(0), pi = pr, sr = pr, si = pr;
      for (int j = 0; j < COLS; j++) { v a = L(COL(X, j, 0) + f), b = L(COL(X, j, 1) + f), c = L(COL(KP, j, 0) + f), d = L(COL(KP, j, 1) + f); pr = ADD(pr, SUB(MUL(a, c), MUL(b, d))); pi = ADD(pi, ADD(MUL(a, d), MUL(b, c))); }
      #define PART(j, x) { v a = L(COL(X, x, 0) + f), b = L(COL(X, x, 1) + f), c = L(COL(KS, j, 0) + f), d = L(COL(KS, j, 1) + f); sr = ADD(sr, SUB(MUL(a, c), MUL(b, d))); si = ADD(si, ADD(MUL(a, d), MUL(b, c))); }
      PART(0, 1) PART(1, 3) PART(2, 4)
      S(COL(ZP, 0, 0) + f, pr); S(COL(ZP, 0, 1) + f, pi); S(COL(ZS, 0, 0) + f, sr); S(COL(ZS, 0, 1) + f, si);
    }
    inverse(COL(ZP, 0, 0), COL(ZP, 0, 1)); inverse(COL(ZS, 0, 0), COL(ZS, 0, 1));
    for (int s = 0; s < 2; s++) if (live[s]) got = pick(s, at[s], size[s], end[s], (f32)cut - 1e-6f, got);
  }
  next = from;
  return got;
}

API("slot") u32 slot(i32 k) { void *a[] = { TW, KP, KS, MP, MS, EDGE, AT, MOST, &next, KIND, &AIM }; return (u32)a[k]; }

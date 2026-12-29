//! Nhân WASM SIMD128 tất định (tuyệt đối không dùng Relaxed SIMD).
//! Mọi con trỏ bộ nhớ tuyến tính đều do `web/js/core/kernel.js` cấp phát, căn lề và kiểm biên trước khi gọi.
use core::arch::wasm32::{
    f32x4_abs, f32x4_add, f32x4_convert_i32x4, f32x4_demote_f64x2_zero, f32x4_div,
    f32x4_extract_lane, f32x4_ge, f32x4_gt, f32x4_le, f32x4_max, f32x4_mul, f32x4_pmin,
    f32x4_splat, f32x4_sqrt, f32x4_sub, f64x2_add, f64x2_convert_low_i32x4, f64x2_mul, f64x2_splat,
    f64x2_sub, i32x4, i32x4_add, i32x4_bitmask, i32x4_extract_lane, i32x4_lt, i32x4_max, i32x4_min,
    i32x4_replace_lane, i32x4_shuffle, i32x4_splat, i32x4_sub, i64x2_shuffle, v128, v128_and,
    v128_any_true, v128_bitselect, v128_or,
};
use core::cell::UnsafeCell;
use core::ptr::{null, null_mut};

use crate::types::{
    Aim, Aligned, CAP, COLS, CTX, FEW, FftSize, KIND_LEN, Kind, LEAD, LEVELS, MARKED, NEAR, PIECE,
    RUN_STRIDE, SHAPE_COLS, SlotId, TOP, f32_to_i32_trunc, rank,
};

unsafe extern "C" {
    static __heap_base: u8;
}

/// Bao bọc trạng thái đơn luồng trong bộ nhớ tuyến tính WASM (chuẩn Edition 2024, cấm `static mut` ref).
struct WasmCell<T>(UnsafeCell<T>);

// SAFETY: Nhân WASM của `minhno1` chạy hoàn toàn đơn luồng bên trong một Web Worker duy nhất.
unsafe impl<T> Sync for WasmCell<T> {}

impl<T> WasmCell<T> {
    const fn new(value: T) -> Self {
        Self(UnsafeCell::new(value))
    }

    const fn get(&self) -> *mut T {
        self.0.get()
    }
}

struct KernelBuffers {
    tw: Aligned<[f32; 2 * TOP]>,
    kp: Aligned<[f32; 2 * COLS * TOP]>,
    ks: Aligned<[f32; 2 * SHAPE_COLS * TOP]>,
    mp: [f32; COLS],
    ms: [f32; SHAPE_COLS],
    x: Aligned<[f32; 2 * COLS * TOP]>,
    zp: Aligned<[f32; 2 * TOP]>,
    zs: Aligned<[f32; 2 * TOP]>,
    sum: Aligned<[f64; RUN_STRIDE]>,
    sq: Aligned<[f64; RUN_STRIDE]>,
    en: Aligned<[f64; RUN_STRIDE]>,
    range: Aligned<[f64; RUN_STRIDE]>,
    quiet: [i32; RUN_STRIDE],
    body: Aligned<[f32; RUN_STRIDE]>,
    edge: Aligned<[[f32; MARKED + 4]; 3]>,
    at: [i32; 2 * TOP],
    most: [f32; 2 * TOP],
    next: i32,
    kind: [[Kind; KIND_LEN]; 3],
    aim: Aim,
    bar: Aligned<[[f32; PIECE + LEAD + 16]; 4]>,
    norm: [f32; COLS],
}

struct KernelMeta {
    px: *const i32,
    idle: *const u8,
    total: i32,
    sample_len: i32,
    max_idle: i32,
    fine: f32,
    fft: FftSize,
    rans_state: u32,
    bit_pos: u32,
    word_ptr: *const u16,
    bits_ptr: *const u8,
    tables_ptr: *const i32,
    map_ptr: *const i32,
    mean: i32,
    edge_sign: i32,
}

static BUF: WasmCell<KernelBuffers> = WasmCell::new(KernelBuffers {
    tw: Aligned([0.0; 2 * TOP]),
    kp: Aligned([0.0; 2 * COLS * TOP]),
    ks: Aligned([0.0; 2 * SHAPE_COLS * TOP]),
    mp: [0.0; COLS],
    ms: [0.0; SHAPE_COLS],
    x: Aligned([0.0; 2 * COLS * TOP]),
    zp: Aligned([0.0; 2 * TOP]),
    zs: Aligned([0.0; 2 * TOP]),
    sum: Aligned([0.0; RUN_STRIDE]),
    sq: Aligned([0.0; RUN_STRIDE]),
    en: Aligned([0.0; RUN_STRIDE]),
    range: Aligned([0.0; RUN_STRIDE]),
    quiet: [0; RUN_STRIDE],
    body: Aligned([0.0; RUN_STRIDE]),
    edge: Aligned([[0.0; MARKED + 4]; 3]),
    at: [0; 2 * TOP],
    most: [0.0; 2 * TOP],
    next: 0,
    kind: [[Kind { least: 0, bits: 0 }; KIND_LEN]; 3],
    aim: Aim {
        path: [0.0; 4 * FEW],
        form: [0.0; 3 * FEW],
        geo: [0.0; 3],
        weight: 0.0,
        amp: 0.0,
        rel: 0.0,
        both: [0.0; 2],
    },
    bar: Aligned([[0.0; PIECE + LEAD + 16]; 4]),
    norm: [0.0; COLS],
});

static META: WasmCell<KernelMeta> = WasmCell::new(KernelMeta {
    px: null(),
    idle: null(),
    total: 0,
    sample_len: 0,
    max_idle: 0,
    fine: 0.0,
    fft: FftSize::Small,
    rans_state: 0,
    bit_pos: 0,
    word_ptr: null(),
    bits_ptr: null(),
    tables_ptr: null(),
    map_ptr: null(),
    mean: 0,
    edge_sign: 0,
});

/// Đổi không rẽ nhánh `u32 -> usize` trên mục tiêu `wasm32` (con trỏ đúng 32 bit).
#[inline]
const fn u32_to_usize(val: u32) -> usize {
    usize::from_ne_bytes(val.to_ne_bytes())
}

/// Đổi không rẽ nhánh `usize -> u32` trên mục tiêu `wasm32` (con trỏ đúng 32 bit).
#[inline]
const fn usize_to_u32(val: usize) -> u32 {
    u32::from_ne_bytes(val.to_ne_bytes())
}

/// Đổi không rẽ nhánh `i32` (không âm theo bất biến đầu vào) sang `usize` trên `wasm32`.
#[inline]
const fn i32_to_usize(val: i32) -> usize {
    u32_to_usize(val.cast_unsigned())
}

/// Đổi không rẽ nhánh `usize` sang `i32` trên `wasm32`.
#[inline]
const fn usize_to_i32(val: usize) -> i32 {
    usize_to_u32(val).cast_signed()
}

/// Trích 32 bit thấp của `u64` không tạo nhánh kiểm tra.
#[inline]
const fn low_u32(val: u64) -> u32 {
    let b = val.to_le_bytes();
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

#[inline]
fn demote_f64(val: f64) -> f32 {
    f32x4_extract_lane::<0>(f32x4_demote_f64x2_zero(f64x2_splat(val)))
}

#[inline]
fn dust_wasm(sum: f64, sample_len: i32) -> f32 {
    if sum < 9_007_199_254_740_992.0 {
        1e-30
    } else {
        demote_f64(f64::from(sample_len.saturating_add(3)) * 1.2e-10 * sum)
    }
}

#[inline]
fn sqrt_f32(val: f32) -> f32 {
    f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(val)))
}

#[inline]
unsafe fn load_v128<T>(ptr: *const T) -> v128 {
    // SAFETY: Caller guarantees `ptr` points to 16 readable bytes in WASM linear memory.
    unsafe { ptr.cast::<v128>().read_unaligned() }
}

#[inline]
unsafe fn store_v128<T>(ptr: *mut T, value: v128) {
    // SAFETY: Caller guarantees `ptr` points to 16 writable bytes in WASM linear memory.
    unsafe { ptr.cast::<v128>().write_unaligned(value) }
}

#[inline]
const fn col_offset(col: usize, half: usize, fft_n: usize) -> usize {
    (2 * col + half) * fft_n
}

#[inline]
const fn run_offset(half: usize, fft_n: usize) -> usize {
    half * (fft_n + 8)
}

/* ---------- giải mã tệp nến ---------- */

#[inline]
unsafe fn decode_symbol(
    tables: *const i32,
    map: *const i32,
    about: usize,
    rans_x: &mut u32,
    word: &mut *const u16,
) -> usize {
    // SAFETY: `map` and `tables` are bounds-validated by `kernel.js::unpack()`; `*word` has +1 sentinel padding.
    unsafe {
        let base_off = *map.add(about);
        let slot_off = base_off.wrapping_add((*rans_x & 1023).cast_signed());
        let entry = (*tables.add(i32_to_usize(slot_off))).cast_unsigned();
        let next_x = (entry >> 20)
            .wrapping_mul(*rans_x >> 10)
            .wrapping_add((entry >> 8) & 4095);
        let refill_mask = (next_x.wrapping_sub(32_768).cast_signed() >> 31).cast_unsigned();
        let word_val = u32::from(**word);
        *rans_x = (next_x << (refill_mask & 16)) | (word_val & refill_mask);
        *word = word.add(u32_to_usize(refill_mask & 1));
        u32_to_usize(entry & 255)
    }
}

#[inline]
unsafe fn read_spare(bits_ptr: *const u8, bit_pos: &mut u32, count: i32) -> u32 {
    let shift_bits = count.cast_unsigned();
    let byte_off = u32_to_usize(*bit_pos >> 3);
    // SAFETY: `kernel.js::unpack()` allocates 8 trailing zero-padded bytes beyond `rNeedBytes`.
    let raw = unsafe { bits_ptr.add(byte_off).cast::<u64>().read_unaligned() };
    let shifted = low_u32(raw >> u64::from(*bit_pos & 7));
    let mask = 1_u32.wrapping_shl(shift_bits).wrapping_sub(1);
    *bit_pos = bit_pos.wrapping_add(shift_bits);
    shifted & mask
}

/* ---------- biến đổi Fourier N điểm, cơ số 4 ---------- */

#[inline]
fn turn4(v0: &mut v128, v1: &mut v128, v2: &mut v128, v3: &mut v128) {
    let t0 = i32x4_shuffle::<0, 4, 1, 5>(*v0, *v1);
    let t1 = i32x4_shuffle::<2, 6, 3, 7>(*v0, *v1);
    let t2 = i32x4_shuffle::<0, 4, 1, 5>(*v2, *v3);
    let t3 = i32x4_shuffle::<2, 6, 3, 7>(*v2, *v3);
    *v0 = i32x4_shuffle::<0, 1, 4, 5>(t0, t2);
    *v1 = i32x4_shuffle::<2, 3, 6, 7>(t0, t2);
    *v2 = i32x4_shuffle::<0, 1, 4, 5>(t1, t3);
    *v3 = i32x4_shuffle::<2, 3, 6, 7>(t1, t3);
}

#[inline]
unsafe fn butterfly_forward_stage(
    re: *mut f32,
    im: *mut f32,
    tw: *const f32,
    quarter: usize,
    fft_n: usize,
) {
    let mut base = 0;
    while base < fft_n {
        let mut idx = 0;
        while idx < quarter {
            // SAFETY: `base + idx + 3 * quarter + 3 < fft_n <= TOP`, `tw` spans `6 * quarter`.
            unsafe {
                let ra = re.add(base + idx);
                let ia = im.add(base + idx);
                let rb = ra.add(quarter);
                let ib = ia.add(quarter);
                let rc = rb.add(quarter);
                let ic = ib.add(quarter);
                let rd = rc.add(quarter);
                let id = ic.add(quarter);

                let a_re = load_v128(ra);
                let a_im = load_v128(ia);
                let b_re = load_v128(rb);
                let b_im = load_v128(ib);
                let c_re = load_v128(rc);
                let c_im = load_v128(ic);
                let d_re = load_v128(rd);
                let d_im = load_v128(id);

                let r0 = f32x4_add(a_re, c_re);
                let i0 = f32x4_add(a_im, c_im);
                let r1 = f32x4_sub(a_re, c_re);
                let i1 = f32x4_sub(a_im, c_im);
                let r2 = f32x4_add(b_re, d_re);
                let i2 = f32x4_add(b_im, d_im);
                let r3 = f32x4_sub(b_im, d_im);
                let i3 = f32x4_sub(d_re, b_re);

                store_v128(ra, f32x4_add(r0, r2));
                store_v128(ia, f32x4_add(i0, i2));

                let x1 = f32x4_add(r1, r3);
                let y1 = f32x4_add(i1, i3);
                let g1 = load_v128(tw.add(idx));
                let h1 = load_v128(tw.add(quarter + idx));
                store_v128(rb, f32x4_add(f32x4_mul(x1, g1), f32x4_mul(y1, h1)));
                store_v128(ib, f32x4_sub(f32x4_mul(y1, g1), f32x4_mul(x1, h1)));

                let x2 = f32x4_sub(r0, r2);
                let y2 = f32x4_sub(i0, i2);
                let g2 = load_v128(tw.add(2 * quarter + idx));
                let h2 = load_v128(tw.add(3 * quarter + idx));
                store_v128(rc, f32x4_add(f32x4_mul(x2, g2), f32x4_mul(y2, h2)));
                store_v128(ic, f32x4_sub(f32x4_mul(y2, g2), f32x4_mul(x2, h2)));

                let x3 = f32x4_sub(r1, r3);
                let y3 = f32x4_sub(i1, i3);
                let g3 = load_v128(tw.add(4 * quarter + idx));
                let h3 = load_v128(tw.add(5 * quarter + idx));
                store_v128(rd, f32x4_add(f32x4_mul(x3, g3), f32x4_mul(y3, h3)));
                store_v128(id, f32x4_sub(f32x4_mul(y3, g3), f32x4_mul(x3, h3)));
            }
            idx += 4;
        }
        base += 4 * quarter;
    }
}

unsafe fn fft_forward(re: *mut f32, im: *mut f32, tw_base: *const f32, fft_n: usize) {
    // SAFETY: `tw_base` points to `BUF.tw` of size `2 * TOP`; `fft_n` is `1024` or `4096`.
    let mut tw = unsafe { tw_base.add(2 * (TOP - fft_n)) };
    let mut quarter = fft_n / 4;
    while quarter >= 4 {
        // SAFETY: `re` and `im` each span `fft_n` aligned f32 values; `tw` spans `6 * quarter`.
        unsafe {
            butterfly_forward_stage(re, im, tw, quarter, fft_n);
            tw = tw.add(6 * quarter);
        }
        quarter >>= 2;
    }
    let mut base = 0;
    while base < fft_n {
        // SAFETY: `base + 16 <= fft_n`.
        unsafe {
            let mut a_re = load_v128(re.add(base));
            let mut b_re = load_v128(re.add(base + 4));
            let mut c_re = load_v128(re.add(base + 8));
            let mut d_re = load_v128(re.add(base + 12));
            let mut a_im = load_v128(im.add(base));
            let mut b_im = load_v128(im.add(base + 4));
            let mut c_im = load_v128(im.add(base + 8));
            let mut d_im = load_v128(im.add(base + 12));
            turn4(&mut a_re, &mut b_re, &mut c_re, &mut d_re);
            turn4(&mut a_im, &mut b_im, &mut c_im, &mut d_im);

            let r0 = f32x4_add(a_re, c_re);
            let i0 = f32x4_add(a_im, c_im);
            let r1 = f32x4_sub(a_re, c_re);
            let i1 = f32x4_sub(a_im, c_im);
            let r2 = f32x4_add(b_re, d_re);
            let i2 = f32x4_add(b_im, d_im);
            let r3 = f32x4_sub(b_im, d_im);
            let i3 = f32x4_sub(d_re, b_re);

            store_v128(re.add(base), f32x4_add(r0, r2));
            store_v128(im.add(base), f32x4_add(i0, i2));
            store_v128(re.add(base + 4), f32x4_add(r1, r3));
            store_v128(im.add(base + 4), f32x4_add(i1, i3));
            store_v128(re.add(base + 8), f32x4_sub(r0, r2));
            store_v128(im.add(base + 8), f32x4_sub(i0, i2));
            store_v128(re.add(base + 12), f32x4_sub(r1, r3));
            store_v128(im.add(base + 12), f32x4_sub(i1, i3));
        }
        base += 16;
    }
}

#[inline]
unsafe fn butterfly_inverse_stage(
    re: *mut f32,
    im: *mut f32,
    tw: *const f32,
    quarter: usize,
    fft_n: usize,
) {
    let mut base = 0;
    while base < fft_n {
        let mut idx = 0;
        while idx < quarter {
            // SAFETY: `base + idx + 3 * quarter + 3 < fft_n <= TOP`, `tw` spans `6 * quarter`.
            unsafe {
                let ra = re.add(base + idx);
                let ia = im.add(base + idx);
                let rb = ra.add(quarter);
                let ib = ia.add(quarter);
                let rc = rb.add(quarter);
                let ic = ib.add(quarter);
                let rd = rc.add(quarter);
                let id = ic.add(quarter);

                let x1 = load_v128(rb);
                let y1 = load_v128(ib);
                let g1 = load_v128(tw.add(idx));
                let h1 = load_v128(tw.add(quarter + idx));
                let b_re = f32x4_sub(f32x4_mul(x1, g1), f32x4_mul(y1, h1));
                let b_im = f32x4_add(f32x4_mul(y1, g1), f32x4_mul(x1, h1));

                let x2 = load_v128(rc);
                let y2 = load_v128(ic);
                let g2 = load_v128(tw.add(2 * quarter + idx));
                let h2 = load_v128(tw.add(3 * quarter + idx));
                let c_re = f32x4_sub(f32x4_mul(x2, g2), f32x4_mul(y2, h2));
                let c_im = f32x4_add(f32x4_mul(y2, g2), f32x4_mul(x2, h2));

                let x3 = load_v128(rd);
                let y3 = load_v128(id);
                let g3 = load_v128(tw.add(4 * quarter + idx));
                let h3 = load_v128(tw.add(5 * quarter + idx));
                let d_re = f32x4_sub(f32x4_mul(x3, g3), f32x4_mul(y3, h3));
                let d_im = f32x4_add(f32x4_mul(y3, g3), f32x4_mul(x3, h3));

                let a_re = load_v128(ra);
                let a_im = load_v128(ia);
                let r0 = f32x4_add(a_re, c_re);
                let i0 = f32x4_add(a_im, c_im);
                let r1 = f32x4_sub(a_re, c_re);
                let i1 = f32x4_sub(a_im, c_im);
                let r2 = f32x4_add(b_re, d_re);
                let i2 = f32x4_add(b_im, d_im);
                let r3 = f32x4_sub(d_im, b_im);
                let i3 = f32x4_sub(b_re, d_re);

                store_v128(ra, f32x4_add(r0, r2));
                store_v128(ia, f32x4_add(i0, i2));
                store_v128(rb, f32x4_add(r1, r3));
                store_v128(ib, f32x4_add(i1, i3));
                store_v128(rc, f32x4_sub(r0, r2));
                store_v128(ic, f32x4_sub(i0, i2));
                store_v128(rd, f32x4_sub(r1, r3));
                store_v128(id, f32x4_sub(i1, i3));
            }
            idx += 4;
        }
        base += 4 * quarter;
    }
}

unsafe fn fft_inverse(re: *mut f32, im: *mut f32, tw_base: *const f32, fft_n: usize) {
    let mut base = 0;
    while base < fft_n {
        // SAFETY: `base + 16 <= fft_n`.
        unsafe {
            let a0 = load_v128(re.add(base));
            let b0 = load_v128(re.add(base + 4));
            let c0 = load_v128(re.add(base + 8));
            let d0 = load_v128(re.add(base + 12));
            let a1 = load_v128(im.add(base));
            let b1 = load_v128(im.add(base + 4));
            let c1 = load_v128(im.add(base + 8));
            let d1 = load_v128(im.add(base + 12));

            let r0 = f32x4_add(a0, c0);
            let i0 = f32x4_add(a1, c1);
            let r1 = f32x4_sub(a0, c0);
            let i1 = f32x4_sub(a1, c1);
            let r2 = f32x4_add(b0, d0);
            let i2 = f32x4_add(b1, d1);
            let r3 = f32x4_sub(d1, b1);
            let i3 = f32x4_sub(b0, d0);

            let mut re0 = f32x4_add(r0, r2);
            let mut im0 = f32x4_add(i0, i2);
            let mut re1 = f32x4_add(r1, r3);
            let mut im1 = f32x4_add(i1, i3);
            let mut re2 = f32x4_sub(r0, r2);
            let mut im2 = f32x4_sub(i0, i2);
            let mut re3 = f32x4_sub(r1, r3);
            let mut im3 = f32x4_sub(i1, i3);

            turn4(&mut re0, &mut re1, &mut re2, &mut re3);
            turn4(&mut im0, &mut im1, &mut im2, &mut im3);

            store_v128(re.add(base), re0);
            store_v128(re.add(base + 4), re1);
            store_v128(re.add(base + 8), re2);
            store_v128(re.add(base + 12), re3);
            store_v128(im.add(base), im0);
            store_v128(im.add(base + 4), im1);
            store_v128(im.add(base + 8), im2);
            store_v128(im.add(base + 12), im3);
        }
        base += 16;
    }
    // SAFETY: `tw_base` points to `BUF.tw` of size `2 * TOP`.
    let mut tw = unsafe { tw_base.add(2 * (TOP - 4)) };
    let mut quarter = 4;
    while quarter <= fft_n / 4 {
        // SAFETY: `tw` steps backward by `6 * quarter` staying inside `BUF.tw`.
        unsafe {
            tw = tw.sub(6 * quarter);
            butterfly_inverse_stage(re, im, tw, quarter, fft_n);
        }
        quarter <<= 2;
    }
}

/* ---------- nạp một khúc ---------- */

#[inline]
unsafe fn load_four_candles(ptr: *const i32) -> (v128, v128, v128, v128) {
    // SAFETY: Caller guarantees `ptr` spans 16 `i32` values (4 OHLC candles).
    let (mut open, mut high, mut low, mut close) = unsafe {
        (
            load_v128(ptr),
            load_v128(ptr.add(4)),
            load_v128(ptr.add(8)),
            load_v128(ptr.add(12)),
        )
    };
    turn4(&mut open, &mut high, &mut low, &mut close);
    (open, high, low, close)
}

#[inline]
fn half_to_f64x2(vec: v128, high_half: bool) -> v128 {
    let lanes = if high_half {
        i32x4_shuffle::<2, 3, 2, 3>(vec, vec)
    } else {
        vec
    };
    f64x2_convert_low_i32x4(lanes)
}

#[inline]
unsafe fn prefix_run2(dest: *mut f64, pair: v128, acc: &mut v128) {
    let shifted = i64x2_shuffle::<0, 2>(f64x2_splat(0.0), pair);
    let sums = f64x2_add(f64x2_add(pair, shifted), *acc);
    // SAFETY: `dest` points within aligned `RUN_STRIDE` static arrays.
    unsafe { store_v128(dest, sums) };
    *acc = i64x2_shuffle::<1, 1>(sums, sums);
}

struct RunAcc {
    sum: v128,
    sq: v128,
    en: v128,
    range: v128,
}

#[inline]
unsafe fn accumulate_prefix_quad(
    buf: &mut KernelBuffers,
    r_off: usize,
    k: usize,
    candles: [v128; 4],
    shapes: [v128; 3],
    acc: &mut RunAcc,
) {
    for half_idx in 0..2 {
        let hi = half_idx == 1;
        let o64 = half_to_f64x2(candles[0], hi);
        let h64 = half_to_f64x2(candles[1], hi);
        let l64 = half_to_f64x2(candles[2], hi);
        let c64 = half_to_f64x2(candles[3], hi);
        let b64 = half_to_f64x2(shapes[0], hi);
        let u64v = half_to_f64x2(shapes[1], hi);
        let d64 = half_to_f64x2(shapes[2], hi);
        let dst = r_off + k + 2 * half_idx + 1;
        // SAFETY: `dst + 2 <= RUN_STRIDE`.
        unsafe {
            prefix_run2(
                buf.sum.0.as_mut_ptr().add(dst),
                f64x2_add(f64x2_add(o64, h64), f64x2_add(l64, c64)),
                &mut acc.sum,
            );
            prefix_run2(
                buf.sq.0.as_mut_ptr().add(dst),
                f64x2_add(
                    f64x2_add(f64x2_mul(o64, o64), f64x2_mul(h64, h64)),
                    f64x2_add(f64x2_mul(l64, l64), f64x2_mul(c64, c64)),
                ),
                &mut acc.sq,
            );
            prefix_run2(
                buf.en.0.as_mut_ptr().add(dst),
                f64x2_add(
                    f64x2_mul(b64, b64),
                    f64x2_add(f64x2_mul(u64v, u64v), f64x2_mul(d64, d64)),
                ),
                &mut acc.en,
            );
            prefix_run2(
                buf.range.0.as_mut_ptr().add(dst),
                f64x2_sub(h64, l64),
                &mut acc.range,
            );
        }
    }
}

#[inline]
unsafe fn mean_close(px_start: *const i32, chunk_len: i32) -> v128 {
    let chunk_u = i32_to_usize(chunk_len);
    let mut close_sum: i64 = 0;
    for k in 0..chunk_u {
        // SAFETY: `from + chunk_len <= total`.
        close_sum += i64::from(unsafe { *px_start.add(4 * k + 3) });
    }
    let ref_scalar = if chunk_len > 0 {
        low_u32((close_sum / i64::from(chunk_len)).cast_unsigned()).cast_signed()
    } else {
        0
    };
    i32x4_splat(ref_scalar)
}

unsafe fn load_chunk(half: usize, from: i32, chunk_len: i32, end: i32) -> bool {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &mut *BUF.get()) };
    let fft_n = meta.fft.points();
    let chunk_u = i32_to_usize(chunk_len);
    let from_u = i32_to_usize(from);
    // SAFETY: `from_u + chunk_u <= total` trong bộ đệm `px` (khi `chunk_u == 0`, `from_u < total` hoặc `0`).
    let px_start = unsafe { meta.px.add(4 * from_u) };
    // SAFETY: `px_start` trỏ vào ít nhất `chunk_len` nến hợp lệ; với `chunk_len == 0` vòng đọc chạy 0 lần.
    let ref_vec = unsafe { mean_close(px_start, chunk_len) };

    let zero_f64 = f64x2_splat(0.0);
    let mut acc = RunAcc {
        sum: zero_f64,
        sq: zero_f64,
        en: zero_f64,
        range: zero_f64,
    };
    let mut energy = [f32x4_splat(0.0); COLS];

    let r_off = run_offset(half, fft_n);
    let mut x_ptrs = [null_mut::<f32>(); COLS];
    for (col, slot_ptr) in x_ptrs.iter_mut().enumerate() {
        // SAFETY: `col_offset(col, half, fft_n) + fft_n <= 2 * COLS * TOP`.
        *slot_ptr = unsafe { buf.x.0.as_mut_ptr().add(col_offset(col, half, fft_n)) };
    }
    // SAFETY: `r_off < RUN_STRIDE`.
    let quiet_ptr = unsafe { buf.quiet.as_mut_ptr().add(r_off) };
    // SAFETY: `r_off < RUN_STRIDE`.
    unsafe {
        *buf.sum.0.as_mut_ptr().add(r_off) = 0.0;
        *buf.sq.0.as_mut_ptr().add(r_off) = 0.0;
        *buf.en.0.as_mut_ptr().add(r_off) = 0.0;
        *buf.range.0.as_mut_ptr().add(r_off) = 0.0;
        *quiet_ptr = 0;
    }

    let active_end = meta.fft.active_quad_end(chunk_u);
    let mut k = 0;
    while k < active_end {
        // SAFETY: `k < chunk_u` nên `from_u + k < total`; `px` có sẵn 4 nến đệm đuôi từ `kernel.js`.
        let (mut open, mut high, mut low, mut close) =
            unsafe { load_four_candles(px_start.add(4 * k)) };
        if k + 4 > chunk_u {
            let rem = usize_to_i32(chunk_u - k);
            let mask = i32x4_lt(i32x4(0, 1, 2, 3), i32x4_splat(rem));
            open = v128_bitselect(open, ref_vec, mask);
            high = v128_bitselect(high, ref_vec, mask);
            low = v128_bitselect(low, ref_vec, mask);
            close = v128_bitselect(close, ref_vec, mask);
        }
        let top = i32x4_max(open, close);
        let bot = i32x4_min(open, close);
        let body = i32x4_sub(close, open);
        let up = i32x4_sub(high, top);
        let down = i32x4_sub(bot, low);

        let cols_f32 = [
            f32x4_convert_i32x4(i32x4_sub(close, ref_vec)),
            f32x4_convert_i32x4(body),
            f32x4_convert_i32x4(i32x4_sub(top, close)),
            f32x4_convert_i32x4(up),
            f32x4_convert_i32x4(down),
        ];
        for ((&col_ptr, col_v), en_v) in x_ptrs.iter().zip(cols_f32).zip(energy.iter_mut()) {
            // SAFETY: `k + 4 <= active_end <= fft_n`.
            unsafe { store_v128(col_ptr.add(k), col_v) };
            *en_v = f32x4_add(*en_v, f32x4_mul(col_v, col_v));
        }
        // SAFETY: `r_off + k + 4 <= RUN_STRIDE`.
        unsafe {
            store_v128(buf.body.0.as_mut_ptr().add(r_off + k), cols_f32[1]);
            accumulate_prefix_quad(
                buf,
                r_off,
                k,
                [
                    i32x4_sub(open, ref_vec),
                    i32x4_sub(high, ref_vec),
                    i32x4_sub(low, ref_vec),
                    i32x4_sub(close, ref_vec),
                ],
                [body, up, down],
                &mut acc,
            );
        }
        k += 4;
    }
    while k < fft_n {
        for col_ptr in x_ptrs {
            // SAFETY: `k + 4 <= fft_n`; pha đệm 0 không chạm `px_start`.
            unsafe { store_v128(col_ptr.add(k), zero_f64) };
        }
        k += 4;
    }

    for (dst, lane_sum) in buf.norm.iter_mut().zip(energy) {
        *dst += f32x4_extract_lane::<0>(lane_sum)
            + f32x4_extract_lane::<1>(lane_sum)
            + f32x4_extract_lane::<2>(lane_sum)
            + f32x4_extract_lane::<3>(lane_sum);
    }

    // SAFETY: `from_u + chunk_u <= total`; `quiet_ptr` covers `0..=chunk_u`.
    unsafe { has_active_window(meta, quiet_ptr, from_u, chunk_len, end) }
}

#[inline]
unsafe fn has_active_window(
    meta: &KernelMeta,
    quiet_ptr: *mut i32,
    from_u: usize,
    chunk_len: i32,
    end: i32,
) -> bool {
    let chunk_u = i32_to_usize(chunk_len);
    let end_u = i32_to_usize(end);
    let sample_u = i32_to_usize(meta.sample_len);
    let mut quiet_acc = 0_i32;
    for idx in 0..chunk_u {
        // SAFETY: `from_u + idx < total`; `idx + 1 <= chunk_u < RUN_STRIDE`.
        unsafe {
            quiet_acc += i32::from(*meta.idle.add(from_u + idx));
            *quiet_ptr.add(idx + 1) = quiet_acc;
        }
    }
    if quiet_acc <= chunk_len - end + meta.max_idle {
        return true;
    }
    (0..end_u).any(|win| {
        // SAFETY: `win + sample_u <= chunk_u < RUN_STRIDE`.
        unsafe { *quiet_ptr.add(win + sample_u) - *quiet_ptr.add(win) <= meta.max_idle }
    })
}

/* ---------- đếm nến sai dáng ---------- */

unsafe fn weigh_shape(half: usize, win: usize, mut most: f32, cut: f32) -> f32 {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &*BUF.get()) };
    let sample_n = meta.sample_len;
    let sample_u = i32_to_usize(sample_n);
    let r_off = run_offset(half, meta.fft.points());
    // SAFETY: `r_off + win + sample_u < RUN_STRIDE`.
    let avg_range = unsafe {
        let rng = buf.range.0.as_ptr().add(r_off);
        demote_f64((*rng.add(win + sample_u) - *rng.add(win)) / f64::from(sample_n))
    };
    // SAFETY: `r_off + win + sample_u <= RUN_STRIDE`.
    let body_ptr = unsafe { buf.body.0.as_ptr().add(r_off + win) };
    let fine = meta.fine;
    let sample_f32 = demote_f64(f64::from(sample_n));
    let enough = if most - cut < fine * sample_f32 {
        f32_to_i32_trunc((most - cut) / fine) + 1
    } else {
        sample_n + 1
    };

    let wide = f32x4_splat(avg_range * 1.000_001);
    let tight = f32x4_splat(avg_range * 0.999_999);
    let edge0 = buf.edge.0[0].as_ptr();
    let edge1 = buf.edge.0[1].as_ptr();
    let edge2 = buf.edge.0[2].as_ptr();
    let mut bad = 0_i32;
    let mut k = 0_usize;
    while k < sample_u {
        let mut count = i32x4_splat(0);
        let stop = (k + 32).min(sample_u);
        while k < stop {
            // SAFETY: `k + 4 <= MARKED + 4` when `fine > 0`.
            unsafe {
                let b_vec = load_v128(body_ptr.add(k));
                let low_hit = f32x4_le(b_vec, f32x4_mul(load_v128(edge0.add(k)), wide));
                let high_hit = f32x4_ge(b_vec, f32x4_mul(load_v128(edge1.add(k)), wide));
                let bare_hit =
                    f32x4_le(f32x4_abs(b_vec), f32x4_mul(load_v128(edge2.add(k)), tight));
                count = i32x4_sub(count, v128_or(v128_or(low_hit, high_hit), bare_hit));
            }
            k += 4;
        }
        count = i32x4_add(count, i32x4_shuffle::<2, 3, 0, 1>(count, count));
        bad += i32x4_extract_lane::<0>(count) + i32x4_extract_lane::<1>(count);
        if bad >= enough {
            return -9.0;
        }
    }
    most -= fine * demote_f64(f64::from(bad));
    if most > cut { most } else { -9.0 }
}

/* ---------- sàng ---------- */

#[inline]
unsafe fn gap4(base: *const f64, win: usize, sample_u: usize) -> (v128, v128) {
    // SAFETY: Caller ensures `win + sample_u + 4 <= RUN_STRIDE`.
    unsafe {
        let lo = f64x2_sub(
            load_v128(base.add(win + sample_u)),
            load_v128(base.add(win)),
        );
        let hi = f64x2_sub(
            load_v128(base.add(win + sample_u + 2)),
            load_v128(base.add(win + 2)),
        );
        (lo, hi)
    }
}

#[inline]
fn narrow_f64x4(lo: v128, hi: v128) -> v128 {
    i64x2_shuffle::<0, 2>(f32x4_demote_f64x2_zero(lo), f32x4_demote_f64x2_zero(hi))
}

struct PickCtx {
    half: usize,
    from: i32,
    end_u: usize,
    cut: f32,
}

unsafe fn emit_pick_lanes(
    ctx: &PickCtx,
    win: usize,
    most_vec: v128,
    mut bits: u32,
    mut got: usize,
) -> usize {
    let PickCtx {
        half,
        from,
        end_u,
        cut,
    } = *ctx;
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &mut *BUF.get()) };
    let sample_u = i32_to_usize(meta.sample_len);
    let r_off = run_offset(half, meta.fft.points());
    let quiet_ptr = unsafe { buf.quiet.as_ptr().add(r_off) };
    let at_ptr = buf.at.as_mut_ptr();
    let most_ptr = buf.most.as_mut_ptr();
    let mut four = [0.0_f32; 4];
    // SAFETY: `four` has 16 writable bytes.
    unsafe { store_v128(four.as_mut_ptr(), most_vec) };
    while bits != 0 {
        let lane = u32_to_usize(bits.trailing_zeros());
        bits &= bits - 1;
        let idx = win + lane;
        if idx >= end_u {
            continue;
        }
        // SAFETY: `idx + sample_u <= chunk_u < RUN_STRIDE`.
        let idle_cnt = unsafe { *quiet_ptr.add(idx + sample_u) - *quiet_ptr.add(idx) };
        if idle_cnt > meta.max_idle {
            continue;
        }
        // SAFETY: `lane` comes from `trailing_zeros()` of a 4-bit mask so `lane < 4`.
        let mut score = unsafe { *four.as_ptr().add(lane) };
        if meta.fine > 0.0 && score < 9.0 {
            // SAFETY: `idx < end_u` and `sample_u <= MARKED`.
            score = unsafe { weigh_shape(half, idx, score, cut) };
            if score < -8.0 {
                continue;
            }
        }
        // SAFETY: `got < 2 * TOP` because at most `end_u <= fft_n` candidates per half.
        unsafe {
            *at_ptr.add(got) = from + usize_to_i32(idx);
            *most_ptr.add(got) = score;
        }
        got += 1;
    }
    got
}

unsafe fn pick_candidates(
    half: usize,
    from: i32,
    chunk_len: i32,
    end: i32,
    cut: f32,
    mut got: usize,
) -> usize {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &*BUF.get()) };
    let sample_n = meta.sample_len;
    let sample_u = i32_to_usize(sample_n);
    let chunk_u = i32_to_usize(chunk_len);
    let end_u = i32_to_usize(end);
    let fft_n = meta.fft.points();

    let mut norm_p = 0.0_f32;
    for (&n_v, &m_v) in buf.norm.iter().zip(buf.mp.iter()) {
        norm_p += sqrt_f32(n_v) * m_v;
    }
    let norm_s = sqrt_f32(buf.norm[1]) * buf.ms[0]
        + sqrt_f32(buf.norm[3]) * buf.ms[1]
        + sqrt_f32(buf.norm[4]) * buf.ms[2];
    let need = (2.0 * cut - 1.0) * 0.999_99;

    let r_off = run_offset(half, fft_n);
    // SAFETY: `r_off < RUN_STRIDE` and `col_offset(0, half, fft_n) + fft_n <= 2 * TOP`.
    let sum_ptr = unsafe { buf.sum.0.as_ptr().add(r_off) };
    let sq_ptr = unsafe { buf.sq.0.as_ptr().add(r_off) };
    let en_ptr = unsafe { buf.en.0.as_ptr().add(r_off) };
    // SAFETY: `half` is 0 or 1, keeping `zp`/`zs` offsets within `2 * TOP`.
    let path_corr = unsafe { buf.zp.0.as_ptr().add(col_offset(0, half, fft_n)) };
    let shape_corr = unsafe { buf.zs.0.as_ptr().add(col_offset(0, half, fft_n)) };

    let eps = meta.fft.eps();
    let ep = f32x4_splat(eps * norm_p * 1.01);
    let es = f32x4_splat(eps * norm_s * 1.01);
    let inv_4n = f64x2_splat(1.0 / f64::from(4 * sample_n));
    let half5 = f32x4_splat(0.5);
    let low_cut = f32x4_splat(cut);
    let want_sq = f32x4_splat(need * need);
    let inf_vec = f32x4_splat(f32::INFINITY);
    // SAFETY: `r_off + chunk_u < RUN_STRIDE`.
    let flat_v = f32x4_splat(dust_wasm(unsafe { *sq_ptr.add(chunk_u) }, sample_n));
    let bare_v = f32x4_splat(dust_wasm(unsafe { *en_ptr.add(chunk_u) }, sample_n));
    let rel_v = f32x4_splat(1e-9);
    let zero_f32 = f32x4_splat(0.0);
    let eps_guard = f32x4_splat(2e-6);
    let ctx = PickCtx {
        half,
        from,
        end_u,
        cut,
    };

    let mut win = 0_usize;
    while win < end_u {
        // SAFETY: `win + sample_u + 4 <= RUN_STRIDE`, `win + 4 <= fft_n`.
        let (lo, hi) = unsafe { gap4(sum_ptr, win, sample_u) };
        let (sql, sqh) = unsafe { gap4(sq_ptr, win, sample_u) };
        let sq = narrow_f64x4(sql, sqh);
        let spread = narrow_f64x4(
            f64x2_sub(sql, f64x2_mul(f64x2_mul(lo, lo), inv_4n)),
            f64x2_sub(sqh, f64x2_mul(f64x2_mul(hi, hi), inv_4n)),
        );
        // SAFETY: `win + 4 <= fft_n` inside `buf.zp`.
        let path_val = f32x4_add(unsafe { load_v128(path_corr.add(win)) }, ep);
        let odd_base = v128_or(
            f32x4_le(spread, flat_v),
            f32x4_le(spread, f32x4_mul(sq, rel_v)),
        );
        let pass = if need > 0.0 {
            v128_or(
                odd_base,
                v128_and(
                    f32x4_gt(path_val, zero_f32),
                    f32x4_gt(f32x4_mul(path_val, path_val), f32x4_mul(want_sq, spread)),
                ),
            )
        } else {
            i32x4_splat(-1)
        };
        if !v128_any_true(pass) {
            win += 4;
            continue;
        }
        // SAFETY: `win + sample_u + 4 <= RUN_STRIDE` and `win + 4 <= fft_n` inside `buf.zs`.
        let (enl, enh) = unsafe { gap4(en_ptr, win, sample_u) };
        let all_en = narrow_f64x4(enl, enh);
        let odd = v128_or(odd_base, f32x4_le(all_en, bare_v));
        let shape_val = f32x4_add(unsafe { load_v128(shape_corr.add(win)) }, es);
        let raw_most = f32x4_add(
            f32x4_add(
                f32x4_mul(half5, f32x4_div(path_val, f32x4_sqrt(spread))),
                f32x4_mul(half5, f32x4_div(shape_val, f32x4_sqrt(all_en))),
            ),
            eps_guard,
        );
        let most_vec = v128_bitselect(inf_vec, raw_most, odd);
        let bits = u32::from(i32x4_bitmask(v128_and(pass, f32x4_gt(most_vec, low_cut))));
        if bits != 0 {
            // SAFETY: `emit_pick_lanes` writes only to `buf.at/most`, disjoint from all read arrays.
            got = unsafe { emit_pick_lanes(&ctx, win, most_vec, bits, got) };
        }
        win += 4;
    }
    got
}

/* ---------- mẫu 1 đến 4 nến: so thẳng ---------- */

#[inline]
fn diff_f32x4(lhs: v128, rhs: v128) -> v128 {
    f32x4_convert_i32x4(i32x4_sub(lhs, rhs))
}

#[inline]
fn alike_f32x4(lhs: v128, rhs: v128) -> v128 {
    f32x4_div(
        f32x4_pmin(rhs, lhs),
        f32x4_max(f32x4_max(lhs, rhs), f32x4_splat(1e-30)),
    )
}

unsafe fn load_brief_bars(from: i32, end_u: usize, sample_u: usize) {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &mut *BUF.get()) };
    let lead = from.min(usize_to_i32(LEAD));
    let lead_u = i32_to_usize(lead);
    let mut px_ptr = unsafe { meta.px.add(4 * i32_to_usize(from - lead)) };
    let mut fill_k = LEAD - lead_u;
    let fill_stop = LEAD + end_u + sample_u - 1;
    while fill_k < fill_stop {
        // SAFETY: `px` has leading/trailing padding and `fill_stop + 4 <= PIECE + LEAD + 16`.
        unsafe {
            let (o, h, l, c) = load_four_candles(px_ptr);
            store_v128(buf.bar.0[0].as_mut_ptr().add(fill_k), o);
            store_v128(buf.bar.0[1].as_mut_ptr().add(fill_k), h);
            store_v128(buf.bar.0[2].as_mut_ptr().add(fill_k), l);
            store_v128(buf.bar.0[3].as_mut_ptr().add(fill_k), c);
            px_ptr = px_ptr.add(16);
        }
        fill_k += 4;
    }
}

#[inline]
unsafe fn apply_brief_size_fit(
    buf: &KernelBuffers,
    win: usize,
    most: v128,
    range: v128,
    mid: v128,
) -> v128 {
    let zero = f32x4_splat(0.0);
    let slack = f32x4_splat(NEAR);
    let mut near = zero;
    for k in (LEAD + win - CTX)..(LEAD + win) {
        // SAFETY: `LEAD >= CTX` so `k >= 0`, `k + 4 <= PIECE + LEAD + 16`.
        unsafe {
            near = f32x4_add(
                near,
                diff_f32x4(
                    load_v128(buf.bar.0[1].as_ptr().add(k)),
                    load_v128(buf.bar.0[2].as_ptr().add(k)),
                ),
            );
        }
    }
    let fit = f32x4_add(
        f32x4_mul(
            f32x4_splat(buf.aim.both[0]),
            alike_f32x4(range, f32x4_mul(mid, f32x4_splat(buf.aim.amp))),
        ),
        f32x4_mul(
            f32x4_splat(buf.aim.both[1]),
            alike_f32x4(range, f32x4_mul(near, f32x4_splat(buf.aim.rel))),
        ),
    );
    let keep = f32x4_splat(1.0 - buf.aim.weight);
    let part = f32x4_splat(buf.aim.weight);
    v128_bitselect(
        f32x4_add(
            f32x4_mul(most, f32x4_add(keep, f32x4_mul(part, fit))),
            slack,
        ),
        most,
        f32x4_gt(most, zero),
    )
}

#[inline]
unsafe fn eval_brief_quad(
    buf: &KernelBuffers,
    win: usize,
    sample_u: usize,
    over: v128,
    low_cut: v128,
) -> Option<v128> {
    let zero = f32x4_splat(0.0);
    let half = f32x4_splat(0.5);
    let one = f32x4_splat(1.0);
    let slack = f32x4_splat(NEAR);
    let floor_all = f32x4_splat(0.25);
    // SAFETY: `LEAD + win + sample_u <= PIECE + LEAD + 4`.
    let first_open = unsafe { load_v128(buf.bar.0[0].as_ptr().add(LEAD + win)) };
    let path_ptr = buf.aim.path.as_ptr();
    let form_ptr = buf.aim.form.as_ptr();

    let mut sum = zero;
    let mut sq = zero;
    let mut path_dot = zero;
    let mut form = zero;
    let mut all = zero;
    let mut range = zero;
    let mut mid = zero;
    let mut body = zero;
    let mut up = zero;
    let mut down = zero;

    for k in 0..sample_u {
        let at = LEAD + win + k;
        // SAFETY: `at + 4 <= PIECE + LEAD + 16`; `k < sample_u <= FEW`.
        let (o, h, l, c) = unsafe {
            (
                load_v128(buf.bar.0[0].as_ptr().add(at)),
                load_v128(buf.bar.0[1].as_ptr().add(at)),
                load_v128(buf.bar.0[2].as_ptr().add(at)),
                load_v128(buf.bar.0[3].as_ptr().add(at)),
            )
        };
        let deltas = [
            diff_f32x4(o, first_open),
            diff_f32x4(h, first_open),
            diff_f32x4(l, first_open),
            diff_f32x4(c, first_open),
        ];
        for (j, dv) in deltas.into_iter().enumerate() {
            sum = f32x4_add(sum, dv);
            sq = f32x4_add(sq, f32x4_mul(dv, dv));
            // SAFETY: `4 * k + j < 4 * FEW`.
            let w_path = unsafe { *path_ptr.add(4 * k + j) };
            path_dot = f32x4_add(path_dot, f32x4_mul(dv, f32x4_splat(w_path)));
        }
        body = diff_f32x4(c, o);
        up = diff_f32x4(h, i32x4_max(o, c));
        down = diff_f32x4(i32x4_min(o, c), l);
        // SAFETY: `3 * k + 2 < 3 * FEW`.
        let (wf0, wf1, wf2) = unsafe {
            (
                *form_ptr.add(3 * k),
                *form_ptr.add(3 * k + 1),
                *form_ptr.add(3 * k + 2),
            )
        };
        form = f32x4_add(
            form,
            f32x4_add(
                f32x4_mul(body, f32x4_splat(wf0)),
                f32x4_add(
                    f32x4_mul(up, f32x4_splat(wf1)),
                    f32x4_mul(down, f32x4_splat(wf2)),
                ),
            ),
        );
        all = f32x4_add(
            all,
            f32x4_add(
                f32x4_mul(body, body),
                f32x4_add(f32x4_mul(up, up), f32x4_mul(down, down)),
            ),
        );
        range = f32x4_add(range, diff_f32x4(h, l));
        mid = f32x4_add(
            mid,
            f32x4_add(f32x4_convert_i32x4(h), f32x4_convert_i32x4(l)),
        );
    }

    let spread = f32x4_sub(sq, f32x4_mul(f32x4_mul(sum, sum), over));
    let mut most = f32x4_add(
        f32x4_mul(half, f32x4_div(path_dot, f32x4_sqrt(spread))),
        f32x4_mul(half, f32x4_div(form, f32x4_sqrt(f32x4_max(all, floor_all)))),
    );
    if sample_u == 1 {
        let per = f32x4_div(one, range);
        let miss = f32x4_add(
            f32x4_abs(f32x4_sub(f32x4_mul(body, per), f32x4_splat(buf.aim.geo[0]))),
            f32x4_add(
                f32x4_abs(f32x4_sub(f32x4_mul(up, per), f32x4_splat(buf.aim.geo[1]))),
                f32x4_abs(f32x4_sub(f32x4_mul(down, per), f32x4_splat(buf.aim.geo[2]))),
            ),
        );
        most = f32x4_mul(half, f32x4_add(most, f32x4_sub(one, miss)));
    }
    most = f32x4_add(most, slack);
    if !v128_any_true(f32x4_gt(most, low_cut)) {
        return None;
    }
    if buf.aim.weight > 0.0 {
        // SAFETY: `LEAD >= CTX` and `LEAD + win <= PIECE + LEAD`.
        most = unsafe { apply_brief_size_fit(buf, win, most, range, mid) };
    }
    Some(most)
}

unsafe fn brief_scan(mut from: i32, last: i32, cut: f32) -> i32 {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &mut *BUF.get()) };
    let sample_n = meta.sample_len;
    let sample_u = i32_to_usize(sample_n);
    let over = f32x4_splat(1.0 / demote_f64(f64::from(4 * sample_n)));
    let low_cut = f32x4_splat(cut);
    let at_ptr = buf.at.as_mut_ptr();
    let most_ptr = buf.most.as_mut_ptr();
    let mut got = 0_usize;

    while from < last && got == 0 {
        let end = (last - from).min(usize_to_i32(PIECE));
        let end_u = i32_to_usize(end);
        // SAFETY: `end_u <= PIECE`.
        unsafe { load_brief_bars(from, end_u, sample_u) };

        let mut win = 0_usize;
        while win < end_u {
            // SAFETY: `buf.bar` is populated for `0..end_u`.
            let Some(most) = (unsafe { eval_brief_quad(buf, win, sample_u, over, low_cut) }) else {
                win += 4;
                continue;
            };
            let mut four = [0.0_f32; 4];
            // SAFETY: `four` has 16 writable bytes.
            unsafe { store_v128(four.as_mut_ptr(), most) };
            let mut bits = u32::from(i32x4_bitmask(f32x4_gt(most, low_cut)));
            while bits != 0 {
                let bit_idx = u32_to_usize(bits.trailing_zeros());
                bits &= bits - 1;
                if win + bit_idx >= end_u {
                    break;
                }
                let idx_i32 = from + usize_to_i32(win + bit_idx);
                let idx_u = i32_to_usize(idx_i32);
                let mut quiet_cnt = 0_i32;
                for j in 0..sample_u {
                    // SAFETY: `idx_u + j < total`.
                    quiet_cnt += i32::from(unsafe { *meta.idle.add(idx_u + j) });
                }
                if quiet_cnt > meta.max_idle {
                    continue;
                }
                // SAFETY: `got < PIECE <= 2 * TOP`, `bit_idx < 4`.
                unsafe {
                    *at_ptr.add(got) = idx_i32;
                    *most_ptr.add(got) = if buf.aim.rel > 0.0 && idx_i32 < usize_to_i32(CTX) {
                        f32::INFINITY
                    } else {
                        *four.as_ptr().add(bit_idx)
                    };
                }
                got += 1;
            }
            win += 4;
        }
        from += usize_to_i32(PIECE);
    }
    buf.next = from;
    usize_to_i32(got)
}

/* ---------- 11 điểm xuất ABI khớp tuyệt đối web/js/core/kernel.js ---------- */

#[unsafe(export_name = "heap")]
pub extern "C" fn heap() -> u32 {
    usize_to_u32((&raw const __heap_base) as usize)
}

#[unsafe(export_name = "slot")]
pub extern "C" fn slot(raw_id: i32) -> u32 {
    let Some(id) = SlotId::from_raw(raw_id) else {
        return 0;
    };
    let base = BUF.get();
    // SAFETY: Raw field address projections on static `BUF` without aliasing references.
    let ptr: *const u8 = unsafe {
        match id {
            SlotId::Twiddle => (&raw const (*base).tw).cast(),
            SlotId::KernelPath => (&raw const (*base).kp).cast(),
            SlotId::KernelShape => (&raw const (*base).ks).cast(),
            SlotId::MaxPath => (&raw const (*base).mp).cast(),
            SlotId::MaxShape => (&raw const (*base).ms).cast(),
            SlotId::Edge => (&raw const (*base).edge).cast(),
            SlotId::At => (&raw const (*base).at).cast(),
            SlotId::Most => (&raw const (*base).most).cast(),
            SlotId::Next => (&raw const (*base).next).cast(),
            SlotId::Kind => (&raw const (*base).kind).cast(),
            SlotId::Aim => (&raw const (*base).aim).cast(),
        }
    };
    usize_to_u32(ptr as usize)
}

#[unsafe(export_name = "sample")]
pub extern "C" fn sample(len: i32, quiet: i32, cost: f32, size: i32) {
    let fft = FftSize::from_raw(size).unwrap_or(FftSize::Small);
    // SAFETY: Single-threaded WASM module; no concurrent mutation.
    unsafe {
        let meta = &mut *META.get();
        meta.sample_len = len;
        meta.max_idle = quiet;
        meta.fine = cost;
        meta.fft = fft;
    }
}

#[unsafe(export_name = "block")]
pub extern "C" fn block(px: *const i32, idle: *const u8, count: i32) {
    // SAFETY: Single-threaded WASM module; pointers validated by `kernel.js`.
    unsafe {
        let meta = &mut *META.get();
        meta.px = px;
        meta.idle = idle;
        meta.total = count;
    }
}

#[unsafe(export_name = "begin")]
pub extern "C" fn begin(
    x: u32,
    at: u32,
    words: *const u16,
    bits: *const u8,
    tables: *const i32,
    map: *const i32,
) {
    // SAFETY: Single-threaded WASM module; buffers allocated and pinned by `kernel.js`.
    unsafe {
        let meta = &mut *META.get();
        meta.rans_state = x;
        meta.bit_pos = at;
        meta.word_ptr = words;
        meta.bits_ptr = bits;
        meta.tables_ptr = tables;
        meta.map_ptr = map;
        meta.mean = 0;
        meta.edge_sign = 0;
    }
}

#[unsafe(export_name = "state")]
pub extern "C" fn state() -> u32 {
    // SAFETY: Single-threaded WASM module.
    unsafe { (*META.get()).rans_state }
}

#[unsafe(export_name = "ranges")]
pub extern "C" fn ranges(count: i32, out: *mut i32) {
    let total = i32_to_usize(count);
    // SAFETY: Single-threaded WASM module; `kernel.js` allocates `out` of length `count`.
    unsafe {
        let meta = &mut *META.get();
        let kind_ptr = (*BUF.get()).kind[0].as_ptr();
        let mut rans_x = meta.rans_state;
        let mut bit_pos = meta.bit_pos;
        let mut word = meta.word_ptr;
        let bits = meta.bits_ptr;
        let tables = meta.tables_ptr;
        let map = meta.map_ptr;

        let mut fast = 0_i32;
        let mut mid = 0_i32;
        let mut slow = 0_i32;
        for idx in 0..total {
            let ctx = ((9 * fast + 5 * mid + (slow << 1)) >> 4).cast_unsigned();
            let sym = decode_symbol(tables, map, rank(ctx), &mut rans_x, &mut word);
            let k = *kind_ptr.add(sym);
            let val = k
                .least
                .wrapping_add(read_spare(bits, &mut bit_pos, k.bits).cast_signed());
            *out.add(idx) = val;
            let capped = k.least.min(CAP) << 4;
            fast += (capped - fast) >> 2;
            mid += (capped - mid) >> 4;
            slow += (capped - slow) >> 6;
        }
        meta.rans_state = rans_x;
        meta.bit_pos = bit_pos;
        meta.word_ptr = word;
    }
}

#[unsafe(export_name = "within")]
pub extern "C" fn within(count: i32, room: *mut i32, out: *mut i32, sign: i32) {
    let total = i32_to_usize(count);
    let sign_u = sign.cast_unsigned();
    let is_signed = sign != 0;
    // SAFETY: Single-threaded WASM module; `room` and `out` have length `count`.
    unsafe {
        let meta = &mut *META.get();
        let kind_ptr = (*BUF.get()).kind[if is_signed { 1 } else { 2 }].as_ptr();
        let map = meta
            .map_ptr
            .add(if is_signed { LEVELS } else { 2 * LEVELS });
        let mut rans_x = meta.rans_state;
        let mut bit_pos = meta.bit_pos;
        let mut word = meta.word_ptr;
        let bits = meta.bits_ptr;
        let tables = meta.tables_ptr;

        for idx in 0..total {
            let cur_room = *room.add(idx);
            let sym = decode_symbol(
                tables,
                map,
                rank(cur_room.cast_unsigned()),
                &mut rans_x,
                &mut word,
            );
            let k = *kind_ptr.add(sym);
            let spare = read_spare(bits, &mut bit_pos, k.bits);
            let base_d = (k.least >> 1).wrapping_add((spare >> sign_u).cast_signed());
            let y_val = base_d
                .wrapping_add(cur_room.wrapping_sub(base_d << 1) & (k.least & 1).wrapping_neg());
            let flip = (spare & sign_u).cast_signed().wrapping_neg();
            *out.add(idx) = (y_val ^ flip).wrapping_sub(flip);
            *room.add(idx) = cur_room.wrapping_sub(y_val);
        }
        meta.rans_state = rans_x;
        meta.bit_pos = bit_pos;
        meta.word_ptr = word;
    }
}

#[unsafe(export_name = "gaps")]
pub extern "C" fn gaps(
    body: *const i32,
    up: *const i32,
    down: *const i32,
    from: i32,
    to: i32,
    mut close: i32,
    unit: i32,
    px: *mut i32,
) {
    let start = i32_to_usize(from);
    let stop = i32_to_usize(to);
    // SAFETY: Single-threaded WASM module; `kernel.js` bounds-checks all spans before calling `gaps`.
    unsafe {
        let meta = &mut *META.get();
        let kind_ptr = (*BUF.get()).kind[2].as_ptr();
        let map = meta.map_ptr.add(3 * LEVELS);
        let mut rans_x = meta.rans_state;
        let mut bit_pos = meta.bit_pos;
        let mut word = meta.word_ptr;
        let bits = meta.bits_ptr;
        let tables = meta.tables_ptr;
        let mut mean_val = meta.mean;
        let mut edge_val = meta.edge_sign;

        for idx in start..stop {
            let ctx = rank(mean_val.cast_unsigned()) + i32_to_usize(edge_val & 1) * LEVELS;
            let sym = decode_symbol(tables, map, ctx, &mut rans_x, &mut word);
            let k = *kind_ptr.add(sym);
            let base_a = k.least >> 1;
            let gap_mag = base_a.wrapping_add(read_spare(bits, &mut bit_pos, k.bits).cast_signed());
            let flip = (k.least & 1).wrapping_neg() ^ (edge_val >> 31);
            let open = close.wrapping_add((gap_mag ^ flip).wrapping_sub(flip));
            let body_v = *body.add(idx);
            let next_close = open.wrapping_add(body_v);
            let high = (if body_v > 0 { next_close } else { open }).wrapping_add(*up.add(idx));
            let low = (if body_v < 0 { next_close } else { open }).wrapping_sub(*down.add(idx));
            let dst = px.add(4 * idx);
            *dst = open.wrapping_mul(unit);
            *dst.add(1) = high.wrapping_mul(unit);
            *dst.add(2) = low.wrapping_mul(unit);
            *dst.add(3) = next_close.wrapping_mul(unit);
            mean_val += ((base_a.min(CAP) << 4) - mean_val) >> 3;
            edge_val = i32::from(next_close == low) - i32::from(next_close == high);
            close = next_close;
        }
        meta.mean = mean_val;
        meta.edge_sign = edge_val;
        meta.rans_state = rans_x;
        meta.bit_pos = bit_pos;
        meta.word_ptr = word;
    }
}

#[unsafe(export_name = "fold")]
pub extern "C" fn fold(
    head: i32,
    many: i32,
    mut count: i32,
    mut out: *mut i32,
    mut quiet: *mut u8,
) {
    // SAFETY: Single-threaded WASM module; `kernel.js` allocates `out` and `quiet`.
    unsafe {
        let meta = &*META.get();
        let px_base = meta.px;
        let idle_base = meta.idle;
        let total = meta.total;
        let mut idx = 0_i32;
        let mut next = head;
        while count > 0 {
            count -= 1;
            let end = next.min(total);
            while idx < end - 1 && *idle_base.add(i32_to_usize(idx)) != 0 {
                idx += 1;
            }
            let mut ptr = px_base.add(4 * i32_to_usize(idx));
            let open_val = *ptr;
            let mut cur = load_v128(ptr);
            let mut top = cur;
            let mut low = cur;
            *quiet = *idle_base.add(i32_to_usize(idx));
            quiet = quiet.add(1);
            let end_ptr = px_base.add(4 * i32_to_usize(end));
            idx = end;
            ptr = ptr.add(4);
            while ptr < end_ptr {
                cur = load_v128(ptr);
                top = i32x4_max(top, cur);
                low = i32x4_min(low, cur);
                ptr = ptr.add(4);
            }
            let hi_lo = i32x4_shuffle::<1, 1, 6, 6>(top, low);
            let merged = i32x4_shuffle::<0, 1, 2, 7>(hi_lo, cur);
            store_v128(out, i32x4_replace_lane::<0>(merged, open_val));
            next += many;
            out = out.add(4);
        }
    }
}

#[unsafe(export_name = "sieve")]
pub extern "C" fn sieve(mut from: i32, last: i32, cut: f64) -> i32 {
    let cut_f32 = demote_f64(cut) - 1e-6;
    // SAFETY: Single-threaded WASM module; sample/block state initialized by `kernel.js`.
    unsafe {
        let (meta, buf) = (&*META.get(), &mut *BUF.get());
        if meta.sample_len <= usize_to_i32(FEW) {
            return brief_scan(from, last, cut_f32);
        }
        let fft_n = meta.fft.points();
        let step = usize_to_i32(fft_n) - meta.sample_len + 1;
        let mut got = 0_usize;

        while from < last && got == 0 {
            buf.norm = [0.0; COLS];
            let mut at = [0_i32; 2];
            let mut chunk_lens = [0_i32; 2];
            let mut ends = [0_i32; 2];
            let mut live = [false; 2];
            for half in 0..2 {
                let start = from + usize_to_i32(half) * step;
                let half_end = (last - start).min(step);
                let half_len = (meta.total - start).min(usize_to_i32(fft_n));
                at[half] = start;
                if half_end <= 0 {
                    ends[half] = 0;
                    chunk_lens[half] = 0;
                } else {
                    ends[half] = half_end;
                    chunk_lens[half] = half_len;
                }
                let safe_start = if start < meta.total { start } else { 0 };
                let active = load_chunk(half, safe_start, chunk_lens[half], ends[half]);
                live[half] = ends[half] > 0 && active;
            }
            from += 2 * step;
            if !live[0] && !live[1] {
                continue;
            }

            let tw_ptr = buf.tw.0.as_ptr();
            for col in 0..COLS {
                let re = buf.x.0.as_mut_ptr().add(col_offset(col, 0, fft_n));
                let im = buf.x.0.as_mut_ptr().add(col_offset(col, 1, fft_n));
                fft_forward(re, im, tw_ptr, fft_n);
            }

            let zero = f32x4_splat(0.0);
            let x_base = buf.x.0.as_ptr();
            let path_spec = buf.kp.0.as_ptr();
            let shape_spec = buf.ks.0.as_ptr();
            let path_re = buf.zp.0.as_mut_ptr();
            let path_im = buf.zp.0.as_mut_ptr().add(fft_n);
            let shape_re = buf.zs.0.as_mut_ptr();
            let shape_im = buf.zs.0.as_mut_ptr().add(fft_n);
            let shape_map = [(0_usize, 1_usize), (1, 3), (2, 4)];

            let mut freq = 0_usize;
            while freq < fft_n {
                let mut pr = zero;
                let mut pi = zero;
                let mut sr = zero;
                let mut si = zero;
                for col in 0..COLS {
                    let xr = load_v128(x_base.add(col_offset(col, 0, fft_n) + freq));
                    let xi = load_v128(x_base.add(col_offset(col, 1, fft_n) + freq));
                    let kr = load_v128(path_spec.add(col_offset(col, 0, fft_n) + freq));
                    let ki = load_v128(path_spec.add(col_offset(col, 1, fft_n) + freq));
                    pr = f32x4_add(pr, f32x4_sub(f32x4_mul(xr, kr), f32x4_mul(xi, ki)));
                    pi = f32x4_add(pi, f32x4_add(f32x4_mul(xr, ki), f32x4_mul(xi, kr)));
                }
                for (scol, xcol) in shape_map {
                    let xr = load_v128(x_base.add(col_offset(xcol, 0, fft_n) + freq));
                    let xi = load_v128(x_base.add(col_offset(xcol, 1, fft_n) + freq));
                    let kr = load_v128(shape_spec.add(col_offset(scol, 0, fft_n) + freq));
                    let ki = load_v128(shape_spec.add(col_offset(scol, 1, fft_n) + freq));
                    sr = f32x4_add(sr, f32x4_sub(f32x4_mul(xr, kr), f32x4_mul(xi, ki)));
                    si = f32x4_add(si, f32x4_add(f32x4_mul(xr, ki), f32x4_mul(xi, kr)));
                }
                store_v128(path_re.add(freq), pr);
                store_v128(path_im.add(freq), pi);
                store_v128(shape_re.add(freq), sr);
                store_v128(shape_im.add(freq), si);
                freq += 4;
            }

            fft_inverse(path_re, path_im, tw_ptr, fft_n);
            fft_inverse(shape_re, shape_im, tw_ptr, fft_n);

            for half in 0..2 {
                if live[half] {
                    got =
                        pick_candidates(half, at[half], chunk_lens[half], ends[half], cut_f32, got);
                }
            }
        }
        buf.next = from;
        usize_to_i32(got)
    }
}

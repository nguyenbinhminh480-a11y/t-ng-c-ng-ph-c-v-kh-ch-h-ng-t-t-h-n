//! Lát cắt nạp khúc nến (`load_chunk`) và cộng dồn tổng tiền tố 64-bit phục vụ sàng FFT.
use core::arch::wasm32::{
    f32x4_add, f32x4_convert_i32x4, f32x4_extract_lane, f32x4_mul, f32x4_splat, f64x2_add,
    f64x2_convert_low_i32x4, f64x2_mul, f64x2_splat, f64x2_sub, i32x4, i32x4_lt, i32x4_max,
    i32x4_min, i32x4_shuffle, i32x4_splat, i32x4_sub, i64x2_shuffle, v128, v128_bitselect,
};
use core::ptr::null_mut;

use crate::simd::{
    col_offset, i32_to_usize, load_four_candles, low_u32, run_offset, store_v128, usize_to_i32,
};
use crate::state::{BUF, KernelBuffers, KernelMeta, META};
use crate::types::COLS;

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

pub(crate) unsafe fn load_chunk(half: usize, from: i32, chunk_len: i32, end: i32) -> bool {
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

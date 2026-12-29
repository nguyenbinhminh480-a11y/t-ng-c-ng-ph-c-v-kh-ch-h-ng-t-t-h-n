//! Tiện ích nguyên thủy WebAssembly SIMD128 tất định và chuyển kiểu không rẽ nhánh cho nhân `minhno1`.
//! Mô-đun thuần không giữ trạng thái toàn cục; tuyệt đối cấm Relaxed SIMD (`BIT_EXACT_GUARD`).
use core::arch::wasm32::{
    f32x4_demote_f64x2_zero, f32x4_extract_lane, f32x4_splat, f32x4_sqrt, f64x2_splat,
    i32x4_shuffle, v128,
};

use crate::types::{DUST_MIN, dust_scale, fold_group_limit, nonneg_usize};

/// Số nhóm gộp tối đa của `fold_impl` giữ trong ranh giới `total`, dùng chung nguồn chân lý `types`.
#[inline]
pub(crate) const fn fold_groups(total: i32, head: i32, many: i32, count: i32) -> usize {
    fold_group_limit(total, head, many, count)
}

/// Đổi không rẽ nhánh `u32 -> usize` trên mục tiêu `wasm32` (con trỏ đúng 32 bit).
#[inline]
pub(crate) const fn u32_to_usize(val: u32) -> usize {
    usize::from_ne_bytes(val.to_ne_bytes())
}

/// Đổi không rẽ nhánh `usize -> u32` trên mục tiêu `wasm32` (con trỏ đúng 32 bit).
#[inline]
pub(crate) const fn usize_to_u32(val: usize) -> u32 {
    u32::from_ne_bytes(val.to_ne_bytes())
}

/// Đổi `i32` sang `usize` an toàn ở biên FFI: mọi giá trị âm trả về `0`.
#[inline]
pub(crate) const fn i32_to_usize(val: i32) -> usize {
    nonneg_usize(val)
}

/// Đổi không rẽ nhánh `usize` sang `i32` trên `wasm32`.
#[inline]
pub(crate) const fn usize_to_i32(val: usize) -> i32 {
    usize_to_u32(val).cast_signed()
}

/// Trích 32 bit thấp của `u64` không tạo nhánh kiểm tra.
#[inline]
pub(crate) const fn low_u32(val: u64) -> u32 {
    let b = val.to_le_bytes();
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

/// Hạ `f64` xuống `f32` bằng lệnh SIMD128 tất định.
#[inline]
pub(crate) fn demote_f64(val: f64) -> f32 {
    f32x4_extract_lane::<0>(f32x4_demote_f64x2_zero(f64x2_splat(val)))
}

/// Ngưỡng sàn sai số tổng dồn dùng chung nguồn chân lý [`dust_scale`] với tầng `types`.
#[inline]
pub(crate) fn dust_wasm(sum: f64, sample_len: i32) -> f32 {
    match dust_scale(sum, sample_len) {
        Some(scale) => demote_f64(scale),
        None => DUST_MIN,
    }
}

/// Căn bậc hai `f32` qua lệnh SIMD128 tất định.
#[inline]
pub(crate) fn sqrt_f32(val: f32) -> f32 {
    f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(val)))
}

#[inline]
pub(crate) unsafe fn load_v128<T>(ptr: *const T) -> v128 {
    // SAFETY: Caller guarantees `ptr` points to 16 readable bytes in WASM linear memory.
    unsafe { ptr.cast::<v128>().read_unaligned() }
}

#[inline]
pub(crate) unsafe fn store_v128<T>(ptr: *mut T, value: v128) {
    // SAFETY: Caller guarantees `ptr` points to 16 writable bytes in WASM linear memory.
    unsafe { ptr.cast::<v128>().write_unaligned(value) }
}

#[inline]
pub(crate) const fn col_offset(col: usize, half: usize, fft_n: usize) -> usize {
    (2 * col + half) * fft_n
}

#[inline]
pub(crate) const fn run_offset(half: usize, fft_n: usize) -> usize {
    half * (fft_n + 8)
}

/// Chuyển vị ma trận `4x4` gồm 4 vector `v128` 32-bit tại chỗ.
#[inline]
pub(crate) fn turn4(v0: &mut v128, v1: &mut v128, v2: &mut v128, v3: &mut v128) {
    let t0 = i32x4_shuffle::<0, 4, 1, 5>(*v0, *v1);
    let t1 = i32x4_shuffle::<2, 6, 3, 7>(*v0, *v1);
    let t2 = i32x4_shuffle::<0, 4, 1, 5>(*v2, *v3);
    let t3 = i32x4_shuffle::<2, 6, 3, 7>(*v2, *v3);
    *v0 = i32x4_shuffle::<0, 1, 4, 5>(t0, t2);
    *v1 = i32x4_shuffle::<2, 3, 6, 7>(t0, t2);
    *v2 = i32x4_shuffle::<0, 1, 4, 5>(t1, t3);
    *v3 = i32x4_shuffle::<2, 3, 6, 7>(t1, t3);
}

/// Tải 4 nến OHLC liên tiếp (16 `i32`) rồi chuyển vị thành 4 làn `(open, high, low, close)`.
#[inline]
pub(crate) unsafe fn load_four_candles(ptr: *const i32) -> (v128, v128, v128, v128) {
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

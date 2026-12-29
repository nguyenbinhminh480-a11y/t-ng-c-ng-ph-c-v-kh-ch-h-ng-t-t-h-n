//! Miền kiểu an toàn biên dịch cho nhân `minhno1` (cấm hoàn toàn mã `unsafe`).
#![forbid(unsafe_code)]

pub const TOP: usize = 4096;
pub const PIECE: usize = 1024;
pub const COLS: usize = 5;
pub const SHAPE_COLS: usize = 3;
pub const MARKED: usize = 512;
pub const FEW: usize = 4;
pub const CTX: usize = 14;
pub const LEAD: usize = 16;
pub const CAP: i32 = (1 << 22) - 1;
pub const NEAR: f32 = 1e-4;
pub const LEVELS: usize = 120;
pub const KIND_LEN: usize = 2 * LEVELS;
pub const RUN_STRIDE: usize = 2 * TOP + 16;

/// Mục bảng ký hiệu rANS: giá trị tối thiểu và số bit lẻ.
#[repr(C)]
#[derive(Copy, Clone, Default, Debug, PartialEq, Eq)]
pub struct Kind {
    pub least: i32,
    pub bits: i32,
}

/// Tham số mẫu ngắn 1–4 nến do JavaScript nạp qua bộ nhớ chia sẻ.
#[repr(C)]
#[derive(Copy, Clone, Default, Debug)]
pub struct Aim {
    pub path: [f32; 4 * FEW],
    pub form: [f32; 3 * FEW],
    pub geo: [f32; 3],
    pub weight: f32,
    pub amp: f32,
    pub rel: f32,
    pub both: [f32; 2],
}

/// Đệm căn lề 16 byte cho mọi phép tải/ghi WASM SIMD128.
#[repr(C, align(16))]
pub struct Aligned<T>(pub T);

/// Chỉ số khe bộ nhớ chia sẻ giữa JS và nhân WASM (khớp tuyệt đối với `web/js/core/kernel.js`).
///
/// Không thể gán số nguyên trần làm chỉ số khe — mọi chuyển đổi bắt buộc đi qua [`SlotId::from_raw`]:
///
/// ```compile_fail,E0308
/// use minhno1_kernel::types::SlotId;
/// let _invalid: SlotId = 99;
/// ```
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum SlotId {
    Twiddle,
    KernelPath,
    KernelShape,
    MaxPath,
    MaxShape,
    Edge,
    At,
    Most,
    Next,
    Kind,
    Aim,
}

impl SlotId {
    #[must_use]
    pub const fn from_raw(raw: i32) -> Option<Self> {
        match raw {
            0 => Some(Self::Twiddle),
            1 => Some(Self::KernelPath),
            2 => Some(Self::KernelShape),
            3 => Some(Self::MaxPath),
            4 => Some(Self::MaxShape),
            5 => Some(Self::Edge),
            6 => Some(Self::At),
            7 => Some(Self::Most),
            8 => Some(Self::Next),
            9 => Some(Self::Kind),
            10 => Some(Self::Aim),
            _ => None,
        }
    }
}

/// Cỡ biến đổi Fourier hợp lệ do JavaScript chọn (`1024` hoặc `4096`).
///
/// Không thể truyền số nguyên tuỳ ý (như `2048` hay `0`) làm cỡ biến đổi:
///
/// ```compile_fail,E0308
/// use minhno1_kernel::types::FftSize;
/// let _invalid: FftSize = 2048;
/// ```
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum FftSize {
    Small,
    Large,
}

impl FftSize {
    #[must_use]
    pub const fn from_raw(raw: i32) -> Option<Self> {
        match raw {
            1024 => Some(Self::Small),
            4096 => Some(Self::Large),
            _ => None,
        }
    }

    #[must_use]
    pub const fn points(self) -> usize {
        match self {
            Self::Small => 1024,
            Self::Large => TOP,
        }
    }

    #[must_use]
    pub const fn eps(self) -> f32 {
        match self {
            Self::Small => 10.0 * 1e-6,
            Self::Large => 12.0 * 1e-6,
        }
    }

    /// Ranh giới pha nạp nến thật (bội của 4, trong `0..=self.points()`) cho `load_chunk`.
    ///
    /// Mọi `k < active_quad_end` đều ứng với ít nhất một nến thật (`k < chunk_len`);
    /// từ `active_quad_end..self.points()` chỉ đệm `0` và tuyệt đối không cộng con trỏ `px`:
    ///
    /// ```
    /// use minhno1_kernel::types::FftSize;
    /// assert_eq!(FftSize::Large.active_quad_end(0), 0);
    /// assert_eq!(FftSize::Small.active_quad_end(5), 8);
    /// assert_eq!(FftSize::Small.active_quad_end(2000), 1024);
    /// ```
    #[must_use]
    pub const fn active_quad_end(self, chunk_len: usize) -> usize {
        let limit = self.points();
        let bounded = if chunk_len < limit { chunk_len } else { limit };
        bounded.next_multiple_of(4)
    }

    /// Bước nhảy cửa sổ hợp lệ `fft_n - sample_len + 1`; trả `None` nếu `sample_len` ngoài `1..=fft_n`.
    #[must_use]
    pub const fn step_for(self, sample_len: i32) -> Option<i32> {
        let max_len = match self {
            Self::Small => 1024,
            Self::Large => 4096,
        };
        if sample_len <= 0 || sample_len > max_len {
            None
        } else {
            Some(max_len - sample_len + 1)
        }
    }
}

/// Quy đổi đại lượng không âm sang bậc ngữ cảnh rANS trong `[0, LEVELS)` (khớp `level()` trong `codec.js`).
///
/// Mọi đầu vào `u32` (kể cả giá trị `>= 0x8000_0000` khi chuyển từ số âm của tệp nến hỏng)
/// đều bị chặn trần tại `LEVELS - 1` để không bao giờ đọc lấn nhóm bảng `map`:
///
/// ```
/// use minhno1_kernel::types::{LEVELS, rank};
/// assert_eq!(rank(0), 0);
/// assert_eq!(rank(i32::MAX.cast_unsigned()), LEVELS - 1);
/// assert_eq!(rank(u32::MAX), LEVELS - 1);
/// ```
#[must_use]
pub const fn rank(value: u32) -> usize {
    let clamped = value | 4;
    let shift = 29_u32.saturating_sub(clamped.leading_zeros());
    let level = ((shift << 2) + (value >> shift)) as usize;
    if level < LEVELS { level } else { LEVELS - 1 }
}

/// Ngưỡng sàn dương tối thiểu cho `dust()` (khớp `1e-30` trong `web/js/core/match.js`).
pub const DUST_MIN: f32 = 1e-30;
/// Mốc chính xác nguyên tuyệt đối `2^53` của `f64` trước khi cộng thêm sai số tổng dồn.
pub const DUST_THRESHOLD: f64 = 9_007_199_254_740_992.0;

/// Chuyển độ dài/chỉ số `i32` từ ranh giới FFI sang `usize` an toàn: giá trị âm trả về `0`
/// (khớp hành vi vòng lặp `0` lượt của `scan.c`, tránh cuộn thành `~4e9` phần tử).
///
/// ```
/// use minhno1_kernel::types::nonneg_usize;
/// assert_eq!(nonneg_usize(-1), 0);
/// assert_eq!(nonneg_usize(i32::MIN), 0);
/// assert_eq!(nonneg_usize(0), 0);
/// assert_eq!(nonneg_usize(128), 128);
/// ```
#[must_use]
pub const fn nonneg_usize(value: i32) -> usize {
    if value <= 0 {
        0
    } else {
        value.cast_unsigned() as usize
    }
}

/// Giới hạn chỉ số cửa sổ kết thúc hợp lệ trong `[0, total - sample_len + 1]` cho `sieve`/`brief_scan`.
#[must_use]
pub const fn sieve_window_limit(total: i32, sample_len: i32, last: i32) -> i32 {
    if total <= 0 || sample_len <= 0 || total < sample_len || last <= 0 {
        return 0;
    }
    let max_last = (total - sample_len).saturating_add(1);
    if last < max_last { last } else { max_last }
}

/// Ngưỡng số nến sai dáng đủ loại ứng viên trong `weigh_shape` (chống tràn `i32::MAX + 1`).
#[must_use]
pub fn weigh_bad_limit(most: f32, cut: f32, fine: f32, sample_len: i32) -> i32 {
    let clamped_len = sample_len.max(0);
    let sample_f32 = f64_to_f32_lossy(f64::from(clamped_len));
    let diff = most - cut;
    if fine > 0.0 && diff < fine * sample_f32 {
        f32_to_i32_trunc(diff / fine).saturating_add(1)
    } else {
        clamped_len.saturating_add(1)
    }
}

/// Tính phần tỷ lệ `f64` của `dust()` khi `sum >= 2^53`; trả `None` nếu `sum < 2^53` hoặc `NaN`.
///
/// Nguồn chân lý duy nhất dùng chung giữa [`dust`] (host) và `simd::dust_wasm` (`wasm32`),
/// bảo đảm `sample_len` âm không bao giờ tạo ngưỡng âm hay `0.0`.
#[must_use]
pub fn dust_scale(sum: f64, sample_len: i32) -> Option<f64> {
    if sum >= DUST_THRESHOLD {
        let clamped_len = sample_len.max(0);
        Some(f64::from(clamped_len.saturating_add(3)) * 1.2e-10 * sum)
    } else {
        None
    }
}

/// Chặn bụi sai số tổng dồn (khớp `dust()` trong `web/js/core/match.js`).
///
/// Luôn trả ngưỡng dương `>= DUST_MIN` kể cả khi `sample_len <= 0` hoặc `sum` là `NaN`:
///
/// ```
/// use minhno1_kernel::types::{DUST_MIN, dust};
/// assert_eq!(dust(f64::NAN, 20), DUST_MIN);
/// assert!(dust(9_007_199_254_740_992.0, -3) >= DUST_MIN);
/// ```
#[must_use]
pub fn dust(sum: f64, sample_len: i32) -> f32 {
    match dust_scale(sum, sample_len) {
        Some(scale) => f64_to_f32_lossy(scale),
        None => DUST_MIN,
    }
}

/// Thu hẹp `u64` đã đảm bảo nằm trong 32 bit thấp sang `u32` không kích hoạt cảnh báo pedantic.
#[must_use]
const fn low_u32(val: u64) -> u32 {
    let bytes = val.to_le_bytes();
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

/// Cắt phần nguyên của `f32` không âm sang `i32` an toàn (`NaN`/âm → `0`, tràn `>= 2^31`/vô cực → `i32::MAX`).
#[must_use]
pub const fn f32_to_i32_trunc(value: f32) -> i32 {
    if value.is_nan() {
        return 0;
    }
    let bits = value.to_bits();
    let exp = ((bits >> 23) & 0xff).cast_signed() - 127;
    if exp < 0 || (bits >> 31) != 0 {
        return 0;
    }
    if exp >= 31 {
        return i32::MAX;
    }
    let mant = (bits & 0x7f_ffff) | 0x80_0000;
    let raw = if exp >= 23 {
        mant << (exp - 23).cast_unsigned()
    } else {
        mant >> (23 - exp).cast_unsigned()
    };
    raw.cast_signed()
}

/// Chuyển `f64` sang `f32` chuẩn IEEE-754 làm tròn gần nhất (chẵn khi ở giữa).
#[must_use]
pub const fn f64_to_f32_lossy(value: f64) -> f32 {
    let bits = value.to_bits();
    let sign = low_u32(bits >> 63) << 31;
    let exp_raw = low_u32((bits >> 52) & 0x7ff).cast_signed();
    let frac = bits & ((1_u64 << 52) - 1);
    if exp_raw == 0x7ff {
        if frac == 0 {
            return f32::from_bits(sign | 0x7f80_0000);
        }
        return f32::from_bits(sign | 0x7fc0_0000 | low_u32(frac >> 29));
    }
    if exp_raw == 0 {
        return f32::from_bits(sign);
    }
    let exp32 = (exp_raw - 1023) + 127;
    if exp32 >= 255 {
        return f32::from_bits(sign | 0x7f80_0000);
    }
    if exp32 <= 0 {
        let shift = 1 - exp32;
        if shift > 24 {
            return f32::from_bits(sign);
        }
        let sig = (1_u64 << 52) | frac;
        let total_shift = (29 + shift).cast_unsigned();
        let half = 1_u64 << (total_shift - 1);
        let mask = (1_u64 << total_shift) - 1;
        let rem = sig & mask;
        let mut mant = low_u32(sig >> total_shift);
        if rem > half || (rem == half && (mant & 1) != 0) {
            mant += 1;
        }
        return f32::from_bits(sign | mant);
    }
    let half = 1_u64 << 28;
    let rem = frac & ((1_u64 << 29) - 1);
    let mut mant = low_u32(frac >> 29);
    if rem > half || (rem == half && (mant & 1) != 0) {
        mant += 1;
        if mant == (1 << 23) {
            return f32::from_bits(sign | ((exp32 + 1).cast_unsigned() << 23));
        }
    }
    f32::from_bits(sign | (exp32.cast_unsigned() << 23) | mant)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slot_id_is_exhaustive_and_bounded() {
        for raw in 0..=10 {
            assert!(SlotId::from_raw(raw).is_some());
        }
        assert!(SlotId::from_raw(-1).is_none());
        assert!(SlotId::from_raw(11).is_none());
    }

    #[test]
    fn fft_size_matches_higham_bound() {
        assert_eq!(FftSize::from_raw(1024), Some(FftSize::Small));
        assert_eq!(FftSize::from_raw(4096), Some(FftSize::Large));
        assert_eq!(FftSize::from_raw(0), None);
        assert_eq!(FftSize::from_raw(2048), None);
        assert_eq!(FftSize::Small.points(), 1024);
        assert_eq!(FftSize::Large.points(), 4096);
    }

    #[test]
    fn fft_size_active_quad_end_bounds_px_access() {
        for fft in [FftSize::Small, FftSize::Large] {
            let n = fft.points();
            for len in 1..=4 {
                assert_eq!(fft.active_quad_end(len), 4);
            }
            assert_eq!(fft.active_quad_end(0), 0);
            assert_eq!(fft.active_quad_end(5), 8);
            for len in [n - 1, n, n + 1, usize::MAX] {
                assert_eq!(fft.active_quad_end(len), n);
            }
            for chunk_len in [0, 1, 2, 3, 4, 5, 7, 13, 255, 1023, 1024, 4095, 4096, 9999] {
                let end = fft.active_quad_end(chunk_len);
                assert!(end % 4 == 0 && end <= n && end >= chunk_len.min(n));
                if end > 0 {
                    assert!(end - 4 < chunk_len.min(n));
                }
            }
        }
    }

    #[test]
    fn rank_matches_and_stays_within_levels() {
        assert_eq!((LEVELS, KIND_LEN), (120, 240));
        assert_eq!((rank(0), rank(4), rank(7), rank(8)), (0, 4, 7, 8));
        assert_eq!((rank(15), rank(16), rank(0x4000_0000)), (11, 12, 116));
        let mut prev = 0;
        for bit in 0..32_u32 {
            let base = 1_u32 << bit;
            for value in [base.saturating_sub(1), base, base.saturating_add(1)] {
                let level = rank(value);
                assert!(level < LEVELS && (level >= prev || value < base));
            }
            prev = rank(base);
        }
        for value in [
            0x7fff_ffff_u32,
            0x8000_0000,
            0xc000_0000,
            (-1_i32).cast_unsigned(),
            i32::MIN.cast_unsigned(),
            u32::MAX,
        ] {
            assert_eq!(rank(value), LEVELS - 1);
        }
    }

    #[test]
    fn f32_to_i32_trunc_handles_edges() {
        for v in [-5.5, f32::NEG_INFINITY, f32::NAN, 0.0, 0.999] {
            assert_eq!(f32_to_i32_trunc(v), 0);
        }
        assert_eq!(f32_to_i32_trunc(1.0), 1);
        assert_eq!(f32_to_i32_trunc(511.9), 511);
        assert_eq!(f32_to_i32_trunc(512.0), 512);
        assert_eq!(f32_to_i32_trunc(2_147_483_648.0), i32::MAX);
        assert_eq!(f32_to_i32_trunc(f32::INFINITY), i32::MAX);
    }

    #[test]
    fn f64_to_f32_lossy_matches_ieee754() {
        let cases: [(f64, f32); 8] = [
            (0.0, 0.0),
            (-0.0, -0.0),
            (1.0, 1.0),
            (-1.0, -1.0),
            (0.7, 0.7_f32),
            (1e-30, 1e-30_f32),
            (1e39, f32::INFINITY),
            (f64::NEG_INFINITY, f32::NEG_INFINITY),
        ];
        for (input, expected) in cases {
            assert_eq!(f64_to_f32_lossy(input).to_bits(), expected.to_bits());
        }
        assert!(f64_to_f32_lossy(f64::NAN).is_nan());
    }

    #[test]
    fn dust_and_nonneg_enforce_domain_bounds() {
        assert_eq!(dust(0.0, 20).to_bits(), DUST_MIN.to_bits());
        assert_eq!(dust(DUST_THRESHOLD - 1.0, 20).to_bits(), DUST_MIN.to_bits());
        assert!(dust(DUST_THRESHOLD, 20) > 1.0);
        for bad_len in [-3, -10, -1000, i32::MIN] {
            let floor = dust(DUST_THRESHOLD, bad_len);
            assert!(floor.is_finite() && floor >= DUST_MIN);
            assert_eq!(floor.to_bits(), dust(DUST_THRESHOLD, 0).to_bits());
        }
        assert_eq!(dust(f64::NAN, 20).to_bits(), DUST_MIN.to_bits());
        assert_eq!(dust_scale(f64::NAN, 20), None);
        assert_eq!(dust_scale(DUST_THRESHOLD - 1.0, 20), None);
        assert!(dust_scale(DUST_THRESHOLD, -5).is_some_and(|v| v > 1.0));
        for v in [i32::MIN, -1024, -1, 0] {
            assert_eq!(nonneg_usize(v), 0);
        }
        assert_eq!((nonneg_usize(1), nonneg_usize(4096)), (1, 4096));
        assert_eq!(nonneg_usize(i32::MAX), 2_147_483_647);
    }

    #[test]
    fn sieve_and_weigh_bounds_prevent_overflow_and_oob() {
        for bad in [0, -5, 1025] {
            assert_eq!(FftSize::Small.step_for(bad), None);
        }
        assert_eq!(FftSize::Small.step_for(1024), Some(1));
        assert_eq!(FftSize::Small.step_for(20), Some(1005));
        assert_eq!(FftSize::Large.step_for(4096), Some(1));
        assert_eq!(FftSize::Large.step_for(4097), None);

        assert_eq!(sieve_window_limit(100, 20, 500), 81);
        assert_eq!(sieve_window_limit(100, 20, 50), 50);
        assert_eq!(sieve_window_limit(10, 20, 5), 0);
        assert_eq!(sieve_window_limit(100, 0, 50), 0);
        assert_eq!(sieve_window_limit(i32::MAX, 1, i32::MAX), i32::MAX);

        assert_eq!(weigh_bad_limit(1.0, 0.75, 0.0625, 20), 5);
        assert_eq!(weigh_bad_limit(1.0, 0.0, 1e-38, i32::MAX), i32::MAX);
        assert_eq!(
            weigh_bad_limit(2_147_483_648.0, 0.0, 1.0, i32::MAX),
            i32::MAX
        );
        assert_eq!(weigh_bad_limit(0.5, 0.5, 0.0, i32::MAX), i32::MAX);
    }
}

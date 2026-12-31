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
    pub const fn points_i32(self) -> i32 {
        match self {
            Self::Small => 1024,
            Self::Large => 4096,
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
        let max_len = self.points_i32();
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
const MARKED_I32: i32 = 512;
const _: () = assert!(MARKED == 512);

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

/// Chuẩn hoá mức phạt sai dáng `cost` tại ranh giới FFI `sample()`.
///
/// Trả `0.0` nếu `sample_len` ngoài `1..=MARKED`, hoặc `cost` không hữu hạn (`NaN`/`±Inf`) hay `<= 0.0`,
/// ngăn `Infinity * 0.0 = NaN` trong `weigh_shape` đánh rơi ứng viên hợp lệ:
///
/// ```
/// use minhno1_kernel::types::sanitize_fine;
/// assert_eq!(sanitize_fine(20, 0.05), 0.05);
/// assert_eq!(sanitize_fine(20, f32::INFINITY), 0.0);
/// assert_eq!(sanitize_fine(20, f32::NAN), 0.0);
/// assert_eq!(sanitize_fine(20, -0.5), 0.0);
/// assert_eq!(sanitize_fine(513, 0.05), 0.0);
/// ```
#[must_use]
pub const fn sanitize_fine(sample_len: i32, cost: f32) -> f32 {
    if sample_len <= 0 || sample_len > MARKED_I32 || !cost.is_finite() || cost <= 0.0 {
        0.0
    } else {
        cost
    }
}

/// Số nhóm gộp tối đa mà `fold_impl` được phép xuất trong `[0, count]` mà không đọc vượt `total`.
///
/// ```
/// use minhno1_kernel::types::fold_group_limit;
/// assert_eq!(fold_group_limit(10, 4, 4, 100), 3);
/// assert_eq!(fold_group_limit(10, 10, 4, 5), 1);
/// assert_eq!(fold_group_limit(0, 4, 4, 5), 0);
/// assert_eq!(fold_group_limit(10, 4, 0, 5), 0);
/// assert_eq!(fold_group_limit(i32::MAX, i32::MAX, 1, 10), 1);
/// ```
#[must_use]
pub const fn fold_group_limit(total: i32, head: i32, many: i32, count: i32) -> usize {
    if total <= 0 || head <= 0 || many <= 0 || count <= 0 {
        return 0;
    }
    let want = count.cast_unsigned() as usize;
    if head >= total {
        return 1;
    }
    let rem = (total - head).cast_unsigned() as usize;
    let step = many.cast_unsigned() as usize;
    let max_groups = rem.div_ceil(step).saturating_add(1);
    if want < max_groups { want } else { max_groups }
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
    use super::{
        DUST_MIN, FftSize, LEVELS, MARKED, SlotId, dust, fold_group_limit, low_u32, nonneg_usize,
        rank, sanitize_fine, sieve_window_limit, weigh_bad_limit,
    };

    #[test]
    fn low_u32_extracts_lower_32_bits() {
        assert_eq!(low_u32(0), 0);
        assert_eq!(low_u32(0x1234_5678_9abc_def0), 0x9abc_def0);
        assert_eq!(low_u32(u64::MAX), u32::MAX);
    }

    #[test]
    fn prop_seeded_1000_cases() {
        let mut seed: u32 = 0x2026_1230;
        let mut next_u32 = || {
            seed = seed.wrapping_add(0x6d2b_79f5);
            let mut t = (seed ^ (seed >> 15)).wrapping_mul(1 | seed);
            t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(0x3d | t))) ^ t;
            t ^ (t >> 14)
        };

        for _ in 0..1000 {
            let a = next_u32();
            let b = next_u32();
            let c = next_u32();
            let d = next_u32();

            assert!(rank(a) < LEVELS);
            assert!(rank(a | 0x8000_0000) < LEVELS);

            let raw_i32 = a.cast_signed();
            let nn = nonneg_usize(raw_i32);
            if raw_i32 <= 0 {
                assert_eq!(nn, 0);
            } else {
                assert_eq!(nn, raw_i32.cast_unsigned() as usize);
            }

            let sample_len = (b % 700).cast_signed() - 64;
            let cost = f32::from_bits(c);
            let fine = sanitize_fine(sample_len, cost);
            assert!(fine.is_finite() && fine >= 0.0);
            if sample_len <= 0 || sample_len > 512 || !cost.is_finite() || cost <= 0.0 {
                assert_eq!(fine.to_bits(), 0);
            } else {
                assert_eq!(fine.to_bits(), cost.to_bits());
            }

            let total = (a % 5000).cast_signed() - 100;
            let head = (b % 200).cast_signed() - 20;
            let many = (c % 200).cast_signed() - 20;
            let count = (d % 500).cast_signed() - 20;
            let groups = fold_group_limit(total, head, many, count);
            if total <= 0 || head <= 0 || many <= 0 || count <= 0 {
                assert_eq!(groups, 0);
            } else {
                assert!(groups <= count.cast_unsigned() as usize);
            }

            let last = (d % 5000).cast_signed() - 100;
            let win = sieve_window_limit(total, sample_len, last);
            if total <= 0 || sample_len <= 0 || total < sample_len || last <= 0 {
                assert_eq!(win, 0);
            } else {
                assert!(win >= 0 && win <= last && win <= (total - sample_len).saturating_add(1));
            }

            let bad_lim = weigh_bad_limit(1.0, 0.5, fine, sample_len);
            assert!(bad_lim >= 0);

            let sum = f64::from(a) * f64::from(b);
            let dust_val = dust(sum, sample_len);
            assert!(dust_val.is_finite() && dust_val >= DUST_MIN);

            let fft = if (a & 1) == 0 {
                FftSize::Small
            } else {
                FftSize::Large
            };
            let quad = fft.active_quad_end((b % 8192) as usize);
            assert_eq!(quad % 4, 0);
            assert!(quad <= fft.points());
            assert!(SlotId::from_raw((a % 11).cast_signed()).is_some());
            assert_eq!(MARKED, 512);
        }
    }
}

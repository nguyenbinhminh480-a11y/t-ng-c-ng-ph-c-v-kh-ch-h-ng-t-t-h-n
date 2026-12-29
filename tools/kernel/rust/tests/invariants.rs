//! Bộ kiểm thử bất biến miền kiểu thuần host cho nhân `minhno1-kernel` (Edition 2024).
#![cfg(not(target_arch = "wasm32"))]
#![forbid(unsafe_code)]

use minhno1_kernel::types::{
    DUST_MIN, DUST_THRESHOLD, FftSize, KIND_LEN, LEVELS, MARKED, SlotId, dust, dust_scale,
    f32_to_i32_trunc, f64_to_f32_lossy, fold_group_limit, nonneg_usize, rank, sanitize_fine,
    sieve_window_limit, weigh_bad_limit,
};

#[test]
fn slot_id_is_exhaustive_and_bounded() {
    for raw in 0..=10 {
        assert!(SlotId::from_raw(raw).is_some());
    }
    assert!(SlotId::from_raw(-1).is_none());
    assert!(SlotId::from_raw(11).is_none());
}

#[test]
fn fft_size_matches_higham_bound_and_step() {
    assert_eq!(FftSize::from_raw(1024), Some(FftSize::Small));
    assert_eq!(FftSize::from_raw(4096), Some(FftSize::Large));
    assert_eq!(FftSize::from_raw(0), None);
    assert_eq!(FftSize::from_raw(2048), None);
    assert_eq!(FftSize::Small.points(), 1024);
    assert_eq!(FftSize::Large.points(), 4096);
    assert_eq!(FftSize::Small.points_i32(), 1024);
    assert_eq!(FftSize::Large.points_i32(), 4096);

    for bad in [i32::MIN, -5, 0, 1025] {
        assert_eq!(FftSize::Small.step_for(bad), None);
    }
    assert_eq!(FftSize::Small.step_for(1), Some(1024));
    assert_eq!(FftSize::Small.step_for(20), Some(1005));
    assert_eq!(FftSize::Small.step_for(1024), Some(1));
    assert_eq!(FftSize::Large.step_for(4096), Some(1));
    assert_eq!(FftSize::Large.step_for(4097), None);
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
fn sieve_weigh_fine_and_fold_bounds_prevent_overflow_nan_and_oob() {
    assert_eq!(MARKED, 512);
    assert_eq!(sanitize_fine(20, 0.05).to_bits(), 0.05_f32.to_bits());
    assert_eq!(sanitize_fine(512, 0.25).to_bits(), 0.25_f32.to_bits());
    for (len, cost) in [
        (0, 0.05),
        (-1, 0.05),
        (513, 0.05),
        (20, 0.0),
        (20, -0.0),
        (20, -1.0),
        (20, f32::INFINITY),
        (20, f32::NEG_INFINITY),
        (20, f32::NAN),
    ] {
        assert_eq!(sanitize_fine(len, cost).to_bits(), 0.0_f32.to_bits());
    }

    assert_eq!(sieve_window_limit(100, 20, 500), 81);
    assert_eq!(sieve_window_limit(100, 20, 50), 50);
    assert_eq!(sieve_window_limit(10, 20, 5), 0);
    assert_eq!(sieve_window_limit(100, 0, 50), 0);
    assert_eq!(sieve_window_limit(100, 20, -5), 0);
    assert_eq!(sieve_window_limit(i32::MAX, 1, i32::MAX), i32::MAX);

    assert_eq!(weigh_bad_limit(1.0, 0.75, 0.0625, 20), 5);
    assert_eq!(weigh_bad_limit(1.0, 0.0, 1e-38, i32::MAX), i32::MAX);
    assert_eq!(
        weigh_bad_limit(2_147_483_648.0, 0.0, 1.0, i32::MAX),
        i32::MAX
    );
    assert_eq!(weigh_bad_limit(0.5, 0.5, 0.0, i32::MAX), i32::MAX);

    assert_eq!(fold_group_limit(10, 4, 4, 100), 3);
    assert_eq!(fold_group_limit(8, 4, 4, 100), 2);
    assert_eq!(fold_group_limit(9, 4, 4, 100), 3);
    assert_eq!(fold_group_limit(10, 4, 4, 2), 2);
    assert_eq!(fold_group_limit(10, 10, 4, 5), 1);
    assert_eq!(fold_group_limit(10, 99, 4, 5), 1);
    assert_eq!(fold_group_limit(0, 4, 4, 5), 0);
    assert_eq!(fold_group_limit(-5, 4, 4, 5), 0);
    assert_eq!(fold_group_limit(10, 0, 4, 5), 0);
    assert_eq!(fold_group_limit(10, 4, 0, 5), 0);
    assert_eq!(fold_group_limit(10, 4, 4, 0), 0);
    assert_eq!(fold_group_limit(i32::MAX, i32::MAX, 1, 10), 1);
    assert_eq!(
        fold_group_limit(i32::MAX, 1, 1, i32::MAX),
        nonneg_usize(i32::MAX)
    );
}

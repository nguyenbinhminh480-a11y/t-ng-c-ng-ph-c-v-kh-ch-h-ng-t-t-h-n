//! Lát cắt sàng mẫu dài bằng tích chập FFT cơ số 4, chặn sai dáng và lọc ứng viên SIMD128.
use core::arch::wasm32::{
    f32x4_abs, f32x4_add, f32x4_demote_f64x2_zero, f32x4_div, f32x4_ge, f32x4_gt, f32x4_le,
    f32x4_mul, f32x4_splat, f32x4_sqrt, f32x4_sub, f64x2_mul, f64x2_splat, f64x2_sub, i32x4_add,
    i32x4_bitmask, i32x4_extract_lane, i32x4_shuffle, i32x4_splat, i32x4_sub, i64x2_shuffle, v128,
    v128_and, v128_any_true, v128_bitselect, v128_or,
};

use crate::brief_wasm::brief_scan;
use crate::chunk_wasm::load_chunk;
use crate::fft_wasm::{fft_forward, fft_inverse};
use crate::simd::{
    col_offset, demote_f64, dust_wasm, i32_to_usize, load_v128, run_offset, sqrt_f32, store_v128,
    u32_to_usize, usize_to_i32,
};
use crate::state::{BUF, META};
use crate::types::{COLS, FEW, MARKED, sieve_window_limit, weigh_bad_limit};

unsafe fn weigh_shape(half: usize, win: usize, mut most: f32, cut: f32) -> f32 {
    // SAFETY: Single-threaded WASM linear memory owned by kernel.
    let (meta, buf) = unsafe { (&*META.get(), &*BUF.get()) };
    let sample_n = meta.sample_len;
    let sample_u = i32_to_usize(sample_n).min(MARKED);
    let r_off = run_offset(half, meta.fft.points());
    // SAFETY: `r_off + win + sample_u < RUN_STRIDE`.
    let avg_range = unsafe {
        let rng = buf.range.0.as_ptr().add(r_off);
        demote_f64((*rng.add(win + sample_u) - *rng.add(win)) / f64::from(sample_n))
    };
    // SAFETY: `r_off + win + sample_u <= RUN_STRIDE`.
    let body_ptr = unsafe { buf.body.0.as_ptr().add(r_off + win) };
    let fine = meta.fine;
    let enough = weigh_bad_limit(most, cut, fine, sample_n);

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
    // SAFETY: `r_off < RUN_STRIDE`.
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
        if meta.fine > 0.0 && sample_u <= MARKED && score < 9.0 {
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
    // SAFETY: `r_off < RUN_STRIDE` và `col_offset(0, half, fft_n) + fft_n <= 2 * TOP`.
    let (sum_ptr, sq_ptr, en_ptr, path_corr, shape_corr) = unsafe {
        (
            buf.sum.0.as_ptr().add(r_off),
            buf.sq.0.as_ptr().add(r_off),
            buf.en.0.as_ptr().add(r_off),
            buf.zp.0.as_ptr().add(col_offset(0, half, fft_n)),
            buf.zs.0.as_ptr().add(col_offset(0, half, fft_n)),
        )
    };

    let eps = meta.fft.eps();
    let ep = f32x4_splat(eps * norm_p * 1.01);
    let es = f32x4_splat(eps * norm_s * 1.01);
    let inv_4n = f64x2_splat(1.0 / f64::from(4 * sample_n));
    let half5 = f32x4_splat(0.5);
    let low_cut = f32x4_splat(cut);
    let want_sq = f32x4_splat(need * need);
    let inf_vec = f32x4_splat(f32::INFINITY);
    // SAFETY: `r_off + chunk_u < RUN_STRIDE`.
    let (sq_total, en_total) = unsafe { (*sq_ptr.add(chunk_u), *en_ptr.add(chunk_u)) };
    let flat_v = f32x4_splat(dust_wasm(sq_total, sample_n));
    let bare_v = f32x4_splat(dust_wasm(en_total, sample_n));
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
        let ((lo, hi), (sql, sqh)) =
            unsafe { (gap4(sum_ptr, win, sample_u), gap4(sq_ptr, win, sample_u)) };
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
        let ((enl, enh), shape_raw) =
            unsafe { (gap4(en_ptr, win, sample_u), load_v128(shape_corr.add(win))) };
        let all_en = narrow_f64x4(enl, enh);
        let odd = v128_or(odd_base, f32x4_le(all_en, bare_v));
        let shape_val = f32x4_add(shape_raw, es);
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

pub(crate) fn sieve_impl(mut from: i32, last: i32, cut: f64) -> i32 {
    let cut_f32 = demote_f64(cut) - 1e-6;
    // SAFETY: Single-threaded WASM module; sample/block state initialized by `kernel.js`.
    unsafe {
        let (meta, buf) = (&*META.get(), &mut *BUF.get());
        let limit = sieve_window_limit(meta.total, meta.sample_len, last);
        if from < 0 || limit <= from {
            buf.next = from;
            return 0;
        }
        if meta.sample_len <= usize_to_i32(FEW) {
            return brief_scan(from, limit, cut_f32);
        }
        let fft = meta.fft;
        let fft_n = fft.points();
        let fft_i32 = fft.points_i32();
        let Some(step) = fft.step_for(meta.sample_len) else {
            buf.next = from;
            return 0;
        };
        let mut got = 0_usize;

        while from < limit && got == 0 {
            buf.norm = [0.0; COLS];
            let mut at = [0_i32; 2];
            let mut chunk_lens = [0_i32; 2];
            let mut ends = [0_i32; 2];
            let mut live = [false; 2];
            for half in 0..2 {
                let start = from.saturating_add(usize_to_i32(half).saturating_mul(step));
                let half_end = (limit - start).min(step);
                let half_len = (meta.total - start).min(fft_i32);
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
            from = from.saturating_add(step.saturating_mul(2));
            if !live[0] && !live[1] {
                continue;
            }

            let tw_ptr = buf.tw.0.as_ptr();
            for col in 0..COLS {
                let re = buf.x.0.as_mut_ptr().add(col_offset(col, 0, fft_n));
                let im = buf.x.0.as_mut_ptr().add(col_offset(col, 1, fft_n));
                fft_forward(re, im, tw_ptr, fft);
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

            fft_inverse(path_re, path_im, tw_ptr, fft);
            fft_inverse(shape_re, shape_im, tw_ptr, fft);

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

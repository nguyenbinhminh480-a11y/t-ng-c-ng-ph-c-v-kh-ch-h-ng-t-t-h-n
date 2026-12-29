//! Lát cắt so thẳng mẫu ngắn 1–4 nến (`brief_scan`) dùng SIMD128 tất định.
use core::arch::wasm32::{
    f32x4_abs, f32x4_add, f32x4_convert_i32x4, f32x4_div, f32x4_gt, f32x4_max, f32x4_mul,
    f32x4_pmin, f32x4_splat, f32x4_sqrt, f32x4_sub, i32x4_bitmask, i32x4_max, i32x4_min, i32x4_sub,
    v128, v128_any_true, v128_bitselect,
};

use crate::simd::{
    demote_f64, i32_to_usize, load_four_candles, load_v128, store_v128, u32_to_usize, usize_to_i32,
};
use crate::state::{BUF, KernelBuffers, META};
use crate::types::{CTX, LEAD, NEAR, PIECE};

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
    // SAFETY: `from >= lead >= 0` và `from - lead <= total` trong bộ đệm `px`.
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

pub(crate) unsafe fn brief_scan(mut from: i32, last: i32, cut: f32) -> i32 {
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
        from = from.saturating_add(usize_to_i32(PIECE));
    }
    buf.next = from;
    usize_to_i32(got)
}

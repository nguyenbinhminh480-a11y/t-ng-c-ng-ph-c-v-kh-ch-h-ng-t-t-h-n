//! Lát cắt biến đổi Fourier cơ số 4 (N điểm = 1024 hoặc 4096) dùng SIMD128 tất định.
//! Không truy cập trạng thái toàn cục `state.rs`; chỉ thao tác trên con trỏ bộ đệm được truyền vào.
use core::arch::wasm32::{f32x4_add, f32x4_mul, f32x4_sub};

use crate::simd::{load_v128, store_v128, turn4};
use crate::types::{FftSize, TOP};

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

pub(crate) unsafe fn fft_forward(re: *mut f32, im: *mut f32, tw_base: *const f32, fft: FftSize) {
    let fft_n = fft.points();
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

pub(crate) unsafe fn fft_inverse(re: *mut f32, im: *mut f32, tw_base: *const f32, fft: FftSize) {
    let fft_n = fft.points();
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

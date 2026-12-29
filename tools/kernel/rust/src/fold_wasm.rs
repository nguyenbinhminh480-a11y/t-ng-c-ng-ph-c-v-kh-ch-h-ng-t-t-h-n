//! Lát cắt gộp khung thời gian (`fold`) bằng SIMD128 tất định.
use core::arch::wasm32::{i32x4_max, i32x4_min, i32x4_replace_lane, i32x4_shuffle};

use crate::simd::{i32_to_usize, load_v128, store_v128};
use crate::state::META;

pub(crate) fn fold_impl(
    head: i32,
    many: i32,
    mut count: i32,
    mut out: *mut i32,
    mut quiet: *mut u8,
) {
    if count <= 0 || head <= 0 || many <= 0 {
        return;
    }
    // SAFETY: Single-threaded WASM module; `kernel.js` allocates `out` and `quiet`.
    unsafe {
        let meta = &*META.get();
        let px_base = meta.px;
        let idle_base = meta.idle;
        let total = meta.total;
        if total <= 0 {
            return;
        }
        let mut idx = 0_i32;
        let mut next = head;
        while count > 0 {
            if idx >= total {
                break;
            }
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
            next = next.saturating_add(many);
            out = out.add(4);
        }
    }
}

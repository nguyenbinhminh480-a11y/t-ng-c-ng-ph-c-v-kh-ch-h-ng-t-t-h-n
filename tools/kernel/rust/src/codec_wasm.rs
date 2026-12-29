//! Lát cắt giải mã tệp nến nhị phân rANS (`ranges`, `within`, `gaps`).
use crate::simd::{i32_to_usize, low_u32, u32_to_usize};
use crate::state::{BUF, META};
use crate::types::{CAP, LEVELS, rank};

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

pub(crate) fn ranges_impl(count: i32, out: *mut i32) {
    if count <= 0 {
        return;
    }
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

pub(crate) fn within_impl(count: i32, room: *mut i32, out: *mut i32, sign: i32) {
    if count <= 0 {
        return;
    }
    let total = i32_to_usize(count);
    let is_signed = sign != 0;
    let sign_u = u32::from(is_signed);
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

#[derive(Copy, Clone)]
pub(crate) struct GapsInput {
    pub(crate) body: *const i32,
    pub(crate) up: *const i32,
    pub(crate) down: *const i32,
    pub(crate) from: i32,
    pub(crate) to: i32,
    pub(crate) close: i32,
    pub(crate) unit: i32,
    pub(crate) px: *mut i32,
}

pub(crate) fn gaps_impl(input: GapsInput) {
    let GapsInput {
        body,
        up,
        down,
        from,
        to,
        mut close,
        unit,
        px,
    } = input;
    if from < 0 || to <= from {
        return;
    }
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

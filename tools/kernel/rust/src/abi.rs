//! Vỏ Adapter FFI duy nhất xuất 11 điểm ABI WebAssembly khớp tuyệt đối với `web/js/core/kernel.js`.
use crate::codec_wasm::{GapsInput, gaps_impl, ranges_impl, within_impl};
use crate::fold_wasm::fold_impl;
use crate::sieve_wasm::sieve_impl;
use crate::simd::usize_to_u32;
use crate::state::{BUF, META, heap_base_addr};
use crate::types::{FftSize, SlotId, sanitize_fine};

#[unsafe(export_name = "heap")]
pub extern "C" fn heap() -> u32 {
    heap_base_addr()
}

#[unsafe(export_name = "slot")]
pub extern "C" fn slot(raw_id: i32) -> u32 {
    let Some(id) = SlotId::from_raw(raw_id) else {
        return 0;
    };
    let base = BUF.get();
    // SAFETY: Raw field address projections on static `BUF` without aliasing references.
    let ptr: *const u8 = unsafe {
        match id {
            SlotId::Twiddle => (&raw const (*base).tw).cast(),
            SlotId::KernelPath => (&raw const (*base).kp).cast(),
            SlotId::KernelShape => (&raw const (*base).ks).cast(),
            SlotId::MaxPath => (&raw const (*base).mp).cast(),
            SlotId::MaxShape => (&raw const (*base).ms).cast(),
            SlotId::Edge => (&raw const (*base).edge).cast(),
            SlotId::At => (&raw const (*base).at).cast(),
            SlotId::Most => (&raw const (*base).most).cast(),
            SlotId::Next => (&raw const (*base).next).cast(),
            SlotId::Kind => (&raw const (*base).kind).cast(),
            SlotId::Aim => (&raw const (*base).aim).cast(),
        }
    };
    usize_to_u32(ptr as usize)
}

#[unsafe(export_name = "sample")]
pub extern "C" fn sample(len: i32, quiet: i32, cost: f32, size: i32) {
    let fft = FftSize::from_raw(size).unwrap_or(FftSize::Small);
    let sample_len = len.max(0);
    // SAFETY: Single-threaded WASM module; no concurrent mutation.
    unsafe {
        let meta = &mut *META.get();
        meta.sample_len = sample_len;
        meta.max_idle = quiet.max(0);
        meta.fine = sanitize_fine(sample_len, cost);
        meta.fft = fft;
    }
}

#[unsafe(export_name = "block")]
pub extern "C" fn block(px: *const i32, idle: *const u8, count: i32) {
    // SAFETY: Single-threaded WASM module; pointers validated by `kernel.js`.
    unsafe {
        let meta = &mut *META.get();
        meta.px = px;
        meta.idle = idle;
        meta.total = count.max(0);
    }
}

#[unsafe(export_name = "begin")]
pub extern "C" fn begin(
    x: u32,
    at: u32,
    words: *const u16,
    bits: *const u8,
    tables: *const i32,
    map: *const i32,
) {
    // SAFETY: Single-threaded WASM module; buffers allocated and pinned by `kernel.js`.
    unsafe {
        let meta = &mut *META.get();
        meta.rans_state = x;
        meta.bit_pos = at;
        meta.word_ptr = words;
        meta.bits_ptr = bits;
        meta.tables_ptr = tables;
        meta.map_ptr = map;
        meta.mean = 0;
        meta.edge_sign = 0;
    }
}

#[unsafe(export_name = "state")]
pub extern "C" fn state() -> u32 {
    // SAFETY: Single-threaded WASM module.
    unsafe { (*META.get()).rans_state }
}

#[unsafe(export_name = "ranges")]
pub extern "C" fn ranges(count: i32, out: *mut i32) {
    ranges_impl(count, out);
}

#[unsafe(export_name = "within")]
pub extern "C" fn within(count: i32, room: *mut i32, out: *mut i32, sign: i32) {
    within_impl(count, room, out, sign);
}

#[unsafe(export_name = "gaps")]
pub extern "C" fn gaps(
    body: *const i32,
    up: *const i32,
    down: *const i32,
    from: i32,
    to: i32,
    close: i32,
    unit: i32,
    px: *mut i32,
) {
    gaps_impl(GapsInput {
        body,
        up,
        down,
        from,
        to,
        close,
        unit,
        px,
    });
}

#[unsafe(export_name = "fold")]
pub extern "C" fn fold(head: i32, many: i32, count: i32, out: *mut i32, quiet: *mut u8) {
    fold_impl(head, many, count, out, quiet);
}

#[unsafe(export_name = "sieve")]
pub extern "C" fn sieve(from: i32, last: i32, cut: f64) -> i32 {
    sieve_impl(from, last, cut)
}

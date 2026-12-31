//! Chủ sở hữu duy nhất của bộ đệm tĩnh và siêu dữ liệu trong bộ nhớ tuyến tính WASM (chuẩn Edition 2024).
use core::cell::UnsafeCell;
use core::ptr::null;

use crate::simd::usize_to_u32;
use crate::types::{
    Aim, Aligned, COLS, FEW, FftSize, KIND_LEN, Kind, LEAD, MARKED, PIECE, RUN_STRIDE, SHAPE_COLS,
    TOP,
};

// SAFETY: Biểu tượng liên kết `lld` wasm32 `__heap_base` chỉ lấy địa chỉ qua `&raw const`, không giải tham chiếu.
unsafe extern "C" {
    static __heap_base: u8;
}

/// Bao bọc trạng thái đơn luồng trong bộ nhớ tuyến tính WASM (chuẩn Edition 2024, cấm `static mut` ref).
pub(crate) struct WasmCell<T>(UnsafeCell<T>);

// SAFETY: Nhân WASM của `minhno1` chạy hoàn toàn đơn luồng bên trong một Web Worker duy nhất.
unsafe impl<T> Sync for WasmCell<T> {}

impl<T> WasmCell<T> {
    const fn new(value: T) -> Self {
        Self(UnsafeCell::new(value))
    }

    pub(crate) const fn get(&self) -> *mut T {
        self.0.get()
    }
}

pub(crate) struct KernelBuffers {
    pub(crate) tw: Aligned<[f32; 2 * TOP]>,
    pub(crate) kp: Aligned<[f32; 2 * COLS * TOP]>,
    pub(crate) ks: Aligned<[f32; 2 * SHAPE_COLS * TOP]>,
    pub(crate) mp: [f32; COLS],
    pub(crate) ms: [f32; SHAPE_COLS],
    pub(crate) x: Aligned<[f32; 2 * COLS * TOP]>,
    pub(crate) zp: Aligned<[f32; 2 * TOP]>,
    pub(crate) zs: Aligned<[f32; 2 * TOP]>,
    pub(crate) sum: Aligned<[f64; RUN_STRIDE]>,
    pub(crate) sq: Aligned<[f64; RUN_STRIDE]>,
    pub(crate) en: Aligned<[f64; RUN_STRIDE]>,
    pub(crate) range: Aligned<[f64; RUN_STRIDE]>,
    pub(crate) quiet: [i32; RUN_STRIDE],
    pub(crate) body: Aligned<[f32; RUN_STRIDE]>,
    pub(crate) edge: Aligned<[[f32; MARKED + 4]; 3]>,
    pub(crate) at: [i32; 2 * TOP],
    pub(crate) most: [f32; 2 * TOP],
    pub(crate) next: i32,
    pub(crate) kind: [[Kind; KIND_LEN]; 3],
    pub(crate) aim: Aim,
    pub(crate) bar: Aligned<[[f32; PIECE + LEAD + 16]; 4]>,
    pub(crate) norm: [f32; COLS],
}

pub(crate) struct KernelMeta {
    pub(crate) px: *const i32,
    pub(crate) idle: *const u8,
    pub(crate) total: i32,
    pub(crate) sample_len: i32,
    pub(crate) max_idle: i32,
    pub(crate) fine: f32,
    pub(crate) fft: FftSize,
    pub(crate) rans_state: u32,
    pub(crate) bit_pos: u32,
    pub(crate) word_ptr: *const u16,
    pub(crate) bits_ptr: *const u8,
    pub(crate) tables_ptr: *const i32,
    pub(crate) map_ptr: *const i32,
    pub(crate) mean: i32,
    pub(crate) edge_sign: i32,
}

pub(crate) static BUF: WasmCell<KernelBuffers> = WasmCell::new(KernelBuffers {
    tw: Aligned([0.0; 2 * TOP]),
    kp: Aligned([0.0; 2 * COLS * TOP]),
    ks: Aligned([0.0; 2 * SHAPE_COLS * TOP]),
    mp: [0.0; COLS],
    ms: [0.0; SHAPE_COLS],
    x: Aligned([0.0; 2 * COLS * TOP]),
    zp: Aligned([0.0; 2 * TOP]),
    zs: Aligned([0.0; 2 * TOP]),
    sum: Aligned([0.0; RUN_STRIDE]),
    sq: Aligned([0.0; RUN_STRIDE]),
    en: Aligned([0.0; RUN_STRIDE]),
    range: Aligned([0.0; RUN_STRIDE]),
    quiet: [0; RUN_STRIDE],
    body: Aligned([0.0; RUN_STRIDE]),
    edge: Aligned([[0.0; MARKED + 4]; 3]),
    at: [0; 2 * TOP],
    most: [0.0; 2 * TOP],
    next: 0,
    kind: [[Kind { least: 0, bits: 0 }; KIND_LEN]; 3],
    aim: Aim {
        path: [0.0; 4 * FEW],
        form: [0.0; 3 * FEW],
        geo: [0.0; 3],
        weight: 0.0,
        amp: 0.0,
        rel: 0.0,
        both: [0.0; 2],
    },
    bar: Aligned([[0.0; PIECE + LEAD + 16]; 4]),
    norm: [0.0; COLS],
});

pub(crate) static META: WasmCell<KernelMeta> = WasmCell::new(KernelMeta {
    px: null(),
    idle: null(),
    total: 0,
    sample_len: 0,
    max_idle: 0,
    fine: 0.0,
    fft: FftSize::Small,
    rans_state: 0,
    bit_pos: 0,
    word_ptr: null(),
    bits_ptr: null(),
    tables_ptr: null(),
    map_ptr: null(),
    mean: 0,
    edge_sign: 0,
});

/// Địa chỉ byte đầu tiên của vùng heap tuyến tính sau toàn bộ biến tĩnh của nhân WASM.
#[inline]
pub(crate) fn heap_base_addr() -> u32 {
    usize_to_u32((&raw const __heap_base) as usize)
}

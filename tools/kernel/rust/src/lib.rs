//! Nhân tính toán WebAssembly SIMD128 cho `minhno1` (Rust Edition 2024, `#![no_std]` trên `wasm32`, 0 phụ thuộc).
#![cfg_attr(all(target_arch = "wasm32", not(test)), no_std)]
#![deny(warnings, clippy::all, clippy::pedantic)]

pub mod types;

#[cfg(target_arch = "wasm32")]
mod wasm_kernel;

#[cfg(all(target_arch = "wasm32", not(test)))]
#[panic_handler]
fn panic_abort(_info: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

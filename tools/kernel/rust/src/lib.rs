//! Nhân tính toán WebAssembly SIMD128 cho `minhno1` (Rust Edition 2024, `#![no_std]` trên `wasm32`, 0 phụ thuộc).
//! Kiến trúc Modular Monolith + Hexagonal Core (`types` cấm tuyệt đối `unsafe`) và các lát cắt dọc WASM một chiều.
#![cfg_attr(all(target_arch = "wasm32", not(test)), no_std)]
#![deny(warnings, clippy::all, clippy::pedantic)]

pub mod types;

#[cfg(target_arch = "wasm32")]
mod abi;
#[cfg(target_arch = "wasm32")]
mod brief_wasm;
#[cfg(target_arch = "wasm32")]
mod chunk_wasm;
#[cfg(target_arch = "wasm32")]
mod codec_wasm;
#[cfg(target_arch = "wasm32")]
mod fft_wasm;
#[cfg(target_arch = "wasm32")]
mod fold_wasm;
#[cfg(target_arch = "wasm32")]
mod sieve_wasm;
#[cfg(target_arch = "wasm32")]
mod simd;
#[cfg(target_arch = "wasm32")]
mod state;

#[cfg(all(target_arch = "wasm32", not(test)))]
#[panic_handler]
fn panic_abort(_info: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

---
name: conformance-polyglot
description: Dùng khi sửa định dạng nhị phân nến codec, nhân WASM SIMD128 C/Rust, thuật toán khớp 20 đoạn hoặc bộ vector chuẩn đa ngôn ngữ trong minhno1.
---

# Đồng nhất 4 Chiều Đa ngôn ngữ (`minhno1`)

Áp dụng cho mọi thay đổi trên `web/js/core/codec.js`, `web/js/core/match.js`, `web/js/core/kernel.js`, `tools/codec.py`, `tools/kernel/scan.c`, `tools/kernel/rust/` và `tests/conformance/`.

1. **Đọc trước khi sửa:** `docs/adr/ADR-003-codec-wasm-parity.md`, `docs/bai-hoc/codec-wasm.md` và chạy `node tools/arch-map.mjs --impact <tệp>`.
2. **Luật khớp từng bit (Luật 3):**
   - Mọi đường tăng tốc JS / C WASM / Rust WASM phải khớp tuyệt đối 20 đoạn giống nhất với lời giải vét cạn `tests/oracle.js`.
   - Cấm Relaxed SIMD (`BIT_EXACT_GUARD`), cấm `#[allow(...)]`/`.unwrap()` trong mã sản xuất Rust và cấm thêm crate vào `tools/kernel/rust/Cargo.toml`.
   - Sửa `tests/oracle.js` hoặc `tests/conformance/` cần xác nhận `ALLOW_INVARIANT_COEDIT=1`.
3. **Nghiệm thu 4 chiều:**
   - JS + C WASM + Oracle: `node --test tests/codec.test.js tests/match.test.js tests/kernel.test.js tests/conformance.test.js`
   - SAST C/Rust: `node tools/kernel/build.mjs --audit && node tools/kernel/rust-build.mjs --audit`
   - Python: `python3 -m unittest tests/test_build.py && python3 -O -m unittest tests/test_build.py`
   - Khi chạm `tools/kernel/rust/`: `node tools/kernel/rust-build.mjs --check --parity`

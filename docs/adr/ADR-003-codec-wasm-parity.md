# ADR-003: Khớp tuyệt đối đa ngôn ngữ giữa JS, Python, C WASM và Rust WASM

## Bối cảnh

Kho nến lịch sử được xây dựng bằng Python (`tools/build.py`), giải mã và tìm kiếm 20 đoạn giống nhất ở trình duyệt bằng JavaScript (`web/js/core/codec.js`, `web/js/core/match.js`) kèm nhân tăng tốc WASM SIMD128 (`tools/kernel/scan.c` và bản Rust Edition 2024 tại `tools/kernel/rust/`). Mọi sai lệch dù nhỏ ở định dạng nhị phân hay làm tròn số dấu phẩy động đều gây lệch kết quả tìm kiếm.

## Quyết định

1. **Lời giải vét cạn là trọng tài duy nhất:** Mọi tối ưu hoá (FFT, WASM SIMD128, Web Worker pool) phải khớp tuyệt đối kết quả "20 đoạn giống nhất" của `tests/oracle.js` (Luật 3).
2. **Hợp đồng đa ngôn ngữ có bài kiểm chéo:** Hằng số định dạng `FORMAT`, khung thời gian lưu trữ, kích thước khối và giải mã nhị phân được đối chiếu tự động giữa Python và JS qua `tests/contracts.test.js`, `tests/rules.test.js` và `tests/py/test_codec.py`.
3. **Cấm Relaxed SIMD và tái lập từng byte:** Nhân WASM cấm các lệnh không tất định giữa các CPU (Relaxed SIMD) và phải biên dịch tái lập từng byte (byte-for-byte reproducible).
4. **Hàng rào Rust độc lập không crate ngoài:** Nhân Rust chạy `#![no_std]` trên `wasm32`, `#![forbid(unsafe_code)]` ở tầng kiểu thuần, mọi khối `unsafe` kèm `// SAFETY:` trực tiếp và đi qua cổng `tools/kernel/rust_agent_gate.py`.

## Hậu quả & điều cấm sửa bậy

- Không sửa hằng số định dạng kho trong `tools/build.py` hoặc `web/js/core/catalog.js` mà không cập nhật đồng bộ cả hai phía và chạy `tests/contracts.test.js` + `tests/py/test_codec.py`.
- Không thay phép toán chuẩn IEEE-754 sang FMA/Relaxed SIMD làm sai lệch thứ hạng cận biên so với `tests/oracle.js`.

## Bài canh

- `tests/oracle.js`, `tests/contracts.test.js`, `tests/kernel.test.js`, `tests/codec.test.js`, `tests/py/test_codec.py`.

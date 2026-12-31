---
name: bao-tri-rust-2024
description: Chỉ thị bảo trì và tối ưu tự hành cho Rust bản mới nhất (Edition 2024+) theo nguyên lý biên dịch trước kiểm thử, 0 đường tắt, tái lập từng byte và khớp cổng đa ngôn ngữ minhno1.
---

# Bảo trì tự hành Rust Edition 2024+ (`minhno1`)

Áp dụng cho `tools/kernel/rust/` (hoặc crate Rust Edition 2024+ chỉ định rõ `pkg`, `scope`) theo nguyên tắc **khóa bất biến trong hệ kiểu trước**, giữ trọn 6 luật bất biến `AGENTS.md` và cổng đa ngôn ngữ `ARCHITECTURE.md` mục 4.

## 1. Bất biến cứng (Fail-Closed)

- **Không bịa số liệu:** mọi phiên bản, `file:line`, kết quả lệnh và số đo lấy từ stdout thực tế.
- **Rust Edition 2024 (`resolver = "3"`):** tuân `tools/kernel/rust/rust-toolchain.toml` (hoặc bản ổn định `<= 45` ngày). Dùng cú pháp Edition 2024 (`#[unsafe(export_name = "...")]`, `unsafe extern`, `unsafe_op_in_unsafe_fn`, tránh `static mut`).
- **Biên dịch trước kiểm thử:** giữ ổn định ranh giới `pub`, dùng Newtype/Enum (`SlotId`, `FftSize`), `Option`/`Result` và `match` vét cạn.
- **0 đường tắt & 0 crate ngoài:** trong mã không phải `#[cfg(test)]`, cấm `#[allow(...)]`, `#[expect(...)]`, `.unwrap()`, `.expect()`, `panic!()`, `unreachable!()`, `todo!()`, `unimplemented!()`, `unsafe` thiếu `// SAFETY:` ngay trước đó và cấm thêm crate ngoài `Cargo.toml`.
- **Cấm Relaxed SIMD (`BIT_EXACT_GUARD`):** chỉ dùng SIMD128 tất định (`core::arch::wasm32`), khớp từng bit với `tests/oracle.js`.
- **Cấm `/tmp`:** đặt `--target-dir` tại `$HOME/.cache/minhno1-scratch/` rồi dọn sạch.

## 2. Gọi nhanh 1-Shot (`Self-Discover Fix & Small Improve`)

```yaml
id: RS-XXXX
pkg: "minhno1-kernel"
scope: ["tools/kernel/rust/src/"]
allowed_paths: ["tools/kernel/rust/src/", "tests/"]
max_findings: 3
```

## 3. Cổng thực thi tất định v4 (`tools/kernel/rust_agent_gate.py`)

Mọi trạng thái lưu tại `.git/agent-gate-state.json` (không làm bẩn `git status`); ưu tiên thêm `--agent` để nhận JSON 1 dòng gọn. Hỗ trợ gọi qua `just -f tools/kernel/justfile` hoặc trực tiếp `python3 tools/kernel/rust_agent_gate.py`:

1. **Pha 1 — Gate & Baseline (chỉ đọc):**
   `python3 tools/kernel/rust_agent_gate.py phase1 --pkg "<pkg>" --target-file "" --feature-flags "" --agent`
   - Nếu mã thoát `!= 0` → **DỪNG (`HALT`)** theo đúng `halt_code` (`OUTDATED_TOOLCHAIN`, `DIRTY_WORKTREE`, `BASELINE_BROKEN`). Bỏ qua tệp đã dirty trong `pre_existing_dirty`.
2. **Pha 2 — Quét & vá tối giản trong `scope`:**
   - Chọn tối đa `max_findings` lỗi thực (tràn số, ép kiểu `as` mất dữ liệu, lỗi biên FFI/SIMD) hoặc cải tiến siết kiểu rủi ro thấp không phá `pub` SemVer. Không có điểm đáng sửa → dừng và báo `NO_ACTION_NEEDED`.
   - Lỗi logic: viết 1 bài kiểm đỏ tái hiện trước; nếu bất ngờ xanh → hoàn nguyên và dừng (`UNREPRODUCIBLE`). Không chạm `Cargo.lock`.
3. **Pha 3 — Verify tất định (tối đa 3 vòng):**
   - `python3 tools/kernel/rust_agent_gate.py phase3 --test-filter "<filter>" --require-nonzero-tests --agent` (chạy `rustfmt`, `clippy` host + `wasm32-unknown-unknown` `-C target-feature=+simd128`, `cargo test`, doctest, SemVer, diff/lock audit và đặt `"miri_required": true` nếu chạm `unsafe`).
   - Kiểm SAST + tái lập SHA-256 + đối chiếu 4 chiều: `node tools/kernel/rust-build.mjs --audit` và `node tools/kernel/rust-build.mjs --check --parity`.
   - Nếu có benchmark: `python3 tools/kernel/rust_agent_gate.py bench --mode baseline|compare --fail-on-regression --agent`.
   - Nếu `"miri_required": true`: `python3 tools/kernel/rust_agent_gate.py miri --require-nonzero-tests --agent` (nếu thiếu nightly Miri, ghi rõ `SKIPPED_UNAVAILABLE` và kiểm biên bằng `rust-build.mjs --audit --check`).
4. **Pha 4 — Khóa rào chắn tĩnh (khi có sai sót thao tác):** thăng cấp lỗi thành kiểu mới, `compile_fail` doctest hoặc luật trong `tools/kernel/rust-build.mjs` / `tools/hooks/gates.mjs`, rồi chạy lại Pha 3.
5. **Pha 5 — Hoàn nguyên & Báo cáo:**
   - Quá 3 vòng vẫn đỏ hoặc cần phá SemVer → chạy `python3 tools/kernel/rust_agent_gate.py abort --task-branch "<branch>"` để hoàn nguyên sạch mà giữ nguyên tệp dirty của người dùng.
   - Chỉ ghi `status: COMPLETED` khi 100% cổng xanh; dừng sớm thì ghi đúng `halt_code`, tóm tắt và bước tiếp theo.

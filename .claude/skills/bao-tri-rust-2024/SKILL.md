---
name: bao-tri-rust-2024
description: Chỉ thị bảo trì và tối ưu tự hành cho Rust bản mới nhất (Edition 2024+) theo nguyên lý biên dịch trước kiểm thử, 0 đường tắt, tái lập từng byte và khớp cổng đa ngôn ngữ minhno1.
---

# Bảo trì tự hành Rust Edition 2024+ (`minhno1`)

Áp dụng cho crate Rust trong `tools/kernel/rust/` (hoặc kho Rust Edition 2024+ chỉ định rõ `pkg`, `target`, `objective`) theo nguyên tắc **khóa bất biến trong hệ kiểu và trình biên dịch trước để lỗi không thể biên dịch**, giữ tuyệt đối 6 luật bất biến của `AGENTS.md` và cổng đa ngôn ngữ tại `ARCHITECTURE.md` mục 4.

## 1. Bất biến cứng (Fail-Closed)

- **Không bịa số liệu:** mọi phiên bản, ngày phát hành, đường dẫn `file:line`, kết quả lệnh và chỉ số đo phải lấy từ stdout thực tế.
- **Bản Rust ổn định mới nhất (`edition = "2024"`, `resolver = "3"`):** từ chối nếu tuổi bản `rustc` vượt `45` ngày so với ngày hệ thống hoặc `rustup check` báo có bản ổn định mới hơn. Dùng cú pháp Edition 2024 (`#[unsafe(export_name = "...")]`, `unsafe extern`, `unsafe_op_in_unsafe_fn`, tránh tham chiếu `static mut`).
- **Biên dịch trước kiểm thử:** giữ ổn định ranh giới `pub`, dùng Newtype/Enum (`SlotId`, `FftSize`), `Option`/`Result` và `match` vét cạn ở tầng nội bộ để loại bỏ kiểm thử dư thừa.
- **Cấm tuyệt đối đường tắt và phụ thuộc lạ:** trong mã không phải kiểm thử, cấm `#[allow(...)]`, `#[expect(...)]`, `.unwrap()`, `.expect()`, `panic!()`, `unreachable!()`, `todo!()`, `unimplemented!()`, `unsafe` thiếu chú thích `// SAFETY:` và cấm thêm crate ngoài `Cargo.toml` khi chưa được phê duyệt.
- **Cấm Relaxed SIMD (`BIT_EXACT_GUARD`):** mọi phép giải mã và gộp khung chỉ dùng SIMD128 tất định (`core::arch::wasm32`), bảo đảm khớp từng bit với `tests/oracle.js` trên mọi kiến trúc CPU.
- **Không dùng `/tmp` và không làm bẩn kho:** đặt `--target-dir` vào `$HOME/.cache/minhno1-scratch/` rồi dọn sạch.

## 2. Hợp đồng Ticket 7 dòng (`fix+improve`, `fix`, `hygiene`, `opt`, `fix+opt`)

Mọi tác vụ có thể gửi ngắn gọn qua Ticket 7 dòng dùng `just -f tools/kernel/justfile agent-p1` / `agent-p3` / `agent-abort`:

```yaml
id: RS-XXXX
kind: fix+improve                            # fix+improve | fix | hygiene | opt | fix+opt
pkg: "minhno1-kernel"                        # Tên [package].name trong Cargo.toml
target: "tools/kernel/rust/src/types.rs :: ten_ham"
fix: "<lỗi cần sửa>"                         # Bắt buộc tái hiện fail trước khi vá
improve: "<cải tiến nhỏ cùng phạm vi>"       # Siết kiểu, bỏ clone/alloc thừa, hiện đại hóa 2024+
allowed_paths: ["tools/kernel/rust/src/", "tests/"]
# bench_filter: ""                           # Chỉ bỏ comment khi cần đo tốc độ
```

- Khi `kind: fix+improve`: bắt buộc hoàn tất và báo cáo rõ **cả 2 vế** `fix:` (có test tái hiện đỏ trước → xanh sau) và `improve:` (giữ nguyên `pub` SemVer) trong cùng 1 lượt gọn.
- Chỉ chạy `agent-bench baseline` (Pha 1) và `agent-bench patched` / `compare` (Pha 3) khi `bench_filter` không rỗng (hoặc `kind` là `opt` / `fix+opt`).

## 3. Quy trình 5 pha bắt buộc

- **Cổng thực thi tất định v4 (Bắt buộc khi tồn tại `tools/kernel/rust_agent_gate.py`):** mọi trạng thái lưu tại `.git/agent-gate-state.json` (không làm bẩn `git status`), hỗ trợ bọc 1 dòng qua `just -f tools/kernel/justfile` hoặc gọi trực tiếp `python3 tools/kernel/rust_agent_gate.py`:
  - **Pha 1 (Bước 1–5 & 7):** chạy `python3 tools/kernel/rust_agent_gate.py phase1 --pkg "<pkg>" --target-file "<target_file>" --feature-flags "<feature_flags>" --offline-freshness "<halt|warn>"` (hoặc `just -f tools/kernel/justfile agent-p1 ...`). Nếu mã thoát `!= 0`, **DỪNG NGAY** theo đúng `halt_code` trong JSON (cấm tự diễn giải ngược lại).
  - **Pha 3 (Format, Clippy Delta host + wasm32, Test >= 1, Doctest, SemVer, Diff/Lock Audit):** chạy `python3 tools/kernel/rust_agent_gate.py phase3 --test-filter "<filter>" --require-nonzero-tests`. Mọi JSON có `status != "PASS"` đều làm hỏng vòng lặp; parser ngoặc nhọn xử lý chính xác mọi khối `#[cfg(test)]` dù đặt giữa tệp.
  - **Đo hiệu năng có kiểm soát timeout (`bench`):** chỉ chạy khi `bench_filter` không rỗng hoặc `opt`/`fix+opt` — chạy `python3 tools/kernel/rust_agent_gate.py bench --mode baseline --cmd "<lệnh đo>"` trước khi vá và `--mode compare --fail-on-regression` sau khi vá.
  - **Kiểm tra UB (`miri`):** khi chạm mã `unsafe`, chạy `python3 tools/kernel/rust_agent_gate.py miri --require-nonzero-tests` để bắt `Undefined Behavior` và phân tách `unsupported operation`.
  - **Pha 5 Hoàn nguyên sạch (`abort`):** chạy `python3 tools/kernel/rust_agent_gate.py abort --task-branch "<task_branch>"` thay vì chạy lệnh `git` thủ công để bảo toàn 100% tệp dirty của người dùng.

### Pha 1 — Kiểm độ mới công cụ, đường cơ sở và khoanh vùng (Chỉ đọc)
1. Chạy `date -u +%Y-%m-%d`, `rustc --version`, `cargo --version`, `rustup check`, `git rev-parse --short HEAD`, `git status --porcelain`, và `cargo metadata --no-deps --format-version 1`.
   - Nếu `edition < 2024`, `rustc` quá `45` ngày, hoặc `rustup check` có bản mới hơn → **DỪNG (`OUTDATED_TOOLCHAIN`)**.
   - Nếu tệp mục tiêu đang có sửa đổi chưa commit → **DỪNG (`DIRTY_WORKTREE`)**.
2. Kiểm tra nhanh công cụ tùy chọn (không chặn): `cargo nextest --version`, `cargo semver-checks --version`, `cargo +nightly miri --version`.
3. Chạy `cargo clippy --all-targets -- -D warnings` (và với mục tiêu `wasm32-unknown-unknown` kèm `-C target-feature=+simd128`); nếu đường cơ sở đã đỏ ngoài phạm vi mục tiêu → **DỪNG (`BASELINE_BROKEN`)**.
4. Với `fix` / `fix+opt`: ghi rõ `Failure Mode`, `Root Cause`, `Type/Lint Escape Gap` và bài kiểm đỏ tối thiểu (hoặc trạng thái sai cần khóa bằng kiểu).
5. Với `opt` / `fix+opt`: đo đường cơ sở trước khi sửa (ví dụ `node tools/kernel/rust-build.mjs --bench`).

### Pha 2 — Vá hướng kiểu & rà soát bề mặt liên đới
1. Với lỗi logic runtime: viết bài kiểm đỏ trước; nếu bất ngờ xanh thì hoàn nguyên và dừng (`UNREPRODUCIBLE`).
2. Áp bản vá tối giản, nguyên tử, không phá SemVer công khai.
3. Quét các mô-đun cùng cấp cho đúng mẫu lỗi đó để xử lý đồng bộ hoặc ghi nhận rõ.

### Pha 3 — Kiểm tĩnh trước, công cụ hiện đại và kiểm thử gọn
Chạy đúng thứ tự sau (tối đa `3` vòng sửa, quá thì dừng `HALTED_MAX_RETRIES`):
1. `node tools/kernel/rust-build.mjs --audit` (SAST 0 phụ thuộc, chặn đường tắt và Relaxed SIMD).
2. `rustfmt --edition 2024 --check <modified .rs>`.
3. `cargo clippy --all-targets -- -D warnings` trên cả host và `wasm32-unknown-unknown` (`RUSTFLAGS="-C target-feature=+simd128"`).
4. `cargo test` và `cargo test --doc` (bao gồm `compile_fail` doctest cho mục `pub`).
5. Nếu có `cargo +nightly miri`: chạy `cargo +nightly miri test` để kiểm UB; kiểm chú thích `// SAFETY:` trên mọi khối `unsafe`.
6. Kiểm tái lập từng byte WASM (`node tools/kernel/rust-build.mjs --check`) và đối chiếu 100% với `tests/kernel.test.js` + `tests/match.test.js` (`tests/oracle.js`).

### Pha 4 — Tự kiểm toán tác nhân & khóa rào chắn tĩnh
- Nếu không mắc sai sót thao tác trong Pha 1–3 thì bỏ qua mục 4.
- Nếu có sai sót: ưu tiên thăng cấp thành rào chắn tĩnh (kiểu mới, `compile_fail` doctest, quy tắc trong `tools/kernel/rust-build.mjs` hoặc `tools/hooks/gates.mjs`), kiểm định lại toàn bộ Pha 3 trước khi chốt.

### Pha 5 — Xuất báo cáo theo hợp đồng nghiêm ngặt
- Chỉ đánh dấu `status: COMPLETED` khi 100% cổng kiểm định đều xanh ở trạng thái cuối.
- Nếu dừng sớm (`OUTDATED_TOOLCHAIN`, `ESCALATION_REQUIRED`, `HALTED_MAX_RETRIES`, `UNREPRODUCIBLE`, `DIRTY_WORKTREE`, `BASELINE_BROKEN`), ghi `n/a` cho các trường chưa tới, chỉ xuất: tiêu đề YAML, Tóm tắt, Lý do dừng & hành động tiếp theo, và Trạng thái nhánh/tệp làm việc.

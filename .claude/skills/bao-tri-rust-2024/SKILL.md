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

## 2. Form 1-Shot tự chủ (`Self-Discover Fix & Small Improve`)

Mặc định không yêu cầu người dùng điền sẵn `target`, `fix`, `improve`. Chỉ cần chỉ định tên gói và phạm vi (gửi đầy đủ hoặc gọi tắt 4 dòng):

```yaml
id: RS-XXXX
pkg: "minhno1-kernel"                        # Tên [package].name trong Cargo.toml
scope: ["tools/kernel/rust/src/"]            # Phạm vi agent tự quét & sửa
allowed_paths: ["tools/kernel/rust/src/", "tests/"]
feature_flags: ""                            # Tùy chọn; để trống nếu dùng default
max_findings: 3                              # Tối đa lỗi + cải tiến nhỏ xử lý trong 1 lượt
```

Gọi nhanh 4 dòng sau khi quy tắc đã đồng bộ vào `AGENTS.md`:

```yaml
Chạy quy trình Self-Discover Fix & Small Improve trong AGENTS.md:
id: RS-XXXX
pkg: "minhno1-kernel"
scope: ["tools/kernel/rust/src/"]
allowed_paths: ["tools/kernel/rust/src/", "tests/"]
```

Quy trình 1 hành động tự chủ (Fail-Closed, tối đa `3` vòng):
1. **Gate & Baseline (Chỉ đọc):** chạy `just -f tools/kernel/justfile agent-p1 "<pkg>" "" "<feature_flags>"` (hoặc `python3 tools/kernel/rust_agent_gate.py phase1 --pkg "<pkg>" --target-file "" --feature-flags "<feature_flags>"`). Nếu mã thoát `!= 0` → **DỪNG (`HALT`)** ngay theo `halt_code` trong JSON. Ghi nhận `pre_existing_dirty` và tuyệt đối bỏ qua các tệp đang dirty sẵn khi quét.
2. **Self-Discover trong `scope`:** đọc các tệp sạch trong `scope` để tìm đồng thời:
   - *Lỗi tiềm ẩn / logic bug:* panic ngầm, tràn số / ép kiểu `as` mất dữ liệu, nuốt lỗi, đọc/ghi ngoài biên FFI/SIMD, vòng lặp vô hạn hoặc bất biến lỏng lẻo.
   - *Cải tiến nhỏ cùng vùng code:* siết kiểu (`Newtype`/`NonZero*`/`TryFrom`/`Option`/exhaustive `match`), bỏ `.clone()`/cấp phát thừa, hiện đại hóa cú pháp Edition 2024+ (tôn trọng MSRV).
   - Chọn tối đa `max_findings` điểm có giá trị cao nhất, rủi ro thấp, không phá `pub` SemVer. Nếu không có điểm nào đáng sửa → dừng sớm và báo `NO_ACTION_NEEDED` (cấm sửa bừa).
3. **Fix + Improve trong 1 lượt:** với lỗi logic, viết 1 bài kiểm tối giản tái hiện đỏ trước rồi sửa; áp dụng sửa lỗi và cải tiến nhỏ cùng lúc, giữ diff gọn và hoàn nguyên được nguyên khối; tuân thủ tuyệt đối 0 đường tắt và không chạm `Cargo.lock`.
4. **Verify (Deterministic via Harness):**
   - Chạy `just -f tools/kernel/justfile agent-p3 "<test_filter>" "true"` (hoặc `python3 tools/kernel/rust_agent_gate.py phase3 --test-filter "<test_filter>" --require-nonzero-tests`).
   - Nếu có benchmark trúng hàm vừa tối ưu: đo `agent-bench` trước/sau (không regression).
   - Nếu `agent-p3` báo `"miri_required": true`: chạy `agent-miri "<test_filter>" "true"` (nếu môi trường chưa cài nightly Miri, ghi rõ trạng thái `SKIPPED_UNAVAILABLE` từ stdout và kiểm chứng biên FFI/WASM bằng `node tools/kernel/rust-build.mjs --audit` + `--check`).
   - Quá `3` vòng vẫn fail hoặc phát hiện cần phá SemVer → chạy `agent-abort` trả repo về sạch nguyên trạng và báo nguyên nhân.

*(Chế độ chỉ định đích thủ công với `target_file` không rỗng vẫn được hỗ trợ hoàn toàn bởi cùng cổng `rust_agent_gate.py`.)*

## 3. Quy trình 5 pha & cổng thực thi tất định v4

- **Cổng thực thi tất định v4 (Bắt buộc khi tồn tại `tools/kernel/rust_agent_gate.py`):** mọi trạng thái lưu tại `.git/agent-gate-state.json` (không làm bẩn `git status`), hỗ trợ bọc 1 dòng qua `just -f tools/kernel/justfile` hoặc gọi trực tiếp `python3 tools/kernel/rust_agent_gate.py`:
  - **Pha 1 (Bước 1–5 & 7):** chạy `python3 tools/kernel/rust_agent_gate.py phase1 --pkg "<pkg>" --target-file "" --feature-flags "<feature_flags>" --offline-freshness "<halt|warn>"` (hoặc `just -f tools/kernel/justfile agent-p1 ...`). Nếu mã thoát `!= 0`, **DỪNG NGAY** theo đúng `halt_code` trong JSON (cấm tự diễn giải ngược lại).
  - **Pha 3 (Format, Clippy Delta host + wasm32, Test >= 1, Doctest, SemVer, `miri_required`, Diff/Lock Audit):** chạy `python3 tools/kernel/rust_agent_gate.py phase3 --test-filter "<filter>" --require-nonzero-tests`. Mọi JSON có `status != "PASS"` đều làm hỏng vòng lặp; parser ngoặc nhọn xử lý chính xác mọi khối `#[cfg(test)]` dù đặt giữa tệp và tự bật `"miri_required": true` khi tệp sản xuất sửa đổi chứa `unsafe`.
  - **Đo hiệu năng có kiểm soát timeout (`bench`):** chạy khi có benchmark trúng hàm tối ưu — `python3 tools/kernel/rust_agent_gate.py bench --mode baseline --cmd "<lệnh đo>"` trước khi vá và `--mode compare --fail-on-regression` sau khi vá.
  - **Kiểm tra UB (`miri`):** khi `phase3` báo `"miri_required": true`, chạy `python3 tools/kernel/rust_agent_gate.py miri --require-nonzero-tests` để bắt `Undefined Behavior` và phân tách `unsupported operation`.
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

# Kiến trúc & Chuẩn kỹ thuật 2027 — minhno1

Tài liệu tóm lược ở thư mục gốc cho mọi phiên làm việc (người và AI) nắm ngay ranh giới 4 tầng, chuỗi công cụ biên dịch/SAST nghiêm ngặt và các luật bất biến mà không trôi chuẩn. Nguồn chi tiết chuyên sâu nằm ở `docs/kien-truc.md`, `docs/bao-mat.md`, `docs/bai-hoc/INDEX.md` và `AGENTS.md`.

## 1. Kiến trúc một chiều 4 tầng

Ứng dụng trong `web/` chạy tĩnh 100% (không backend, không DB máy chủ, không thư viện runtime). Mọi tệp trong `web/js/` (trừ 4 điểm vào ghép tầng `web/js/guard.js`, `web/js/main.js`, `web/js/worker.js`, `web/sw.js`) chỉ được phụ thuộc xuống tầng dưới và không có phụ thuộc vòng:

```text
ui/ (26 tệp)  ──►  service/ (11 tệp)  ──►  io/ (12 tệp)  ──►  core/ (41 tệp)
```

| Tầng | Trách nhiệm | Được gọi | Cấm tuyệt đối | Cưỡng chế tự động |
|---|---|---|---|---|
| `web/js/core/` | Miền nến, 13 tín hiệu bối cảnh, động cơ AI (`web/js/core/engine.js`), bộ 100 bài kiểm định chuỗi 0/1 (`web/js/core/bits.js`), mật mã, cấu trúc dữ liệu, FFT/WASM SIMD, bộ đọc ảnh thuần hàm | `core` | DOM, `window`, mạng, lưu trữ, timer, `Date.now`, `Math.random`, `console`, `node:*` | `tsconfig.core.json` (thuần `ES2024`), `tests/rules.test.js`, `.oxlintrc.json` |
| `web/js/io/` | Ranh giới ngoại vi: mỗi tệp bọc đúng một API trình duyệt/mạng (`web/js/io/binance.js`, `web/js/io/blocks.js`, `web/js/io/db.js`, `web/js/io/prefs.js`, `web/js/io/vault.js`…) | `core`, `io` | DOM/window (`getElementById`, `querySelector`, `createElement`), `node:*` | `tsconfig.json`, `tsconfig.worker.json`, `tests/rules.test.js` |
| `web/js/service/` | Điều phối nghiệp vụ, phiên xác thực, worker pool, kho nến, luồng nến trực tiếp, nến thật cho con AI (`web/js/service/ai-live.js`) | `core`, `io`, `service` | DOM/window, gọi trực tiếp `fetch`/Storage/`BroadcastChannel`, `node:*` | `tsconfig.json`, `tsconfig.worker.json`, `tests/rules.test.js` |
| `web/js/ui/` | Hiển thị DOM qua `h()`/`put()` (`web/js/ui/dom.js`), Canvas 2D, tương tác bàn phím/cảm ứng | `core`, `service`, `ui` | Gọi trực tiếp `fetch`/Storage/`BroadcastChannel`, mọi XSS sink (`innerHTML`…), `node:*` | `tsconfig.json`, `.oxlintrc.json`, `tests/rules.test.js` |

## 2. Sáu luật bất biến

1. **Ảnh không rời máy người dùng:** chỉ gọi `'self'` và `https://data-api.binance.vision`, cưỡng chế bằng CSP + Trusted Types (`tools/stamp.mjs`) và bài kiểm mạng/E2E (`tests/e2e.cjs`).
2. **Thà báo lỗi còn hơn hiện số sai:** mọi dữ liệu vào (danh mục, khối `.bin`, nến Binance, tùy chọn mã hóa AES-256-GCM) đều kiểm định chặt; không đoán, không điền tạm.
3. **"20 đoạn giống nhất" khớp tuyệt đối:** mọi đường tăng tốc (WASM SIMD, FFT, worker) phải khớp tuyệt đối lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên:** không dự báo giá, không phát tín hiệu mua bán; thống kê luôn đi kèm mốc đối chứng.
5. **Không thêm thư viện, bước dựng lúc phát triển hay máy chủ** khi chưa có phép đo chứng minh cần thiết.
6. **Mốc `tests/moc.json` chỉ được tốt lên:** không nới trần chất lượng ảnh hay ngân sách hiệu năng 4 trụ cột, không tắt bài kiểm.

**Nến nối từ sàn đi qua một cửa.** Lượt tìm chỉ gọi `Store.catchUp()` (`web/js/service/store.js`), nơi duy nhất quyết định dãy nào khỏi hỏi sàn: đã so giờ với sàn, đủ nến đóng tới lúc này, và nến cuối là số chốt (`FINAL_MS` trong `web/js/io/binance.js`). Đủ số nến mà chưa phải số chốt thì vẫn phải hỏi. Trọng tài là `tests/asks.test.js`: cách hỏi ít phải ra đúng nến và đúng 20 đoạn như cách hỏi đủ, với trần 3.453 lời gọi một ngày trong `tests/moc.json`.

## 3. Chuỗi công cụ nghiêm ngặt 2027 & Cổng CI

Mọi thay đổi đều đi qua một cửa duy nhất `tools/check.mjs`, khóa cứng trong `.github/workflows/check.yml` (chạy trên mọi `pull_request`, mọi `push` nhánh phụ, `workflow_dispatch`, và qua `.github/workflows/pages.yml` trên mọi `push` vào `main`).

| Lớp kiểm định | Cấu hình / Điểm vào | Tiêu chuẩn cưỡng chế | Lệnh |
|---|---|---|---|
| **TypeScript 7** | `tsconfig.base.json` + 6 cấu hình (`tsconfig.core.json`, `tsconfig.io.json`, `tsconfig.service.json`, `tsconfig.json`, `tsconfig.worker.json`, `tsconfig.tools.json`) | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `maxNodeModuleJsDepth: 0`, `skipLibCheck: false`; 0 `as any`/`@ts-*` | `npm run typecheck` |
| **Oxlint + SAST JS** | `.oxlintrc.json` | `--deny-warnings`, `--report-unused-disable-directives-severity=error`, `correctness`/`suspicious`/`perf`, cô lập `env.browser: false` cho `web/js/core/` (chỉ mở 6 hàm thuần trong `types/core.d.ts`), cấm XSS sink trên `web/js` & `web/sw.js`, cấm `node:*` ở `web/`, cấm `exec`/`execSync` ở `tools/`; 0 `eslint-disable`/`oxlint-disable` | `npm run lint` |
| **Ruff + SAST Python** | `ruff.toml` | `S` (Bandit), `B`, `BLE`, `DTZ`, `NPY`, `PERF`, `PTH`, `TRY`, `ASYNC`, `EXE`, `FA`, `INT`, `PLR*`; 0 `# noqa`/`# type: ignore`/`# nosec` | `node tools/check.mjs ruff` |
| **C / WASM SIMD + SAST** | `tools/kernel/scan.c` + `tools/kernel/build.mjs` | `clang-18 --target=wasm32 -std=gnu17 -O2 -msimd128 -nostdlib -ffreestanding -Wall -Wextra -Werror -Wundef -Wstrict-prototypes -Wimplicit-fallthrough -Wformat=2 -Wwrite-strings -Wl,--strip-all`; cổng SAST `auditKernelSource` cấm `#pragma ... diagnostic ignored`/`NOLINT`/`cppcheck-suppress` và hàm C không an toàn; tái lập từng byte trong job `nguon` (Node 24 + Clang 18) | `node tools/kernel/build.mjs --audit` |
| **Đóng gói sản xuất** | `tools/build-web.mjs` + `tools/stamp.mjs` | `esbuild` mục tiêu `es2024`/`chrome120`/`safari17.4`/`firefox128`, tree-shaking, code splitting, source map tách rời v3, đầu ra tất định từng byte, quét SAST JS/HTML/CSS/SW/manifest/worker, 0 cảnh báo, khóa trần 4 trụ cột `tests/moc.json` | `npm run build` |
| **Kiểm thử & E2E** | `tests/rules.test.js`, `tests/test_build.py`, `tests/e2e.cjs`, `tests/bench/run.mjs` | Unit/integration JS (tách theo miền `<= 500` dòng kèm `tests/helpers/`) + khóa gói `package-lock.json` + Python thường (`py`) & Python `-O` (`pyopt`) + E2E trình duyệt trên cả `web/` và bản đóng gói `dist/` + bộ đọc ảnh `moc` + tái lập từng byte WASM/vendor (`nguon` trong `.github/workflows/check.yml`) | `npm test` · `npm run check` |
| **Hàng rào kiến trúc** | `tools/arch-guard.mjs` + `tools/arch-baseline.json` + `tools/hooks/gates.mjs` | Cơ chế bánh cóc Ratchet LOC 0 tệp nợ (`web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`), cấm gian lận test (`.skip`/`.only`/giảm `assert.*`/khóa test), khóa manifest dependency (Cổng 12), kích hoạt kiểm kiểu TS 7 ngay khi sửa `types/`, 12 cổng pre-edit/pre-commit/stop-gate (gồm `ruff`); lịch sử quyết định tại `docs/adr/README.md` và khuôn mẫu mở rộng tại `docs/FEATURE_BLUEPRINT.md` | `npm run arch` · `npm run fast` |

## 4. Cổng đa ngôn ngữ 2027 (C/C++ & Rust — Polyglot Gate)

Đường nóng sản xuất hiện đóng gói nhân WASM SIMD bằng C (`tools/kernel/scan.c`), đồng thời kho duy trì nhân **Rust Edition 2024 WASM SIMD128** (`tools/kernel/rust/`, 0 crate ngoài, `#![no_std]` trên `wasm32`) tổ chức theo mô hình **Modular Monolith + Hexagonal Core + Vertical Slice** (`tools/kernel/rust/src/types.rs` thuần `#![forbid(unsafe_code)]`; phần `wasm32` tách thành các lát cắt một chiều `simd.rs`, `state.rs`, `fft_wasm.rs`, `fold_wasm.rs`, `codec_wasm.rs`, `chunk_wasm.rs`, `brief_wasm.rs`, `sieve_wasm.rs` và vỏ 11 hàm ABI `abi.rs`), khóa tự động bởi `tools/kernel/rust_agent_gate.py`, `tools/kernel/rust-build.mjs` và bộ fitness tests trong `tests/kernel.test.js` cùng `tests/kernel-rust.test.js`. Mọi mở rộng hoặc thay thế đường nóng C/Rust đều phải thỏa đồng thời 3 điều kiện: (1) có số đo đối chứng rõ ràng, (2) biên dịch sạch với 0 cảnh báo và tái lập từng byte, và (3) khớp tuyệt đối lời giải vét cạn `tests/oracle.js`:

- **C/C++:** `-std=c23`/`-std=c++23 -Wall -Wextra -Wpedantic -Werror -Wconversion -Wshadow -Wundef`, kiểm tĩnh `clang-tidy` (0 `NOLINT`), kiểm thử máy chủ với `-fsanitize=address,undefined`.
- **Rust:** `#![deny(warnings, clippy::all, clippy::pedantic)]`, `#![forbid(unsafe_code)]` cho lõi miền thuần `types.rs`, mọi khối `unsafe` kèm `// SAFETY:` trực tiếp (cấm kế thừa xuyên `}`), cấm Relaxed SIMD (`BIT_EXACT_GUARD`), ghim `tools/kernel/rust/Cargo.lock` và rà đường tắt trong `tests/toolchain.test.js` + `tools/kernel/rust-build.mjs`.

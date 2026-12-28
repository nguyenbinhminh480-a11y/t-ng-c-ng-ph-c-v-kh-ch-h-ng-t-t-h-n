# Kiến trúc & Chuẩn kỹ thuật 2026 — minhno1

Tài liệu tóm lược ở thư mục gốc cho mọi phiên làm việc (người và AI) nắm ngay ranh giới 4 tầng, chuỗi công cụ biên dịch/SAST nghiêm ngặt và các luật bất biến mà không trôi chuẩn. Nguồn chi tiết chuyên sâu nằm ở `docs/kien-truc.md`, `docs/bao-mat.md`, `docs/bai-hoc.md` và `CLAUDE.md`.

## 1. Kiến trúc một chiều 4 tầng

Ứng dụng trong `web/` chạy tĩnh 100% (không backend, không DB máy chủ, không thư viện runtime). Mọi tệp trong `web/js/` (trừ 4 điểm vào ghép tầng `web/js/guard.js`, `web/js/main.js`, `web/js/worker.js`, `web/sw.js`) chỉ được phụ thuộc xuống tầng dưới và không có phụ thuộc vòng:

```text
ui/ (20 tệp)  ──►  service/ (9 tệp)  ──►  io/ (12 tệp)  ──►  core/ (23 tệp)
```

| Tầng | Trách nhiệm | Được gọi | Cấm tuyệt đối | Cưỡng chế tự động |
|---|---|---|---|---|
| `web/js/core/` | Miền nến, 13 tín hiệu bối cảnh, động cơ AI (`web/js/core/engine.js`), mật mã, cấu trúc dữ liệu, FFT/WASM SIMD, bộ đọc ảnh thuần hàm | `core` | DOM, `window`, mạng, lưu trữ, timer, `Date.now`, `Math.random`, `console`, `node:*` | `tsconfig.core.json` (thuần `ES2024`), `tests/rules.test.js`, `.oxlintrc.json` |
| `web/js/io/` | Ranh giới ngoại vi: mỗi tệp bọc đúng một API trình duyệt/mạng (`web/js/io/binance.js`, `web/js/io/blocks.js`, `web/js/io/db.js`, `web/js/io/prefs.js`, `web/js/io/vault.js`…) | `core`, `io` | DOM/window (`getElementById`, `querySelector`, `createElement`), `node:*` | `tsconfig.json`, `tsconfig.worker.json`, `tests/rules.test.js` |
| `web/js/service/` | Điều phối nghiệp vụ, phiên xác thực, worker pool, kho nến, luồng nến trực tiếp | `core`, `io`, `service` | DOM/window, gọi trực tiếp `fetch`/Storage/`BroadcastChannel`, `node:*` | `tsconfig.json`, `tsconfig.worker.json`, `tests/rules.test.js` |
| `web/js/ui/` | Hiển thị DOM qua `h()`/`put()` (`web/js/ui/dom.js`), Canvas 2D, tương tác bàn phím/cảm ứng | `core`, `service`, `ui` | Gọi trực tiếp `fetch`/Storage/`BroadcastChannel`, mọi XSS sink (`innerHTML`…), `node:*` | `tsconfig.json`, `.oxlintrc.json`, `tests/rules.test.js` |

## 2. Sáu luật bất biến

1. **Ảnh không rời máy người dùng:** chỉ gọi `'self'` và `https://data-api.binance.vision`, cưỡng chế bằng CSP + Trusted Types (`tools/stamp.mjs`) và bài kiểm mạng/E2E (`tests/e2e.cjs`).
2. **Thà báo lỗi còn hơn hiện số sai:** mọi dữ liệu vào (danh mục, khối `.bin`, nến Binance, tùy chọn mã hóa AES-256-GCM) đều kiểm định chặt; không đoán, không điền tạm.
3. **"20 đoạn giống nhất" khớp tuyệt đối:** mọi đường tăng tốc (WASM SIMD, FFT, worker) phải khớp tuyệt đối lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên:** không dự báo giá, không phát tín hiệu mua bán; thống kê luôn đi kèm mốc đối chứng.
5. **Không thêm thư viện, bước dựng lúc phát triển hay máy chủ** khi chưa có phép đo chứng minh cần thiết.
6. **Mốc `tests/moc.json` chỉ được tốt lên:** không nới trần chất lượng ảnh hay ngân sách hiệu năng 4 trụ cột, không tắt bài kiểm.

**Nến nối từ sàn đi qua một cửa.** Lượt tìm chỉ gọi `Store.catchUp()` (`web/js/service/store.js`), nơi duy nhất quyết định dãy nào khỏi hỏi sàn: đã so giờ với sàn, đủ nến đóng tới lúc này, và nến cuối là số chốt (`FINAL_MS` trong `web/js/io/binance.js`). Đủ số nến mà chưa phải số chốt thì vẫn phải hỏi. Trọng tài là `tests/asks.test.js`: cách hỏi ít phải ra đúng nến và đúng 20 đoạn như cách hỏi đủ, với trần 3.453 lời gọi một ngày trong `tests/moc.json`.

## 3. Chuỗi công cụ nghiêm ngặt 2026 & Cổng CI

Mọi thay đổi đều đi qua một cửa duy nhất `tools/check.mjs`, khóa cứng trong `.github/workflows/check.yml` (chạy trên mọi PR, `workflow_dispatch`, và qua `.github/workflows/pages.yml` trên mọi `push` vào `main`).

| Lớp kiểm định | Cấu hình / Điểm vào | Tiêu chuẩn cưỡng chế | Lệnh |
|---|---|---|---|
| **TypeScript 7** | `tsconfig.base.json` + 4 cấu hình (`tsconfig.core.json`, `tsconfig.json`, `tsconfig.worker.json`, `tsconfig.tools.json`) | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `maxNodeModuleJsDepth: 0`, `skipLibCheck: false`; 0 `as any`/`@ts-*` | `npm run typecheck` |
| **Oxlint + SAST JS** | `.oxlintrc.json` | `--deny-warnings`, `--report-unused-disable-directives-severity=error`, `correctness`/`suspicious`/`perf`, cấm XSS sink trên `web/js` & `web/sw.js`, cấm `node:*` ở `web/`, cấm `exec`/`execSync` ở `tools/`; 0 `eslint-disable`/`oxlint-disable` | `npm run lint` |
| **Ruff + SAST Python** | `ruff.toml` | `S` (Bandit), `B`, `BLE`, `DTZ`, `NPY`, `PERF`, `PTH`, `TRY`, `ASYNC`, `EXE`, `FA`, `INT`, `PLR*`; 0 `# noqa`/`# type: ignore`/`# nosec` | `node tools/check.mjs ruff` |
| **Đóng gói sản xuất** | `tools/build-web.mjs` + `tools/stamp.mjs` | `esbuild` mục tiêu `es2024`/`chrome120`/`safari17.4`/`firefox128`, tree-shaking, code splitting, source map tách rời v3, đầu ra tất định từng byte, quét SAST JS/HTML/CSS/SW/manifest/worker, 0 cảnh báo, khóa trần 4 trụ cột `tests/moc.json` | `npm run build` |
| **Kiểm thử & E2E** | `tests/*.test.js`, `tests/test_build.py`, `tests/e2e.cjs`, `tests/bench/run.mjs` | Unit/integration JS + Python thường (`py`) & Python `-O` (`pyopt`) + E2E trình duyệt trên cả `web/` và bản đóng gói `dist/` + bộ đọc ảnh `moc` + tái lập từng byte WASM/vendor (`nguon` trong `.github/workflows/check.yml`) | `npm test` · `npm run check` |

# Quy tắc Antigravity cho minhno1

Đây là bộ nhớ kỹ thuật ngắn gọn cho mọi phiên AI/Antigravity; nguồn chuẩn kèm theo gồm `ARCHITECTURE.md`, `CLAUDE.md`, `docs/kien-truc.md`, `docs/bao-mat.md` và `docs/bai-hoc.md`. Luôn giao tiếp, viết chú thích mã và commit bằng **tiếng Việt**.

## Kiến trúc 4 tầng & 6 luật bất biến

Ứng dụng web **100% tĩnh** trong `web/` (không backend/DB/thư viện runtime), tuân thủ luồng phụ thuộc một chiều `ui` → `service` → `io` → `core` (được canh tự động bởi `tests/rules.test.js` và biên dịch thuần `ES2024` trong `tsconfig.core.json`):

- `web/js/core/`: thuần hàm xác định, 0 DOM/mạng/lưu trữ/timer/`console`/`node:*`.
- `web/js/io/`: mỗi tệp bọc một API trình duyệt/mạng, 0 DOM/`node:*`.
- `web/js/service/`: điều phối nghiệp vụ/worker/kho/xác thực, 0 DOM/`fetch`/Storage/`node:*`. Lượt tìm nối nến mới bằng `Store.catchUp()` (chỉ hỏi sàn khi còn có thể có gì mới), không gọi `refresh()` cho mọi dãy.
- `web/js/ui/`: hiển thị qua `h()`/`put()` (`web/js/ui/dom.js`) và Canvas 2D, 0 XSS sink, 0 `fetch`/Storage/`node:*`.

1. **Ảnh không rời máy người dùng** — chỉ gọi `'self'` và `https://data-api.binance.vision`.
2. **Thà báo lỗi còn hơn hiện số sai** — không đoán, không điền tạm khi thiếu hoặc sai checksum/schema.
3. **"20 đoạn giống nhất" khớp tuyệt đối** với lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên** — không dự báo giá, không phát tín hiệu mua bán.
5. **Không thêm thư viện, bước dựng lúc phát triển hay máy chủ** khi chưa có phép đo cho thấy cần.
6. **Mốc `tests/moc.json` chỉ được tốt lên** — không nới mốc, không bỏ bài kiểm.

## Kỷ luật công cụ 2026 (cấm đường tắt)

- **0 đường tắt né kiểm tra đa ngôn ngữ** trong `web/`, `tools/`, `types/` và `tests/`: cấm `as any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `oxlint-disable`, `# noqa`, `# type: ignore`, `# nosec`, `#pragma ... diagnostic ignored`, `NOLINT`, `cppcheck-suppress`, Rust `#[allow(...)]` và `catch {}` nuốt lỗi im lặng (canh tự động bởi `tests/toolchain.test.js`).
- **Kiểm kiểu TS 7 trên 4 môi trường:** `tsconfig.core.json`, `tsconfig.json`, `tsconfig.worker.json`, `tsconfig.tools.json` (`npm run typecheck`).
- **Linter/SAST 0 cảnh báo:** `.oxlintrc.json` (cô lập `env.browser: false` cho `web/js/core/`, cấm XSS sink, cấm `node:*` ở `web/`, cấm `exec`/`execSync` ở `tools/`), `ruff.toml`, và cổng SAST C/WASM `node tools/kernel/build.mjs --audit` (`-std=gnu17 -Wall -Wextra -Werror` + cấm hàm C không an toàn trên `tools/kernel/scan.c`).
- **Đóng gói sản xuất tất định & Cổng CI:** `tools/build-web.mjs` (esbuild + SAST đầu ra + trần 4 trụ cột `tests/moc.json`), khóa gói duy nhất `package-lock.json` (0 `bun.lock`), CI `.github/workflows/check.yml` chạy trên mọi `push`/`pull_request` (và `pages.yml` trên `main`), kiểm chứng E2E thực tế trên cả `web/` và `dist/` qua `tests/e2e.cjs`.
- **Cổng đa ngôn ngữ (C++/Rust):** chỉ mở mô-đun C++23 hoặc Rust/WASM khi đo hồ sơ chứng minh cần thiết và tích hợp CI sạch; chi tiết tiêu chuẩn nằm tại `ARCHITECTURE.md`.

## Quy ước môi trường Antigravity

- **Không chạy `gcloud`** khi plugin `google-cloud-agy-remote-beta` chưa kết nối; dự án chạy tĩnh 100% trên GitHub Pages, không dùng GCP/Firebase.
- **`.agents/teamwork/` chỉ chứa metadata** — tuyệt đối không đặt mã nguồn, test, dữ liệu hay tệp rule (`AGENTS.md`/`GEMINI.md`) ở đó.
- **Không dùng `/tmp`** cho tệp tạm hay virtualenv — dùng thư mục scratch ngoài repo và dọn sạch sau khi xong.
- **Lưu ý skill `.claude/skills/cap-nhat-trang/SKILL.md`:** mục 2 có nhắc công cụ `claude.ai` (`list_artifacts`/`list_files`/`publish_files`) không có trên Antigravity; các skill dùng chung qua `.agents/skills.json` trỏ tới `.claude/skills`.

## Kiểm tra bắt buộc sau khi sửa

- Chạy đầy đủ `npm run check` khi có đủ công cụ (bao gồm Playwright + Python).
- Kiểm nhanh theo lớp:
  - `npm run lint` (`oxlint` + `tsc` 4 cấu hình)
  - `npm run build` (`tsc` + `oxlint` + đóng gói sản xuất `esbuild`)
  - `npm test` (`js` + `py` + `pyopt` với `python3 -O`)
  - `node tools/check.mjs ruff oxlint tsc bundle js py pyopt`

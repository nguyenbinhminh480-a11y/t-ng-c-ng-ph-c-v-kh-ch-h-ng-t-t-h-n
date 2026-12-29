---
generated_from: AGENTS.md
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

Nguồn chân lý duy nhất: `AGENTS.md` và các tệp `AGENTS.md` lồng nhau ở từng tầng (`web/js/{core,io,service,ui}/AGENTS.md`, `tools/AGENTS.md`, `tests/AGENTS.md`).

# AGENTS.md — Quy tắc kỹ thuật minhno1

> **Chân lý mã nguồn:** Khi bất kỳ tài liệu nào mâu thuẫn với mã nguồn đang vượt qua `npm run check`, mã nguồn và bộ kiểm thử là chân lý; cấm viết lại mã đang chạy để chiều tài liệu cũ, hãy dừng lại và báo mâu thuẫn.

Luôn giao tiếp, viết chú thích mã, văn bản giao diện và thông điệp commit bằng **tiếng Việt**, ưu tiên kết quả kèm số đo trước–sau. Nguồn tham chiếu mở rộng: `ARCHITECTURE.md`, `docs/kien-truc.md`, `docs/bao-mat.md`, `docs/bai-hoc/INDEX.md`, `README.md`.

## Kiến trúc 4 tầng một chiều

Ứng dụng web **100% tĩnh**: phát triển trực tiếp từ `web/` qua `npm run dev`, đóng gói sản xuất sang `dist/` bằng `npm run build` (`tools/build-web.mjs`). Tuân thủ luồng phụ thuộc `ui` → `service` → `io` → `core` (canh bởi `tests/rules.test.js`, `.oxlintrc.json` và 6 cấu hình `tsconfig*.json`):

- `web/js/core/`: thuần hàm xác định; cấm DOM, mạng, lưu trữ, timer, `console`, `node:*` (`web/js/core/AGENTS.md`).
- `web/js/io/`: mỗi tệp bọc đúng một API trình duyệt/mạng; cấm DOM và `node:*` (`web/js/io/AGENTS.md`).
- `web/js/service/`: điều phối nghiệp vụ, xác thực, worker pool, kho nến (`Store.catchUp()` chỉ hỏi sàn khi có thể có nến mới); cấm DOM, `fetch`, Storage, `node:*` (`web/js/service/AGENTS.md`).
- `web/js/ui/`: dựng DOM qua `h()`/`put()` (`web/js/ui/dom.js`) và Canvas 2D; cấm XSS sink (`innerHTML`/`eval`), `fetch`, Storage, `node:*` (`web/js/ui/AGENTS.md`).

## 6 luật bất biến

1. **Ảnh không rời máy người dùng:** chỉ nối tới `'self'` và `https://data-api.binance.vision`.
2. **Thà báo lỗi tường minh còn hơn hiện số sai:** không đoán, không điền tạm khi thiếu/sai checksum hoặc schema; phân loại lỗi người dùng qua `UserError` / `userFacing: true`.
3. **"20 đoạn giống nhất" khớp tuyệt đối** với lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên:** không dự báo giá, không phát tín hiệu mua bán.
5. **Không thêm thư viện runtime, máy chủ nghiệp vụ hay bước dựng lúc phát triển** khi chưa có số đo chứng minh cần thiết.
6. **Mốc trong `tests/moc.json` chỉ được tốt lên:** cấm nới trần, cấm bỏ bài kiểm.

## Kỷ luật công cụ & bảo mật

- **0 đường tắt né kiểm tra** trong `web/`, `tools/`, `types/`, `tests/`: cấm `as any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `oxlint-disable`, `# noqa`, `# type: ignore`, `# nosec`, `#pragma ... diagnostic ignored`, `NOLINT`, `cppcheck-suppress`, `#[allow(...)]` và `catch {}` nuốt lỗi im lặng (`tests/toolchain.test.js`).
- **Kiểm kiểu TS 7 trên 6 môi trường:** `tsconfig.core.json`, `tsconfig.io.json`, `tsconfig.service.json`, `tsconfig.json`, `tsconfig.worker.json`, `tsconfig.tools.json` (`npm run typecheck`).
- **Ngữ cảnh 1 nguồn & cổng đa Agent:** mọi sửa đổi quy tắc chỉ sửa tại 7 tệp `AGENTS.md` rồi chạy `node tools/sync-agents.mjs`; không sửa tay `.claude/rules/`, `.cursor/rules/`, `.agent/rules/`.
- **SAST 0 cảnh báo:** `.oxlintrc.json`, `ruff.toml`, và `node tools/kernel/build.mjs --audit` cho `tools/kernel/scan.c`.
- **Xác thực & bí mật:** không đưa tài khoản/mật khẩu thật vào mã công khai; bản sản xuất bơm `AUTH_SALT_HEX` và `AUTH_VERIFIER_HEX` qua GitHub Actions Secrets trong `.github/workflows/pages.yml` (sinh ngoại tuyến bằng `node tools/make-auth.mjs`).
- **Khóa gói duy nhất:** dùng `package-lock.json` (`npm ci --ignore-scripts`), không giữ `bun.lock`/`yarn.lock`.
- **Cấm `/tmp` và ảnh kiểm định trong kho:** tệp tạm/worktree/ảnh chụp ghi tại `$HOME/.cache/minhno1-scratch/` rồi xoá; ưu tiên ARIA Snapshot; chỉ giữ 13 ảnh danh sách trắng.
- **Không đặt mã nguồn/test/rule trong `.agents/teamwork/`**; không chạy `gcloud` khi chưa kết nối.

## Quy trình & kiểm tra bắt buộc

1. Đặt đích đo được (bài kiểm đỏ tái hiện lỗi hoặc chỉ số kèm lệnh đo) trước khi sửa mã; tra `docs/bai-hoc/INDEX.md` và thẻ `@scar` đầu tệp trước khi thử hướng mới.
2. Hai lần sửa liền không cải thiện thì lùi lại xem tận mắt ca hỏng; lần thứ ba dừng và báo người dùng.
3. Ghi lại bẫy mới (kèm tên bài canh) hoặc hướng không hiệu quả (kèm số đo) vào chuyên đề tương ứng trong `docs/bai-hoc/`.
4. Trước khi kết luận xong, chạy kiểm tra đầy đủ:
   - Toàn phần: `npm run check` (khi có đủ Playwright + Python)
   - Theo lớp: `node tools/sync-agents.mjs --check`, `npm run lint`, `npm run build`, `npm test`, hoặc `node tools/check.mjs ruff oxlint tsc bundle js py pyopt`.

---
generated_from: AGENTS.md
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

Nguồn chân lý duy nhất: `AGENTS.md` và các tệp `AGENTS.md` lồng nhau ở từng tầng (`web/js/{core,io,service,ui}/AGENTS.md`, `tools/AGENTS.md`, `tests/AGENTS.md`).

# AGENTS.md — Quy tắc kỹ thuật minhno1

> **Chân lý mã nguồn:** Khi tài liệu mâu thuẫn với mã nguồn đang vượt qua `npm run check`, mã nguồn và bộ kiểm thử là chân lý; cấm viết lại mã đang chạy để chiều tài liệu cũ, hãy dừng và báo mâu thuẫn.

Giao tiếp, chú thích mã, UI và commit bằng **tiếng Việt**, ưu tiên số đo trước–sau. Tham chiếu: `ARCHITECTURE.md`, `docs/kien-truc.md`, `docs/bao-mat.md`, `docs/adr/README.md`, `docs/FEATURE_BLUEPRINT.md`, `docs/bai-hoc/INDEX.md`, `README.md`.

## Kiến trúc 4 tầng một chiều

Web **100% tĩnh**: phát triển trực tiếp từ `web/` (`npm run dev`), đóng gói sang `dist/` (`npm run build`). Luồng phụ thuộc một chiều `ui` → `service` → `io` → `core` (canh bởi `tests/rules.test.js`, `.oxlintrc.json`, 6 cấu hình `tsconfig*.json`):

- `web/js/core/`: thuần hàm xác định; cấm DOM, mạng, lưu trữ, timer, `console`, `node:*` (`web/js/core/AGENTS.md`).
- `web/js/io/`: mỗi tệp bọc 1 API trình duyệt/mạng; cấm DOM, `node:*` (`web/js/io/AGENTS.md`).
- `web/js/service/`: điều phối nghiệp vụ, xác thực, worker pool, kho nến (`Store.catchUp()`); cấm DOM, `fetch`, Storage, `node:*` (`web/js/service/AGENTS.md`).
- `web/js/ui/`: dựng DOM qua `h()`/`put()` (`web/js/ui/dom.js`) và Canvas 2D; cấm XSS sink (`innerHTML`/`eval`), `fetch`, Storage, `node:*` (`web/js/ui/AGENTS.md`).

## 6 luật bất biến

1. **Ảnh không rời máy người dùng:** chỉ nối `'self'` và `https://data-api.binance.vision`.
2. **Thà báo lỗi tường minh còn hơn hiện số sai:** kiểm định chặt checksum/schema; lỗi người dùng qua `UserError` / `userFacing: true`.
3. **"20 đoạn giống nhất" khớp tuyệt đối** lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên:** không dự báo giá, không phát tín hiệu mua bán.
5. **Không thêm thư viện runtime, máy chủ hay bước dựng khi phát triển** khi chưa có số đo chứng minh.
6. **Mốc `tests/moc.json`, `tools/arch-baseline.json` và `tools/capacity.json` (`invariants`) chỉ được tốt lên:** cấm nới trần hay hạ cấp mật mã/TLS; nâng `capacity.*` bắt buộc có `MINHNO1_SCALE_TARGET` + bằng chứng (`tools/proof-gate.mjs`).

## Kỷ luật công cụ, kích thước & bảo mật

- **0 đường tắt né kiểm tra:** cấm `as any`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `eslint-disable`, `oxlint-disable`, `# noqa`, `# type: ignore`, `# nosec`, `NOLINT`, `cppcheck-suppress`, `#[allow(...)]`, `catch {}` nuốt lỗi (`tests/toolchain.test.js`).
- **12 cổng cơ học (`tools/arch-guard.mjs` + `tools/proof-gate.mjs` + `tools/hooks/policy-gates.mjs`):** tệp mới `web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`; cấm phình tệp cũ, `export default`, hạ mật mã/TLS (C11), sửa manifest (C12), tắt/sửa test bị khóa (C7); hỗ trợ `MINHNO1_SCOPE_FILES`/`.cache/agent/task-spec.json` (C10) và `--agent`/`--format=json`.
- **Kiểm kiểu TS 7 (6 môi trường):** `tsconfig.{core,io,service,worker,tools}.json` và `tsconfig.json` (`npm run typecheck`); kiểu miền tách gọn tại `types/domains/`.
- **Ngữ cảnh 1 nguồn:** chỉ sửa tại 7 tệp `AGENTS.md` rồi chạy `node tools/sync-agents.mjs`; cấm sửa tay `.claude/rules/`, `.cursor/rules/`, `.agent/rules/`.
- **SAST 0 cảnh báo & bí mật:** `.oxlintrc.json`, `ruff.toml`, `tools/kernel/build.mjs --audit`, `tools/kernel/rust-build.mjs --audit`; sản xuất bơm `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX` qua Secrets `.github/workflows/pages.yml`.
- **Khóa gói duy nhất & cấm rác:** dùng `package-lock.json` (`npm ci --ignore-scripts`); cấm `/tmp` và ảnh thừa (ghi tạm tại `$HOME/.cache/minhno1-scratch/` rồi xoá; giữ đúng 13 ảnh danh sách trắng).

## Quy trình & kiểm tra bắt buộc

1. Trước khi sửa: đặt đích đo được; chạy `npm run map -- --impact <tệp>` xem phụ thuộc/test liên quan; đọc `docs/adr/README.md`, `docs/bai-hoc/INDEX.md` và `@scar`. Tính năng mới theo `docs/FEATURE_BLUEPRINT.md`.
2. Hai lần sửa liền không cải thiện thì lùi lại xem tận mắt ca hỏng; lần thứ ba dừng và báo người dùng.
3. Ghi bẫy mới (kèm tên bài canh) hoặc hướng thất bại (kèm số đo) vào chuyên đề `docs/bai-hoc/`.
4. Kiểm định trước khi kết luận:
   - Nhanh (Tầng 1): `npm run fast` (`oxlint`, `tsc`, `ruff`, `arch-guard`, `sync-agents --check`) hoặc `npm run affected` (chỉ chạy đúng test bị ảnh hưởng theo `arch-map`).
   - Đầy đủ: `npm run check`, hoặc theo lớp `npm run arch`, `npm run map`, `npm run lint`, `npm run build`, `npm test`, `node tools/check.mjs ruff oxlint tsc bundle js py pyopt`.
   - Rust (`minhno1-kernel`): qua `tools/kernel/justfile` (`agent-p1`/`p3`/`miri`/`bench`/`abort`) và skill `bao-tri-rust-2024`.

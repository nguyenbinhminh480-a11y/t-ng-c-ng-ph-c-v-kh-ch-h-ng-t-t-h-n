---
generated_from: web/js/service/AGENTS.md
trigger: glob
globs:
  - "web/js/service/**/*.js"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Tầng service (`web/js/service/`)

Điều phối nghiệp vụ, xác thực, worker pool, kho nến và nến trực tiếp.

## Luật phụ thuộc
- Chỉ nhập `web/js/core/`, `web/js/io/`, `web/js/service/`.
- Cấm: DOM (`document`, `window`), `fetch`, `localStorage`, `indexedDB`, `caches`, `node:*`, `ui/`.
- Kiểm kiểu `tsconfig.service.json` và Oxlint `env.browser: false`.

## Bất biến bắt buộc
- `store.js`: nối nến bằng `Store.catchUp()`, đối chiếu checksum, chặn `MAX_GAP`, ghi lỗi đĩa qua `oops()`.
- `search.js`: sao chép đặc tả việc trước khi chạy; chỉ làm mới kho khi gặp `STALE`.
- `pool.js`: bỏ worker qua `#drop()`; tách `#permanentBroken`; `stop()` huỷ cả `#alone()`.
- `live.js`: tính `near` theo nến cuối; chặn lặp vô hạn bằng `first` giảm nghiêm ngặt; hỗ trợ `AbortSignal`/`destroy()`.
- `auth.js`: khóa đồng bộ trước khi xả ghi; đồng bộ hoạt động liên tab; dọn qua `Scope`.

## Bẫy hay gặp
- Đường không Worker và huỷ giữa chừng luôn cần bài kiểm riêng.
- Lỗi người dùng phải qua `UserError` / `userFacing: true`.
- Tra `docs/bai-hoc/sync-binance.md`, `docs/bai-hoc/worker-sw.md`, `docs/bai-hoc/auth-crypto.md`.

## Kiểm định
- `node tools/typecheck.mjs && node tools/check.mjs oxlint`
- `node --test tests/store.test.js tests/live.test.js tests/pool.test.js tests/auth.test.js tests/scope.test.js`

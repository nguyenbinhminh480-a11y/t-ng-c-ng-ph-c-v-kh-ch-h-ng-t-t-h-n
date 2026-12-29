---
generated_from: web/js/io/AGENTS.md
trigger: glob
globs:
  - "web/js/io/**/*.js"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Tầng io (`web/js/io/`)

Mỗi tệp bọc đúng một API trình duyệt hoặc mạng để cách ly tác dụng phụ.

## Luật phụ thuộc
- Chỉ nhập `web/js/core/` và `web/js/io/` (`may: ['core', 'io']`).
- Cấm: DOM (`querySelector`, `createElement`, `innerHTML`), `node:*`, nhập ngược `service/` hoặc `ui/`.
- Kiểm kiểu cô lập qua `tsconfig.io.json` (`types/io.d.ts`).

## Bất biến bắt buộc
- Chỉ nối `'self'` và `https://data-api.binance.vision` (Luật 1).
- `binance.js`: giãn nhịp/429 tập trung ở cửa ra; thời gian sàn tính theo `performance.now()`.
- `net.js`: mọi `fetch` có timeout và kiểm `AbortSignal` sau từng đoạn đọc stream.
- `prefs.js` / `vault.js`: fail-closed — khi `vaultRequired` mà chưa mở khoá thì cấm đọc/ghi rõ.
- `blocks.js` / `db.js`: không nuốt lỗi `QuotaExceededError`.
- `tabs.js` / `page.js`: trả hàm huỷ/`AbortSignal` và đóng `BroadcastChannel` ở `pagehide` giữ bfcache.

## Bẫy hay gặp
- Cấm `catch {}` nuốt lỗi đĩa/giải mã.
- Không chặn chuỗi `/binance/` vì trùng `web/js/io/binance.js`.
- Tra `docs/bai-hoc/sync-binance.md` và `docs/bai-hoc/auth-crypto.md`.

## Kiểm định
- `node tools/typecheck.mjs && node tools/check.mjs oxlint`
- `node --test tests/binance.test.js tests/auth.test.js tests/store.test.js`

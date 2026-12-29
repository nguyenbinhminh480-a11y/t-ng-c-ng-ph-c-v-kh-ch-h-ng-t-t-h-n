---
generated_from: web/js/core/AGENTS.md
trigger: glob
globs:
  - "web/js/core/**/*.js"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Tầng core (`web/js/core/`)

Thuần hàm xác định, không phụ thuộc trình duyệt hay Node.js.

## Luật phụ thuộc
- Chỉ nhập `web/js/core/` (`may: ['core']`).
- Cấm: DOM, mạng (`fetch`, `WebSocket`), lưu trữ, timer (`setTimeout`/`setInterval`), `Date.now`, `Math.random`, `navigator`, `performance`, `console`, `node:*`.
- Kiểm kiểu qua `tsconfig.core.json` (`ES2024`, `types: []`) và Oxlint `env.browser: false`.

## Bất biến bắt buộc
- Giá dùng số nguyên 32-bit (không dùng Float32 mất 1 cent từ 167.772,16 USD).
- `codec.js`: kiểm checksum, `sum(runs) === n`, `FLAG`, OHLC bằng ngoại lệ thật trước khi cấp phát.
- `match.js` / `score.js` / `kernel.js`: 20 đoạn giống nhất khớp tuyệt đối `tests/oracle.js`; xử lý đoạn `[first, 14)` cho mẫu 1–4 nến.
- `auth.js`: chỉ chứa cặp giả lập cục bộ, không chứa tài khoản thật.
- `scope.js`: giải phóng LIFO (`destroy` + `Symbol.dispose`), 0 timer/DOM.

## Bẫy hay gặp
- Không dùng `Math.min(...arr)` trên mảng lớn trong `reader/`.
- Chặn trên bối cảnh luôn `>=` điểm thật.
- Tra `docs/bai-hoc/codec-wasm.md`, `docs/bai-hoc/reader.md`, `docs/bai-hoc/auth-crypto.md`.

## Kiểm định
- `node tools/typecheck.mjs && node tools/check.mjs oxlint`
- `node --test tests/codec.test.js tests/match.test.js tests/kernel.test.js tests/scope.test.js`

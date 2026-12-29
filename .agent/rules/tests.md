---
generated_from: tests/AGENTS.md
trigger: glob
globs:
  - "tests/**/*"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Bộ kiểm thử & đối chứng (`tests/`)

Canh giữ bất biến kiến trúc, thuật toán, mật mã, vòng đời tài nguyên và E2E.

## Luật bất biến kiểm thử
- `tests/moc.json` chỉ được tốt lên; cấm nới trần hay bỏ bài kiểm (Luật 6).
- `tests/oracle.js` là chuẩn vét cạn độc lập cho 20 đoạn giống nhất (Luật 3).
- Cấm sửa đồng thời mã sản xuất và tệp canh bất biến (`rules.test.js`, `toolchain.test.js`, `oracle.js`) khi chưa xác nhận.
- Mọi bản vá lỗi phải chứng minh bài kiểm đỏ trước khi sửa và xanh sau khi sửa.

## Quy ước viết bài kiểm
- Không đưa thông tin đăng nhập thật vào tệp test công khai; dùng cặp giả lập trong `web/js/core/auth.js`.
- `tests/auth.test.js`: giải mã vòng tròn AES-256-GCM, cấm `.includes()` trên ciphertext (`SCAR-AUTH-01`).
- Không dùng `performance.now()` chốt ngưỡng tuyệt đối dễ đỏ oan trên máy bận.
- Đọc chữ E2E bằng `textContent`, tránh `innerText` trên vùng `content-visibility`.
- Cấm `/tmp` & ảnh thừa trong kho: ảnh tạm ghi ở `$HOME/.cache/minhno1-scratch/` rồi xoá; dùng ARIA Snapshot & Trace khi lỗi.

## Bẫy hay gặp
- Mọi mục dưới `## Đã sai, giờ có bài canh` và mọi thẻ `@scar` phải trỏ tới bài kiểm đang tồn tại.
- Tra `docs/bai-hoc/ci-toolchain.md`.

## Kiểm định
- `node --test tests/rules.test.js tests/toolchain.test.js tests/hooks.test.js tests/scope.test.js tests/auth.test.js`
- `npm run check`

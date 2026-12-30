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
- `tests/moc.json` và `tools/arch-baseline.json` chỉ được tốt lên; cấm nới trần hay bỏ bài kiểm (Luật 6).
- `tests/oracle.js` là chuẩn vét cạn độc lập cho 20 đoạn giống nhất (Luật 3).
- Cấm sửa đồng thời mã sản xuất và tệp canh bất biến (`rules.test.js`, `toolchain.test.js`, `oracle.js`) khi chưa xác nhận.
- Bản vá lỗi phải có bài kiểm đỏ trước khi sửa và xanh sau khi sửa.

## Quy ước viết bài kiểm
- Tệp test mới bắt buộc `<= 500` dòng (`tools/arch-guard.mjs`); tách helper cô lập trạng thái tại `tests/helpers/`.
- Nhóm `tests/auth-vault.test.js`: giải mã vòng tròn AES-256-GCM, cấm `.includes()` trên ciphertext (`SCAR-AUTH-01`); cấm bỏ qua test hay giảm `assert.*`.
- Không dùng tài khoản thật hay chốt ngưỡng tuyệt đối bằng `performance.now()`.
- Đọc chữ E2E bằng `textContent`; cấm `/tmp` & ảnh thừa (ghi ở `$HOME/.cache/minhno1-scratch/` rồi xoá).

## Bẫy hay gặp
- Mọi mục `## Đã sai` và thẻ `@scar` phải trỏ tới bài kiểm đang tồn tại. Tra `docs/bai-hoc/ci-toolchain.md`.

## Kiểm định
- `node --test tests/rules.test.js tests/toolchain.test.js tests/hooks.test.js tests/arch-guard.test.js tests/auth-vault.test.js`
- `npm run check`

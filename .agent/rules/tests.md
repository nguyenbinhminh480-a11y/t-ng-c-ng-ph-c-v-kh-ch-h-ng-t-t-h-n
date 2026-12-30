---
generated_from: tests/AGENTS.md
trigger: glob
globs:
  - "tests/**/*"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Bộ kiểm thử & đối chứng (`tests/`)

Canh giữ bất biến kiến trúc, thuật toán, mật mã, vòng đời tài nguyên và E2E.

## Phân tầng tuổi thọ & bất biến
- **Bất tử (độc lập ngôn ngữ):** `tests/conformance/` (Golden Vectors JS/Python), `tests/oracle.js`, `tests/moc.json`, `tests/gate-canaries.test.js` — cấm hạ chuẩn.
- **Trung hạn:** integration qua Public API, E2E (`tests/e2e/`), `tests/scale-proof.test.js`.
- **Dễ thay thế:** unit test chi tiết; sẵn sàng thay sạch khi đổi công cụ, tránh giữ test xác sống trùng lặp.
- Cấm sửa đồng thời mã sản xuất và tệp canh bất biến khi chưa xác nhận; bản vá lỗi phải có test đỏ trước khi sửa.

## Chống Test Rot & quy ước
- Tệp test mới `<= 500` dòng (`tools/arch-guard.mjs`); chỉ mock ở biên giới hệ thống (mạng, đĩa, đồng hồ, `BroadcastChannel`), cấm mock hàm nội bộ trong miền; cô lập state qua `tests/helpers/`.
- Nhóm `tests/auth-vault.test.js`: giải mã vòng tròn AES-256-GCM, cấm `.includes()` trên ciphertext (`SCAR-AUTH-01`); cấm bỏ qua test hay giảm `assert.*`.
- Không chốt ngưỡng tuyệt đối bằng `performance.now()`; cấm `/tmp` & ảnh thừa.

## Kiểm định
- `npm run affected` · `npm run fast` · `npm run check`

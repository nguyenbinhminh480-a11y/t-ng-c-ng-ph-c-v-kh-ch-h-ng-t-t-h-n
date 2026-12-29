---
description: Quy trình kiểm định bắt buộc trước khi kết thúc phiên làm việc trên minhno1
generated_from: AGENTS.md
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Quy trình kiểm định bắt buộc (`minhno1`)

1. Kiểm tra đồng bộ quy tắc 1 nguồn: `node tools/sync-agents.mjs --check`
2. Kiểm tra kiểu 6 môi trường TS 7: `node tools/typecheck.mjs`
3. Kiểm tra phân tích tĩnh và đóng gói sản xuất: `node tools/check.mjs oxlint tsc bundle`
4. Chạy bộ kiểm thử đơn vị và bất biến: `npm test`
5. Khi có đủ Playwright + Python, chạy kiểm định toàn phần: `npm run check`
6. Cấm tuyên bố hoàn thành nếu còn bất kỳ lỗi biên dịch, lỗi kiểm thử hoặc cảnh báo đường tắt nào.

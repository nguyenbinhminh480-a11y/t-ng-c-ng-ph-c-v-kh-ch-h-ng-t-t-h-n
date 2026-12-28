# CLAUDE.md — Hướng dẫn cho phiên Claude Code

@AGENTS.md

## Ghi chú riêng cho Claude Code

- **Lệnh thường dùng:**
  - `npm run dev` — chạy máy chủ xem thử tĩnh tại `http://localhost:3000` (phát triển trực tiếp từ `web/`, hỗ trợ gzip + ETag).
  - `npm run build` — đóng gói sản xuất sang `dist/` kèm kiểm tra ngân sách 4 trụ cột (`tools/build-web.mjs`).
  - `npm test` — chạy kiểm thử nhanh JS + Python (`python3 -O`).
  - `npm run check` — chạy toàn bộ cổng kiểm tra trước khi báo xong.
  - `node tests/e2e.cjs "" "bàn phím"` — lọc chạy riêng kịch bản trình duyệt theo tên.
- **Kỹ năng tái sử dụng trong `.claude/skills/`:**
  - Cập nhật nến và đăng trang: `.claude/skills/cap-nhat-trang/SKILL.md` (lưu ý mục công cụ `claude.ai` chỉ khả dụng trên giao diện Claude.ai).
  - Tối ưu theo con số đo: `.claude/skills/cai-thien-so-do/SKILL.md`.
- **Hỏi người dùng trước khi:** nới bất kỳ luật bất biến nào trong `AGENTS.md`, hoặc thao tác đăng/sửa trang riêng trên `claude.ai`. Các thao tác chỉ người dùng làm được: bật GitHub Pages, cấu hình Secrets (`AUTH_SALT_HEX`, `AUTH_VERIFIER_HEX`), hợp nhất PR.


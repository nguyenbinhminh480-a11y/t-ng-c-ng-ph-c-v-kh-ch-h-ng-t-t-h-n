# Quy tắc Antigravity cho Soi nến

Đây là tài liệu ngắn riêng cho Antigravity; nguồn chuẩn vẫn là `CLAUDE.md`, `docs/kien-truc.md`, `docs/bao-mat.md` và `docs/bai-hoc.md`. Luôn giao tiếp, viết chú thích mã và commit bằng **tiếng Việt**.

## Kiến trúc & 6 luật bất biến

Ứng dụng web **100% tĩnh** trong `web/` (không backend/DB/bước dựng khi chạy), theo kiến trúc một chiều 4 tầng: `ui` → `service` → `io` → `core`.

1. **Ảnh không rời máy người dùng** — chỉ gọi `'self'` và `https://data-api.binance.vision`.
2. **Thà báo lỗi còn hơn hiện số sai** — không đoán, không điền tạm khi thiếu hoặc sai checksum/schema.
3. **"20 đoạn giống nhất" khớp tuyệt đối** với lời giải vét cạn `tests/oracle.js`.
4. **Thống kê không phải lời khuyên** — không dự báo giá, không phát tín hiệu mua bán.
5. **Không thêm thư viện, bước dựng hay máy chủ** khi chưa có phép đo cho thấy cần.
6. **Mốc `tests/moc.json` chỉ được tốt lên** — không nới mốc, không bỏ bài kiểm.

## Quy ước môi trường Antigravity

- **Không chạy `gcloud`** khi plugin `google-cloud-agy-remote-beta` chưa kết nối; dự án chạy tĩnh 100% trên GitHub Pages, không dùng GCP/Firebase.
- **`.agents/teamwork/` chỉ chứa metadata** — tuyệt đối không đặt mã nguồn, test, dữ liệu hay tệp rule (`AGENTS.md`/`GEMINI.md`) ở đó.
- **Không dùng `/tmp`** cho tệp tạm hay virtualenv — dùng thư mục scratch ngoài repo và dọn sạch sau khi xong.
- **Lưu ý skill `.claude/skills/cap-nhat-trang/SKILL.md`:** mục 2 có nhắc công cụ `claude.ai` (`list_artifacts`/`list_files`/`publish_files`) không có trên Antigravity; các skill dùng chung qua `.agents/skills.json` trỏ tới `.claude/skills`.

## Kiểm tra sau khi sửa

- Chạy đầy đủ `npm run check` khi có đủ công cụ (bao gồm Playwright).
- Tối thiểu trước khi bàn giao:
  - `node tools/check.mjs oxlint tsc bundle js`
  - `ruff check .`
  - `python3 -m unittest tests/test_build.py`
  - `python3 -O -m unittest tests/test_build.py`

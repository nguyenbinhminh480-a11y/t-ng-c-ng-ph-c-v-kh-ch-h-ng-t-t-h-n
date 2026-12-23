# Soi nến BTC: kế hoạch

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Trang web tĩnh lưu toàn bộ nến BTC và tìm đoạn lịch sử giống ảnh chart.
**Architecture:** Python tải và nén nến thành `web/data/`; trang trong `web/` giải nén, đọc ảnh và so khớp ngay trong trình duyệt bằng Web Worker.
**Tech Stack:** Python 3 + numpy (dựng dữ liệu), JavaScript ES module không qua bước build, node:test, Playwright (kiểm thử).
**Spec:** docs/superpowers/specs/2026-12-23-btc-candle-match-design.md

## Global Constraints
- Giá lưu là số nguyên cent (≤ 2^24 để Float32 giữ đúng tuyệt đối).
- Giao diện tiếng Việt, chạy ở bề ngang 360px, nút bấm ≥ 44px.
- Ảnh không được gửi đi đâu.
- Tối đa 300 nến một mẫu, tối thiểu 5.

## Review Focus
1. Ảnh Retina / JPEG nén / thu nhỏ: vẫn đọc đúng số nến.
2. Ảnh có đường MA, khối lượng, đường giá hiện tại cùng màu nến: không thành nến giả.
3. Ảnh không phải chart hoặc chỉ có một màu: báo rõ, không ra kết quả bừa.
4. Mất mạng giữa chừng hoặc không gọi được Binance: vẫn dùng được kho có sẵn và nói rõ dữ liệu tới ngày nào.
5. Mẫu nằm ở nến mới nhất: phần "sau đó" chưa có, không tính vào thống kê.

## Tasks
- [ ] **1. Dữ liệu** `tools/fetch.py`, `tools/build.py`, `tools/verify.py`, `tests/test_build.py`. `encode(ohlc, flags) -> bytes`, `decode(bytes, n)` khứ hồi đúng; nến gộp khớp nến chính thức; `web/data/manifest.json` mô tả từng khung.
- [ ] **2. Đọc kho trong trình duyệt** `web/js/store.js`: `decodeChunk(buf)`, `Store.range(tf, i, n)`, `Store.indexOf(tf, ms)`, `Store.refresh()` lấy nến mới. Kiểm thử khứ hồi với tệp Python tạo.
- [ ] **3. So khớp** `web/js/match.js`: `prepare(candles)`, `scan(query, block) -> hits`, `merge(hits, n)`; `web/js/worker.js`. Mẫu cắt từ lịch sử phải trả về chính nó ở hạng 1 với 100%.
- [ ] **4. Đọc ảnh** `web/js/reader.js`: `readChart(image, crop, colors?) -> {candles, pitch, colors, warnings}`. Kiểm thử bằng ảnh vẽ từ nến thật, nhiều kiểu nền, tỷ lệ, JPEG, có MA và khối lượng.
- [ ] **5. Giao diện** `web/index.html`, `web/style.css`, `web/js/app.js`: hai màn Đối chiếu ảnh và Kho nến; thử bằng Playwright ở khổ máy tính và điện thoại.
- [ ] **6. Đăng web** bản riêng tư cho người dùng, workflow GitHub Pages, README, PR nháp.

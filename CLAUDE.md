# minhno1: cách làm việc trong repo này

Trang tĩnh, không có bước dựng: `web/` là sản phẩm, mở lên là chạy. Người dùng đưa ảnh chart hoặc nến đang chạy, trang tìm 20 đoạn lịch sử giống nhất trong hơn 42 triệu nến. `README.md` nói trang làm gì, dữ liệu từ đâu, chính xác tới đâu.

Người dùng đọc tiếng Việt: trả lời bằng tiếng Việt, kết quả trước, kèm số đo trước và sau, ít thuật ngữ. Chữ trên trang, lời chú trong mã và lời commit cũng bằng tiếng Việt.

## Lệnh

```sh
npm test                               # 40 giây, chạy sau mỗi lần sửa
npm run check                          # 3 phút, mọi thứ. Đạt mới được nói là xong
node tests/e2e.cjs "" "bàn phím"        # chỉ những kịch bản trình duyệt có tên chứa chữ này
python3 -m http.server 8000 -d web     # mở trang
```

## Bản đồ

| Việc | Tệp |
|---|---|
| Thế nào là giống: cách chấm điểm; dáng từng cây nến | `web/js/core/score.js`; `web/js/core/shape.js`. Lời giải vét cạn để đối chiếu là `tests/oracle.js` |
| Mười ba tín hiệu bối cảnh của mẫu trực tiếp (Donchian, FVG, ER, giờ…): đọc thế nào, khi nào thì khớp; lấy nến cho chúng ở đâu | `web/js/core/context.js`; `web/js/service/around.js` |
| Quét nhanh mà vẫn đúng như vét cạn | `web/js/core/match.js`, `web/js/core/fft.js`; WebAssembly: `tools/kernel/scan.c` → `web/js/core/kernel.js` |
| Đọc nến từ ảnh | `web/js/core/reader.js` ghép các bước trong `web/js/core/reader/` |
| Nén nến (đọc và mô tả định dạng; nén); gộp khung nhỏ thành khung lớn | `web/js/core/codec.js`, `tools/codec.mjs`; `web/js/core/frame.js` |
| Mạng, sàn, nơi lưu trên máy | `web/js/io/`, mỗi tệp một thứ |
| Kho nến: nối nến mới, khi nào phải hỏi sàn (`catchUp`), tự lành khi lệch bản | `web/js/service/store.js` |
| Một lượt tìm | `web/js/service/search.js` → `web/js/service/pool.js` → `web/js/worker.js` → `web/js/service/jobs.js` |
| Nến đang chạy | `web/js/service/live.js` |
| Giao diện: `web/js/main.js` nối các tầng, `web/js/ui/match-screen.js` nối các phần của màn hình | hai nguồn mẫu `web/js/ui/live-sample.js`, `web/js/ui/photo-sample.js`; phạm vi `web/js/ui/scope.js`; lượt tìm `web/js/ui/finder.js`; kết quả `web/js/ui/results.js`; dùng chung `web/js/ui/dom.js` |
| Chart: nét vẽ; đang thấy phần nào của dãy nến; vuốt, chụm, lăn, phím | `web/js/ui/draw.js`; `web/js/ui/view.js`; `web/js/ui/steer.js` |
| Dựng và kiểm dữ liệu | `tools/fetch.py` → `tools/build.py` → `tools/verify.py` |

Mã trang chia bốn tầng, tầng trên gọi tầng dưới, không gọi ngược: `ui` → `service` → `io` → `core`. `tests/rules.test.js` canh luật này.

## Luật không được phá

1. **Ảnh không rời máy người dùng.** Trang chỉ gọi chính nó và `data-api.binance.vision`.
2. **Thà báo lỗi còn hơn hiện số sai.** Tệp nến không khớp danh mục thì tải lại, vẫn không khớp thì nói ra. Không đoán, không điền tạm.
3. **"20 đoạn giống nhất" là lời hứa chính xác.** Cách quét nhanh nào cũng phải ra đúng kết quả của lời giải vét cạn.
4. **Thống kê không phải lời khuyên.** Số đoạn tăng, giảm luôn đi cùng mốc để so. Không làm tín hiệu mua bán hay dự báo: đã đo, chỉ đúng 51%.
5. **Không thêm thư viện, bước dựng hay máy chủ** khi chưa có phép đo cho thấy cần.
6. **Mốc trong `tests/moc.json` chỉ được tốt lên.** Không nới mốc, không bỏ bài kiểm để qua cửa.

## Vòng làm việc

1. **Đặt đích đo được.** Lỗi: một bài kiểm đỏ tái hiện đúng lỗi đó. Cải thiện: một con số và lệnh đo nó. Chưa có đích thì chưa sửa mã.
2. **Tra `docs/bai-hoc.md`.** Hướng đang định đi có thể đã được thử và đo rồi.
3. **Một giả thuyết, một thay đổi, một lần đo.** Viết ra con số sẽ đổi thế nào trước khi chạy.
4. **Đích đạt và `npm run check` đạt là xong.** Không trau chuốt thêm.
5. **Ghi vào `docs/bai-hoc.md`** điều mã không tự nói ra: bẫy vừa dính, kèm tên bài canh; hoặc hướng không ăn thua, kèm số đo.

**Hai lần sửa liền mà bài vẫn đỏ hay số không nhúc nhích:** bỏ cả hai thay đổi, quay lại tìm nguyên nhân bằng cách xem tận mắt ca hỏng. Lần thứ ba vẫn vậy thì dừng và báo người dùng điều đã biết.

**Hỏi người dùng trước khi:** nới một luật ở trên, đăng hay đổi trang riêng của họ trên claude.ai. Chỉ họ làm được: bật GitHub Pages (Settings → Pages → Source: GitHub Actions), hợp nhất PR.

## Việc hay lặp lại

- Nến cũ, cần đăng lại trang: `.claude/skills/cap-nhat-trang/SKILL.md`
- Đọc ảnh đúng hơn, tìm nhanh hơn, mọi việc đo bằng con số: `.claude/skills/cai-thien-so-do/SKILL.md`
- Thêm một đồng: mục "Dành cho người phát triển" trong `README.md`

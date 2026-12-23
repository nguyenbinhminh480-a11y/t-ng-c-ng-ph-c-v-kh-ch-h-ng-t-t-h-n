# t-ng-c-ng-ph-c-v-kh-ch-h-ng-t-t-h-n
Tập trung vào nhiệm vụ phục vụ khách hàng chủ động

## Soi nến BTC

Trang web lưu hình dáng chính xác của mọi nến BTC từ 18/08/2011 đến nay ở 15 khung thời gian, và tìm những đoạn lịch sử giống với ảnh chart bạn đưa vào. Chạy trên cả máy tính lẫn điện thoại, không cần máy chủ: ảnh được xử lý ngay trên máy người xem và không gửi đi đâu.

- **Đối chiếu ảnh:** dán, chọn hoặc kéo thả ảnh chart. Trang đọc từng nến và vẽ đè lên ảnh để bạn kiểm tra, sửa. Bấm "Tìm đoạn giống" để xem 20 đoạn giống nhất kèm ngày giờ, khung, độ giống và diễn biến sau đó.
- **Kho nến:** xem lại mọi nến của mọi khung: mở, cao, thấp, đóng, tỷ lệ thân và râu, nguồn dữ liệu.

Số liệu "sau đó tăng/giảm" là thống kê quá khứ, không phải dự báo.

### Chạy thử

```sh
python3 -m http.server 8000 -d web      # rồi mở http://localhost:8000
```

### Dữ liệu

| Giai đoạn | Nguồn |
|---|---|
| 18/08/2011 12:37 UTC đến 17/08/2017 03:59 UTC | Bitstamp BTC/USD, nến 1 phút, gộp lên các khung lớn |
| Từ 17/08/2017 04:00 UTC | Binance BTC/USDT, lấy nến gốc của từng khung |

Khung: 1, 3, 5, 15, 30 phút; 1, 2, 4, 6, 8, 12 giờ; 1 và 3 ngày; tuần; tháng. Tổng cộng khoảng 13,5 triệu nến, nén còn 52,7 MB trong `web/data/`. Khi mở, trang tự gọi Binance để nối nến mới; nếu không gọi được, dòng trạng thái ghi rõ dữ liệu dừng ở đâu.

Những điều cần biết về độ chính xác:

- Không có dữ liệu trước 18/08/2011. Giá mỗi sàn hơi khác nhau, nên ảnh chụp từ sàn khác có thể lệch chút ít so với kho.
- Lấy mẫu 148.715 nến để so với API của sàn: 148.713 nến khớp tuyệt đối. Hai nến lệch (1 giờ ngày 24/12/2021 04:00 UTC và 6 giờ ngày 13/04/2022 00:00 UTC) là do tệp lưu trữ và API của chính Binance khác nhau, tối đa 0,06 USD.
- Có 54 nến khung lớn (2017–2021) không khớp với nến 1 phút gộp lại, ngay trong tệp gốc của Binance. Kho giữ nguyên số của Binance cho từng khung.
- Giá lưu đến cent. Cả lịch sử chỉ có một nến lẻ hơn cent (1 phút, 04/12/2018 14:13 UTC) và đã được làm tròn.
- Phút không có giao dịch được đánh dấu riêng. Đoạn có hơn 25% nến như vậy không được đem ra so.

### Độ giống được tính thế nào

Một nửa điểm là tương quan của đường giá mở, cao, thấp, đóng sau khi bỏ mức giá và biên độ. Nửa còn lại là độ khớp của thân, râu trên và râu dưới từng nến. Mẫu dài từ 5 đến 300 nến.

### Bộ đọc ảnh chính xác đến đâu

Đo trên 240 ảnh chart vẽ từ nến thật, theo kiểu TradingView và Binance: nền sáng và tối, có đường trung bình, khối lượng, ảnh nén mờ.

- 236/240 ảnh tìm lại đúng đoạn gốc ở hạng 1, xét trong khối dữ liệu chứa đoạn đó (tối đa 262.144 nến).
- 124/240 ảnh có ít nhất 95% số nến được đọc đúng. Nến lệch thường chỉ sai vài điểm ảnh.
- Cả 4 ảnh hỏng đều là nến rỗng (chỉ có viền). Với loại này, hãy khoanh sát vùng nến hoặc dùng "Tự chỉ màu nến".

80 ảnh trong số đó đã được dùng để tinh chỉnh bộ đọc, 160 ảnh còn lại được xem khi sửa lỗi, nên ảnh chụp thật có thể cho kết quả kém hơn. Chưa đo trên ảnh chụp màn hình thật của người dùng.

### Dành cho người phát triển

```sh
npm test                                        # kiểm thử dữ liệu, so khớp, đọc ảnh
node tests/e2e.cjs [thư mục ảnh] [lọc tên]      # thao tác thật trong trình duyệt (cần Playwright)
node tests/bench/run.mjs 80                     # đo bộ đọc ảnh (cần Playwright và klinecharts@9)
python3 tools/build.py update                   # nối nến mới vào web/data
python3 tools/fetch.py && python3 tools/build.py  # dựng lại kho từ đầu (tải khoảng 550 MB)
python3 tools/verify.py                         # so mẫu ngẫu nhiên với API của sàn
```

`.github/workflows/pages.yml` đưa `web/` lên GitHub Pages và nối nến mới mỗi tuần. Nó tự bỏ qua cho đến khi bạn bật Pages (Settings → Pages → Source: GitHub Actions).

Biểu đồ dùng [Lightweight Charts](https://github.com/tradingview/lightweight-charts) của TradingView, giấy phép Apache-2.0.

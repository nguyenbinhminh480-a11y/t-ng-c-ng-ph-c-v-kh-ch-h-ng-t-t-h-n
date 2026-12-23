# Soi nến BTC: thiết kế

**Trạng thái:** người dùng đã duyệt (23/12/2026), kèm yêu cầu đổi: chạy trên web, dùng được cả máy tính lẫn điện thoại.

## Mục đích
Đưa một ảnh chart vào, tìm những đoạn trong toàn bộ lịch sử BTC có hình nến giống ảnh, và xem sau đó giá đi thế nào. Kho nến phải chính xác tới từng giá mở/cao/thấp/đóng của sàn.

## Phạm vi
- **Kho nến:** 15 khung 1m 3m 5m 15m 30m 1h 2h 4h 6h 8h 12h 1d 3d 1w 1M, từ 18/08/2011 12:37 UTC đến nay. Mỗi nến có giá gốc, màu, tỷ lệ thân và râu, đánh dấu lúc không có giao dịch.
- **Đọc ảnh:** chọn tệp, dán, kéo thả; khoanh vùng; vẽ đè nến đọc được lên ảnh; sửa tay từng nến. Ảnh không rời thiết bị.
- **Đối chiếu:** trong khung được chọn hoặc tất cả, theo hình dạng, không theo mức giá.
- **Kết quả:** 20 đoạn giống nhất, đặt cạnh mẫu, có ngày giờ, khung, điểm giống, diễn biến sau đó và thống kê tăng/giảm.
- **Ngoài phạm vi:** nến 1 giây, dữ liệu trước 08/2011, dự báo giá, đặt lệnh, tài khoản người dùng.

## Nguồn dữ liệu
- Bitstamp BTC/USD tới 17/08/2017; Binance BTCUSDT từ đó về sau. Không trộn hai sàn trong một nến: nến Binance đầu tiên của mỗi khung là nến mở từ 17/08/2017 04:00 UTC trở đi.
- Nến Binance mọi khung lấy từ tệp chính thức của khung đó. Nến Bitstamp khung lớn gộp từ nến 1 phút theo đúng lưới giờ của Binance.
- Phút thiếu được điền nến phẳng ở giá đóng trước đó, có cờ "không giao dịch".

## Các hướng đã cân nhắc
1. **Web tĩnh, tìm kiếm trong trình duyệt (đã chọn):** nến nén thành tệp nhỏ, trình duyệt tải và tự tính. Miễn phí, không cần máy chủ, ảnh không bị gửi đi. Đổi lại khung 1 phút phải tải vài chục MB.
2. Web có máy chủ tính toán: điện thoại nhẹ hơn, nhưng phải thuê máy chủ và gửi ảnh đi.
3. Ứng dụng chạy riêng trên máy tính: loại, vì người dùng cần cả điện thoại.

## Cách so
Điểm = 0,5 × tương quan của chuỗi giá mở/cao/thấp/đóng (đã bỏ mức giá và biên độ) + 0,5 × độ khớp của thân, râu trên, râu dưới từng nến. Khớp hoàn toàn = 100%. Bỏ các đoạn có trên 25% nến không giao dịch, và gộp các đoạn chồng nhau.

## Thất bại cần tránh
- Nói "chính xác" mà nến lệch so với sàn: phải đối chiếu tự động với nguồn.
- Đọc sai ảnh mà người dùng không biết: luôn vẽ đè kết quả, nến đoán phải khác màu.
- Biến thống kê thành lời khuyên mua bán.

# Khớp cả tín hiệu bối cảnh, không chỉ khớp hình: thiết kế

**Trạng thái:** người dùng chưa duyệt bản này. Họ nêu đích danh các tín hiệu và cho phép thay bằng chỉ báo tốt hơn, nên người làm tự quyết phần còn lại và làm luôn; mọi thứ nằm trong một PR nháp, bỏ hay đổi đều được.

## Người dùng muốn gì

> so khớp thì phải khớp trực tiếp thì phải khớp thêm các tín hiệu sau chứ không phải là không mỗi hình

Kèm danh sách: pha nến khung lớn, quét thanh khoản với Donchian ngắn, FVG tức thời, biên độ so với ATR, chuỗi nến, IBS và tỉ lệ râu, Kaufman ER hoặc Choppiness, khung giờ, đỉnh đáy ngày và phiên trước, mốc số tròn. "Hoặc bạn có thể bổ sung theo các chỉ báo nào hoàn hảo tốt hơn thay thế."

Vì sao: với mẫu 1 và 5 nến khung 5 phút, đoạn nào trong danh sách cũng ghi 99,9%. Mẫu ngắn thì trong 42 triệu nến có quá nhiều đoạn hình gần như y hệt, nên hình không còn phân biệt được gì.

## Đích đo được

Trong 20 đoạn mà trang chọn cho một mẫu trực tiếp, bao nhiêu phần tín hiệu khớp với mẫu, và hình xấu đi bao nhiêu. Lệnh đo: `node tests/bench/context.mjs`. Nến lấy bất kỳ khớp sẵn 30 đến 33%.

## Các hướng đã cân nhắc

| Hướng | Được | Mất |
|---|---|---|
| Lọc cứng: đoạn nào lệch dù một tín hiệu cũng bỏ | Danh sách khớp đủ | Không đủ đoạn. Trên cả 42 triệu nến, một mẫu 5 phút trung vị chỉ có 2 đoạn khớp cả 13 tín hiệu, chưa xét tới hình; 20 trong 24 mẫu thử không có nổi 20 đoạn |
| **Trừ điểm theo phần tín hiệu bị lệch (chọn)** | Luôn đủ 20 đoạn, xếp được đoạn khớp 12 trên đoạn khớp 9; chặn trên của phần quét nhanh vẫn đúng nên không phải sửa nhân WebAssembly | Có đoạn lệch vài tín hiệu, nên phải ghi rõ lệch cái nào |
| Làm cho cả mẫu từ ảnh | Một cách so cho cả trang | Ảnh không cho biết giờ, giá thật, khung lớn. Phải đoán, trái luật "thà báo lỗi còn hơn hiện số sai" |

Điểm = điểm hình × (1 − 0,5 × số tín hiệu lệch ÷ số tín hiệu mẫu có). Mức 0,5 chọn bằng số đo trên 42 triệu nến, mẫu 1 nến khung 5 phút: 0,5 cho 86% tín hiệu khớp và điểm hình giảm 5,0; 0,7 cho 88% và giảm 6,3; 1 cho 90% và giảm 8,1 (đo lúc còn 12 tín hiệu).

## Mười ba tín hiệu

Bảng đầy đủ kèm mức cho phép lệch nằm ở `README.md`, mục "Mẫu trực tiếp còn được so cả bối cảnh"; định nghĩa chính xác ở `web/js/core/context.js`.

Những chỗ khác với danh sách của người dùng, và vì sao:

- **Khung lớn đi theo khung của mẫu.** M15 và H1 là hai khung lớn của mẫu 3 và 5 phút. Mẫu 1 phút thì so với 5 và 15 phút, mẫu 15 phút so với 1 giờ và 4 giờ, mẫu 1 giờ so với 4 giờ và ngày. Pha gồm: đã đi được mấy phần cây nến lớn, đang tăng hay giảm, giá đứng đâu trong biên độ đã đi.
- **ER có dấu, không dùng Choppiness.** Đo trên chính kho này, hai thứ nói gần như cùng một điều (phần biết thêm về biên độ nến kế tiếp là 48 và 57 phần vạn bit ở khung 5 phút, 62 và 80 ở khung 15 phút), còn ER có thêm chiều tăng hay giảm.
- **Phiên trước là phiên 8 giờ** (0:00, 8:00, 16:00 UTC). Coin giao dịch suốt ngày đêm nên không có giờ mở cửa; ba phiên như vậy trọn một ngày, và kho có sẵn nến 8 giờ.
- **Giờ so theo khoảng cách** (không quá 2 giờ, tính vòng qua nửa đêm) thay cho tên phiên Á, Âu, Mỹ: 7:55 và 8:05 không nên thành hai loại khác hẳn nhau.
- **Mốc số tròn thưa theo ATR.** Mốc cố định thì hoặc nến nào cũng chạm, hoặc không nến nào chạm; mốc phải so được giữa BTC 90.000 và SOL 90.
- **Thêm một: ATR 14 so với ATR 100,** thị trường đang yên hay đang dữ. Không tín hiệu nào trong danh sách nói điều đó, và đo trên kho này thì nó thuộc nhóm nói thêm được nhiều nhất về biên độ của nến kế tiếp: 154 phần vạn bit ở khung 5 phút, 279 ở khung 15 phút (biên độ theo phần trăm giá: 170 và 140; giờ trong ngày: 70 và 254).

## Không làm

- Không dự báo và không gợi ý mua bán. Tín hiệu chỉ dùng để chọn đoạn giống hơn, và chữ trên trang chỉ tả nến đang ở đâu. Khả năng báo trước giá được đo lại với cách so mới, con số nằm ở `README.md`.
- Không thêm nút bật tắt từng tín hiệu: 13 công tắc trên màn hình điện thoại là quá nhiều khi chưa ai hỏi.
- Mẫu từ ảnh giữ nguyên cách so cũ.

## Trên trang

- Mỗi đoạn ghi "tín hiệu 11/13" cạnh "khớp dáng", và một dòng "lệch: …" kể tên những cái lệch.
- Phía trên danh sách có một dòng gập được, "13 tín hiệu của mẫu", bấm vào thì thấy giá trị của từng tín hiệu. Gập sẵn, vì trước đây người dùng đã bỏ khối tóm tắt cho màn hình gọn.
- Không lấy được nến 8 giờ của đồng nào đó thì cả lượt không so đỉnh đáy phiên trước và hôm trước, và trang nói ra. So với phiên cũ, hay đồng so đồng không, thì thứ hạng thành sai.

## Giữ nguyên

- "20 đoạn giống nhất" vẫn đúng như so lần lượt từng đoạn. Lời giải vét cạn trong `tests/oracle.js` được viết thêm phần tín hiệu, độc lập với mã của trang.
- Không thêm thư viện, bước dựng hay máy chủ. Chỉ gọi chính trang và Binance.
- Gói tải lần đầu vẫn dưới trần 160 KB: phần khoanh vùng, đọc và sửa ảnh chuyển sang tải khi mở màn ảnh.

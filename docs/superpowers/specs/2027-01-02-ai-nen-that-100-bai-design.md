# Con AI chọn 0/1 trên nến thật bằng bộ 100 bài kiểm định: so sánh với tệp HTML và thiết kế

**Trạng thái:** người dùng chưa duyệt bản này. Họ nêu đích danh việc cần làm nên người làm tự quyết phần còn lại và làm luôn; mọi thứ nằm trong một PR nháp, bỏ hay đổi đều được.

## Người dùng muốn gì

Kèm tệp HTML "BTCUSDT 5m · OLED Pure-Black Terminal & 72-Standard Strict XOR Engine":

> kiểm tra xem có những gì có thể hợp nhất lợi dụng từ kĩ thuật ở đây để tiến hành áp dụng vào bên trong dự án […] thực sự đem lại hiệu quả cao thay vì máy móc còn đồng bộ chọn 0/1 và cách chọn để đáp ứng kiểm định cũng được xây dựng bổ sung cho con ai bên trong dự án cùng với cả để cho nó có thể sử dụng luôn dữ liệu thực tế được của các loại tài sản thời gian thực nhất là năm phút hoặc 15 phút. còn màn hành chính thì đừng thêm gì

> Giữ đủ 72 bài kiểm định của tệp HTML, mở rộng lên khoảng 100 bài (chỉ thêm bài bắt được kiểu lệch mới). Chọn 0/1 theo số bài đạt, chấm theo nhóm, chạy trên nến thật 5 và 15 phút, luôn hiện số bài đạt và tỉ lệ đúng đã đo.

## Điều cần biết trước hết

**Chọn 0/1 bằng kiểm định không hơn tung đồng xu.** Trên nến thật 2025–2026 của năm đồng, khung 5 và 15 phút, cách chọn này đúng 24.650 trong 49.999 lần, tức **49,3%** (khoảng tin cậy 95%: 48,9 đến 49,7%). Chọn đúng y như tệp HTML cũng vậy: đo hơn 180.000 lần ở cửa sổ 64, 128, 256 nến và ở cách quét nhiều cửa sổ rồi lấy cửa sổ "tách mạnh nhất", tỉ lệ đúng nằm từ 49,3 đến 50,3%. Tách riêng từng kiểu chọn của nó ra đo đủ nhiều lần thì cũng không kiểu nào hơn đồng xu.

Lý do nằm ở chính ý tưởng: kiểm định hỏi "thêm nến này thì chuỗi còn giống đồng xu không", chứ không hỏi "nến sau sẽ tăng hay giảm". Vì vậy trang ghi tỉ lệ đúng đã đo ngay cạnh mỗi lần chọn, kể cả khi dưới 50%, và nói thẳng là ngang hay kém đồng xu.

## So sánh hai bên

| Khía cạnh | Tệp HTML | Dự án trước khi sửa | Kết luận |
|---|---|---|---|
| Kiến trúc | Một tệp 5.020 dòng; năm tầng L0–L4 chỉ là tên ghi trong một hằng số, không gì ngăn gọi chéo | Bốn tầng một chiều, bài kiểm và bộ soát mã canh tự động | Giữ của dự án |
| Nguồn nến | WebSocket, hỏng thì sang `api.binance.com` rồi OKX | Một địa chỉ, hỏi 2 giây một lần, giờ sàn đếm bằng `performance.now()` | Giữ của dự án: luật 1 chỉ cho một địa chỉ ngoài, và đổi sàn giữa chừng là trộn hai giá |
| Nến nào được tính | Nến đang chạy cũng vào chuỗi; đứng giá tính là 1; nến lệch quá 25% bị bỏ lặng lẽ | Chỉ nhận nến đã đóng, giá vô lý thì báo lỗi | Giữ của dự án; nến đứng giá bị bỏ khỏi chuỗi chứ không tính bừa |
| 72 bài kiểm định | Có | Chưa có | **Lấy đủ**, sửa 8 bài, hiệu chuẩn lại cả 72 |
| Chấm cùng lúc ba chuỗi: hiện tại, thêm 0, thêm 1 | Có | Chưa có | **Lấy** |
| Chỉ tính lại khi có nến mới đóng | Có, nhờ chữ ký của chuỗi | Đã làm vậy khi tìm đoạn giống | **Lấy** cho bộ bài |
| Nêu bài chỉ một nhánh đạt | Ô màu trên lưới 72 ô | Chưa có | **Lấy**, viết thành câu có tên bài |
| "Độ tin" 10–99% | Công thức tự đặt | Không có số nào không đo được | **Không lấy.** Những lần nó ghi từ 60% trở lên chỉ đúng 48,9% (1.864 lần). Thay bằng tỉ lệ đúng đã đo |
| Quét nhiều cửa sổ rồi chọn cái tách mạnh nhất | Có | Không có | **Không lấy.** Càng quét càng dễ gặp may, đo ra 49,3% |
| Ngẫu nhiên trong phép tính | Bốc thăm gỡ hoà, lấy mẫu lại | Lõi cấm ngẫu nhiên | **Không lấy**, đổi sang cách tính tất định: cùng nến thì cùng kết quả ở mọi máy, mọi tab |
| Mã và bảo mật | `unsafe-inline`, worker dựng từ chuỗi chữ, 11 chỗ nuốt lỗi | CSP kín, Trusted Types, cấm nuốt lỗi | Giữ của dự án |
| Tiếp cận | Khoá phóng to trang | WCAG 2.2 AA, soát bằng axe | Giữ của dự án |
| Lưu trên máy | OPFS và IndexedDB kèm CRC32 | OPFS, nén riêng cho nến, mã kiểm 64 bit | Giữ của dự án |
| Vẽ chart trong worker | Có | Vẽ hình nến trực tiếp mất 1,1 ms trên máy chậm 4 lần | Không cần |
| Giữ màn hình luôn sáng | Có | Không có | Không lấy: tốn pin mà người dùng không hay; muốn thì nên có nút riêng |
| Cách phát triển | Nút tự kiểm 11 câu trong trang | Hơn 70 tệp bài kiểm, chạy cùng trình duyệt thật ở mỗi lần sửa | Giữ của dự án |

## Bộ 100 bài

- **Chuỗi:** 960 nến có màu đã đóng, mới nhất (bội của 15, 16, 20 và 64 nên mọi bài chia khối đều dùng hết). Nến tăng là 1, giảm là 0, kèm đủ mở, cao, thấp, đóng, khối lượng.
- **Mức đạt** của từng bài đo bằng mô phỏng, không lấy bảng p lý thuyết: 40.000 chuỗi lấy thân, râu, giờ, khối lượng của nến thật 2021–2024, chỉ tung lại chiều. Đo lại trên 10.000 chuỗi khác: mỗi bài báo nhầm 3,4 đến 5,8%, chuỗi công bằng đạt trung bình 95,0/100 bài. Với ngưỡng của tệp HTML thì mức báo nhầm rải từ 0 đến 58,5%.
- **64 bài giữ nguyên công thức,** ra đúng từng số của tệp HTML trên ba chuỗi cố định. Chúng tương đương khoảng 49 bài độc lập, và 30 bài có một bài khác nói gần cùng một điều (tương quan trên 0,5), nên phải chấm theo nhóm.

Tám bài phải sửa:

| Bài | Ở tệp HTML | Giờ |
|---|---|---|
| 11, 19, 53 | Bốc thăm để gỡ hoà, mỗi lần chạy một kết quả | Gỡ hoà theo thứ tự thời gian hoặc lấy giữa |
| 42 | Chỉ nhìn đoạn lặp tới 20 nến trong 512 nến | Cả chuỗi |
| 45 | Sai điều kiện của bài "ngày sinh", báo nhầm 10,5% | 64 từ 15 bit, trung bình 2 lần trùng |
| 56 | Đếm từ 6 nến vắng mặt; từ nào cũng có mặt nên không bao giờ hỏng | Từ 9 nến |
| 65 | Lấy mẫu lại ngẫu nhiên trên 140 nến | Cả chuỗi, so với trung bình khi lật dấu |
| 72 | Xem hàng đơn vị của giá USD, báo nhầm 58,5% | Xem chữ số theo bước giá và cỡ nến của từng đồng |

**28 bài mới (số 73 tới 100)** chỉ được nhận khi chứng minh được: gieo sẵn một kiểu lệch, bài mới bắt được 87,5 đến 100% số chuỗi, còn bài giỏi nhất trong 72 bài cũ chỉ bắt 8 đến 44%. Chúng lấp những chỗ bộ cũ nhìn yếu: giờ trong ngày và nến thứ mấy trong giờ, lặp lại sau 17 tới 480 nến, nhịp đổi theo chu kỳ, chẵn lẻ của nhiều nến, và mười bài dùng giá với khối lượng.

## Cách chọn 0/1

Chia 100 bài vào 11 nhóm theo thứ mà bài đó nhìn. Điểm của một nhánh là trung bình tỉ lệ đạt của 11 nhóm. Chọn nhánh điểm cao hơn; bằng điểm thì mỗi bài bỏ một phiếu cho nhánh ít lạ hơn, cũng tính theo nhóm; vẫn bằng thì không chọn.

| Hướng đã cân nhắc | Được | Mất |
|---|---|---|
| Đếm thẳng số bài đạt | Dễ hiểu nhất | Nhóm 16 bài nặng gấp ba nhóm 5 bài, một kiểu lệch bị đếm nhiều lần |
| Đòi đạt trọn bộ như "XOR 72/72" | Nghe chặt | Chuỗi công bằng chỉ đạt trọn 72 bài 14% số lần, nên đa số lúc không có câu trả lời |
| **Trung bình theo nhóm (chọn)** | Một kiểu lệch chỉ tính một lần; vẫn hiện số bài đạt của cả hai nhánh | Phải giải thích vì sao có lúc nhánh đạt ít bài hơn lại được chọn, nên thẻ luôn ghi cả hai điểm |

Chấm ba chuỗi mất khoảng 40 ms, chia thành chặng 8 ms để trang không khựng, và chỉ chấm lại khi có nến mới đóng hoặc sàn sửa nến vừa đóng.

## Tỉ lệ đúng đã đo

Học mức đạt trên 2021–2024, chấm trên 2025–2026, mỗi dãy 5.000 lần lấy ngẫu nhiên:

| | BTC | ETH | BNB | SOL | LINK | Chung |
|---|---|---|---|---|---|---|
| 5 phút | 49,0% | 50,0% | 49,5% | 48,7% | 50,3% | 49,5% |
| 15 phút | 49,5% | 48,3% | 50,0% | 49,0% | 48,7% | 49,1% |

Số này nằm trong `web/js/core/bits/record.js`, sinh bằng `node tests/bench/bits.mjs trung`. Mỗi tệp số đo mang một con dấu; đổi công thức, mức đạt hay cách chọn mà không đo lại thì `tests/bits.test.js` hỏng.

## Trên trang

- Chỉ khung chat AI ở mục Quét ảnh thay đổi: gõ hay bấm "BTC 5 phút", "ETH khung 15 thì sao". Màn hình chính không thêm gì; kịch bản trình duyệt so cây tiếp cận của màn chính trước và sau khi dùng AI.
- Thẻ trả lời: chọn số nào cho nến mở lúc mấy giờ, mỗi nhánh đạt mấy bài trên 100, điểm nhóm, những bài chỉ một nhánh đạt, tỉ lệ đúng đã đo, bảng 11 nhóm gập sẵn. Giá và giờ đếm ngược chạy mỗi giây; nến mới đóng thì viết lại tại chỗ. Trang cũng đếm từ lúc mở đã chọn đúng mấy lần.
- Không chọn khi giá dừng quá một phút, khi chưa đủ 960 nến có màu, hoặc ở khung ngoài 5 và 15 phút, và nói rõ vì sao.
- Phần chấm là một gói riêng 15 KB, có người hỏi nến thật mới tải. Màn chính nặng thêm chưa tới 1 KB.

## Luật 4 và yêu cầu này

Luật 4 nói không dự báo giá và không phát tín hiệu mua bán. Người dùng yêu cầu đích danh việc chọn 0/1, nên trang chọn, với ba hàng rào: lựa chọn luôn đi cùng tỉ lệ đúng đã đo, câu chữ nói về chuỗi chứ không khuyên mua hay bán, và câu hỏi kiểu "có nên mua không" vẫn bị từ chối như trước. Nếu người dùng thấy như vậy vẫn là quá thì bỏ riêng phần chọn được, nến thật và bảng 100 bài vẫn giữ.

## Không làm, để người dùng quyết

- **Luật đảo chiều.** Nến thật có một thói quen nhỏ: thân lớn hơn 2 lần trung bình và là nến thứ ba liền cùng màu thì nến sau đổi màu 55,3% số lần ở khung 5 phút (54,7 đến 55,8%) và 56,8% ở khung 15 phút (55,9 đến 57,7%), đo trên 2025–2026. Nhưng mỗi lần chỉ lời khoảng 1 phần vạn, phí giao dịch thường lớn hơn nhiều lần. Đây là dự báo giá thật sự nên không tự đưa vào.
- **Khung khác 5 và 15 phút.** Mức đạt chưa đo ở đó, nên trang chỉ cho xem nến chứ không chấm.

# Đưa Soi nến lên tiêu chuẩn 2026: thiết kế

**Trạng thái:** đang làm trên nhánh riêng. Người dùng ra danh sách việc cụ thể và muốn làm ngay, nên mã đi kèm bản này; mọi thứ nằm trong một PR nháp và bỏ được.

## Mục đích

Người dùng muốn trang tốt hơn hiện tại ở mọi mặt, làm tới tận gốc chứ không sơn bề mặt: kiến trúc chia loại rõ ràng từ nhỏ tới lớn, bảo mật có mô hình đe doạ, nhanh trên điện thoại, dùng được khi mất mạng, không hỏng khi máy hết chỗ, đọc ảnh chart chịu được nhiễu, và **không bao giờ nhầm hình dáng nến**.

Nguyên tắc như lần trước: **chỉ làm điều đã tái hiện hoặc đo được.** Hướng nào đo ra không ăn thua thì ghi số rồi bỏ.

## Hiện trạng đo được (23/12/2026, `npm run check` đạt cả 6 bước)

Nghĩa là không dòng nào dưới đây bị bài kiểm hiện có bắt được.

| Mảng | Vấn đề | Bằng chứng |
|---|---|---|
| Hình dáng | Danh sách "20 đoạn giống nhất" nhận nến nhấn chìm thành nến nằm trong | 200 mẫu 40 nến thật: 16,4% số nến nhấn chìm của mẫu rơi đúng vào chỗ đoạn tìm được có nến nằm trong; 6,6% nến doji rơi vào nến lớn; chỉ 17% đoạn trả về không mâu thuẫn nến nào |
| Đọc ảnh | Chart có đường MA cắt qua nến thì đọc sai nhiều nến | 34/115 ảnh có MA đạt 95% số nến; toàn bộ là 137/240 |
| Đọc ảnh | Sàn bảo trì, nến phẳng dài, là mất hẳn phần ảnh phía sau | Một ảnh mất 73 nến |
| Kho trên máy | Máy hết chỗ, trang vẫn ghi "đã có sẵn trên máy" | Cho nơi lưu báo đầy: còn phải tải 0 byte, thật ra lưu được 0/2 tệp |
| Kho trên máy | Không xin giữ bền: Safari xoá sau 7 ngày không mở trang | Đọc mã |
| Sàn | Giá sàn trả về không phải số hay cao thấp hơn giá thấp vẫn được nhận | `[NaN, …]` và `[100, 90, 110, 100]` đi thẳng vào mẫu |
| Sàn | Sàn ngừng 45 phút mà trang vẫn ghi "Trực tiếp" | Dựng lại được |
| Đồng hồ | Máy tự chỉnh giờ tới 10 phút thì nến đang chạy bị coi là đã đóng | Dựng lại được |
| Đồng thời | Worker bị hệ điều hành giết: tìm hay đọc ảnh chờ mãi | Dựng lại được |
| Nhiều tab | Hai tab hỏi sàn gấp đôi | 24 và 48 lần hỏi trong 10 giây |
| Mất mạng | Mở lại trang khi mất mạng: không mở được | `ERR_INTERNET_DISCONNECTED` |
| Bản mới | Một tệp mã còn là bản cũ trong bộ nhớ đệm: cả trang đứng | Dựng lại được; máy chủ cho giữ 10 phút |
| Báo lỗi | Danh mục hỏng hiện câu tiếng Anh của trình duyệt | `Unexpected token '<'…` |
| Tốc độ | 40% thời gian tìm là giải nén và giải mã lại những khối vừa dùng xong | Mỗi khối 51 ms: băm 1, giải nén 10, giải mã 10, quét 25, đếm mốc 5 |
| Bố cục | Trang nhảy chỗ khi nạp xong | Điện thoại tầm trung, 4G yếu: CLS 0,228, ngưỡng tốt là 0,1 |
| Tiếp cận | Nến tăng, nến giảm chỉ khác nhau ở màu | Đọc mã; WCAG 1.4.1 |
| Bảo mật | Chưa có mô hình đe doạ; `innerHTML` ở 9 chỗ; công cụ GitHub ghim theo nhãn, đổi được | Đọc mã |
| Kiến trúc | 19 tệp nằm chung một thư mục, `app.js` giữ 7 việc, luật phụ thuộc chỉ cấm vòng tròn | Đọc mã |

Đã tốt sẵn, chỉ cần giữ: FCP 0,45 giây, LCP 0,45 giây, INP 144 ms trong cùng phép đo điện thoại.

## Đích

| Con số | Lệnh đo | Trước | Đích |
|---|---|---|---|
| Ảnh đọc đúng từ 95% số nến | `node tests/bench/run.mjs moc` | 137/240 | ≥ 190/240 |
| Ảnh tìm lại đúng đoạn gốc | như trên | 239/240 | 240/240 |
| Đoạn trả về không mâu thuẫn hình dáng, mẫu 20 nến | bài đo riêng | 60% | ≥ 95% |
| Thời gian quét cả kho, mẫu 60 nến | `node tests/bench/speed.cjs` | 2,6 giây | ≤ 1,5 giây dù phải kiểm thêm hình dáng |
| CLS trên điện thoại | bài đo riêng | 0,228 | ≤ 0,05 |
| Số lần hỏi sàn của hai tab | kịch bản trình duyệt | 2 lần một tab | 1 lần một tab |
| Dung lượng trang | `npm test` | 565 KB | ≤ 600 KB, trần giữ nguyên |

Mọi dòng còn lại ở bảng hiện trạng: có bài kiểm đỏ trước, xanh sau.

## Kiến trúc

Chi tiết, bản đồ luồng và luật nằm ở `docs/kien-truc.md`, đi cùng mã. Bộ khung:

**Bốn tầng, phụ thuộc chỉ đi xuống:** giao diện → dịch vụ → cổng ra ngoài → lõi tính.

| Tầng | Thư mục | Được làm | Không được làm |
|---|---|---|---|
| Lõi tính | `web/js/core/` | Tính trên dữ liệu đưa vào | Mạng, nơi lưu, đồng hồ, trang |
| Cổng ra ngoài | `web/js/io/` | Mỗi tệp giữ đúng một thứ bên ngoài: mạng, sàn, đồng hồ, nơi lưu tệp, cơ sở dữ liệu, tab khác | Đụng tới trang, tự quyết định nghiệp vụ |
| Dịch vụ | `web/js/service/` | Ghép lõi và cổng thành một việc trọn vẹn: kho nến, lượt tìm, nến trực tiếp, mẫu đã lưu | Đụng tới trang, gọi thẳng mạng hay nơi lưu |
| Giao diện | `web/js/ui/` | Vẽ và nghe người dùng | Gọi thẳng mạng, nơi lưu |

Bốn điểm vào ghép các tầng lại: `main.js` (trang), `worker.js` (tính toán), `sw.js` (chạy khi mất mạng), `guard.js` (báo khi không nạp nổi).

**Bên trong mỗi bộ phận là một kiểu kiến trúc nhỏ hợp với việc của nó:** đọc ảnh là ống dẫn nhiều chặng; so khớp là lọc rồi tính lại; kho nến là khối bất biến đánh địa chỉ theo nội dung cộng phần đuôi thay đổi; nến trực tiếp là máy trạng thái có nhịp; nhóm worker là chủ–thợ có người canh.

## Các hướng đã cân nhắc

**Không nhầm hình dáng nến**
1. Tăng trọng số phần thân và râu: vẫn là điểm trung bình, một nến sai hẳn bị 39 nến khác che đi.
2. Loại thẳng đoạn có mâu thuẫn: mẫu dài thì không còn đoạn nào.
3. **Trừ điểm theo số nến mâu thuẫn (đã chọn):** định nghĩa mâu thuẫn rõ ràng (nhấn chìm với nằm trong, doji với nến lớn, nến lớn ngược màu, búa với sao băng), tính theo biên độ trung bình của chính đoạn đó nên đoạn giống hệt luôn có 0 mâu thuẫn. Điểm gốc vẫn là chặn trên nên cách quét nhanh vẫn đúng tuyệt đối.

**Tìm nhanh hơn**
1. Giữ sẵn khối đã giải nén: 197 MB cho cả kho, quá sức điện thoại; chỉ giữ được một phần.
2. LB_Keogh: là chặn dưới của khoảng cách DTW, không áp được cho thước đo đang dùng. Đo thử riêng và ghi vào sổ, không đưa vào trang.
3. WebGPU: máy đo ở đây không có, không kiểm được thì không làm.
4. **Nhân WASM SIMD viết bằng C cho phần giải mã và lọc, JavaScript vẫn tính điểm cuối cùng (đã chọn):** hai đường WASM và JavaScript ra cùng một danh sách vì cùng một phép tính quyết định. Trình duyệt cấm WASM thì dùng đường JavaScript. Tệp dựng sẵn nằm trong repo, bài kiểm buộc nó khớp với mã nguồn; người sửa trang không cần cài gì.

**Đọc ảnh**
1. Vá thêm luật cho cách dò từng nến hiện tại: đã đi hết đường, các nến sai vì mỗi nến được dò một mình.
2. Mạng nơ-ron: thêm thư viện và vài MB mô hình.
3. **Chấm bằng chứng cho từng hàng điểm ảnh rồi chọn cả dãy nến cùng lúc bằng quy hoạch động (đã chọn):** giá mở bằng giá đóng của nến trước là ràng buộc mạnh nhất, và chỉ dùng được khi giải cả dãy.

**Nến trực tiếp bằng WebSocket hay SSE:** sàn đẩy nến 2 giây một lần, đúng bằng nhịp hỏi hiện tại. WebSocket cần thêm một địa chỉ ngoài (phá luật 1) và thêm một kiểu kết nối chết ngầm. Sàn không có SSE. Không làm.

**TypeScript:** đổi đuôi tệp thì phải có bước dựng. Cân nhắc kiểm kiểu trên chú thích JSDoc nếu phép đo gài lỗi cho thấy nó bắt được lỗi mà bài kiểm bỏ sót.

**Ngoại tuyến:** bản thiết kế trước bỏ service worker vì claude.ai cấm. Nay làm cho GitHub Pages: trang chỉ bật khi được đóng dấu lúc đăng, nên bản trên claude.ai và lúc phát triển không đổi gì.

## Phạm vi

**Làm**, theo thứ tự, mỗi bước một hoặc vài commit, bước nào cũng để lại `npm run check` đạt:

1. Chia tầng, tách `app.js` và `photo.js`, luật phụ thuộc do máy canh.
2. Sàn, đồng hồ, kho trên máy, worker: vá mọi dòng đã tái hiện; đồng bộ nhiều tab.
3. Lõi so khớp: giá số nguyên, trừ điểm mâu thuẫn hình dáng, nhân WASM SIMD.
4. Bộ đọc ảnh mới, đo thêm trên ảnh bị nhiễu, hiệu chuẩn mức tin cho từng nến.
5. Ngoại tuyến, tự cập nhật bản mới, cài ra màn hình chính; mô hình đe doạ, Trusted Types, ghim công cụ theo mã băm.
6. Mẫu đã lưu, sao lưu và khôi phục, cô lập lỗi, bảng tình trạng trên máy.
7. Bộ màu cho người mù màu, bố cục không nhảy, ngân sách Core Web Vitals.
8. Chạy kịch bản trên Chromium, Firefox, WebKit và nhiều khổ máy; kiểm sau khi đăng.

**Không làm, và lý do:** tài khoản, đồng bộ qua máy chủ (phá luật 1 và 5); tín hiệu mua bán (luật 4); WebGL/WebGPU cho biểu đồ (đo rồi: Canvas 2D vẽ 391 nến mất 1,1 ms trên máy chậm 4 lần, chậm nhất 2,8 ms); SharedWorker (Safari cũ và chế độ riêng tư không có, BroadcastChannel và Web Locks đủ).

**Thất bại cần tránh:** tầng lớp cho đẹp mà không luật nào canh; bản mới nhanh hơn nhưng ra danh sách khác vét cạn; dữ liệu trên máy người dùng mất khi đổi định dạng; service worker giữ người dùng mãi ở bản cũ.

## Nghiệm thu

Điền khi xong: số đo trước và sau của từng dòng ở bảng đích.

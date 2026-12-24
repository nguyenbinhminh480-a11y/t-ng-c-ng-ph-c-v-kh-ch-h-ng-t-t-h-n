# Bảo mật: chuyện xấu nào có thể xảy ra, và cái gì chặn lại

Trang không có tài khoản, không có máy chủ riêng, không giữ khoá bí mật nào. Thứ phải giữ chỉ có bốn:

1. **Ảnh chart của người xem** không được rời máy họ. Trong ảnh có thể có số dư, lệnh đang mở.
2. **Nến và kết quả** phải đúng. Số sai mà trông như thật còn tệ hơn trang hỏng.
3. **Mẫu đã lưu** không được tự mất, vì không lấy lại được từ đâu.
4. **Trang đang đăng** phải đúng là mã trong repo này.

Mỗi mũi tên dưới đây là một chỗ dữ liệu đi từ nơi ta không kiểm soát vào nơi ta tin. Bảng nào cũng theo thứ tự đó.

```mermaid
flowchart LR
  nguoi[Người xem: ảnh, tệp sao lưu, địa chỉ trang] -->|1| trang
  san[Sàn Binance] -->|2| trang
  maychu[Máy chủ tĩnh: mã trang và kho nến] -->|3| sw[Service worker] --> trang[Trang và worker]
  may[(Nơi lưu trên máy)] <-->|4| trang
  tab[Tab khác] <-->|4| trang
  goi[npm, PyPI, PR của người lạ] -->|5| github[Máy dựng của GitHub] --> maychu
```

Cột "Loại" theo STRIDE: **G**iả mạo, **S**ửa lén, **C**hối bỏ, **L**ộ ra ngoài, **N**ghẽn, **V**ượt quyền. Cột "Canh" là tên bài kiểm; bài đó mất thì `npm test` đỏ.

## 1. Người xem đưa vào

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Ảnh bị gửi đi nơi khác | L | Đọc ảnh ngay trên máy. Trình duyệt chỉ cho trang và worker nối tới chính nó và sàn, xem `tools/stamp.mjs` | `máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài`, `trang chỉ biết một địa chỉ bên ngoài` |
| Ảnh 24 KB mà mở ra chiếm 800 MB | N | Xem khổ ảnh trước khi mở, trần 60 triệu điểm | `máy tính: tệp sai, ảnh trống, dán ảnh` |
| Ảnh nhiễu làm bộ đọc chạy mãi | N | Không có nền một màu, hay vỡ thành quá nhiều mảnh thì thôi | `ảnh không phải chart thì từ chối nhanh bằng lời dễ hiểu` |
| Tệp sao lưu mang mã, hỏng, hay quá lớn | S, V, N | Kiểm từng số, sai một chỗ là không nhận gì. Tên mẫu chỉ là chữ | `tệp sao lưu hỏng ở bất cứ chỗ nào thì không nhận gì cả`, `tên mẫu trong tệp sao lưu không bao giờ thành mã` |
| Đường dẫn lạ gửi kèm trang | S | Chỉ nhận đúng ba địa chỉ đã biết | `máy tính: mở thẳng tới màn Kho nến hay Trên máy` |

## 2. Sàn trả về

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Nến vô lý, nến của giờ khác | S | Kiểm từng nến, sai một nến là bỏ cả lượt và nói ra | `sàn trả về nến vô lý: báo lỗi` |
| Sàn treo hay bảo hỏi chậm lại | N | Bỏ sau 8 giây, giãn nhịp dần, bị nhắc thì nghỉ hẳn một phút | `nhịp hỏi: đều 2 giây` |
| Nhiều tab hỏi dồn, bị sàn chặn | N | Các tab chia nhau hỏi | `hai tab cùng cần một dãy nến` |

## 3. Máy chủ tĩnh trả về

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Tệp nến hỏng, cụt, hay của bản khác | S | So mã kiểm trong danh mục trước khi dùng | `tệp cùng độ dài nhưng khác nội dung cũng bị phát hiện`, `danh mục mới nhưng máy chủ còn trả tệp cũ` |
| Mới đăng được nửa chừng, tệp cũ lẫn tệp mới | S | Service worker nhận trọn một bản hoặc không nhận | `mới đăng được nửa chừng thì vẫn dùng bản cũ nguyên vẹn` |
| Bản mới hỏng, người xem kẹt lại | N | Trang tự thấy mình không mở được, bỏ bản giữ trên máy | `máy tính: bản mới hỏng ngay lúc mở` |
| Mã lạ chen vào trang | V | Chỉ chạy mã của chính trang; không chỗ nào được ghép chuỗi thành HTML hay thành địa chỉ mã (Trusted Types) | `máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài`, `mỗi tệp mã thuộc một tầng` |

## 4. Nơi lưu trên máy và tab khác

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Nến giữ trên máy bị hỏng hay bị sửa | S | So mã kiểm mỗi lần đọc, sai thì tải lại | `bản lưu trong máy bị cụt hoặc hỏng thì tải lại` |
| Mẫu đã lưu bị hỏng | S | Bỏ đúng mẫu đó, giữ các mẫu khác | `mẫu hỏng trong máy thì bỏ qua đúng mẫu đó` |
| Máy hết chỗ | N | Dọn khối không dùng, và không nhận là đã lưu khi chưa lưu | `máy hết chỗ: không nhận là đã có sẵn`, `máy hết chỗ hay trình duyệt không cho lưu thì nói rõ` |
| Tab chạy bản khác gửi nến lạ | G, S | Nến từ tab khác bị kiểm y như nến từ sàn | `hai tab cùng cần một dãy nến` |

## 5. Dựng và đăng trang

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Gói ngoài bị cài mã độc | S, V | Trang chỉ có một thư viện. Gói lúc dựng đều ghim mã băm, không chạy kịch bản cài đặt; bản mới phải chờ 7 ngày (`.github/dependabot.yml`) | `quy trình trên GitHub: mã ngoài ghim đúng bản` |
| Thư viện hay mã máy trong repo khác với nguồn | S | Máy của GitHub dựng lại từ npm và từ `tools/kernel/scan.c` rồi so từng byte | `tệp lấy từ ngoài đúng từng byte với bản đã ghi nguồn gốc`, `mã máy trong repo được dịch từ đúng scan.c hiện tại` |
| Người lạ mở PR để chạy lệnh với quyền ghi | V | Mặc định chỉ được đọc. Quyền đổi trang chỉ có ở một bước, và bước đó không chạy lệnh nào của repo | `quy trình trên GitHub: mã ngoài ghim đúng bản` |
| Nến mới lấy về sai | S | So với sàn trước khi đăng, lệch thì đăng bản đang có | `test_update_equals_full_build`, `test_bad_archive_days_come_from_api` |
| Không biết ai đổi gì, đang chạy bản nào | C | Lịch sử git, sổ đăng trang của GitHub, và số hiệu bản ở màn Trên máy | `máy tính: màn Trên máy nói đúng đang giữ bao nhiêu` |

## Đối chiếu OWASP Top 10:2025

| Mục | Ở đây |
|---|---|
| A01 Phân quyền hỏng | Không có tài khoản. Quyền duy nhất là đăng trang, xem bảng 5 |
| A02 Cấu hình sai | Chính sách đóng hết rồi mới mở từng thứ, do `tools/stamp.mjs` ghi và được thử trong trình duyệt thật |
| A03 Chuỗi cung ứng | Bảng 5 |
| A04 Mã hoá sai | Mọi kết nối là HTTPS. Mẫu đã lưu không mã hoá, xem phần còn lại |
| A05 Chèn mã | Không ghép chuỗi thành HTML ở đâu cả, và trình duyệt cũng từ chối |
| A06 Thiết kế thiếu an toàn | Trang này, và các luật trong `CLAUDE.md` |
| A07 Đăng nhập sai | Không có đăng nhập |
| A08 Dữ liệu và phần mềm bị sửa | Bảng 3, 4 và 5: thứ gì cũng so mã băm trước khi dùng |
| A09 Thiếu ghi chép | Lỗi được ghi ở màn Trên máy, chỉ trên máy người xem. Không gửi về đâu, vì luật 1 |
| A10 Xử lý lỗi sai | Hỏng mảng nào dừng mảng đó và nói ra: `máy tính: một mảng hỏng thì chỉ mảng đó dừng` |

## Phần còn lại, chưa chặn được

- **Mã lạ mà đã chạy được trong trang thì vẫn còn hai đường gửi ra ngoài:** WebRTC, và chuyển hẳn trang sang địa chỉ khác. Trình duyệt chưa cho trang cấm hai đường này (đã thử ngày 24/12/2026). Vì vậy hàng rào thật là không cho mã lạ chạy, những hàng sau chỉ là lớp thứ hai.
- **Ai có quyền ghi vào repo thì đổi được mọi thứ**, kể cả các bài canh. Nên bật xác thực hai bước, và đòi PR đạt kiểm rồi mới hợp nhất vào `main`.
- **Các trang khác dưới cùng tên miền** `<tài khoản>.github.io` đọc được mẫu đã lưu. Muốn tách hẳn thì dùng tên miền riêng.
- **Binance thấy** địa chỉ mạng của người xem, đồng và khung họ đang mở, như mọi trang hỏi giá ở sàn. Ảnh và mẫu thì không.
- **Trang khác nhúng trang này vào khung của họ** để lừa bấm: GitHub Pages không cho gửi lời cấm. Ở đây không có nút nào bấm nhầm mà mất tiền; xoá mẫu thì hoàn tác được.
- **Mã kiểm của tệp nến (64 bit)** để phát hiện tệp hỏng, không chống được kẻ sửa cả tệp lẫn danh mục. Kẻ đó phải ghi được vào máy chủ, tức là trường hợp thứ hai ở trên.
- **Mẫu đã lưu không mã hoá:** ai dùng chung máy và trình duyệt thì mở ra được.

## Không làm, và vì sao

- **Nhận ảnh từ nút Chia sẻ của điện thoại.** Lúc service worker vắng mặt, điện thoại sẽ gửi thẳng ảnh lên máy chủ: phá luật 1.
- **Gửi lỗi về cho người làm trang.** Tiện cho việc sửa, nhưng là một đường dữ liệu đi ra. Thay vào đó người xem tự chép sổ lỗi ở màn Trên máy.
- **Ghi mã băm cạnh từng thẻ mã (SRI).** Mã nằm cùng máy chủ với trang: ai đổi được mã thì đổi luôn được mã băm.

## Khi có chuyện

1. **Bản vừa đăng hỏng hay có mã lạ:** hoàn tác commit trên `main`. GitHub tự kiểm rồi đăng lại. Ai đang mở trang sẽ thấy "Có bản mới, bấm để dùng"; không bấm thì lần mở sau tự đổi.
2. **Một gói hay một bước dựng bị lộ là có mã độc:** đổi mã băm về bản sạch trong `.github/workflows` hay `tools/requirements.txt`, rồi làm như trên. Không có khoá bí mật nào phải thay.
3. **Kho nến sai:** `python3 tools/verify.py` chỉ ra chỗ lệch với sàn. Sửa xong thì mã băm đổi, trang tự bỏ khối cũ trên máy người xem.

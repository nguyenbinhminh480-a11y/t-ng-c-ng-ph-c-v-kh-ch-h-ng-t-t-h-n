# Nâng cấp toàn diện: thiết kế

**Trạng thái:** đã làm xong, chờ người dùng duyệt cùng PR nháp. Người dùng yêu cầu "tiến hành" ngay, nên phần mã đi kèm bản này; mọi thứ nằm trên nhánh riêng và bỏ được. Kết quả nghiệm thu ở cuối bản này.

## Mục đích

Người dùng đưa một tệp kỹ năng (16 tài liệu, 14 tập lệnh) làm khung gợi ý và muốn:

1. biến các ý trong đó thành cơ chế thật, giúp dự án mạnh hơn;
2. đánh giá dự án rồi nâng cấp mọi mặt theo đúng mục tiêu đang có;
3. giá trị ở lại trong repo, không cần tệp kỹ năng nữa và không mòn đi theo thời gian;
4. một quy trình để AI làm việc hiệu quả, không lặp nhiều vòng vô ích.

Nguyên tắc chọn việc: **chỉ làm điều đã tái hiện hoặc đo được.** Nghi ngờ mà không tái hiện được thì ghi lại rồi bỏ.

## Hiện trạng đo được (23/12/2026, commit 8b13c92)

Tốt: 45/45 bài đơn vị và 12/12 kịch bản trình duyệt đạt; bộ đọc ảnh tìm lại đúng đoạn gốc ở 237/240 ảnh, đúng như README ghi.

Nhưng không bài nào trong số đó bắt được các vấn đề sau:

| Vấn đề | Bằng chứng |
|---|---|
| Danh sách "20 đoạn giống nhất" bị sót khi chỉ chọn một đồng ở khung lớn, có khi sót cả hạng 3 | So với vét cạn trên dữ liệu thật: sai 21/75 danh sách ở khung ngày, 42/75 ở 3 ngày, 44/63 ở tuần, 26/30 ở tháng. Chọn nhiều đồng, nhiều khung thì chưa gặp |
| Danh mục mới, tệp nến cũ: trang hiện nến giá 0, không báo lỗi | Dựng lại được |
| Trang mở từ trước, kho vừa cập nhật: đoạn tìm thấy bị ghi lệch 500 nến, không báo lỗi | Dựng lại được |
| BTC vượt 167.772,16 USD: nến mới bị làm tròn 1 cent, và bước dựng kho dừng hẳn | Giới hạn của Float32; đỉnh hiện tại 126.199,63 |
| Cài đặt lưu trong trình duyệt bị hỏng: trang không mở được | 4/7 kiểu hỏng; thêm 1 kiểu mở được nhưng đứng ở "Đang lấy nến…" |
| Mạng nghẽn giữa chừng khi tải nến: chờ mãi, không báo | Dựng lại được |
| Tìm bằng mẫu dài rất chậm: 300 nến mất 28,5 giây, 20 nến mất 3,8 giây | Máy 4 lõi, cả kho 42,27 triệu nến |
| Sửa nến, khoanh vùng, chỉ màu chỉ dùng được bằng chuột hoặc ngón tay | Đọc mã; WCAG 2.1.1 |
| 2 loại lỗi tiếp cận: tên nút khác chữ trên nút, chữ trắng trên nền đỏ thiếu tương phản | axe-core |
| "13 tăng / 7 giảm" đứng một mình, không có mốc để so, dễ bị hiểu là dự báo | Thử ở 1.494 thời điểm trong quá khứ, chỉ dùng dữ liệu có trước thời điểm đó: đi theo đa số của 20 đoạn đúng 50,8% (khoảng tin cậy 95%: 48,1–53,6%), ngang tung đồng xu |
| Trang hứa ảnh không gửi đi đâu nhưng vẫn gọi máy chủ phông chữ của Google | Đọc mã |
| Không có bài kiểm thử nào chạy tự động trên GitHub, kể cả trước khi đăng web | `pages.yml` |

## Phạm vi

**Làm:** mọi dòng trong bảng trên; một cửa kiểm duy nhất dùng chung cho người, AI và GitHub; hướng dẫn cho AI nằm trong repo.

**Không làm, và lý do:**

- Dự báo giá, tín hiệu mua bán, tài khoản: ngoài phạm vi từ thiết kế gốc.
- Bản cài đặt ngoại tuyến (service worker): trang claude.ai, nơi người dùng đang mở, cấm service worker.
- Gắn chính sách bảo mật thẳng vào `index.html`: có thể chặn mã của chính trang claude.ai và không kiểm được từ đây. Thay bằng kiểm trong bài thử trình duyệt và gắn lúc đăng lên GitHub Pages.
- Khung, thư viện giao diện, bước đóng gói: dự án chạy tốt mà không cần.

**Thất bại cần tránh** (thêm vào danh sách của thiết kế gốc): quy trình dày chữ mà không chặn được lỗi nào; mốc đo tự nới lỏng; báo "đã xong" khi chưa chạy.

## Các hướng đã cân nhắc

**Tìm nhanh hơn**
1. Tỉa bằng chặn trên Cauchy–Schwarz: đã thử, chỉ nhanh 0,5–2,8 lần vì điểm thân và râu của mẫu dài gần như ngẫu nhiên.
2. **Tích chập bằng FFT rồi tính lại chính xác những đoạn có thể lọt danh sách (đã chọn):** trên một khối 262.144 nến, nhanh 2,5 lần ở mẫu 30 nến và 19 lần ở 300 nến; mẫu 5 nến thì chậm hơn tới 2 lần. Điểm giống bản cũ từng bit.
3. WebAssembly SIMD: có thể nhanh hơn nữa, nhưng thêm bước dựng và mã khó sửa.

**Tệp nến và danh mục lệch nhau**
1. Đặt mã băm vào tên tệp: đổi tên hàng trăm tệp, mở trang từ trước vẫn gặp lỗi 404.
2. **Kiểm mã băm và số nến khi tải, lệch thì lấy lại danh mục rồi làm lại một lần (đã chọn):** tự lành, không đổi định dạng dữ liệu.

**Giá lớn hơn sức chứa Float32**
1. Luôn dùng Float64: gấp đôi bộ nhớ trên điện thoại.
2. **Chỉ khối nào có giá không vừa mới dùng Float64 (đã chọn).**

**Khung kỹ năng**
1. Chép nguyên tệp vào repo: chạy thử trên dự án này, bộ kiểm của nó báo đỏ 3/5 cửa mà không chỉ ra lỗi thật nào ở bảng trên.
2. **Lấy ý, viết lại thành cơ chế chạy được (đã chọn):** xem bảng cuối.

## Thiết kế

### Nến luôn đúng
- `net.js` tải có hẹn giờ (20 giây không có thêm byte nào thì bỏ), thử lại một lần. `codec.js` kiểm mã băm khi trình duyệt cho phép, luôn kiểm số nến. Lệch thì báo lỗi loại `stale`.
- `store.js`: gặp `stale` thì lấy lại danh mục, đặt lại phần nến mới rồi làm lại một lần. Vẫn lệch thì nói rõ kho đang được cập nhật.
- Khối có giá không biểu diễn đúng bằng Float32 thì dùng Float64, cả ở phần nến mới lẫn lúc ghép.

### Tìm nhanh, vẫn chính xác
- `match.js`: ước lượng điểm mọi đoạn bằng FFT 1024 điểm (sai số dưới 1e-6), đoạn nào có thể vượt ngưỡng thì tính lại bằng đúng công thức cũ.
- Cách gộp đoạn chồng nhau được viết lại cho đúng định nghĩa: lấy từ cao xuống, bỏ đoạn cách đoạn đã lấy chưa tới nửa mẫu. Bản cũ bỏ luôn những đoạn nằm giữa hai đỉnh.
- Bài kiểm thử so với lời giải vét cạn viết độc lập, trên dữ liệu cố tình gây khó và trên kho thật.

### Thống kê trung thực
- Bên dưới thanh tăng/giảm có mốc so sánh: lấy bừa 20 đoạn cùng đồng, cùng khung thì thường bao nhiêu đoạn tăng.
- Đếm số thời điểm khác nhau, vì năm đồng hay chạy cùng lúc.
- Kết quả phép thử khả năng dự báo (51%) ghi thẳng vào dòng lưu ý trên trang và vào README, kèm tập lệnh để đo lại.

### Dùng được cho mọi người
- Con trỏ bàn phím trên ảnh: phím mũi tên để di chuyển, Enter thay cho chạm. Một cơ chế dùng chung cho chọn nến, khoanh vùng và chỉ màu.
- Mũi tên lên/xuống chỉnh từng mức giá trong khung phóng to.
- axe-core chạy trong bài thử trình duyệt, không cho phép lỗi nào.

### Riêng tư thật
- Phông chữ nằm trong `web/`. Bài thử trình duyệt chạy dưới chính sách chỉ cho gọi chính trang và Binance; GitHub Pages gắn cùng chính sách đó khi đăng.

### Đọc nến rỗng
Không có trong bảng hiện trạng; lộ ra khi chạy thử công thức "cải thiện một con số": cả 3 ảnh hỏng trong 240 ảnh đo đều là nến rỗng.
- Viền mảnh bị nhoè nên màu đo được nhạt hơn màu thật, và cột khối lượng (màu nến pha loãng) trông thành nến. Màu nào có nến đặc cho biết cột pha loãng bao nhiêu, từ đó suy ra màu thật của viền bên kia.
- Hai cách khác đã thử rồi bỏ; số đo ở `docs/bai-hoc.md`.

### Một cửa kiểm
- `npm test`: vài giây, không cần cài gì. `npm run check`: đầy đủ, một lệnh, thiếu công cụ là hỏng chứ không bỏ qua. GitHub chạy đúng lệnh đó cho mỗi PR và trước khi đăng web.
- Mốc đo trong `tests/moc.json` chỉ được tốt lên: độ chính xác đọc ảnh, dung lượng trang.
- Bài kiểm thử tài liệu: con số trong README phải khớp kho nến, tệp được nhắc phải tồn tại, mỗi bài học phải trỏ tới một bài kiểm thử có thật.

### Quy trình cho AI
- `CLAUDE.md`: bản đồ dự án, luật bất biến, vòng làm việc và **điều kiện dừng**. Ngắn, vì nó được nạp vào mọi phiên.
- `.claude/skills/`: công thức cho những việc sẽ lặp lại.
- `docs/bai-hoc.md`: lỗi đã gặp, nguyên nhân gốc, bài kiểm thử đang canh.

## Khung kỹ năng trở thành cái gì

| Ý trong tệp | Ở đây |
|---|---|
| Chứng minh trước khi nói xong; cổng kiểm chặn khi thiếu | `npm run check`, chạy cả trên GitHub |
| Tái hiện trước khi sửa, tìm nguyên nhân gốc | Vòng làm việc trong `CLAUDE.md`; mỗi lỗi có bài kiểm thử đỏ trước khi vá |
| Kiểm chứng toán học, đối chiếu vét cạn | Bài so FFT với vét cạn |
| Thống kê có mốc nền, tránh tự lừa mình | Mốc so sánh trên trang; phép đo khả năng dự báo |
| Sổ tự tiến hoá (bản gốc ghi "đã canh" mà không kiểm) | `docs/bai-hoc.md`, có bài kiểm thử bắt buộc chốt chặn phải tồn tại |
| Kiến trúc, bản đồ phụ thuộc | Luật phụ thuộc viết thành bài kiểm thử |
| Bảo mật, chuỗi cung ứng | Kiểm mã băm dữ liệu, chính sách kết nối, phụ thuộc có khoá phiên bản, quyền tối thiểu trên GitHub |
| Giao diện, khả năng tiếp cận | axe-core và thao tác bàn phím trong bài thử trình duyệt |
| Hiệu năng | Tìm bằng FFT; mốc dung lượng trang |
| Vận hành, sự cố | Tự lành khi lệch bản, có hẹn giờ, nói rõ khi hỏng |
| Tiết kiệm ngữ cảnh cho AI | Cửa kiểm in một dòng khi đạt, chỉ in phần hỏng khi hỏng |
| Sinh học, Postgres, Docker/K8s, mật khẩu, mã hoá hậu lượng tử, RAG | Bỏ: dự án là trang tĩnh, không có máy chủ, tài khoản hay cơ sở dữ liệu |

## Tiêu chuẩn nghiệm thu

1. Mỗi lỗi trong bảng hiện trạng có bài kiểm thử đỏ trước khi vá, xanh sau khi vá.
2. Kết quả tìm trùng với lời giải vét cạn; mẫu 300 nến nhanh hơn ít nhất 5 lần trong trình duyệt.
3. Bộ đọc ảnh không kém đi: 237/240 và 134/240.
4. axe-core: 0 lỗi ở mọi màn chính, sáng và tối, máy tính và điện thoại.
5. Trang không gọi nơi nào ngoài chính nó và `data-api.binance.vision`.
6. `npm run check` xanh trên máy này và trên GitHub.

## Kết quả nghiệm thu

| Tiêu chuẩn | Kết quả |
|---|---|
| 1. Lỗi nào cũng có bài canh | Đạt. Tên từng bài ở `docs/bai-hoc.md`; `npm test` đỏ nếu một bài biến mất |
| 2. Tìm đúng và nhanh | Đạt. Trùng lời giải vét cạn. Mẫu 300 nến: 27,4 → 3,6 giây (7,6 lần); mẫu 20 nến: 3,9 → 3,4 giây; đo sát nhau trên cùng một máy |
| 3. Bộ đọc ảnh không kém đi | Đạt. 239/240 và 137/240. Trên 1.200 ảnh: tìm lại đúng 1.177 → 1.189, không ảnh nào đang đúng thành sai. Từ 134 lên 137 chỉ là do chốt phông chữ cho bộ ảnh đo, không phải đọc giỏi hơn |
| 4. axe-core 0 lỗi | Đạt. Chạy trong mỗi lần kiểm trình duyệt |
| 5. Chỉ gọi chính trang và Binance | Đạt. Mọi kịch bản trình duyệt chạy dưới chính sách chỉ cho gọi hai nơi đó |
| 6. `npm run check` xanh | Đạt trên máy này; trên GitHub xem ở PR |

Đọc lại toàn bộ mã lần cuối, trước khi mở PR, tìm thêm ba lỗi mà các bài kiểm lúc đó không thấy. Cả ba đã sửa và có bài canh:
- Đoạn giống nằm sát ranh giới hai khối có thể bị thiếu: 28/384 danh sách trên dữ liệu cố tình gây khó, 0/1.500 lượt trên kho thật.
- Bấm Dừng đúng lúc kho đổi bản thì trang vẫn tìm tiếp.
- Không tạo được worker thì trang đứng hình tới 4,7 giây, bấm Dừng 10 giây sau mới ăn; giờ đứng hình dài nhất 0,09 giây.

Lần chạy đầu trên GitHub chỉ ra hai lỗi của chính cửa kiểm, không phải của trang:
- Lệnh cài trình duyệt không cài gì cả trên máy trống. Giờ chỉ còn một lệnh, `npm run browser`, và GitHub chạy đúng lệnh đó.
- Bộ ảnh đo do trình duyệt vẽ lại mỗi lần nên đề bài đổi theo bản trình duyệt: 239 và 137 ở đây, 238 và 128 trên GitHub, trong khi bộ đọc vẫn vậy. Giờ 240 ảnh được cất trong `tests/bench/anh` (15 MB) và mốc giữ nguyên. Nhờ khỏi vẽ lại, `npm run check` giảm từ 87 xuống 56 giây.

Chưa kiểm được từ đây: ảnh chụp màn hình thật của người dùng, và lần đăng thật lên GitHub Pages (chủ repo chưa bật).

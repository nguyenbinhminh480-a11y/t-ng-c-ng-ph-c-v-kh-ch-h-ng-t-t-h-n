# Sổ bài học

Để không ai, người hay AI, mắc lại một lỗi hay thử lại một hướng đã biết là vô ích. Chỉ ghi điều mã không tự nói ra.

## Đã sai, giờ có bài canh

Mỗi dòng ghi tên bài kiểm sẽ đỏ nếu lỗi quay lại. `tests/rules.test.js` kiểm rằng những bài đó vẫn còn.

- **Sót cả hạng 3 trong "20 đoạn giống nhất".** Bài kiểm cũ chỉ hỏi "mẫu có tìm lại được chính nó không" nên không thấy. Muốn biết một danh sách đủ hay thiếu thì phải so với lời giải vét cạn viết độc lập. Canh: `tìm đúng như vét cạn`, `không sót hạng nào`.
- **Từng khối tìm đúng mà gộp lại vẫn thiếu đoạn.** Ở ranh giới hai khối, đoạn của khối này loại một đoạn của khối kia, và chỗ trống đáng ra thuộc về một đoạn mà khối kia đã bỏ từ trước. Bài vét cạn lúc đầu chỉ so từng khối nên không thấy: phải so trên cả dãy, đi qua đúng đường mà trang đi. Lỗi hiếm (0 trong 1.500 lượt tìm trên kho thật, 28 trong 384 lượt trên dữ liệu cố tình gây khó), nhưng đã hứa đúng 20 đoạn thì hiếm cũng là sai. Canh: `nhiều đoạn giống nằm hai bên ranh giới khối`, `gom kết quả các khối`.
- **Không tạo được worker thì trang đứng hình, bấm Dừng 10 giây sau mới ăn.** Cũng loại đó: bấm Dừng đúng lúc kho đổi bản thì trang vẫn tìm tiếp. Đường dự phòng và đường làm lại hiếm khi chạy nên hỏng mà không ai hay, mỗi đường phải có bài riêng. Canh: `worker không nạp được thì trang tự làm`, `không tạo được worker`, `bấm Dừng đúng lúc trang đang lấy danh mục mới`.
- **Kho có bản mới trong lúc trang đang mở: đoạn tìm thấy bị ghi lệch 500 nến, có lúc hiện nến giá 0.** Danh mục và tệp nến là hai lần tải nên có thể thuộc hai bản khác nhau. Tệp nào cũng phải đối chiếu mã băm và số nến với danh mục. Canh: `kho có bản mới trong lúc trang đang mở`, `không bao giờ hiện nến giá 0`.
- **Khung lớn dài hơn khung nhỏ nên không gộp được từ đó.** Mỗi khung hỏi sàn một lúc, lần nào cũng lấy tới "bây giờ", nên nến 1 phút của SOL từng dừng sớm hơn nến 1 giờ đúng một phút. Cả lượt dựng phải dùng chung một mốc giờ. Canh: `test_every_timeframe_stops_at_the_same_moment`, `cả kho: khung lớn gộp từ nến 1 phút`.
- **Bảy nến BTC gộp lại không bằng nến trong kho.** Đó là những nến chứa lúc đổi từ Bitstamp sang Binance: trong kho chúng trọn vẹn là của Bitstamp, gộp lại thì nửa nọ nửa kia. Danh mục ghi riêng giá của chúng ở `seam`. Canh: `nến chứa lúc đổi sàn`, `test_seam_candle_is_noted`.
- **Vừa tải khung nhỏ xong, xem kết quả lại tải thêm khung lớn.** Chỉ gặp ở trình duyệt cấm lưu trữ, nơi trang tưởng là chưa có gì. Canh: `trình duyệt cấm lưu trữ`.
- **Giá sai một cent từ 167.772,16 USD.** Float32 chỉ giữ đúng số nguyên tới 2^24. Canh: `giá vượt sức chứa của Float32`, `test_price_above_float32`.
- **Tệp lưu trữ theo tháng của Binance thiếu giao dịch trong 66 ngày.** Nguồn chính thức cũng sai được: dựng hay nối kho xong phải chạy `python3 tools/verify.py`. Canh: `test_bad_archive_days_come_from_api`.
- **Mạng nghẽn thì trang chờ mãi, không báo gì.** `fetch` không tự hết giờ. Canh: `đang tải thì mạng nghẽn`.
- **Cài đặt hỏng trong `localStorage` làm trang không mở được.** Thứ gì đọc từ ngoài vào cũng phải kiểm cả kiểu lẫn giá trị. Canh: `cài đặt lưu trong máy bị hỏng vẫn dùng được`.
- **Khoanh vùng xong, cuộn trang trên ảnh thì vùng khoanh mất.** Bộ nghe sự kiện "một lần" của thao tác trước còn sót lại. Mọi thao tác kéo phải đi qua `track()` trong `web/js/photo.js`, nơi dọn sạch cả khi xong lẫn khi bị huỷ. Canh: `khoanh vùng xong rồi cuộn trang trên ảnh`.
- **Cú bấm đầu tiên rơi ra ngoài nút.** Dòng gợi ý ẩn đi khi rời ô, nút bên dưới dịch lên đúng lúc đang nhấn. Đừng cho khối chữ hiện hay ẩn theo `:focus`. Canh: `chỉ dùng bàn phím vẫn sửa nến`.
- **Bấm xong thì bàn phím mất chỗ đứng.** Vẽ lại cả dãy nút bằng `innerHTML` làm nút đang chọn biến mất. Dùng `chips()` và `put()` trong `web/js/format.js`. Canh: `chỉ dùng bàn phím vẫn sửa nến`.
- **Hứa ảnh không gửi đi đâu nhưng trang vẫn gọi máy chủ phông chữ của Google.** Canh: `trang chỉ biết một địa chỉ bên ngoài: Binance`.
- **Nến rỗng nằm trên cột khối lượng thì đọc sai, có ảnh không đọc được.** Nét dày một, hai điểm ảnh luôn bị nhoè nên màu đo trên nó nhạt hơn màu thật. Đừng tin màu của nét mảnh, hãy suy ra từ mảng rộng cùng màu. Canh: `ảnh 5-37`.
- **"13 tăng / 7 giảm" đứng một mình thì trông như tín hiệu.** Thống kê nào cũng phải kèm mốc để so. Canh: `mỗi lần tìm kèm mốc để so`, `README nói đúng những con số đã đo`.

## Đã thử, không ăn thua

Ghi kèm số đo, để lần sau biết khi nào đáng thử lại.

- **Đoán giá theo số đông của 20 đoạn giống nhất:** đúng 50,8% trong 1.281 lượt (khoảng tin cậy 95%: 48,1 đến 53,6%). Chỉ lấy những lần từ 14/20 đoạn cùng chiều: 51,8%. Theo riêng đoạn giống nhất: 50,6%. Đo lại bằng `node tests/bench/forecast.mjs 1500`.
- **Tìm nhanh hơn bằng cách tỉa theo chặn Cauchy–Schwarz:** chỉ được 0,5 đến 2,8 lần, vì điểm thân và râu của mẫu dài gần như ngẫu nhiên nên chặn quá lỏng. Tích chập bằng FFT, cách đang dùng, nhanh tới 19 lần với mẫu 300 nến.
- **Nén kho bằng một bộ nén có sẵn thay cho cách viết riêng:** cả kho ra 120,0 MB với brotli 11, 120,5 với OpenZL 0.3.0 (thử năm cách cho mỗi cột, chưa thử bộ tự huấn luyện vì gói Python không có), 121,1 với pcodec 1.1.0, 121,9 với xz 9e, 133,3 với zstd 22; cách đang dùng là 115,8. Chromium 153 và 159 cũng không nhận `DecompressionStream('brotli')` hay `'zstd'`, nên dùng chúng là phải kèm thư viện.
- **Nén kho nhỏ hơn nữa:** thước đo giới hạn (trộn 14 cách đoán, kiểu PAQ) ra 18,43 bit mỗi nến trên tám khối nến 1 phút, cách đang dùng 18,91. Chỉ còn 2,5% mà phải giải chậm hơn khoảng 900 lần.
- **Đoán nến các đồng khác theo nến BTC cùng phút:** bớt được 0,55 bit mỗi nến trên sáu khối mẫu, tức 3,8%, chủ yếu ở chiều tăng giảm. Đổi lại, ai chỉ tìm trên nến 1 phút của ETH cũng phải tải thêm BTC cùng thời gian: khoảng 33 MB thay vì 14 MB.
- **Giải nén bốn cột trong một vòng lặp lớn:** 11,6 triệu nến mỗi giây trong Node; bốn vòng nhỏ, mỗi vòng một cột, được 21,9. Thêm một phép cộng vào vòng tính mã kiểm cũng đủ làm vòng đó chậm gấp ba.
- **Dò màu viền nến rỗng từ các nét dọc mảnh, phạt cách đọc bỏ sót nét đậm, hạ số cột khối lượng tối thiểu từ 8 xuống 5:** ba bộ ảnh quen 237 → 240, nhưng ba bộ chưa từng xem chỉ 231 → 232. Khi đã suy màu từ cột khối lượng thì bỏ phần dò nét, số ảnh đúng không đổi (38/41); hai phần kia chỉ cứu thêm 1 trong 41 ảnh nến rỗng, đổi lại hai ảnh nến đặc từ 93% xuống 83% và 87%.
- **Soát kiểu bằng TypeScript (`checkJs`, không strict):** 189 ghi chú, chỗ nào xem cũng là nhiễu.
- **Thu nhỏ khung nhìn cho bộ đo đọc ảnh chạy nhanh hơn:** 20,6 giây so với 21, vì gần hết thời gian là đọc ảnh.

## Bẫy khi chạy thử

- Lệnh cài chưa chạy trên máy trống thì chưa phải là lệnh cài. Lần đầu lên GitHub, npm bản mới hơn máy này báo "up to date" mà không cài Playwright, vì gói đó khai là tuỳ chọn trong `package.json`; `npx` rồi lẳng lặng tải bản mới nhất thay cho bản đã chốt. Lệnh cài trình duyệt giờ chỉ nằm ở `npm run browser`, GitHub chạy đúng lệnh đó mỗi lần kiểm, và không dùng `npx`.
- Chặn sàn bằng mẫu `/binance\.vision/`, đừng dùng `/binance/`: mẫu sau chặn luôn `web/js/binance.js` và trang hỏng vì lý do khác.
- Mở mọi kịch bản trình duyệt cùng lúc thì 17 trong 18 kịch bản hết giờ dù trang không có lỗi. `tests/e2e.cjs` chạy mỗi nhân một kịch bản; đừng chạy thêm việc nặng bên cạnh.
- Mốc là con số cố định thì đề bài cũng phải cố định. Bộ ảnh đo từng do trình duyệt vẽ lại mỗi lần, và chốt phông chữ vẫn chưa đủ: hai bản Chromium vẽ 240 ảnh mà không ảnh nào giống hệt nhau, nên cùng một bộ đọc được 239 và 137 ở máy này, 238 và 128 trên GitHub. Đưa cùng một ảnh cho cả hai bản thì kết quả đọc giống nhau tới từng chữ số. Giờ 240 ảnh đó cất trong `tests/bench/anh`; ảnh vẽ mới chỉ dùng để so hai bản mã trên cùng một bộ.
- Bài kiểm mới phải đỏ trên mã cũ rồi mới đáng tin. Không có mã cũ thì gài lỗi vào mã rồi xem bài có đỏ không.
- Trang riêng trên claude.ai không gọi được Binance, không có service worker, và chèn mã của nó vào trang. Vì vậy chính sách kết nối (`tools/csp.mjs`) chỉ được gắn lúc đăng lên GitHub Pages, không ghi vào `web/index.html`.

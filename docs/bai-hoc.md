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
- **Giá sai một cent từ 167.772,16 USD.** Float32 chỉ giữ đúng số nguyên tới 2^24; giờ giá là số nguyên 32 bit ở mọi nơi. Canh: `quá sức chứa của số thực 32 bit`, `test_price_above_float32`.
- **Tệp lưu trữ theo tháng của Binance thiếu giao dịch trong 66 ngày.** Nguồn chính thức cũng sai được: dựng hay nối kho xong phải chạy `python3 tools/verify.py`. Canh: `test_bad_archive_days_come_from_api`.
- **Mạng nghẽn thì trang chờ mãi, không báo gì.** `fetch` không tự hết giờ. Canh: `đang tải thì mạng nghẽn`.
- **Cài đặt hỏng trong `localStorage` làm trang không mở được.** Thứ gì đọc từ ngoài vào cũng phải kiểm cả kiểu lẫn giá trị. Canh: `cài đặt lưu trong máy bị hỏng vẫn dùng được`.
- **Khoanh vùng xong, cuộn trang trên ảnh thì vùng khoanh mất.** Bộ nghe sự kiện "một lần" của thao tác trước còn sót lại. Mọi thao tác kéo phải đi qua `track()` trong `web/js/ui/dom.js`, nơi dọn sạch cả khi xong lẫn khi bị huỷ. Canh: `khoanh vùng xong rồi cuộn trang trên ảnh`.
- **Cú bấm đầu tiên rơi ra ngoài nút.** Dòng gợi ý ẩn đi khi rời ô, nút bên dưới dịch lên đúng lúc đang nhấn. Đừng cho khối chữ hiện hay ẩn theo `:focus`. Canh: `chỉ dùng bàn phím vẫn sửa nến`.
- **Bấm xong thì bàn phím mất chỗ đứng.** Vẽ lại cả dãy nút bằng `innerHTML` làm nút đang chọn biến mất. Dùng `chips()` và `put()` trong `web/js/ui/dom.js`. Canh: `chỉ dùng bàn phím vẫn sửa nến`.
- **Hứa ảnh không gửi đi đâu nhưng trang vẫn gọi máy chủ phông chữ của Google.** Canh: `trang chỉ biết một địa chỉ bên ngoài: Binance`.
- **Nến rỗng nằm trên cột khối lượng thì đọc sai, có ảnh không đọc được.** Nét dày một, hai điểm ảnh luôn bị nhoè nên màu đo trên nó nhạt hơn màu thật. Đừng tin màu của nét mảnh, hãy suy ra từ mảng rộng cùng màu. Canh: `ảnh 5-37`.
- **"13 tăng / 7 giảm" đứng một mình thì trông như tín hiệu.** Thống kê nào cũng phải kèm mốc để so. Canh: `mỗi lần tìm kèm mốc để so`, `README nói đúng những con số đã đo`.
- **Nến đang chạy bị coi là đã đóng.** Hai đường dẫn tới đó: giờ máy bị chỉnh giữa hai lần so giờ, và câu trả lời của sàn đi đường vài giây nên tới nơi thì nến vừa đóng mà số thì vẫn là số lúc còn chạy. Giờ sàn đếm bằng `performance.now()`, và "đã đóng chưa" tính theo lúc hỏi chứ không theo lúc nhận. Canh: `máy tự chỉnh giờ giữa chừng`, `câu trả lời đi đường lâu`.
- **Sàn trả về giá không phải số hay cao thấp hơn thấp mà trang vẫn nhận.** Canh: `sàn trả về nến vô lý`.
- **Sàn bảo trì 45 phút mà trang vẫn ghi "Trực tiếp", và sàn vừa mở lại thì mẫu thiếu các nến phẳng ngay trước nến đang chạy.** Canh: `sàn bảo trì: nói rõ sàn ngừng từ lúc nào`.
- **Kho nến hỏi sàn mãi một trang, không có lối dừng,** khi giờ sàn đo được chậm hơn nến sàn trả về. Vòng lặp "còn đủ 1.000 nến thì hỏi tiếp" phải có thêm một lối ra không phụ thuộc vào câu trả lời. Canh: `giờ sàn đo được chậm hơn nến sàn trả về`.
- **Máy hết chỗ mà trang ghi "đã có sẵn trên máy".** Lỗi ghi bị nuốt mất ở một dòng "hết chỗ thì thôi". Canh: `máy hết chỗ: không nhận là đã có sẵn`, `thiếu chỗ thì bỏ khối của khung khác trước`.
- **Worker bị giết mà không báo thì trang chờ mãi.** Trình duyệt chỉ báo `error` khi mã hỏng, không báo khi hệ điều hành thu bộ nhớ. Canh: `worker chết mà không báo`, `máy ngủ giữa chừng rồi dậy`.
- **Đoạn "giống 90%" mà chỗ nhấn chìm lại là nến nằm trong, chỗ doji lại là nến lớn.** Điểm là trung bình của cả đoạn nên một cây sai hẳn dáng bị mấy chục cây khác che đi: với mẫu 40 nến, 87% số đoạn trong danh sách có ít nhất một cây như vậy. Canh: `đoạn có nhấn chìm đứng trên đoạn giống hơn về đường giá`, `số nến sai dáng đúng như định nghĩa viết lại`.
- **Tệp nến cụt phần đầu làm trang đứng hình:** số nến ghi trong tệp là bốn tỉ, vòng lặp giải mã tin luôn. Phải kiểm mã của cả tệp trước khi dùng bất cứ số nào trong đó để lặp hay xin bộ nhớ. Canh: `tệp hỏng một bit, bị cụt`.
- **Chữ số và nhãn trên trục giá bị đọc thành 1 đến 14 cây nến thừa ở cuối ảnh.** Trục giá là chỗ các vạch lưới ngang cùng dừng lại, không phải vạch dọc: nhiều chart không kẻ vạch đó, và vạch lưới dọc cuối cùng trông y hệt. Canh: `ảnh 5-37`.
- **Bấm Khoanh thì ảnh tụt xuống dưới con trỏ, và phím Esc chỉ thôi khoanh khi đang đứng ở ảnh.** Dòng hướng dẫn dài ra đẩy ảnh đi đúng lúc người dùng sắp kéo. Muốn làm nổi dòng hướng dẫn thì chỉ đổi thứ không chiếm chỗ; phím thoát phải nghe ở cả trang. Canh: `sửa nến, đổi màu, chọn đoạn mẫu`, `chỉ dùng bàn phím vẫn sửa nến`.
- **Tên đọc lên của nút không chứa chữ đang hiện trên nút,** nên người điều khiển bằng giọng nói gọi không trúng; và danh sách kết quả cuộn được bằng chuột mà không cuộn được bằng bàn phím. Lỗi sau bị lỗi trước che mất, sửa xong mới thấy. Canh: `mọi màn đạt chuẩn tiếp cận`.
- **Mẫu 9.999 nến tìm mất 7 đến 23 giây.** Khối nào cũng chấm lại mọi đoạn sát mép để so với khối bên cạnh, kể cả khi dãy nến chỉ có một khối. Giờ khối chỉ gửi những đoạn mà khối bên cạnh thật sự có thể làm thay đổi: 11,5 giây còn 1 giây trên một luồng. Canh: `quét từng khối rồi gom thì ra đúng danh sách của cả dãy`, `lấy cả trăm đoạn thì ranh giới khối nào cũng có mặt`.
- **Sàn đã bảo hỏi chậm lại mà lượt tìm và việc so lại giờ vẫn hỏi tiếp,** vì chỉ nhịp trực tiếp biết là phải nghỉ. Luật nào áp cho mọi lời hỏi thì đặt ngay ở cửa ra (`web/js/io/binance.js`), đừng dặn từng nơi gọi. Canh: `sàn bảo hỏi chậm lại thì cả trang ngừng hỏi`.
- **Mã kiểm của tệp nến khớp mà phần đầu vẫn vô lý thì trang vỡ giữa chừng.** Mã kiểm chỉ nói tệp không bị đổi trên đường đi, không nói tệp được viết ra đúng. Canh: `tệp có checksum khớp nhưng header sai`.
- **Tên đồng, tên khung trong danh mục thành chữ trên trang, địa chỉ hỏi sàn và khoá tra cứu,** nên một tên như `constructor` hay một đoạn HTML phải bị từ chối ngay lúc đọc danh mục. Canh: `danh mục hỏng hay thiếu`.
- **Đổi số nến xem tiếp đúng lúc kết quả mới đang tải thì trang hiện lại kết quả của lượt tìm trước.** Việc sau huỷ việc trước rồi làm lại từ "cái đang hiện", mà cái đang hiện là cái cũ. Huỷ một việc đang dở thì phải nhớ nó định đưa ra cái gì. Canh: `đổi số nến xem tiếp đúng lúc kết quả mới đang tải`.
- **Sang nến trực tiếp trong lúc ảnh đang đọc, quay lại thì mất số nến và đoạn mẫu.** Phần ảnh bỏ qua tin "đọc xong" vì lúc đó không phải màn đang xem. Mỗi phần phải luôn giữ đúng chữ và nút của riêng nó; chỉ những ô dùng chung mới hỏi đang ở màn nào. Canh: `sang nến trực tiếp lúc ảnh đang đọc dở`.
- **Nút "Cả ảnh", "20 cuối" không bao giờ sáng lên.** `dataset` luôn trả về chữ, đem so `===` với số thì lúc nào cũng khác. Canh: `sửa nến, đổi màu, chọn đoạn mẫu`.
- **Kho chưa mở được mà nút Tìm vẫn bấm được, rồi trang bảo "Hãy chọn ít nhất một đồng".** Trạng thái "chưa có gì" phải khác với "người dùng không chọn gì". Canh: `chưa mở được kho nến thì không cho bấm Tìm`.
- **Ảnh toàn nhiễu làm trang bận 10 đến 38 giây, có lúc hiện "Maximum call stack size exceeded".** `Math.min(...mảng)` tràn ngăn xếp khi mảng có cỡ trăm nghìn số, dùng `reduce`; ảnh không có nền một màu thì từ chối ngay từ đầu. Canh: `ảnh chụp cảnh, ảnh nhiều hạt thì từ chối nhanh`.
- **Tệp ảnh 25 KB mở ra tốn 800 MB.** Cỡ tệp không nói gì về cỡ ảnh. Xem khổ ảnh từ phần đầu tệp bằng `<img>` rồi mới gọi `createImageBitmap`. Canh: `tệp sai, ảnh trống, dán ảnh`.
- **Nến không thân thì kéo vạch xuống mãi không ăn, nhãn "Mở" đè lên "Đóng".** Hai vạch trùng nhau thì "vạch gần nhất" luôn là vạch trên. Chỗ nào chọn theo khoảng cách cũng phải nghĩ tới lúc bằng nhau. Canh: `nhãn của bốn vạch không đè lên nhau`.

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
- **Nhận nhãn giá bằng cách xét từng hàng của mỗi cách đọc:** mỗi ảnh chậm thêm 100 ms mà chỉ cứu 1 trong 320 ảnh. Cắt trục giá một lần ngay từ đầu tốn 8 ms và sửa được cả 26 ảnh thừa nến.
- **Quét hai lượt trong nhân WebAssembly (lượt đầu thô, lượt sau kỹ):** 3,7 đến 5,0 ms một khối, bằng đúng một lượt, vì phần đắt là FFT chứ không phải phần tính thẳng.
- **Giải nén nhanh hẳn lên bằng WebAssembly:** chỉ từ 13,3 xuống 11,9 ms một khối. Mỗi ký hiệu phải đợi ký hiệu trước giải xong (khoảng 20 đến 40 nhịp máy) nên SIMD không giúp gì. Muốn nhanh gấp đôi thì phải đổi định dạng sang nhiều dòng nén chạy song song.

## Bẫy khi chạy thử

- Lệnh cài chưa chạy trên máy trống thì chưa phải là lệnh cài. Lần đầu lên GitHub, npm bản mới hơn máy này báo "up to date" mà không cài Playwright, vì gói đó khai là tuỳ chọn trong `package.json`; `npx` rồi lẳng lặng tải bản mới nhất thay cho bản đã chốt. Lệnh cài trình duyệt giờ chỉ nằm ở `npm run browser`, GitHub chạy đúng lệnh đó mỗi lần kiểm, và không dùng `npx`.
- Chặn sàn bằng mẫu `/binance\.vision/`, đừng dùng `/binance/`: mẫu sau chặn luôn `web/js/io/binance.js` và trang hỏng vì lý do khác.
- Mở mọi kịch bản trình duyệt cùng lúc thì 17 trong 18 kịch bản hết giờ dù trang không có lỗi. `tests/e2e.cjs` chạy mỗi nhân một kịch bản; đừng chạy thêm việc nặng bên cạnh.
- Mốc là con số cố định thì đề bài cũng phải cố định. Bộ ảnh đo từng do trình duyệt vẽ lại mỗi lần, và chốt phông chữ vẫn chưa đủ: hai bản Chromium vẽ 240 ảnh mà không ảnh nào giống hệt nhau, nên cùng một bộ đọc được 239 và 137 ở máy này, 238 và 128 trên GitHub. Đưa cùng một ảnh cho cả hai bản thì kết quả đọc giống nhau tới từng chữ số. Giờ 240 ảnh đó cất trong `tests/bench/anh`; ảnh vẽ mới chỉ dùng để so hai bản mã trên cùng một bộ.
- Bài kiểm mới phải đỏ trên mã cũ rồi mới đáng tin. Không có mã cũ thì gài lỗi vào mã rồi xem bài có đỏ không.
- Trang riêng trên claude.ai không gọi được Binance, không có service worker, và chèn mã của nó vào trang. Vì vậy chính sách kết nối (`tools/csp.mjs`) chỉ được gắn lúc đăng lên GitHub Pages, không ghi vào `web/index.html`.

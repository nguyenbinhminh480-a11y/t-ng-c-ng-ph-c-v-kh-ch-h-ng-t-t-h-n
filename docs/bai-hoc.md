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
- **Nến đang chạy bị coi là đã đóng.** Hai đường dẫn tới đó: giờ máy bị chỉnh giữa hai lần so giờ, và câu trả lời của sàn đi đường vài giây nên tới nơi thì nến vừa đóng mà số thì vẫn là số lúc còn chạy. Giờ sàn đếm bằng `performance.now()`, và "đã đóng chưa" tính theo lúc hỏi chứ không theo lúc nhận. Canh: `máy tự chỉnh giờ giữa chừng`, `câu trả lời đi đường lâu`.
- **Sàn trả về giá không phải số hay cao thấp hơn thấp mà trang vẫn nhận.** Canh: `sàn trả về nến vô lý`.
- **Sàn bảo trì 45 phút mà trang vẫn ghi "Trực tiếp", và sàn vừa mở lại thì mẫu thiếu các nến phẳng ngay trước nến đang chạy.** Canh: `sàn bảo trì: nói rõ sàn ngừng từ lúc nào`.
- **Kho nến hỏi sàn mãi một trang, không có lối dừng,** khi giờ sàn đo được chậm hơn nến sàn trả về. Vòng lặp "còn đủ 1.000 nến thì hỏi tiếp" phải có thêm một lối ra không phụ thuộc vào câu trả lời. Canh: `giờ sàn đo được chậm hơn nến sàn trả về`.
- **Máy hết chỗ mà trang ghi "đã có sẵn trên máy".** Lỗi ghi bị nuốt mất ở một dòng "hết chỗ thì thôi". Canh: `máy hết chỗ: không nhận là đã có sẵn`, `thiếu chỗ thì bỏ khối của khung khác trước`.
- **Worker bị giết mà không báo thì trang chờ mãi.** Trình duyệt chỉ báo `error` khi mã hỏng, không báo khi hệ điều hành thu bộ nhớ. Canh: `worker chết mà không báo`, `máy ngủ giữa chừng rồi dậy`.
- **Hai tab đúng cùng một nhịp thì hỏi sàn 82 lần thay vì 48,** dù tab nào cũng nghe tab kia: khoảng "vừa hỏi giúp" bằng đúng một nhịp nên lúc nào cũng trượt qua. Đo bằng hai tab lệch nhịp thì không thấy. Canh: `hai tab cùng xem nến trực tiếp chỉ hỏi sàn như một tab`.
- **Đoạn "giống 90%" mà chỗ nhấn chìm lại là nến nằm trong, chỗ doji lại là nến lớn.** Điểm là trung bình của cả đoạn nên một cây sai hẳn dáng bị mấy chục cây khác che đi: với mẫu 40 nến, 87% số đoạn trong danh sách có ít nhất một cây như vậy. Canh: `đoạn có nhấn chìm đứng trên đoạn giống hơn về đường giá`, `số nến sai dáng đúng như định nghĩa viết lại`.
- **Tệp nến cụt phần đầu làm trang đứng hình:** số nến ghi trong tệp là bốn tỉ, vòng lặp giải mã tin luôn. Phải kiểm mã của cả tệp trước khi dùng bất cứ số nào trong đó để lặp hay xin bộ nhớ. Canh: `tệp hỏng một bit, bị cụt`.
- **Chữ số và nhãn trên trục giá bị đọc thành 1 đến 14 cây nến thừa ở cuối ảnh.** Trục giá là chỗ các vạch lưới ngang cùng dừng lại, không phải vạch dọc: nhiều chart không kẻ vạch đó, và vạch lưới dọc cuối cùng trông y hệt. Canh: `ảnh 5-37`.
- **Mở thẳng tới màn Kho nến thì bị đẩy về màn Đối chiếu.** Ảnh mẫu đi chung đường với ảnh người dùng dán vào, mà đường đó có bước đưa người dùng về màn Đối chiếu. Gộp hai đường làm một thì phải hỏi từng bước có đúng cho cả hai không. Canh: `mở thẳng tới màn Kho nến hay Trên máy`.
- **Xoá nến đã tải rồi mà màn tìm vẫn ghi "đã có sẵn trên máy".** Kệ nến chỉ báo cho các tab khác, quên chính tab đang bấm. Canh: `màn Trên máy nói đúng đang giữ bao nhiêu`.
- **Mẫu thiếu mã vẫn lọt qua cửa kiểm tệp sao lưu.** Biểu thức chính quy tự đổi `undefined` thành chữ "undefined", mà chữ đó lại hợp lệ. Kiểm kiểu trước, kiểm nội dung sau. Canh: `tệp sao lưu hỏng ở bất cứ chỗ nào`.
- **Bấm "dùng bản mới" mà vài phút không thấy gì,** chỉ lộ ra khi máy rất bận (2 trong 40 lần). Service worker mới chỉ được lên thay khi bản cũ rảnh, mà Chrome dựng bản cũ dậy mỗi khi trang xin một tệp, và trang hỏi sàn 2 giây một lần. Hai lần sửa đầu đều đoán sai, chỉ thấy khi cho cả trang lẫn service worker ghi nhật ký từng bước. Canh: `bản cũ còn dở việc nên trình duyệt chưa cho bản mới lên thay`, `có bản mới thì báo`.
- **Trang hỏng, bấm "Tải lại trang" vẫn ra trang hỏng.** Trang nạp lại trước khi bỏ xong bản giữ trên máy. Canh: `bản mới hỏng ngay lúc mở`.
- **Chính sách "chỉ nối tới sàn" không có tác dụng trong worker, nơi đọc ảnh.** Worker mở thẳng từ một tệp thì theo chính sách gửi kèm tệp đó, mà GitHub Pages không gửi gì; phải mở qua địa chỉ `blob:`. Lúc thử tấn công cũng phải chạy như mã của trang: lệnh `evaluate` của Playwright được miễn lệnh cấm `eval` nên cho kết quả sai. Canh: `mã lạ trong trang hay trong worker`.
- **Ảnh toàn nhiễu làm trang bận 24 giây rồi hiện "Maximum call stack size exceeded".** `Math.min(...mảng)` tràn ngăn xếp khi mảng có cỡ trăm nghìn số, dùng `reduce`. Canh: `ảnh không phải chart thì từ chối nhanh`.
- **Địa chỉ `#constructor` ra trang trống.** Bảng tra bằng chữ từ ngoài vào phải có `__proto__: null`. Canh: `mở thẳng tới màn Kho nến hay Trên máy`.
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
- **Nhận nhãn giá bằng cách xét từng hàng của mỗi cách đọc:** mỗi ảnh chậm thêm 100 ms mà chỉ cứu 1 trong 320 ảnh. Cắt trục giá một lần ngay từ đầu tốn 8 ms và sửa được cả 26 ảnh thừa nến.
- **Quét hai lượt trong nhân WebAssembly (lượt đầu thô, lượt sau kỹ):** 3,7 đến 5,0 ms một khối, bằng đúng một lượt, vì phần đắt là FFT chứ không phải phần tính thẳng.
- **Giải nén nhanh hẳn lên bằng WebAssembly:** chỉ từ 13,3 xuống 11,9 ms một khối. Mỗi ký hiệu phải đợi ký hiệu trước giải xong (khoảng 20 đến 40 nhịp máy) nên SIMD không giúp gì. Muốn nhanh gấp đôi thì phải đổi định dạng sang nhiều dòng nén chạy song song.
- **Cấm mã lạ gửi ra ngoài bằng WebRTC hay bằng cách chuyển trang:** Chromium của Playwright 1.63 báo không hiểu lệnh `webrtc 'block'`, và máy lạ vẫn nhận đủ 4 gói tin; lệnh cấm chuyển trang thì đã bị bỏ khỏi chuẩn. Hàng rào thật là không cho mã lạ chạy.
- **Cài lại service worker ngay sau khi bỏ, để khỏi phải nạp trang hai lần:** Chrome dựng lại đúng bản vừa bỏ, 10 giây sau vẫn là nó. Phải nạp trang cho thoát khỏi bản cũ rồi mới cài.
- **Soát kiểu bằng TypeScript (`checkJs`, không strict):** 189 ghi chú, chỗ nào xem cũng là nhiễu.
- **Thu nhỏ khung nhìn cho bộ đo đọc ảnh chạy nhanh hơn:** 20,6 giây so với 21, vì gần hết thời gian là đọc ảnh.

## Bẫy khi chạy thử

- Lệnh cài chưa chạy trên máy trống thì chưa phải là lệnh cài. Lần đầu lên GitHub, npm bản mới hơn máy này báo "up to date" mà không cài Playwright, vì gói đó khai là tuỳ chọn trong `package.json`; `npx` rồi lẳng lặng tải bản mới nhất thay cho bản đã chốt. Lệnh cài trình duyệt giờ chỉ nằm ở `npm run browser`, GitHub chạy đúng lệnh đó mỗi lần kiểm, và không dùng `npx`.
- Chặn sàn bằng mẫu `/binance\.vision/`, đừng dùng `/binance/`: mẫu sau chặn luôn `web/js/io/binance.js` và trang hỏng vì lý do khác.
- Trỏ tên miền của sàn vào chỗ trống (`--host-resolver-rules`) không chặn được gì khi máy đi qua proxy, vì proxy tự tra tên miền: bài kiểm đã gọi sàn thật mà vẫn xanh. Giờ mọi phiên trình duyệt trong `tests/e2e.cjs` bị trỏ vào một proxy không ai nghe (`NOWHERE`).
- `route()` của Playwright không thấy những tệp do service worker trả, và bật nó lên thì trình duyệt thôi nhớ tạm. Bài nào chặn một tệp của trang rồi tải lại thì phải mở với `serviceWorkers: 'block'`; bài nào thử việc nhớ tạm thì không được dùng `route()`.
- Mở mọi kịch bản trình duyệt cùng lúc thì 17 trong 18 kịch bản hết giờ dù trang không có lỗi. `tests/e2e.cjs` chạy mỗi nhân một kịch bản; đừng chạy thêm việc nặng bên cạnh.
- Mốc là con số cố định thì đề bài cũng phải cố định. Bộ ảnh đo từng do trình duyệt vẽ lại mỗi lần, và chốt phông chữ vẫn chưa đủ: hai bản Chromium vẽ 240 ảnh mà không ảnh nào giống hệt nhau, nên cùng một bộ đọc được 239 và 137 ở máy này, 238 và 128 trên GitHub. Đưa cùng một ảnh cho cả hai bản thì kết quả đọc giống nhau tới từng chữ số. Giờ 240 ảnh đó cất trong `tests/bench/anh`; ảnh vẽ mới chỉ dùng để so hai bản mã trên cùng một bộ.
- Bài kiểm mới phải đỏ trên mã cũ rồi mới đáng tin. Không có mã cũ thì gài lỗi vào mã rồi xem bài có đỏ không.
- Trang riêng trên claude.ai không gọi được Binance, không có service worker, và chèn mã của nó vào trang. Vì vậy chính sách kết nối và số hiệu bản (`tools/stamp.mjs`) chỉ được gắn lúc đăng lên GitHub Pages, không ghi vào `web/index.html`; không có số hiệu thì trang không bật service worker.

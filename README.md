# minhno1

Ứng dụng web tĩnh tìm 20 đoạn lịch sử nến giống nhất từ ảnh chart hoặc nến trực tiếp Binance (BTC, ETH, BNB, SOL, LINK trên 15 khung thời gian).

Trang web lưu hình dáng chính xác của mọi nến BTC, ETH, BNB, SOL và LINK ở 15 khung thời gian, từ ngày đầu có dữ liệu đến nay, và tìm những đoạn lịch sử giống với mẫu của bạn. Mẫu là ảnh chart, hoặc chính những nến đang chạy trên sàn. Dùng được trên cả máy tính lẫn điện thoại, không cần máy chủ: ảnh được xử lý ngay trên máy người xem và không gửi đi đâu.

- **Nến trực tiếp:** chọn đồng, khung (5 phút, 15 phút hay bất kỳ khung nào) và số nến, từ 1 nến. Mẫu là những nến vừa đóng trên Binance; mỗi khi có nến mới đóng, trang tự tìm lại. Ngoài hình nến, trang so cả 13 tín hiệu bối cảnh: nến khung lớn, quét thanh khoản, FVG, đỉnh đáy hôm trước, giờ trong ngày…
- **Ảnh chart:** dán, chọn hoặc kéo thả ảnh. Trang đọc từng nến và vẽ đè lên ảnh để bạn kiểm tra, sửa.
- **Kết quả:** 20 đoạn giống nhất trong lịch sử của các đồng và khung đã chọn, kèm ngày giờ, độ giống, những tín hiệu bị lệch và diễn biến sau đó.
- **AI trên nến thật:** trong khung chat ở mục Quét ảnh, gõ "BTC 5 phút" hay "ETH 15 phút". AI lấy nến thật từ Binance, chấm 100 bài kiểm định và chọn 0 hoặc 1 cho nến đang chạy, kèm tỉ lệ đúng đã đo của chính cách chọn đó.
- **Chart vuốt được như TradingView:** đoạn dài thì không ép hết vào một khổ hình nữa. Mỗi cây nến giữ bề ngang dễ nhìn (6 điểm, hình chưa vuốt thì không bao giờ dưới 4), vuốt ngang để xem tiếp, chụm để phóng, chạm hai lần để xem trọn, chạm dải thu nhỏ dưới chân hình để nhảy tới. Vuốt một hình kết quả thì cả 20 hình cùng tới chỗ đó để so với nhau. Nến trực tiếp vuốt về quá khứ được tới 20.000 cây; đang xem chỗ nào thì nến mới cũng không kéo đi.

Mọi thao tác trên ảnh và biểu đồ làm được bằng chuột, bằng ngón tay, hoặc chỉ bằng bàn phím: mũi tên trái, phải để chọn nến, Enter để sửa, mũi tên lên, xuống để dời từng mức giá, Esc để thôi; trên chart thì mũi tên trái, phải để dời, phím + và − để phóng, End để về nến mới nhất. Trang nhắc phím ngay tại chỗ cần dùng.

Phần nến vẽ tiếp sau mỗi đoạn là chuyện đã xảy ra, không phải dự báo.

### Chạy thử

```sh
npm run assets                          # tải một lần kho nến nền (79,6 MB) từ GitHub Releases
npm run dev                             # rồi mở http://localhost:3000
```

### Nến trực tiếp

- Trình duyệt hỏi thẳng Binance 2 giây một lần, bằng nhịp sàn đẩy nến, không qua máy chủ nào khác. Mạng của bạn phải mở được `data-api.binance.vision`.
- Mỗi lượt tìm chỉ hỏi sàn những khung có thể có gì mới: khung vừa đóng nến, và nến đóng chưa lâu mà sàn còn có thể sửa số. Tìm trên cả 5 đồng từ khung 5 phút trở lên, mỗi nến 5 phút một lượt, thì ngày nhiều nến đóng nhất hết 3.453 lời gọi thay vì 18.720, mà nến và 20 đoạn vẫn y như khi hỏi lại tất cả. Mẫu từ ảnh thì luôn hỏi lại tất cả, vì cây cuối trong ảnh có thể là nến đang chạy.
- Sàn còn sửa giá trong vài giây sau khi nến đóng. Giá đổi thì đó đã là một mẫu khác, và trang tự tìm lại; khoảng 1 trong 20 nến gặp chuyện này.
- Chỉ chạy khi trang đang hiện trên màn hình. Chuyển sang tab khác thì trang nghỉ, quay lại thì lấy bù ngay những nến đã lỡ. Trang không gửi được thông báo khi đã đóng.
- Mất mạng thì trang tự thử lại, thưa nhất là 10 giây một lần, nên có mạng lại thì chậm nhất 10 giây là có nến mới. Nếu không gọi được Binance ngay từ đầu, mẫu lấy từ nến mới nhất trong kho và trang ghi rõ điều đó.
- Mẫu chỉ gồm nến đã đóng, và không bao giờ được so với chính nó.
- Mở nhiều tab cùng lúc thì chỉ một tab hỏi sàn, các tab kia nghe theo.
- Để mở cả ngày cũng được. `tests/soak.test.js` cho trang chạy 10 ngày giả qua hơn 300 chuyện xảy ra ngẫu nhiên (mất mạng, sàn lỗi, sàn nghỉ, máy ngủ, giờ máy nhảy, câu trả lời vô lý hay cũ…) rồi đối chiếu từng nến với đáp án: không sai, không thiếu, không trùng nến nào.

### Dữ liệu

| Đồng | Từ (giờ UTC) | Nguồn | Số nến | Dung lượng |
|---|---|---|---|---|
| BTC | 18/08/2011 12:37 | Bitstamp BTC/USD đến 17/08/2017 03:59 UTC, sau đó Binance BTC/USDT | 13,48 triệu | 30,9 MB |
| ETH | 17/08/2017 04:00 | Binance ETH/USDT | 8,21 triệu | 17,2 MB |
| BNB | 06/11/2017 03:54 | Binance BNB/USDT | 8,02 triệu | 14,3 MB |
| SOL | 11/08/2020 06:00 | Binance SOL/USDT | 5,59 triệu | 7,9 MB |
| LINK | 16/01/2019 10:00 | Binance LINK/USDT | 6,97 triệu | 9,3 MB |
| **Cả 5** | | | **42,27 triệu** | **80 MB** |

Khung: 1, 3, 5, 15, 30 phút; 1, 2, 4, 6, 8, 12 giờ; 1 và 3 ngày; tuần; tháng. Kho (`FORMAT = 2`) chỉ lưu tệp nén cho 3 khung nền (`1m`, `5m`, `1h`); 12 khung còn lại được gộp không mất mát ngay trên máy người xem bằng nhân WebAssembly SIMD, khớp từng bit với nến gốc (trừ 7 nến chuyển sàn BTC được ghi riêng trong `seam`).

Trang chỉ tải những khối cần dùng và giữ lại trên máy (ưu tiên OPFS trong Web Worker, tự lùi về Cache Storage khi trình duyệt không hỗ trợ). Tìm nhiều khung một lúc thì chỉ phải tải khung nhỏ nhất: khung lớn được gộp ngay trên máy người xem, đúng bằng nến gốc tới từng số. Nhờ vậy tìm trên cả 5 đồng từ khung 1 giờ cần 1,7 MB, từ 15 phút 15,9 MB, từ 5 phút 15,9 MB, cả 15 khung 62,1 MB. Mẫu trực tiếp cần thêm 1,7 MB nến 8 giờ (dùng chung khối nền 1 giờ), tải một lần, để biết đỉnh đáy phiên trước và hôm trước. Khi mở, trang tự gọi Binance để nối nến mới; nếu không gọi được, dòng trạng thái ghi rõ dữ liệu dừng ở đâu.

Những điều cần biết về độ chính xác:

- BTC không có dữ liệu trước 18/08/2011, bốn đồng còn lại bắt đầu từ ngày niêm yết trên Binance. Giá mỗi sàn hơi khác nhau, nên ảnh chụp từ sàn khác có thể lệch chút ít so với kho.
- Đã so toàn bộ 37 triệu nến Binance trong kho với API của sàn (23/12/2026): không lệch nến nào. Gộp nến 1 phút lên cũng ra đúng mọi nến khung lớn; `npm test` gộp lại cả kho để kiểm điều này mỗi lần chạy. Ngoại lệ duy nhất là 7 nến BTC chứa lúc đổi từ Bitstamp sang Binance, giá của chúng được ghi riêng trong danh mục.
- Phần Bitstamp được kiểm bằng mẫu ngẫu nhiên 77.086 nến: mọi nến có giao dịch đều khớp.
- Tệp lưu trữ theo tháng của Binance thiếu giao dịch trong 66 ngày của các năm 2017–2022, làm sai 1.781 nến. Kho lấy những ngày đó từ API; danh sách nằm trong `tools/build.py`.
- Giá lưu đến 2 số lẻ với BTC và ETH, 4 số lẻ với BNB, SOL và LINK. Chỉ hai nến 1 phút ngày 04/12/2018 có giá lẻ hơn (BTC 14:13 và BNB 14:07 UTC) và đã được làm tròn.
- Binance đếm nến 3 ngày từ ngày niêm yết, nên nến 3 ngày của SOL và LINK không mở cùng ngày với ba đồng kia.
- Nến không có giao dịch được đánh dấu riêng. Đoạn có hơn 25% nến như vậy không được đem ra so.

### Nến được nén thế nào

Mỗi nến tốn 22 bit, chưa tới 3 byte cho cả bốn mức giá, và giải ra đúng từng số. Cách nén viết riêng cho nến: mỗi số chỉ ghi phần chưa đoán được từ những nến trước, tuỳ theo thị trường lúc đó đang lặng hay đang dữ dội. Mô tả đầy đủ ở đầu `web/js/core/codec.js`.

| Cách nén | Cả kho |
|---|---|
| gzip 9, trang từng dùng | 138,0 MB |
| zstd 22 | 133,3 MB |
| xz 9e | 121,9 MB |
| pcodec 1.1.0, mức cao nhất | 121,1 MB |
| OpenZL 0.3.0 của Meta, cách gọn nhất trong năm cách cho từng cột | 120,5 MB |
| brotli 11 | 120,0 MB |
| **Đang dùng** | **115,8 MB** |

- Các bộ nén kia được đưa đúng bốn cột số đã tách sẵn mà trang từng dùng với gzip. pcodec và OpenZL còn chưa tính chỗ ghi nến không giao dịch.
- Khó nhỏ hơn được nhiều nữa: một thước đo dựng riêng, chậm hơn khoảng 900 lần, cũng chỉ gọn hơn 2,5% trên tám khối mẫu.
- Giải nén trong Chromium được 18,6 triệu nến mỗi giây trên một nhân, tính cả việc kiểm tệp; cách cũ với gzip có sẵn của trình duyệt được 15,9. Nhân JavaScript của Chrome, Safari và Firefox giải cả kho ra cùng từng bit.
- Tệp nào cũng mang mã kiểm 64 bit: sai một bit là trang biết và tải lại, chứ không hiện nến sai.

### Độ giống được tính thế nào

Một nửa điểm là tương quan của đường giá mở, cao, thấp, đóng sau khi bỏ mức giá và biên độ. Nửa còn lại là độ khớp của thân, râu trên và râu dưới từng nến. Nhờ vậy nến của đồng này so được với đồng khác. Mẫu dài bao nhiêu cũng được, từ 1 nến.

- Hai nửa đó là trung bình của cả đoạn, nên một cây sai hẳn dáng dễ bị những cây khác che đi. Vì vậy cây nào có dáng nói ngược với mẫu (chỗ nhấn chìm lại là nến nằm trong, chỗ doji lại là nến thân lớn, búa với sao băng, thân lớn trái màu) thì bị trừ điểm riêng. Với mẫu 20 nến, trong danh sách 20 đoạn giống nhất, số đoạn không có cây nào sai dáng tăng từ 52% lên gần 100%. Mẫu dài hơn 300 nến thì không trừ nữa.
- Mẫu 1 đến 4 nến còn được so kích thước: biên độ tính theo phần trăm giá, và to hay nhỏ so với 14 nến đứng trước.

#### Mẫu trực tiếp còn được so cả bối cảnh

Với mẫu ngắn thì chỉ so hình là không đủ: 20 đoạn đứng đầu đều giống gần như tuyệt đối. Nến đang chạy thì trang biết giờ, giá thật và những nến đứng trước, nên so thêm mười ba tín hiệu, đọc ở nến cuối của mẫu và ở nến cuối của từng đoạn. Ảnh không cho biết những thứ đó nên mẫu từ ảnh vẫn chỉ so hình.

| Tín hiệu | Đọc gì | Khớp khi |
|---|---|---|
| Nến khung lớn, hai tín hiệu | Cây nến lớn đang chạy đã đi được mấy phần, đang tăng hay giảm, giá đứng đâu trong biên độ đã đi. Mẫu 5 phút xem nến 15 phút và 1 giờ, mẫu 15 phút xem 1 giờ và 4 giờ | Lệch không quá một phần sáu cây nến, cùng chiều, chỗ đứng lệch không quá 25% |
| Donchian 14 | So với đỉnh đáy 14 nến trước: quét rồi đóng trở vào, đóng hẳn ra ngoài, hay còn trong kênh | Cùng loại; còn trong kênh thì chỗ đứng lệch không quá 20% |
| FVG | Khoảng trống giá giữa nến cuối và nến cách nó một cây: tăng, giảm hay không có | Giống nhau |
| Nến / ATR 14 | Biên độ nến cuối bằng mấy lần trung bình 14 nến trước | Hơn kém không quá 1,3 lần |
| Chuỗi nến | Mấy nến liền nhau cùng màu; từ 4 trở lên coi như nhau | Cùng số nến, cùng chiều |
| IBS và râu | Giá đóng nằm đâu trong nến, râu trên và râu dưới chiếm bao nhiêu phần | Mỗi số lệch không quá 15% |
| ER 14 | Hệ số Kaufman: 14 nến qua giá đi thẳng (1) hay loanh quanh (0), thêm dấu theo chiều | Lệch không quá 0,15 |
| Giờ đóng nến | Giờ trong ngày, với nến tới 4 giờ | Cách nhau không quá 2 giờ |
| Hôm trước (PDH, PDL) | So với đỉnh đáy ngày hôm trước, như với Donchian; với nến dưới 1 ngày. Ngày tính theo giờ UTC | Cùng loại |
| Phiên trước | Như trên, với phiên 8 giờ liền trước; với nến tới 4 giờ. Phiên mở lúc 0:00, 8:00, 16:00 UTC | Cùng loại |
| Số tròn | Nến có chạm mốc gần nhất không và đóng trên hay dưới mốc, hay còn cách chưa tới một ATR, hay ở xa. Mốc là bội của 1 hay 5 × 10ᵏ, thưa ít nhất bằng 5 lần ATR | Giống nhau |
| ATR 14 / ATR 100 | Thị trường đang dữ hay đang yên so với 100 nến qua | Hơn kém không quá 1,25 lần |

- Khớp hết thì giữ nguyên điểm hình, lệch hết thì còn một nửa. Mỗi đoạn ghi khớp mấy tín hiệu và lệch những cái nào; giá trị của mẫu nằm ở dòng gập phía trên danh sách.
- Tín hiệu nào mẫu không có (nến 1 ngày thì không có giờ) thì bỏ qua. Mẫu có mà đoạn cũ không đủ nến để đọc thì tính là lệch. Không lấy được nến 8 giờ thì trang không so hôm trước và phiên trước, và nói ra.
- Đo trên cả 42 triệu nến với mẫu 5 phút lấy bất kỳ từ năm 2023: trong 20 đoạn đứng đầu, phần tín hiệu khớp tăng từ 46% lên 84% với mẫu 1 nến, từ 50% lên 84% với mẫu 5 nến. Đổi lại, điểm hình giảm từ 98,4 xuống 93,4 và từ 97,1 xuống 93,0. Nến lấy bất kỳ khớp sẵn khoảng 30%.

#### Đủ và đúng 20 đoạn

Mẫu được so với mọi đoạn trong những đồng và khung bạn chọn. Danh sách 20 đoạn đúng như khi so lần lượt từng đoạn một: bài kiểm thử đối chiếu hai cách trên cả nến thật. Các đoạn cách nhau chưa tới nửa mẫu chỉ giữ lại đoạn giống nhất. Tìm trong cả 42 triệu nến mất 1,2 đến 1,7 giây trên máy 4 nhân với mẫu 1 đến 300 nến, kể cả việc so tín hiệu, nhờ phần tính nặng chạy bằng WebAssembly; trình duyệt không chạy được WebAssembly thì trang dùng JavaScript, lâu gấp đôi mà kết quả y hệt. Mẫu 2.000 nến mất khoảng 2,1 giây. Điện thoại lâu hơn.

### Đoạn giống có báo trước được giá không

Không, theo phép đo của chính dự án. Thử ở 5.941 thời điểm bất kỳ từ 2021 đến 2026, đi theo số đông của 20 đoạn đúng 51% số lần (khoảng tin cậy 95%: 50 đến 53%), ngang tung đồng xu; lúc nào cũng đoán tăng thì cũng đúng 51%. Những lần có từ 14 đoạn trở lên cùng chiều chỉ đúng 50%. Mỗi lần thử chỉ dùng những nến đã có trước thời điểm đó.

Đó là khi đã so cả 13 tín hiệu. Chỉ so hình thì đúng 50% (49 đến 52%): thêm tín hiệu làm đoạn tìm được giống lúc này hơn, chứ không làm nó báo trước được giá.

Vì vậy trang chỉ cho xem từng đoạn đã diễn ra thế nào, không đếm bao nhiêu đoạn tăng hay giảm và không gợi ý mua bán.

### AI chọn 0/1 trên nến thật

Gõ hoặc bấm tên đồng và khung trong khung chat AI, như "BTC 5 phút". AI lấy nến thật từ Binance, xếp 960 nến đã đóng gần nhất thành chuỗi 0/1 (tăng là 1, giảm là 0, nến đứng giá thì bỏ) rồi chấm chuỗi đó bằng 100 bài kiểm định. Nó nối thử một nến tăng, rồi một nến giảm, và chọn bên có điểm cao hơn. Có nến mới đóng thì câu trả lời tự đổi theo.

**Chọn như vậy không hơn tung đồng xu.** Trên nến thật 2025–2026 của cả 5 đồng, AI chọn đúng 49,3% trong 49.999 lần (khoảng tin cậy 95%: 48,9 đến 49,7%). Kiểm định cho biết chuỗi nến có giống tung đồng xu không, chứ không cho biết nến sau tăng hay giảm. Vì vậy trang luôn ghi tỉ lệ đúng đã đo của đúng đồng và khung đang xem, ngay cạnh lựa chọn.

- 100 bài chia làm 11 nhóm. Điểm của một bên là trung bình tỉ lệ đạt của 11 nhóm, để một kiểu lệch không bị đếm nhiều lần. Trang ghi cả số bài đạt lẫn điểm nhóm của hai bên.
- Mức đạt của từng bài đo bằng 40.000 chuỗi tung đồng xu. Chuỗi công bằng đạt trung bình 95 bài trên 100, nên rớt vài bài là chuyện thường.
- AI không chọn khi giá dừng quá một phút, khi chưa đủ 960 nến có màu, hoặc ở khung ngoài 5 và 15 phút, và nói rõ vì sao.
- 72 bài đầu lấy từ một công cụ khác, 28 bài sau thêm vào để bắt những kiểu lệch mà 72 bài kia hay bỏ sót. Nguồn gốc, những bài phải sửa và các số đo nằm trong `docs/superpowers/specs/2027-01-02-ai-nen-that-100-bai-design.md`.

### Bộ đọc ảnh chính xác đến đâu

Đo trên 536 ảnh chart vẽ từ nến thật bằng đúng thư viện của TradingView và thư viện kiểu Binance. "Tìm lại đúng" là đưa những nến đọc được đi tìm trong khối dữ liệu chứa đoạn đó (tối đa 262.144 nến) thì đoạn gốc đứng hạng 1.

| Loại ảnh | Tìm lại đúng | Đúng từ 95% số nến | Tìm lại đúng, trên ảnh chưa từng xem lúc chỉnh |
|---|---|---|---|
| Thường gặp: nền sáng, nền tối, đường trung bình, khối lượng, ảnh nén mờ | 240/240 | 232/240 | 160/160 |
| Kiểu vẽ lạ: nến đen trắng, nến kiểu MT4, viền khác màu ruột, nền chuyển sắc, nến chỉ rộng vài điểm, cả màn hình điện thoại, dải Bollinger, chữ chìm | 96/96 | 93/96 | 191/192 |
| Phóng to, cả ảnh chỉ 5 đến 15 nến | 96/96 | 89/96 | 190/192 |
| Có hình kẻ: vạch hỗ trợ, vùng tô, kênh giá, Fibonacci, vị thế, nhãn Mua và Bán, mây, nét bút, vạch đứng, khối lượng theo giá | 104/104 | 84/104 | 206/208 |

Nến lệch thường chỉ sai vài điểm ảnh ở đầu râu. Ô đặc hay nhãn che mất nến thì trang không biết giá ở dưới, và ghi rõ cây đó là đoán. Cột cuối đáng tin hơn hai cột đầu, vì 536 ảnh kia đã được xem đi xem lại khi chỉnh bộ đọc.

Khoanh vùng cũng được đo, vì không có nến mà vẫn ra nến thì tệ hơn báo lỗi:

| Thử gì | Đạt |
|---|---|
| Khoanh sát 3 đến 40 nến trên mỗi ảnh: mọi nến nguyên vẹn trong vùng đều đúng cả bốn giá | 454/536 |
| Khoanh nhầm vào trục giá hay dòng chữ phía trên nến: báo lỗi, không bịa nến | 534/536 |
| Đưa ảnh không phải chart nến (sổ lệnh, bảng giá, lịch lãi lỗ, bản đồ nhiệt, tin nhắn…): báo lỗi, không bịa nến | 31/31 |

Chưa đo trên ảnh chụp màn hình thật của người dùng; kết quả ở đó có thể kém hơn.

### Dành cho người phát triển

```sh
npm ci && pip install -r tools/requirements.txt   # cài một lần: bộ soát mã, numpy
npm run assets                                    # tải một lần kho nến nền và 567 ảnh kiểm định (kiểm SHA-256)
npm run browser                                   # cài một lần: trình duyệt để chạy thử trang
npm test                                          # khoảng 40 giây, chạy sau mỗi lần sửa
npm run check                                     # khoảng 3 phút: thêm soát mã, thao tác thật trong trình duyệt, đo bộ đọc ảnh
node tests/e2e.cjs [thư mục ảnh] [lọc tên]        # chỉ vài kịch bản trình duyệt, lưu cả ảnh chụp màn hình
node tests/bench/run.mjs moc                      # đo bộ đọc ảnh trên 536 ảnh cất sẵn, khoảng 1 phút
node tests/bench/speed.cjs                        # đo thời gian một lượt tìm, khoảng nửa phút
node tests/bench/context.mjs                      # đo số tín hiệu bối cảnh khớp với mẫu, khoảng 20 giây
node tests/bench/forecast.mjs 6000                # đo lại khả năng báo trước giá, khoảng 5 phút
node tests/bench/bits.mjs trung                   # đo lại tỉ lệ đúng khi AI chọn 0/1, khoảng 15 phút
python3 tools/build.py update                     # nối nến mới vào web/data
python3 tools/fetch.py && python3 tools/build.py  # dựng lại kho từ đầu (tải khoảng 2 GB)
python3 tools/verify.py                           # so mẫu ngẫu nhiên với API của sàn, khoảng 40 giây
python3 tools/verify.py all                       # so mọi nến Binance với API của sàn, khoảng 20 phút
```

`npm run check` đạt thì mới coi là xong. Thiếu công cụ (thường là Playwright) thì nó báo hỏng và in sẵn lệnh cài, chứ không bỏ qua. `.github/workflows/check.yml` chạy đúng những bước đó cho mỗi pull request và trước mỗi lần đăng trang. `.github/workflows/safari.yml` mở trang trên Safari thật của Apple, trên máy Mac và trên iPhone giả lập; nó đứng riêng vì có hôm GitHub không cấp được máy Mac, mà việc đăng nến mới thì không nên chờ chuyện đó.

`CLAUDE.md` là cách làm việc trong repo này, `docs/bai-hoc.md` ghi những lỗi đã gặp và những hướng đã thử mà không ăn thua. Cả hai viết cho người lẫn AI. Mốc đo nằm trong `tests/moc.json` và chỉ được tốt lên.

Muốn thêm một đồng có cặp USDT trên Binance:

1. Thêm tên và số lẻ của giá vào `ASSETS` trong `tools/fetch.py`.
2. Chạy `python3 tools/fetch.py TÊN && python3 tools/build.py TÊN && python3 tools/verify.py TÊN`. Dòng cuối phải là "lệch 0".
3. Thêm một dòng vào bảng ở mục Dữ liệu; `npm test` in sẵn các dòng đúng.
4. Chạy `npm run check`. Trang tự nhận ra đồng mới.

`.github/workflows/pages.yml` đóng gói `web/` sang `dist/` bằng `tools/build-web.mjs --stamp` rồi đăng lên GitHub Pages mỗi khi nhánh `main` đổi và mỗi ngày một lần. Trước khi đăng mã mới, nó chạy mọi bài kiểm, nối nến mới và so nến mới với sàn; nến mới có gì lệch thì đăng kho đang có. Lượt hằng ngày chỉ làm mới nến, trên đúng bản đang đăng, nên nhánh `main` có đang hỏng thì nến trên trang vẫn mới; nối nến mà hỏng thì trang giữ nguyên và lượt chạy báo đỏ, GitHub gửi thư cho bạn. Nó bỏ qua việc đăng cho đến khi bạn bật Pages (Settings → Pages → Source: GitHub Actions). GitHub tự tắt lịch chạy của repo công khai sau 60 ngày không có hoạt động; khi đó trang vẫn chạy và tự lấy nến mới lúc mở, chỉ chậm dần, cho đến khi bạn bật lại lịch trong tab Actions.

Trang tự vẽ nến bằng Canvas, không dùng thư viện nào. [Lightweight Charts](https://github.com/tradingview/lightweight-charts) của TradingView (giấy phép Apache-2.0) và KLineChart chỉ dùng trong bài kiểm, để vẽ ra ảnh chart thử bộ đọc.

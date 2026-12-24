# t-ng-c-ng-ph-c-v-kh-ch-h-ng-t-t-h-n
Tập trung vào nhiệm vụ phục vụ khách hàng chủ động

## Soi nến

Trang web lưu hình dáng chính xác của mọi nến BTC, ETH, BNB, SOL và LINK ở 15 khung thời gian, từ ngày đầu có dữ liệu đến nay, và tìm những đoạn lịch sử giống với mẫu của bạn. Mẫu là ảnh chart, những nến đang chạy trên sàn, hoặc mẫu bạn đã lưu. Dùng được trên cả máy tính lẫn điện thoại, không cần máy chủ: ảnh được xử lý ngay trên máy người xem và không gửi đi đâu.

- **Đối chiếu**
  - *Ảnh chart:* dán, chọn hoặc kéo thả ảnh. Trang đọc từng nến và vẽ đè lên ảnh để bạn kiểm tra, sửa.
  - *Nến trực tiếp:* chọn đồng, khung (5 phút, 15 phút hay bất kỳ khung nào) và số nến. Mẫu là những nến vừa đóng trên Binance; mỗi khi có nến mới đóng, trang tự tìm lại.
  - *Đã lưu:* bấm "Lưu mẫu" để giữ mẫu đang xem, hôm khác mở ra tìm tiếp mà không cần lại tấm ảnh.
  - "Tìm đoạn giống" cho ra 20 đoạn giống nhất trong lịch sử của các đồng và khung đã chọn, kèm ngày giờ, độ giống, số nến khớp dáng và diễn biến sau đó.
  - "Giống mẫu ngay lúc này" so mẫu với nến hiện tại của cả 5 đồng ở khung 5 phút, 15 phút, 1 giờ và 4 giờ, cập nhật liên tục.
- **Kho nến:** xem lại mọi nến của mọi đồng, mọi khung: mở, cao, thấp, đóng, tỷ lệ thân và râu, tên dáng, nguồn dữ liệu. Nến cuối chạy theo sàn.
- **Trên máy:** trang đang giữ bao nhiêu nến trên máy bạn, sao lưu và khôi phục mẫu đã lưu, và tình trạng của trang: đang chạy bản nào, có gọi được sàn không, lượt tìm vừa rồi mất thời gian ở chặng nào, vừa gặp lỗi gì. Ở đây cũng có "Nến dễ phân biệt": nến tăng vẽ rỗng, nến giảm vẽ đặc, hai màu sáng tối khác hẳn nhau, cho người khó phân biệt đỏ với lục hay để in đen trắng.

Mọi thao tác trên ảnh và biểu đồ làm được bằng chuột, bằng ngón tay, hoặc chỉ bằng bàn phím: mũi tên trái, phải để chọn nến, Enter để sửa, mũi tên lên, xuống để dời từng mức giá, Esc để thôi. Trang nhắc phím ngay tại chỗ cần dùng.

Số liệu "sau đó tăng/giảm" là thống kê quá khứ, không phải dự báo.

### Chạy thử

```sh
npm run dev      # rồi mở http://localhost:3000
```

### Nến trực tiếp

- Trình duyệt hỏi thẳng Binance 2 giây một lần, bằng nhịp sàn đẩy nến, không qua máy chủ nào khác. Mạng của bạn phải mở được `data-api.binance.vision`.
- Chỉ chạy khi trang đang hiện trên màn hình. Chuyển sang tab khác thì trang nghỉ, quay lại thì lấy bù ngay những nến đã lỡ. Trang không gửi được thông báo khi đã đóng.
- Mất mạng thì trang tự thử lại. Nếu không gọi được Binance ngay từ đầu, mẫu lấy từ nến mới nhất trong kho và trang ghi rõ điều đó.
- Mẫu chỉ gồm nến đã đóng, và không bao giờ được so với chính nó.
- Ô đậm trong bảng là mức giống hiếm khi trùng hợp: từ 67% với mẫu 20 nến, 51% với mẫu 40 nến, 42% với mẫu 100 nến. Dựng lại bảng ở 12.000 lúc bất kỳ trong lịch sử rồi so với mẫu chẳng liên quan thì chỉ khoảng 5% số bảng có một ô chạm mức này (`tests/bench/radar.mjs`). Năm đồng hay chạy cùng nhau, nên các ô cùng khung với mẫu thường đậm cùng lúc.

### Cài ra màn hình chính, dùng khi mất mạng

- Mở trang một lần lúc có mạng là máy giữ trọn một bản của trang (0,6 MB) và những khối nến đã tải. Sau đó mất mạng vẫn mở được: đọc ảnh, tìm và xem trong phần nến đang có trên máy.
- Cài như một ứng dụng: trên Android và máy tính, chọn "Cài đặt" hoặc "Thêm vào màn hình chính" trong menu của trình duyệt; trên iPhone, bấm nút Chia sẻ rồi "Thêm vào MH chính".
- Dùng iPhone thì nên cài. Safari xoá mọi thứ một trang đã lưu nếu sau bảy ngày dùng Safari bạn không đụng tới trang đó; trang đã cài thì [không bị](https://webkit.org/tracking-prevention/). Bản cài có chỗ chứa riêng, nên lần đầu phải tải nến lại.
- Có bản mới thì trang tải ngầm trọn gói rồi mới hiện nút "Có bản mới". Một tệp không đúng mã băm là bỏ cả gói, nên không bao giờ nửa mã cũ nửa mã mới. Không bấm thì lần mở sau trang tự đổi, miễn là không còn tab nào chạy bản cũ.

### Ảnh của bạn ở lại trên máy

- Trang chỉ nối tới hai nơi: máy chủ chứa chính nó, và Binance để hỏi giá. Bản đăng lên mang theo lệnh cho trình duyệt chặn việc nối tới nơi khác, ở cả phần đọc ảnh, nên lời hứa này không chỉ dựa vào mã của trang.
- Không tài khoản, không cookie, không đếm người xem.
- Tệp ảnh nhỏ mà mở ra khổng lồ, hay ảnh không phải chart, thì trang từ chối ngay thay vì đứng máy.
- Chuyện xấu nào có thể xảy ra, cái gì chặn lại, và chỗ nào chưa chặn được: `docs/bao-mat.md`.

### Mẫu đã lưu, sao lưu, và khi có gì đó hỏng

- Mẫu đã lưu nằm trên máy bạn, mọi tab dùng chung. Đây là thứ duy nhất mất thì không lấy lại được (nến thì tải lại được), nên thỉnh thoảng hãy vào màn Trên máy bấm "Sao lưu ra tệp", rồi cất tệp ở nơi khác.
- Lúc khôi phục, trang kiểm từng số trong tệp. Hỏng một chỗ là không nhận gì cả, và nói mẫu thứ mấy hỏng. Mẫu đã có sẵn thì không thêm bản thứ hai.
- Một phần của trang gặp lỗi, ví dụ điện thoại hết bộ nhớ dành cho hình vẽ, thì chỉ phần đó dừng và nói ra. Các phần khác vẫn chạy, và phần hỏng tự chạy lại khi được.
- Trang không tự gửi báo lỗi đi đâu. Muốn báo lỗi, vào màn Trên máy bấm "Chép tình trạng" rồi tự gửi.

### Dữ liệu

| Đồng | Từ (giờ UTC) | Nguồn | Số nến | Dung lượng |
|---|---|---|---|---|
| BTC | 18/08/2011 12:37 | Bitstamp BTC/USD đến 17/08/2017 03:59 UTC, sau đó Binance BTC/USDT | 13,48 triệu | 45,1 MB |
| ETH | 17/08/2017 04:00 | Binance ETH/USDT | 8,21 triệu | 24,8 MB |
| BNB | 06/11/2017 03:54 | Binance BNB/USDT | 8,02 triệu | 20,7 MB |
| SOL | 11/08/2020 06:00 | Binance SOL/USDT | 5,59 triệu | 11,5 MB |
| LINK | 16/01/2019 10:00 | Binance LINK/USDT | 6,97 triệu | 13,7 MB |
| **Cả 5** | | | **42,27 triệu** | **116 MB** |

Khung: 1, 3, 5, 15, 30 phút; 1, 2, 4, 6, 8, 12 giờ; 1 và 3 ngày; tuần; tháng. Nến Binance trong kho là nến gốc của từng khung, lấy thẳng từ sàn. Nến Bitstamp là nến 1 phút, gộp lên các khung lớn.

Trang chỉ tải những khối cần dùng và giữ lại cho lần sau. Tìm nhiều khung một lúc thì chỉ phải tải khung nhỏ nhất: khung lớn được gộp ngay trên máy người xem, đúng bằng nến gốc tới từng số. Nhờ vậy tìm trên cả 5 đồng từ khung 1 giờ cần 1,7 MB, từ 15 phút 6,0 MB, từ 5 phút 15,9 MB, cả 15 khung 62,1 MB. Khi mở, trang tự gọi Binance để nối nến mới; nếu không gọi được, dòng trạng thái ghi rõ dữ liệu dừng ở đâu.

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
- Giải nén trong Chromium được 22,7 triệu nến mỗi giây trên một nhân bằng WebAssembly, 19,4 bằng JavaScript khi trình duyệt không có WebAssembly, tính cả việc kiểm tệp. Hai đường ra cùng từng số trên cả kho.
- Tệp nào cũng mang mã kiểm 64 bit: sai một bit là trang biết và tải lại, chứ không hiện nến sai.

### Độ giống được tính thế nào

Một nửa điểm là tương quan của đường giá mở, cao, thấp, đóng sau khi bỏ mức giá và biên độ. Nửa còn lại là độ khớp của thân, râu trên và râu dưới từng nến. Nhờ vậy nến của đồng này so được với đồng khác. Mẫu dài từ 5 đến 300 nến.

Hai nửa đó là trung bình của cả đoạn, nên một cây nến sai hẳn dáng có thể bị mấy chục cây khác che đi. Vì vậy mỗi nến có dáng nói ngược với mẫu còn bị trừ tới 10 điểm: doji với nến lớn, nến tăng đặc với nến giảm đặc, nhấn chìm với nằm trong, búa với sao băng. Đo trên 60 mẫu cắt từ kho, phần đoạn trong danh sách không có cây nào sai dáng tăng từ 53% lên 99,7% với mẫu 20 nến, từ 13% lên 94% với mẫu 40 nến. Mẫu dài hơn nữa thì hầu như không đoạn nào khớp dáng hết từng cây, nên mức trừ nhẹ dần.

Mỗi đoạn tìm được ghi rõ khớp dáng mấy nến, và vạch dưới đáy hình chỉ ra từng nến trái dáng. Màn Kho nến và khung sửa nến gọi tên dáng của nến đang xem. Lớn hay bé là so với biên độ (cao trừ thấp) trung bình của chính đoạn đó, nên đoạn nào cũng có thước đo riêng:

| Tên trên trang | Nghĩa |
|---|---|
| Doji | thân không quá 1/10 biên độ trung bình |
| Thân lớn, thân rất lớn | thân từ 3/5, từ 4/5 biên độ trung bình |
| Nhấn chìm tăng, nhấn chìm giảm | trái màu nến trước, thân trùm lên thân nến trước (hở mỗi đầu không quá 1/10) và dài hơn ít nhất 1,2 lần; thân nến trước từ 1/4 |
| Nằm trong nến trước | giá cao và giá thấp đều không vượt nến trước; biên độ nến trước từ 3/5 |
| Râu dưới dài (kiểu búa), râu trên dài (kiểu sao băng) | râu đó từ 3/5, râu kia không quá 1/5 |

Nến có thân nhấn chìm mà cả cây lại nằm gọn trong râu nến trước thì không được gọi là nhấn chìm, cũng không được gọi là nằm trong.

Mẫu được so với mọi đoạn trong những đồng và khung bạn chọn. Danh sách 20 đoạn đúng như khi so lần lượt từng đoạn một: bài kiểm thử đối chiếu hai cách trên cả nến thật. Các đoạn cách nhau chưa tới nửa mẫu chỉ giữ lại đoạn giống nhất. Tìm trong cả 42 triệu nến mất 1,2 đến 1,5 giây trên máy 4 nhân, dù mẫu 20 hay 300 nến; điện thoại lâu hơn. Phần tính nặng chạy bằng WebAssembly (`tools/kernel/scan.c`); trình duyệt không có thì JavaScript làm thay, chậm hơn nhưng ra đúng cùng một danh sách.

### Đoạn giống có báo trước được giá không

Không, theo phép đo của chính dự án. Thử ở 5.980 thời điểm bất kỳ từ 2021 đến 2026, đi theo số đông của 20 đoạn đúng 50% số lần (khoảng tin cậy 95%: 49 đến 52%), ngang tung đồng xu. Những lần có từ 14 đoạn trở lên cùng chiều cũng chỉ đúng 50%. Mỗi lần thử chỉ dùng những nến đã có trước thời điểm đó.

Vì vậy cạnh số đoạn tăng, giảm, trang luôn ghi mốc để so: chọn bừa 20 đoạn cùng đồng, cùng khung thì thường có bao nhiêu đoạn tăng, và kết quả đang thấy có nằm ngoài mức thường đó không.

### Bộ đọc ảnh chính xác đến đâu

Đo trên 240 ảnh chart vẽ từ nến thật, theo kiểu TradingView và Binance: nền sáng và tối, có đường trung bình, khối lượng, ảnh nén mờ.

- 239/240 ảnh tìm lại đúng đoạn gốc ở hạng 1, xét trong khối dữ liệu chứa đoạn đó (tối đa 262.144 nến). Vì 240 ảnh này đã được xem đi xem lại khi chỉnh bộ đọc, con số đáng tin hơn là trên 320 ảnh chưa từng xem: 319 ảnh tìm lại đúng.
- 220/240 ảnh có ít nhất 95% số nến được đọc đúng (320 ảnh kia: 280). Nến lệch thường chỉ sai vài điểm ảnh ở đầu râu.
- Nến viền cam là chỗ nhìn chưa rõ: đường khác vẽ đè lên, đầu râu bị che. Trên 44.510 nến, khoảng 3% được đánh dấu như vậy và một phần ba số đó sai thật; những nến còn lại đúng 99,4%.

Chưa đo trên ảnh chụp màn hình thật của người dùng; kết quả ở đó có thể kém hơn.

### Dành cho người phát triển

```sh
npm ci && pip install -r tools/requirements.txt   # cài một lần: bộ soát mã, numpy
npm run browser                                   # cài một lần: trình duyệt để chạy thử trang
npm test                                          # khoảng 10 giây, chạy sau mỗi lần sửa
npm run check                                     # khoảng 1 phút: thêm soát mã, thao tác thật trong trình duyệt, đo bộ đọc ảnh
node tests/e2e.cjs [thư mục ảnh] [lọc tên]        # chỉ vài kịch bản trình duyệt, lưu cả ảnh chụp màn hình
node tests/bench/run.mjs moc                      # đo bộ đọc ảnh trên 240 ảnh cất sẵn, khoảng nửa phút
node tests/bench/speed.cjs                        # đo thời gian một lượt tìm, khoảng nửa phút
node tests/bench/forecast.mjs 1500                # đo lại khả năng báo trước giá, khoảng 6 phút
python3 tools/build.py update                     # nối nến mới vào web/data
python3 tools/fetch.py && python3 tools/build.py  # dựng lại kho từ đầu (tải khoảng 2 GB)
python3 tools/verify.py                           # so mẫu ngẫu nhiên với API của sàn, khoảng 40 giây
python3 tools/verify.py all                       # so mọi nến Binance với API của sàn, khoảng 20 phút
python3 tools/vendor.py                           # dựng lại thư viện biểu đồ và phông chữ từ gói gốc rồi so từng byte
```

`npm run check` đạt thì mới coi là xong. Thiếu công cụ (thường là Playwright) thì nó báo hỏng và in sẵn lệnh cài, chứ không bỏ qua. `.github/workflows/check.yml` chạy đúng những bước đó cho mỗi pull request, và dựng lại mã máy với thư viện từ nguồn để chắc không ai lén đổi.

`CLAUDE.md` là cách làm việc trong repo này, `docs/bai-hoc.md` ghi những lỗi đã gặp và những hướng đã thử mà không ăn thua, `docs/bao-mat.md` là mô hình đe doạ. Tất cả viết cho người lẫn AI. Mốc đo nằm trong `tests/moc.json` và chỉ được tốt lên.

Muốn thêm một đồng có cặp USDT trên Binance:

1. Thêm tên và số lẻ của giá vào `ASSETS` trong `tools/fetch.py`.
2. Chạy `python3 tools/fetch.py TÊN && python3 tools/build.py TÊN && python3 tools/verify.py TÊN`. Dòng cuối phải là "lệch 0".
3. Thêm một dòng vào bảng ở mục Dữ liệu; `npm test` in sẵn các dòng đúng.
4. Chạy `npm run check`. Trang tự nhận ra đồng mới.

`.github/workflows/pages.yml` đăng `web/` lên GitHub Pages mỗi khi nhánh `main` đổi và mỗi thứ Hai. Trước khi đăng, nó chạy mọi bài kiểm, nối nến mới và so nến mới với sàn; nến mới có gì lệch thì đăng kho đang có. Nó bỏ qua việc đăng cho đến khi bạn bật Pages (Settings → Pages → Source: GitHub Actions). GitHub tự tắt lịch chạy của repo công khai sau 60 ngày không có hoạt động; khi đó trang vẫn chạy và tự lấy nến mới lúc mở, chỉ chậm dần, cho đến khi bạn bật lại lịch trong tab Actions.

Biểu đồ dùng [Lightweight Charts](https://github.com/tradingview/lightweight-charts) của TradingView, giấy phép Apache-2.0.

# Bảo mật: chuyện xấu nào có thể xảy ra, và cái gì chặn lại

Trang chạy tĩnh hoàn toàn tại máy người dùng, không có máy chủ nghiệp vụ riêng và không lưu mật khẩu dạng rõ trong mã nguồn. Thứ phải giữ có bốn:

1. **Quyền truy cập phiên làm việc** chỉ mở sau khi xác thực đúng tài khoản bằng PBKDF2-HMAC-SHA256 (600.000 vòng) + HKDF-SHA256 và so sánh hằng thời gian.
2. **Ảnh chart và tùy chọn của người xem** không rời máy họ; tùy chọn lưu trên máy được mã hoá AES-256-GCM với khoá không xuất được giữ hoàn toàn trong bộ nhớ phiên.
3. **Nến và kết quả** phải đúng. Số sai mà trông như thật còn tệ hơn trang hỏng.
4. **Trang đang đăng** phải đúng là mã trong repo này.

Mỗi mũi tên dưới đây là một chỗ dữ liệu đi từ nơi ta không kiểm soát vào nơi ta tin. Bảng nào cũng theo thứ tự đó.

```mermaid
flowchart LR
  nguoi[Người xem: ảnh, cấu hình nhập tay] -->|1| trang
  san[Sàn Binance] -->|2| trang
  maychu[Máy chủ tĩnh: mã trang và kho nến] -->|3| sw[Service worker] --> trang[Trang và worker]
  may[(Nơi lưu trên máy)] <-->|4| trang
  tab[Tab khác] <-->|4| trang
  goi[npm, PyPI, PR của người lạ] -->|5| github[Máy dựng của GitHub] --> maychu
```

Cột "Loại" theo STRIDE: **G**iả mạo, **S**ửa lén, **C**hối bỏ, **L**ộ ra ngoài, **N**ghẽn, **V**ượt quyền. Cột "Canh" là tên bài kiểm; bài đó mất thì `npm test` đỏ (`tests/rules.test.js` kiểm tự động).

## 1. Người xem đưa vào

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Ảnh bị gửi đi nơi khác | L | Đọc ảnh ngay trên máy. Trình duyệt chỉ cho trang và worker nối tới chính nó và sàn, xem `tools/stamp.mjs` | `máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài`, `trang chỉ biết một địa chỉ bên ngoài` |
| Ảnh 24 KB mà mở ra chiếm 800 MB | N | Xem khổ ảnh trước khi mở, trần 60 triệu điểm | `máy tính: tệp sai, ảnh trống, dán ảnh` |
| Ảnh nhiễu làm bộ đọc chạy mãi | N | Không có nền một màu, hay vỡ thành quá nhiều mảnh thì thôi | `ảnh chụp cảnh, ảnh nhiều hạt thì từ chối nhanh bằng lời dễ hiểu` |
| Ô nhập số nhận chuỗi lỗi, số âm hoặc tràn số | S, N | `numberBox` kiểm kiểu số nguyên an toàn và biên tối thiểu; giữ nguyên giá trị đang dùng khi gõ sai | `ô nhập số: đổi ngay trong lúc gõ` |

## 2. Sàn trả về

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Nến vô lý, nến của giờ khác | S | Kiểm từng nến trong `web/js/io/binance.js`, sai một nến là bỏ cả lượt và nói ra | `sàn trả về nến vô lý: báo lỗi` |
| Sàn treo hay bảo hỏi chậm lại | N | Bỏ sau 8 giây, giãn nhịp dần, bị 418/429 thì cả trang và các tab nghỉ hẳn một phút | `nhịp hỏi: đều 2 giây`, `sàn bảo hỏi chậm lại thì cả trang ngừng hỏi` |
| Hỏi dồn quá nhiều, bị sàn chặn | N | Các tab chia nhau hỏi qua Web Locks và BroadcastChannel; lượt tìm chỉ hỏi dãy có thể có gì mới, số lời gọi một ngày có trần trong `tests/moc.json` | `hai tab cùng cần một dãy nến`, `288 lượt tìm trên 65 dãy hỏi sàn không quá mốc` |

## 3. Máy chủ tĩnh trả về

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Tệp nến hỏng, cụt, hay của bản khác | S | So mã kiểm 64-bit và số nến trong danh mục trước khi dùng | `tệp cùng độ dài nhưng khác nội dung cũng bị phát hiện`, `danh mục mới nhưng máy chủ còn trả tệp cũ` |
| Mới đăng được nửa chừng, tệp cũ lẫn tệp mới | S | Service worker nhận trọn một bản đúng SHA-256 hoặc giữ nguyên bản cũ | `mới đăng được nửa chừng thì vẫn dùng bản cũ nguyên vẹn` |
| Bản mới hỏng, người xem kẹt lại | N | `web/js/guard.js` và `web/js/io/edition.js` tự thấy trang không mở được, bỏ bản giữ trên máy | `máy tính: bản mới hỏng ngay lúc mở` |
| Mã lạ chen vào trang | V | Chỉ chạy mã của chính trang; cấm `innerHTML`/`eval`, áp Trusted Types `minhno1` | `máy tính: mã lạ trong trang hay trong worker không gửi được gì ra ngoài`, `mỗi tệp mã thuộc một tầng` |
| Truy cập tệp ngoài thư mục `web/`, dò tệp ẩn, AI crawler trái phép, nhúng khung clickjacking, chứng chỉ giả mạo CA hoặc kết nối treo khi tự lưu trữ bằng `tools/serve.mjs` | L, N | Chuẩn hoá đường dẫn + `realpath` kiểm biên thư mục gốc, chặn symlink ra ngoài, chặn User-Agent bot/AI crawler & đường dẫn dò (`/.env`, `/.git`, `/wp-login.php`), phục vụ `/robots.txt`, gắn `X-Frame-Options: DENY`, HTTP CSP kèm `frame-ancestors 'none'` tách khỏi thẻ `<meta>` của `tools/stamp.mjs`, `X-Robots-Tag`/`COOP`/`CORP`/`X-Permitted-Cross-Domain-Policies`, giới hạn tần suất theo IP, chặn tràn bộ đệm nén và bắt mọi lỗi bất đồng bộ trả HTTP 500 gọn gàng, hỗ trợ TLS 1.3 + `X25519MLKEM768` kèm kiểm `CA:TRUE` (`tools/tls.mjs`) | `máy chủ tĩnh chặn symlink trỏ ra ngoài thư mục gốc`, `máy chủ tĩnh phục vụ đúng tệp web/`, `máy chủ tĩnh chặn AI crawler trái phép, đường dẫn dò, trả robots.txt và giới hạn tần suất theo IP`, `máy chủ tĩnh bắt lỗi bất đồng bộ ngoài dự kiến và trả 500 thay vì phát unhandledRejection`, `auditChain() chặn chứng chỉ cấp phát thiếu Basic Constraints CA:TRUE` |

## 4. Nơi lưu trên máy và tab khác

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Nến giữ trên máy bị hỏng hay bị sửa | S | So mã kiểm 64-bit mỗi lần đọc trong `web/js/io/blocks.js` (cả trên OPFS lẫn Cache Storage dự phòng), sai thì xoá và tải lại; mở kho động để tự hồi phục sau khi xoá dữ liệu máy | `bản lưu trong máy bị cụt hoặc hỏng thì tải lại`, `blocks.js: ưu tiên OPFS` |
| Phần nến nối hoặc cài đặt lưu trong máy bị đọc lén hay bị sửa | S, L | Tùy chọn người dùng mã hoá AES-256-GCM kèm IV 96-bit và AAD theo tên khoá trong `web/js/io/vault.js` + `web/js/io/prefs.js` (mặc định fail-closed `vaultRequired = true`; bản mã hỏng được giữ nguyên không xoá im lặng, ghi `journal.js` và cảnh báo minh bạch); nến nối kiểm bước giá và tính liền mạch | `mã hoá AES-256-GCM bảo vệ cài đặt người dùng`, `phần nến nối từ sàn được giữ trên máy`, `cài đặt lưu trong máy bị hỏng vẫn dùng được` |
| Dò mật khẩu, xoá bộ đếm khoá, bot/AI tự điền, lùi đồng hồ né tự khoá, dán ảnh/tranh chấp phiên khi khoá hoặc mở lén DOM trước khi đăng nhập | G, L, V | Xác thực PBKDF2-HMAC-SHA256 (600.000 vòng) + so sánh hằng thời gian (bản sản xuất bơm `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX` từ GitHub Actions Secrets khi đóng gói qua `tools/build-web.mjs`, tạo ngoại tuyến bằng `tools/make-auth.mjs`; mã công khai chỉ giữ bộ giả lập cố định cho dev/test), khoá lũy thừa đơn điệu giữ song song trong RAM và đĩa, bẫy honeypot, chặn sự kiện submit giả mạo (`isTrusted=false`), canh toàn vẹn DOM cổng khoá (kể cả thay đổi `class` và chèn thẻ `<style>`), lưu tùy chọn an toàn rồi xoá canvas khi `visibilitychange`/`pagehide`, chặn dán ảnh và mọi nhánh bất đồng bộ khi khoá, khoá RAM đồng bộ (`prefs.seal()`/`prefs.lock()`) chặn ghi đè/đọc bản rõ sau khi khoá kết hợp thế hệ phiên đơn điệu cô lập tranh chấp `signIn`/`signOut`/`wipeAll`, tự khoá sau 30 phút bằng đồng hồ kép (tường + đơn điệu `performance.now()`) và đồng bộ khoá đa tab | `xác thực tài khoản bắt buộc đúng tài khoản và mật khẩu cấu hình`, `AuthService chống dò mật khẩu`, `AuthGate chặn màn hình chính trước khi đăng nhập`, `chống xoá localStorage né khoá, bẫy honeypot và chặn sự kiện submit giả mạo`, `chống tranh chấp khoá/xoá phiên: signOut trễ không khoá nhầm phiên mới, wipeAll chặn signIn, dán ảnh khi khoá bị bỏ qua và reopen không nhân đôi popover`, `signOut khoá đồng bộ khoá phiên trong RAM: signIn chen ngang thất bại không rò rỉ khoá/cache, signIn đúng giữ trọn cài đặt vừa ghi, và wipe huỷ mọi lượt ghi đang bay`, `đồng hồ hệ thống lùi ngược không kéo dài hạn tự khoá phiên, không đóng băng AuthGate.touch và prefs đã khoá không ghi đè bản rõ` |
| Máy hết chỗ | N | Dọn khối không dùng theo tầng nền (`1h > 5m > 1m`) + LFU/LRU, không đánh dấu "đã có sẵn" khi chưa ghi được, và nói rõ cho người xem | `máy hết chỗ: không nhận là đã có sẵn`, `máy tính: máy hết chỗ thì nói rõ là lần nào cũng phải tải`, `Shelf: khi thiếu chỗ ưu tiên bảo vệ khối nền nhẹ` |
| Tab chạy bản khác gửi nến lạ | G, S | Nến từ tab khác đi qua cùng bộ kiểm `Store.read()` như nến từ sàn | `hai tab cùng cần một dãy nến` |

## 5. Dựng và đăng trang

| Chuyện xấu | Loại | Chặn bằng | Canh |
|---|---|---|---|
| Gói ngoài bị cài mã độc | S, V | Không có thư viện runtime. Gói dựng đều ghim mã băm (`package-lock.json`, `tools/requirements.txt`), không chạy kịch bản cài đặt; bản mới chờ 7 ngày (`.github/dependabot.yml`) | `quy trình trên GitHub: mã ngoài ghim đúng bản` |
| Gói tài sản nhị phân trên GitHub Releases bị sửa lén hoặc chứa đường dẫn thoát thư mục / symlink | S, V | `tools/assets.mjs` đối chiếu đúng kích thước, mã băm SHA-256 trong `tools/assets.json`, checksum từng header ustar và chặn tuyệt đối path traversal / symlink trước khi ghi nguyên tử | `tools/assets.mjs: kiểm định tools/assets.json` |
| Thư viện thử nghiệm, phông chữ hay mã máy trong repo khác với nguồn | S | Máy của GitHub dựng lại từ npm và từ `tools/kernel/scan.c` rồi so từng byte | `tệp lấy từ ngoài đúng từng byte với bản đã ghi nguồn gốc`, `mã máy trong repo được dịch từ đúng scan.c hiện tại` |
| Người lạ mở PR để chạy lệnh với quyền ghi hoặc đọc bí mật sản xuất | V | Mặc định `contents: read`. Quyền đổi trang chỉ có ở bước `deploy` không chạy lệnh repo; PR workflow tuyệt đối không dùng `secrets.*`, chỉ `pages.yml` đọc `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX` để bơm vào bản đóng gói | `quy trình trên GitHub: mã ngoài ghim đúng bản` |
| Nến mới lấy về sai | S | So với sàn trước khi đăng, lệch thì đăng bản đang có | `test_update_equals_full_build`, `test_bad_archive_days_come_from_api` |
| Không biết ai đổi gì, đang chạy bản nào | C | Lịch sử git, sổ đăng trang của GitHub, thuộc tính `data-version` trên `web/index.html` và kiểm tra sau đăng bằng `tools/after.mjs` | `máy tính: có bản mới thì báo, bấm là mọi tab cùng đổi trọn gói` |

## Đối chiếu OWASP Top 10:2025

| Mục | Ở đây |
|---|---|
| A01 Phân quyền hỏng | Ứng dụng web tĩnh 100% không có máy chủ phân quyền (RBAC); cổng `web/js/ui/auth-gate.js` đóng vai trò **màn chắn riêng tư cục bộ** (có canh toàn vẹn DOM chống gỡ `hidden`, sửa `class` hoặc chèn `<style>` trước khi đăng nhập) và **nguồn dẫn xuất khoá giải mã `localStorage`**; bước tải trước trong lúc nhập chỉ chạm mã tĩnh và danh mục công khai (không đọc `localStorage`, dừng khi đang tạm khoá); đăng xuất, `visibilitychange`/`pagehide` hoặc hết hạn sẽ xả lưu tùy chọn an toàn rồi khoá và xoá bộ đệm phiên |
| A02 Cấu hình sai | Chính sách CSP thẻ `<meta>` đóng hết rồi mới mở từng thứ do `tools/stamp.mjs` ghi; `tools/serve.mjs` tách riêng HTTP CSP kèm `frame-ancestors 'none'` cùng `X-Frame-Options: DENY`, `X-Robots-Tag`, `COOP`, `CORP`, `X-Permitted-Cross-Domain-Policies`, chặn bot/AI crawler, đường dẫn dò và giới hạn tần suất theo IP |
| A03 Chuỗi cung ứng | Bảng 5: ghim SHA-40 cho GitHub Actions, SHA-256 cho pip & vendor, `npm ci --ignore-scripts` kèm `package-lock.json` |
| A04 Mã hoá sai | Mọi kết nối công khai là HTTPS; máy chủ tự lưu trữ dùng TLS 1.3 + `X25519MLKEM768` (`tools/tls.mjs`); dữ liệu tùy chọn cục bộ mã hoá AES-256-GCM với khoá dẫn xuất PBKDF2-HMAC-SHA256 (600.000 vòng) + HKDF-SHA256 |
| A05 Chèn mã | Không ghép chuỗi thành HTML ở đâu cả (`h()` trong `web/js/ui/dom.js`), và Trusted Types từ chối ngay tại trình duyệt (lỗi tạo chính sách được ghi nhận vào `journal.js`) |
| A06 Thiết kế thiếu an toàn | Bốn tầng một chiều (`docs/kien-truc.md`), các luật tự động trong `tests/rules.test.js` và `AGENTS.md` |
| A07 Đăng nhập sai | Bắt buộc đăng nhập trước khi vào trang (`web/js/service/auth.js`), không lưu mật khẩu rõ hay tài khoản thật trong mã công khai (bản sản xuất bơm từ GitHub Actions Secrets, tạo ngoại tuyến bằng `tools/make-auth.mjs`), so sánh hằng thời gian, tạm khoá lũy thừa đơn điệu chống xoá `localStorage`, bẫy honeypot, chặn submit giả mạo, tự khoá sau 30 phút và đồng bộ khoá đa tab |
| A08 Dữ liệu và phần mềm bị sửa | Bảng 3, 4 và 5: tệp nến, mã ứng dụng, vendor và mã máy WebAssembly đều đối chiếu mã băm trước khi dùng |
| A09 Thiếu ghi chép | Lỗi được ghi cục bộ trong bộ nhớ tab (`web/js/service/journal.js`, tối đa 40 mục) và lỗi ngoài dự kiến in ra `console.error` ở máy người xem; không gửi đi đâu vì luật 1 |
| A10 Xử lý lỗi sai | Lỗi từng nguồn (nến trực tiếp, đọc ảnh, tìm kiếm, mở kho nến) được cô lập qua phân loại tường minh `UserError` / `userFacing`, hiện lời tiếng Việt dễ hiểu kèm nút Thử lại/tự hồi phục khi có mạng lại (`bootMatchScreen`, `guard.js`) và tự gỡ khi việc đó chạy lại được |

## Phần còn lại, chưa chặn được

- **Mã lạ mà đã chạy được trong trang thì vẫn còn hai đường gửi ra ngoài:** WebRTC, và chuyển hẳn trang sang địa chỉ khác. Trình duyệt chưa cho trang cấm hai đường này (đã thử ngày 24/12/2026). Vì vậy hàng rào thật là không cho mã lạ chạy, những hàng sau chỉ là lớp thứ hai.
- **Ai có quyền ghi vào repo thì đổi được mọi thứ**, kể cả các bài canh. Nên bật xác thực hai bước, và đòi PR đạt kiểm rồi mới hợp nhất vào `main`.
- **Các trang khác dưới cùng tên miền** `<tài khoản>.github.io` đọc được dữ liệu lưu cùng nguồn gốc. Muốn tách hẳn thì dùng tên miền riêng.
- **Binance thấy** địa chỉ mạng của người xem, đồng và khung họ đang mở, như mọi trang hỏi giá ở sàn. Ảnh thì không.
- **Trang khác nhúng trang này vào khung của họ** để lừa bấm: GitHub Pages không cho đặt header `frame-ancestors`. Khi tự lưu trữ qua `tools/serve.mjs`, máy chủ đã gắn sẵn `X-Frame-Options: DENY` và HTTP CSP kèm `frame-ancestors 'none'` tách riêng khỏi thẻ `<meta>` của `tools/stamp.mjs`.
- **Mã kiểm của tệp nến (64 bit)** để phát hiện tệp hỏng, không chống được kẻ sửa cả tệp lẫn danh mục. Kẻ đó phải ghi được vào máy chủ, tức là trường hợp thứ hai ở trên.

## Không làm, và vì sao

- **Nhận ảnh từ nút Chia sẻ của điện thoại.** Lúc service worker vắng mặt, điện thoại sẽ gửi thẳng ảnh lên máy chủ: phá luật 1.
- **Gửi lỗi về cho người làm trang.** Tiện cho việc sửa, nhưng là một đường dữ liệu đi ra.
- **Ghi mã băm cạnh từng thẻ mã (SRI).** Mã nằm cùng máy chủ với trang: ai đổi được mã thì đổi luôn được mã băm.

## Khi có chuyện

1. **Bản vừa đăng hỏng hay có mã lạ:** hoàn tác commit trên `main`. GitHub tự kiểm rồi đăng lại. Ai đang mở trang sẽ thấy "Có bản mới, bấm để dùng"; không bấm thì lần mở sau tự đổi.
2. **Một gói hay một bước dựng bị lộ là có mã độc:** đổi mã băm về bản sạch trong `.github/workflows`, `package-lock.json` hay `tools/requirements.txt`, rồi làm như trên. Nếu cần xoay cặp xác thực sản xuất, chạy ngoại tuyến `node tools/make-auth.mjs` trên máy cá nhân để sinh `AUTH_SALT_HEX` / `AUTH_VERIFIER_HEX` mới và cập nhật GitHub Actions Secrets.
3. **Kho nến sai:** `python3 tools/verify.py` chỉ ra chỗ lệch với sàn. Sửa xong thì mã băm đổi, trang tự bỏ khối cũ trên máy người xem.

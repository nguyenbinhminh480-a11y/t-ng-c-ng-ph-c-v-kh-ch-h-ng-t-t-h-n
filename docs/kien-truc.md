# Kiến trúc hệ thống — minhno1

Ứng dụng web tĩnh không có bước dựng (`web/` là sản phẩm chạy trực tiếp), không phụ thuộc thư viện runtime, hoạt động hoàn toàn trên máy người dùng và chỉ gọi một địa chỉ bên ngoài là `data-api.binance.vision`.

## 1. Bốn tầng kiến trúc một chiều

Mọi tệp trong `web/js/` (trừ 4 điểm vào ghép tầng) thuộc đúng một tầng, chỉ được gọi tầng bên dưới và không có phụ thuộc vòng. Luật này do `tests/rules.test.js` kiểm tra tự động trong mọi lượt `npm test`.

```text
Điểm vào: web/js/guard.js · web/js/main.js · web/js/worker.js · web/sw.js
                    │
                    ▼
  ui/       (19 tệp)  Hiển thị DOM qua h(), Canvas 2D, sự kiện người dùng
                      Được gọi: core, service, ui  |  Cấm: fetch, Storage, BroadcastChannel
                    │
                    ▼
  service/  (8 tệp)   Điều phối nghiệp vụ, worker pool, kho nến, nến trực tiếp
                      Được gọi: core, io, service  |  Cấm: DOM/window, fetch, Storage
                    │
                    ▼
  io/       (11 tệp)  Ranh giới ngoại vi: mỗi tệp đóng gói đúng một API trình duyệt/mạng
                      Được gọi: core, io           |  Cấm: DOM/window
                    │
                    ▼
  core/     (21 tệp)  Mô hình miền (candles/TailBuffer, context enums), cấu trúc dữ liệu (ds.js: Deque, TopKHeap, SpacingFilter, JobGraph) và thuật toán thuần hàm
                      Được gọi: core               |  Cấm: DOM, mạng, Storage, timer, Date.now, Math.random
```

## 2. Luồng thực thi chính

- **Khởi động nhanh**: `web/js/guard.js` xin sớm danh sách mô-đun (`modulepreload`) và `web/data/manifest.json` (`cache: 'no-cache'`), đồng thời bắt lỗi nạp mã đầu trang. `web/js/main.js` dựng `Pool`, `MatchScreen`, mở `Store.open()`, khởi chạy `Live` và đăng ký `edition.keep()` (nạp lười `web/js/ui/fresh.js` chỉ khi có bản phát hành mới).
- **Nến trực tiếp (`LiveSample`)**: `web/js/service/live.js` hỏi Binance 2 giây/lần khi tab đang hiện, chia sẻ lượt hỏi giữa các tab qua `web/js/io/tabs.js` (Web Locks + BroadcastChannel), và dùng nến mới nhất trong kho khi mất mạng.
- **Ảnh chart (`PhotoSample`, tải lười)**: `web/js/ui/photo-sample.js`, `web/js/ui/photo.js`, `web/js/ui/photo-marks.js`, `web/js/ui/editor.js` và `web/js/core/reader.js` chỉ tải khi người dùng mở chế độ ảnh hoặc thả/dán ảnh. Phần đọc ảnh chạy trong worker riêng (`reader` pool) để không treo giao diện.
- **Tìm 20 đoạn giống nhất**: `web/js/ui/finder.js` → `web/js/service/search.js` → `web/js/service/around.js` (13 tín hiệu bối cảnh cho mẫu trực tiếp) → `web/js/service/pool.js` → `web/js/worker.js` → `web/js/service/jobs.js` → `web/js/core/kernel.js` (WebAssembly SIMD, hoặc fallback JS `web/js/core/match.js` + `web/js/core/fft.js` cho kết quả giống hệt lời giải vét cạn `tests/oracle.js`) → `web/js/ui/results.js`.
- **Cập nhật phiên bản nguyên tử**: `tools/build-web.mjs --stamp` đóng gói `web/` sang `dist/` rồi gọi `tools/stamp.mjs` đóng dấu CSP, Trusted Types và mã băm SHA-256 từng tệp vào `index.html` và `sw.js` khi đăng GitHub Pages. `web/js/io/edition.js` chỉ đổi bản khi đã tải đủ 100% tệp đúng mã băm.

## 3. Quyền sở hữu dữ liệu trên máy người dùng

| Nơi lưu | Tên kho / tiền tố | Chủ sở hữu duy nhất | Nội dung & tính toàn vẹn |
|---|---|---|---|
| Cache Storage | `'nen'` | `web/js/io/blocks.js`, `web/js/service/shelf.js` | Khối nến `.bin` (kiểm mã băm 64-bit mỗi lần đọc) và bản sao `manifest.json` |
| Cache Storage | `'trang'` | `web/sw.js` | Trọn bộ tệp mã nguồn của một bản phát hành (kiểm SHA-256 từng tệp) |
| IndexedDB | `'nen'` (`tail`) | `web/js/io/db.js` qua `web/js/service/store.js` | Phần nến đã đóng nối thêm từ Binance sau mốc đóng kho tĩnh |
| `localStorage` | `nen.*` | `web/js/io/prefs.js` | Tùy chọn người dùng (kiểm kiểu và phạm vi mỗi lần đọc) |
| Bộ nhớ tab | `lines` (tối đa 40 mục) | `web/js/service/journal.js` | Sổ lỗi và thời gian từng chặng tìm kiếm; không gửi ra ngoài |

## 4. Quyết định kiến trúc cốt lõi (ADR tóm tắt)

1. **Zero-build static SPA (`web/`) + đóng gói sản xuất khi đăng Pages (`tools/build-web.mjs`)**: `web/` mở lên là chạy ngay không cần bước dựng lúc phát triển (tải đầu dưới 160 KB gzip theo `tests/moc.json`); khi đăng GitHub Pages, `esbuild` nén và tách gói `dist/` còn 14 lượt xin mạng và 23 tệp ngoại tuyến, rút thời gian sẵn sàng trên 4G chậm từ 3,0 giây xuống 1,9 giây.
2. **Nén nhị phân 22 bit/nến + WASM SIMD (`tools/kernel/scan.c`)**: nhỏ hơn brotli/zstd/pcodec/OpenZL trên dữ liệu OHLC, giải nén 18,6 triệu nến/giây, dựng tái lập từng byte trong `.github/workflows/check.yml`, và luôn có đường dự phòng JavaScript cho kết quả khớp tuyệt đối.
3. **Một điểm ra mạng duy nhất (`web/js/io/binance.js`)**: luật timeout 8 giây, kiểm tra tính hợp lệ từng nến (`parseKlines`) và nghỉ 60 giây khi bị 418/429 áp dụng đồng bộ cho mọi luồng và mọi tab.
4. **Tách chính sách phát hành (`tools/stamp.mjs`) và máy chủ tự lưu trữ (`tools/serve.mjs`)**: GitHub Pages dùng CSP meta + `web/sw.js`; tự chạy qua `tools/serve.mjs` hỗ trợ TLS 1.3 + `X25519MLKEM768` (`tools/tls.mjs`), chặn path traversal/symlink, timeout chống treo kết nối và tùy chọn bật CSP qua `SERVE_CSP`.

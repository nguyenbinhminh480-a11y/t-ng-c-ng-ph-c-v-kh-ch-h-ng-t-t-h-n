# Kiến trúc hệ thống — minhno1

Ứng dụng web tĩnh 100% (phát triển trực tiếp từ `web/` không cần bước dựng, đóng gói sản xuất sang `dist/` bằng `tools/build-web.mjs`), không phụ thuộc thư viện runtime, hoạt động hoàn toàn trên máy người dùng và chỉ gọi một địa chỉ bên ngoài là `data-api.binance.vision`.

## 1. Bốn tầng kiến trúc một chiều

Mọi tệp trong `web/js/` (trừ 4 điểm vào ghép tầng) thuộc đúng một tầng, chỉ được gọi tầng bên dưới và không có phụ thuộc vòng. Luật này do `tests/rules.test.js`, `tsconfig.core.json` (cô lập thuần `ES2024` cho `core/`) và `.oxlintrc.json` kiểm tra tự động trong mọi lượt `npm run check` (tóm lược tại `ARCHITECTURE.md`).

```text
Điểm vào: web/js/guard.js · web/js/main.js · web/js/worker.js · web/sw.js
                    │
                    ▼
  ui/       (26 tệp)  Hiển thị DOM qua h(), Canvas 2D, sự kiện người dùng, không gian AI Scan (scan-chat.js)
                      Được gọi: core, service, ui  |  Cấm: fetch, Storage, BroadcastChannel
                    │
                    ▼
  service/  (11 tệp)  Điều phối nghiệp vụ, xác thực, worker pool, kho nến, nến trực tiếp, nến thật cho con AI (ai-live.js)
                      Được gọi: core, io, service  |  Cấm: DOM/window, fetch, Storage
                    │
                    ▼
  io/       (12 tệp)  Ranh giới ngoại vi: mỗi tệp đóng gói đúng một API trình duyệt/mạng
                      Được gọi: core, io           |  Cấm: DOM/window
                    │
                    ▼
  core/     (41 tệp)  Mô hình miền (candles/TailBuffer, context enums), vòng đời Scope (scope.js), hợp đồng động cơ AI thuần hàm (engine.js, scan-ai.js), bộ 100 bài kiểm định chuỗi 0/1 (bits.js và bits/), mật mã thuần hàm, cấu trúc dữ liệu (ds.js: Deque, TopKHeap, SpacingFilter, JobGraph) và thuật toán thuần hàm
                      Được gọi: core               |  Cấm: DOM, mạng, Storage, timer, Date.now, Math.random
```

## 2. Luồng thực thi chính

- **Khởi động nhanh & cổng đăng nhập**: `web/js/guard.js` xin sớm danh sách mô-đun (`modulepreload`) và `web/data/manifest.json` (`cache: 'no-cache'`), đồng thời bắt lỗi nạp mã đầu trang. `web/js/main.js` khởi tạo `AuthService` và `AuthGate`, khóa mặc định toàn bộ giao diện chính (`#view-match`) cho đến khi xác thực xong (PBKDF2-HMAC-SHA256 + HKDF-SHA256). Trong lúc người dùng nhập thông tin đăng nhập (khi không bị tạm khóa chống dò mật khẩu), `main.js` tải trước lười mô-đun `web/js/ui/match-screen.js` và gọi `prewarmMatchData()` để khởi tạo lười hai đối tượng `Pool` (`pool` và `reader` — chưa sinh luồng Web Worker thật cho tới khi chạy tác vụ đầu tiên), mở sẵn danh mục công khai `Store.open()`, chỉ mục bộ đệm máy, dựng `Feeds` và (khi không ở chế độ tiết kiệm dữ liệu/tab ẩn) làm nóng một lượt nến công khai `BTC/5m` mà tuyệt đối không đọc tùy chọn mã hóa `localStorage` và không chạm DOM giao diện chính. Ngay sau khi xác thực thành công, `bootMatchScreen()` tái sử dụng trực tiếp gói dữ liệu đã tải trước để dựng `MatchScreen` và kích hoạt `Live` gần như tức thì.
- **Nến trực tiếp (`LiveSample`)**: `web/js/service/live.js` hỏi Binance 2 giây/lần khi tab đang hiện, chia sẻ lượt hỏi giữa các tab qua `web/js/io/tabs.js` (Web Locks + BroadcastChannel), và dùng nến mới nhất trong kho khi mất mạng.
- **Ảnh chart & AI Quét ảnh (`PhotoSample` + `ScanChat`, tải lười)**: `web/js/ui/photo-sample.js`, `web/js/ui/scan-chat.js`, `web/js/core/scan-ai.js`, `web/js/ui/photo.js`, `web/js/ui/photo-marks.js`, `web/js/ui/editor.js` và `web/js/core/reader.js` chỉ tải khi người dùng mở chế độ Quét ảnh hoặc thả/dán ảnh. Phần đọc ảnh chạy trong worker riêng (`reader` pool), còn không gian hội thoại & suy luận AI chạy 100% cục bộ tại máy.
- **AI trên nến thật 5 và 15 phút (`ScanLive` → `AiLive`, tải lười thêm một gói)**: câu hỏi trong khung chat nhắc tới đồng hay khung thì `web/js/ui/scan-live.js` mới tải `web/js/service/ai-live.js` kèm bộ 100 bài `web/js/core/bits.js`. Phần này không có vòng hỏi sàn riêng: ở mục Quét ảnh, `MatchScreen` trỏ `Live` sang dãy nến AI cần, nên mỗi lúc trang vẫn chỉ hỏi một dãy. Nến mới đóng, hoặc sàn sửa nến vừa đóng, thì mới chấm lại, tính từng chặng 8 ms rồi nhường chỗ cho trang. `web/js/core/scan-live.js` viết câu trả lời; tỉ lệ đúng ghi trên thẻ là số đã đo trong `web/js/core/bits/record.js`.
- **Tìm 20 đoạn giống nhất**: `web/js/ui/finder.js` → `web/js/service/search.js` (mỗi dãy nối nến mới qua `Store.catchUp()`, còn có thể có gì mới thì mới hỏi sàn, xem mục 4.5) → `web/js/core/engine.js` (`resolveEngine`, mặc định `ohlc-hybrid-v1`) → `web/js/service/around.js` (13 tín hiệu bối cảnh cho mẫu trực tiếp) → `web/js/service/pool.js` → `web/js/worker.js` → `web/js/service/jobs.js` → `web/js/core/kernel.js` (WebAssembly SIMD, hoặc fallback JS `web/js/core/match.js` + `web/js/core/fft.js` cho kết quả giống hệt lời giải vét cạn `tests/oracle.js`) → `web/js/ui/results.js`.
- **Cập nhật phiên bản nguyên tử**: `tools/build-web.mjs --stamp` đóng gói `web/` sang `dist/` rồi gọi `tools/stamp.mjs` đóng dấu CSP, Trusted Types và mã băm SHA-256 từng tệp vào `index.html` và `sw.js` khi đăng GitHub Pages. `web/js/io/edition.js` chỉ đổi bản khi đã tải đủ 100% tệp đúng mã băm.

## 3. Quyền sở hữu dữ liệu trên máy người dùng

| Nơi lưu | Tên kho / tiền tố | Chủ sở hữu duy nhất | Nội dung & tính toàn vẹn |
|---|---|---|---|
| OPFS + Cache Storage | `'nen-blocks'` / `'nen'` | `web/js/io/blocks.js`, `web/js/service/shelf.js` | Khối nến `.bin` ưu tiên lưu OPFS (`FileSystemSyncAccessHandle` trong worker), tự lùi về Cache Storage `'nen'` (Safari ẩn danh), kiểm mã băm 64-bit mỗi lần đọc, dọn theo tầng nền (`1h > 5m > 1m`) + LFU/LRU; bản sao `manifest.json` nằm ở Cache Storage `'nen'` |
| Cache Storage | `'trang'` | `web/sw.js` | Trọn bộ tệp mã nguồn của một bản phát hành (kiểm SHA-256 từng tệp) |
| IndexedDB | `'nen'` (`tail`) | `web/js/io/db.js` qua `web/js/service/store.js` | Phần nến đã đóng nối thêm từ Binance sau mốc đóng kho tĩnh |
| `localStorage` | `nen.*` | `web/js/io/prefs.js` | Tùy chọn người dùng mã hóa AES-256-GCM (kiểm kiểu, AAD và phạm vi mỗi lần đọc) |
| `localStorage` | `nen._lock` | `web/js/io/vault.js` qua `web/js/service/auth.js` | Bộ đếm chống đoán mật khẩu và mốc khóa tạm (không chứa khóa phiên hay mật khẩu) |
| Bộ nhớ tab | `CryptoKey` phiên | `web/js/service/auth.js` | Khóa AES-256-GCM không thể xuất (`extractable: false`), tự xóa khi khóa/hết hạn |
| Bộ nhớ tab | `lines` (tối đa 40 mục) | `web/js/service/journal.js` | Sổ lỗi và thời gian từng chặng tìm kiếm; xóa trắng khi khóa, không gửi ra ngoài |

## 4. Quyết định kiến trúc cốt lõi (ADR tóm tắt)

1. **Zero-build static SPA (`web/`) + đóng gói sản xuất khi đăng Pages (`tools/build-web.mjs`)**: `web/` mở lên là chạy ngay không cần bước dựng lúc phát triển (tải đầu dưới 160 KB gzip theo `tests/moc.json`); khi đăng GitHub Pages, `esbuild` nén và tách gói `dist/` theo ngân sách 4 trụ cột trong `tests/moc.json` (pha mở cổng ≤ 68 KB gzip, pha vào màn chính ≤ 105 KB gzip, phân tích JS luồng chính ≤ 155 KB raw, mỗi gói tải lười ≤ 35 KB gzip, tổng gói ≤ 230 KB gzip, kèm đo Brotli và báo cáo phân rã `GITHUB_STEP_SUMMARY`), rút thời gian sẵn sàng trên 4G chậm từ 3,0 giây xuống 1,9 giây mà không phạt độ rõ ràng của mã nguồn thô `web/`.
2. **Nén nhị phân rANS + Kim tự tháp Khung nền 3 tầng `FORMAT = 2` (`1m + 5m + 1h`) + WASM SIMD (`tools/kernel/scan.c`)**: giữ nguyên lõi nén rANS ~22 bit/nến vốn nhỏ hơn brotli/zstd/pcodec/OpenZL trên dữ liệu OHLC và giải nén 18,6 triệu nến/giây, đồng thời chỉ lưu 3 khung nền (`1m`, `5m`, `1h` = 125 tệp, 79,6 MB, trung bình 15,07 bit/nến trên cả 42,27 triệu nến) và gộp không mất mát 12 khung còn lại bằng nhân WASM SIMD (kèm đường dự phòng JavaScript khớp tuyệt đối). Các gói nhị phân bất biến (khối nến nền và bộ ảnh kiểm định) được tách khỏi Git lên GitHub Releases, ghim mã SHA-256 trong `tools/assets.json` và tải qua `tools/assets.mjs`.
3. **Một điểm ra mạng duy nhất (`web/js/io/binance.js`)**: luật timeout 8 giây, kiểm tra tính hợp lệ từng nến (`parseKlines`) và nghỉ 60 giây khi bị 418/429 áp dụng đồng bộ cho mọi luồng và mọi tab.
4. **Tách chính sách phát hành (`tools/stamp.mjs`) và máy chủ tự lưu trữ (`tools/serve.mjs`)**: GitHub Pages dùng CSP meta + `web/sw.js`; tự chạy qua `tools/serve.mjs` hỗ trợ TLS 1.3 + `X25519MLKEM768` (`tools/tls.mjs`), chặn path traversal/symlink, timeout chống treo kết nối và tùy chọn bật CSP qua `SERVE_CSP`.
5. **Dãy nào chưa thể có gì mới thì khỏi hỏi sàn (`Store.catchUp()` trong `web/js/service/store.js`)**: một dãy chỉ được khỏi hỏi khi đã so được giờ với sàn, số nến đã đóng khớp giờ sàn lúc này, và nến cuối là số chốt: lấy sau giờ đóng ít nhất `FINAL_MS` (60 giây), trong câu trả lời có cả nến kế tiếp. Thiếu một điều thì hỏi; hỏi hỏng thì mốc cũ giữ nguyên nên lượt sau hỏi lại; mẫu ảnh luôn hỏi đủ. Dãy khỏi hỏi thì bỏ nến đang chạy cũ. Ngày nhiều nến đóng nhất ở khung 5 phút còn 3.453 lời gọi thay vì 18.720 (trần trong `tests/moc.json`), và `tests/asks.test.js` so từng con số với cách hỏi đủ. Không dùng WebSocket: phải nối thêm một địa chỉ ngoài, trái luật 1.
6. **Nhân Rust Edition 2024 dạng Modular Monolith + Hexagonal Core + Vertical Slice (`tools/kernel/rust/`)**: giữ một crate duy nhất `minhno1-kernel` (0 phụ thuộc ngoài, `#![no_std]` trên `wasm32`) thay vì tách Cargo Workspace đa crate để không làm phình manifest và giữ nguyên bất biến khóa `tools/kernel/rust/Cargo.lock` của cổng `tools/kernel/rust_agent_gate.py`. Bên trong tách rạch ròi lõi miền thuần `#![forbid(unsafe_code)]` (`tools/kernel/rust/src/types.rs`) khỏi tầng nền SIMD/trạng thái (`simd.rs`, `state.rs`), 6 lát cắt dọc (`fft_wasm.rs`, `fold_wasm.rs`, `codec_wasm.rs`, `chunk_wasm.rs`, `brief_wasm.rs`, `sieve_wasm.rs`) và vỏ 11 điểm xuất ABI duy nhất (`abi.rs`), cưỡng chế bằng fitness tests phụ thuộc một chiều + trần 500 dòng/tệp trong `tests/kernel.test.js` và SAST đệ quy trong `tools/kernel/rust-build.mjs`.

## 5. Nền móng mở rộng thành công cụ AI độc quyền

- **Tách điều phối khỏi thuật toán (`web/js/core/engine.js`)**: `service/search.js` và `service/jobs.js` chỉ gọi qua giao diện bất biến `AnalysisEngineSpec` và sổ đăng ký `createEngineRegistry()` / `resolveEngine(engineId)`. Khi bổ sung mô hình AI độc quyền mới (embedding chuỗi thời gian, chấm điểm đa nhân tố, mô hình chạy WebAssembly/WebGPU nội bộ), chỉ cần đăng ký động cơ mới trong tầng `core/` mà không phải sửa đường ống worker, lưu trữ hay giao diện.
- **Đặc trưng chuẩn hoá không nhìn trước (`extractFeatures`)**: Mọi đoạn OHLC đều trích xuất được vector đặc trưng 6 chiều bất biến tỷ lệ (`netReturn`, `meanBodyRatio`, `upperWickRatio`, `lowerWickRatio`, `efficiencyRatio`, `relativeVolatility`) có kiểm định số hữu hạn tuyệt đối, bảo đảm đầu vào sạch cho huấn luyện/suy luận ngoại tuyến và đánh giá hồi quy.
- **Khả năng đối chứng & nâng cấp không suy thoái**: Mỗi `SearchResult` mang theo siêu dữ liệu bất biến `engine` (`id`, `version`, `schema`, `accelerated`, `candidatesScanned`, `hitsReturned`, `featureDims`), kết hợp khóa bộ đệm worker theo `engineId`, cho phép chạy so sánh A/B nhiều động cơ song song trên cùng bộ kiểm chứng `tests/oracle.js` và `tests/moc.json`.

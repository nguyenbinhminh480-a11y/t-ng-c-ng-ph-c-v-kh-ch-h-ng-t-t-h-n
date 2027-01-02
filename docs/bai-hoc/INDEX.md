# Mục lục Sổ bài học (`minhno1`)

Tách từ `docs/bai-hoc.md` theo 7 chuyên đề để cả người và AI chỉ nạp đúng vùng bài học liên quan.
Quy ước không đổi: mọi mục dưới `## Đã sai, giờ có bài canh` phải kèm tên bài canh có thật trong `tests/`; mọi mục dưới `## Đã thử, không ăn thua` phải kèm số đo thực tế.

## Danh sách 7 chuyên đề

| Tệp chuyên đề | Nội dung chính | Đã sai | Đã thử | Bẫy thử | Phạm vi |
| --- | --- | ---: | ---: | ---: | --- |
| [auth-crypto.md](auth-crypto.md) | Xác thực, mật mã & kho cài đặt | 12 | 0 | 2 | PBKDF2/HKDF/AES-GCM, màn đăng nhập, tự khoá phiên, khoá giữa các tab, lỗi cài đặt localStorage. |
| [codec-wasm.md](codec-wasm.md) | Codec nhị phân, nhân WASM & thuật toán khớp | 28 | 17 | 2 | Định dạng tệp nến, biên số nguyên 32-bit, WebAssembly SIMD, vét cạn 20 đoạn, điểm số & 13 tín hiệu bối cảnh, bộ 100 bài kiểm định chuỗi 0/1. |
| [reader.md](reader.md) | Bộ đọc nến từ ảnh chart | 47 | 21 | 1 | San nền, trục giá, vạch giá, cột khối lượng, râu/thân, vùng khoanh, mảng tô, chữ/nhãn và hiệu năng đọc ảnh. |
| [sync-binance.md](sync-binance.md) | Đồng bộ Binance, kho nến & trực tiếp | 26 | 2 | 6 | Store, Feed, Binance API, rate limit, bảo trì, TailBuffer, IndexedDB quota, seam Bitstamp/Binance, pipeline Python. |
| [worker-sw.md](worker-sw.md) | Worker pool, Service Worker & CSP | 14 | 3 | 2 | Pool worker, dự phòng luồng chính, cập nhật SW, CSP trong worker, preload danh mục, vòng đời gói. |
| [ui-a11y.md](ui-a11y.md) | Giao diện, Canvas 2D & tiếp cận WCAG | 28 | 2 | 7 | Tiếp cận bàn phím/WCAG 1.4.4/forced-colors, vuốt/zoom di động, vẽ Canvas khít pixel, editor/loupe, chống giật layout. |
| [ci-toolchain.md](ci-toolchain.md) | CI, chuỗi công cụ, đóng gói & bẫy kiểm thử | 12 | 10 | 11 | package-lock, ngân sách gói/tải trang, TypeScript/Oxlint/esbuild, chặn ảnh kho, Safari/Playwright E2E và bẫy chạy thử. |

Tổng cộng: **253 mục** (167 bài canh, 55 hướng đã loại, 31 bẫy chạy thử), gồm trọn sổ gốc và những mục thêm về sau.

## Cách dùng nhanh

- Trước khi sửa nhân giải mã, WASM, điểm số, thuật toán khớp hoặc bộ 100 bài kiểm định (`bits.js`) → đọc [codec-wasm.md](codec-wasm.md).
- Trước khi sửa bộ đọc nến từ ảnh chart → đọc [reader.md](reader.md).
- Trước khi đụng tới đăng nhập, PBKDF2/HKDF/AES-GCM, `prefs.js`, khoá phiên → đọc [auth-crypto.md](auth-crypto.md).
- Trước khi sửa `store.js`, `live.js`, `binance.js`, `build.py`/`verify.py` → đọc [sync-binance.md](sync-binance.md).
- Trước khi sửa `pool.js`, `worker.js`, `sw.js`, CSP → đọc [worker-sw.md](worker-sw.md).
- Trước khi sửa giao diện, Canvas 2D, `style.css`, WCAG, `Scope` → đọc [ui-a11y.md](ui-a11y.md).
- Trước khi sửa CI, `build-web.mjs`, `moc.json`, hooks hoặc test E2E → đọc [ci-toolchain.md](ci-toolchain.md).

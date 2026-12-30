# ADR-004: Kiểm định TLS 1.3, SAST đầu ra, Service Worker và đóng gói fail-closed

## Bối cảnh

Vì trang tĩnh chạy hoàn toàn phía khách và xử lý ảnh biểu đồ riêng tư, bất kỳ lỗ hổng nào ở bước đóng gói (`dist/`), Service Worker (`web/sw.js`), CSP/Trusted Types hay kênh truyền TLS khi phát hành đều ảnh hưởng trực tiếp tới bảo mật người dùng.

## Quyết định

1. **Đóng gói fail-closed (`tools/build-web.mjs`):** Mọi bản đóng gói đều đi qua quét SAST đầu ra (`tools/sast.mjs` và các mô-đun con trong `tools/sast/`), kiểm an toàn HTML/CSS/JS/SW/manifest (`tools/build-web/safety.mjs`) và kiểm ngân sách 4 trụ cột (`tools/build-web/budget.mjs`). Bất kỳ 1 cảnh báo nào đều làm dừng build.
2. **An toàn Service Worker (`web/sw.js`):** Khi sao chép `Response` bằng `new Headers(...)`, bắt buộc xoá `content-encoding`, `content-length`, `transfer-encoding` để tránh lỗi giải nén kép/cắt cụt trên trình duyệt; mọi tra cứu `MANIFEST[...]` phải đi qua `Object.hasOwn`.
3. **Kiểm định TLS 1.3 mặc định không bỏ qua lỗi:** `.github/workflows/pages.yml` chạy `tools/tls.mjs` (tách thành `tools/tls/cert.mjs`, `tools/tls/probe.mjs`, `tools/tls/report.mjs`) ở chế độ fail-closed, cấm đặt `continue-on-error: true`.
4. **Cấm gọi shell qua chuỗi trong `tools/`:** Mọi công cụ Node trong `tools/` chỉ dùng `execFile`/`execFileSync` kèm mảng tham số, cấm `exec`/`execSync`.

## Hậu quả & điều cấm sửa bậy

- Không tắt SAST, không thêm `continue-on-error` vào bước kiểm định TLS, không nới CSP cho tên miền ngoài `'self'` và `https://data-api.binance.vision`.
- Không bỏ xoá 3 header nén khi chỉnh sửa `web/sw.js` (bị Cổng 5 trong `tools/hooks/gates.mjs` chặn ngay khi sửa tệp).

## Bài canh

- `tests/tls.test.js`, `tests/toolchain.test.js`, `tests/rules.test.js`, `tests/hooks.test.js`.

# ADR-001: Xác thực PBKDF2+HKDF, két AES-256-GCM và khoá phiên fail-closed

## Bối cảnh

Ứng dụng `minhno1` là ứng dụng web 100% tĩnh (không có máy chủ xác thực phía sau), nhưng vẫn cần cổng bảo vệ truy cập cục bộ và bảo vệ dữ liệu cài đặt người dùng lưu trên `localStorage` khỏi bị đọc/sửa lén dạng rõ.

## Quyết định

1. **Tách đôi khóa dẫn xuất:** Mật khẩu đi qua PBKDF2-SHA-256 (600.000 vòng) rồi dẫn xuất hai khoá độc lập bằng HKDF-SHA-256 (nhãn mục đích riêng): một nhánh sinh verifier để so sánh hằng thời gian (`timingSafeEqual` trong `web/js/core/auth.js`), nhánh còn lại sinh khoá phiên AES-256-GCM không thể xuất (`extractable: false`) trong `web/js/io/vault.js`.
2. **Bí mật sản xuất không bao giờ vào mã nguồn:** Kho công khai chỉ chứa tài khoản giả lập; bản sản xuất bơm `AUTH_SALT_HEX` và `AUTH_VERIFIER_HEX` (kiểm định hex chặt) qua Secrets tại `.github/workflows/pages.yml` và `tools/make-auth.mjs`.
3. **Fail-closed mặc định trên `prefs.js`:** Trước khi `unlock(key)`, mọi thao tác đọc/ghi tuỳ chọn đều từ chối đọc/ghi bản rõ. Dữ liệu mã hoá dùng IV 96-bit ngẫu nhiên mới mỗi lần ghi và gắn tên khoá làm AAD chống tráo khoá.
4. **Khoá phiên sạch và đồng bộ đa tab:** Khi khoá hoặc đăng xuất, `AuthService` xoá khoá phiên đồng bộ ngay lập tức, xả hàng đợi ghi, phát tín hiệu đa tab qua `web/js/io/tabs.js`, và `AuthGate` kích hoạt DOM guard chống ẩn màn chắn hay chèn `<style>`.

## Hậu quả & điều cấm sửa bậy

- Không "rút gọn" `timingSafeEqual` thành so sánh chuỗi `===` (mở lỗ hổng timing side-channel).
- Không hạ số vòng PBKDF2, không dùng cùng một khoá cho cả verifier lẫn AES-GCM, không bật `extractable: true`.
- Không tự ý xoá im lặng bản mã hỏng trong `localStorage`; phải giữ nguyên và phát cảnh báo minh bạch.
- Không kiểm tra mật mã bằng `.includes()` trên chuỗi ciphertext Base64 (`SCAR-AUTH-01`); luôn kiểm giải mã vòng tròn.

## Bài canh

- `tests/auth-vault.test.js`, `tests/auth-lock.test.js`, `tests/auth-wipe.test.js`, `tests/auth-gate.test.js`, `tests/auth-boot.test.js`, `tests/auth-boot-race.test.js`, `tests/rules.test.js`.

---
name: auth-vault-tls
description: Dùng khi sửa xác thực, mật mã PBKDF2/HKDF/AES-256-GCM, kho cài đặt mã hóa vault/prefs, khóa phiên đa tab hoặc chứng chỉ TLS 1.3 PQC trong minhno1.
---

# Quy trình Bảo vệ Xác thực, Vault & TLS 1.3 PQC (`minhno1`)

Trước khi chạm bất kỳ tệp nào thuộc `web/js/core/auth.js`, `web/js/service/auth.js`, `web/js/io/vault.js`, `web/js/io/prefs.js` hoặc `tools/tls/cert.mjs`:

1. **Đọc ngữ cảnh bắt buộc:** `docs/adr/ADR-001-auth-vault-lock.md`, `docs/adr/ADR-004-tls-sast-fail-closed.md`, `docs/bai-hoc/auth-crypto.md` và thẻ `@scar` đầu tệp mục tiêu.
2. **Bất biến Cổng 11 (Anti-Downgrade — cấm hạ cấp dù trong test):**
   - `AUTH_ITERATIONS >= 600_000`, `IV_BYTES >= 12`, `MAX_FAILS <= 5`.
   - Khóa AES-256-GCM bắt buộc `extractable: false`, giữ `timingSafeEqual` và xóa đệm `passBytes.fill(0)` trong `finally`.
   - TLS giữ `TLS_MIN_VERSION = 'TLSv1.3'`, `MIN_RSA_BITS >= 3072`, nhóm PQC `X25519MLKEM768`.
3. **Bẫy `SCAR-AUTH-01` (Cổng 7):** Cấm kiểm tra mật mã bằng `.includes()` trên bản mã AES-GCM; luôn giải mã vòng tròn để xác minh tính toàn vẹn và từ chối khi sai khóa/IV/tag.
4. **Nghiệm thu tối thiểu:**
   - `node --test tests/auth-vault.test.js tests/tls.test.js tests/gate-canaries.test.js`
   - `node tools/affected.mjs --agent && npm run fast`

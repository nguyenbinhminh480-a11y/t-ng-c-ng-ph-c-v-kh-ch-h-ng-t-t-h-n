# Mục lục Quyết định Kiến trúc (ADR) — minhno1

Thư mục này lưu lại lý do thiết kế của các cơ chế bảo mật và kiến trúc lõi để ngăn mọi lập trình viên hay AI về sau "dọn gọn quá tay" làm thủng bất biến của hệ thống. Trước khi sửa bất kỳ tệp trọng yếu nào, hãy đọc ADR tương ứng.

| Mã | Chủ đề | Phạm vi bảo vệ |
|---|---|---|
| [ADR-001](ADR-001-auth-vault-lock.md) | Xác thực PBKDF2+HKDF, két AES-256-GCM và khoá phiên | `web/js/core/auth.js`, `web/js/io/vault.js`, `web/js/io/prefs.js`, `web/js/service/auth.js`, `web/js/ui/auth-gate.js` |
| [ADR-002](ADR-002-four-layer-zero-build.md) | Kiến trúc 4 tầng một chiều, 0 thư viện runtime & 0 bước dựng khi phát triển | `web/js/`, `web/index.html`, `tools/build-web.mjs` |
| [ADR-003](ADR-003-codec-wasm-parity.md) | Khớp tuyệt đối 20 đoạn giống nhất giữa JS, C WASM, Rust WASM và Python | `web/js/core/codec.js`, `web/js/core/kernel.js`, `tools/kernel/`, `tools/build.py` |
| [ADR-004](ADR-004-tls-sast-fail-closed.md) | Kiểm định TLS 1.3, SAST đầu ra và đóng gói fail-closed | `tools/sast.mjs`, `tools/tls.mjs`, `tools/build-web.mjs`, `web/sw.js` |
| [ADR-005](ADR-005-ai-native-mechanical-gates.md) | Hàng rào cơ học AI-Native: Ratchet LOC, Anti-Tampering và 12 cổng | `tools/arch-guard.mjs`, `tools/arch-baseline.json`, `tools/hooks/gates.mjs` |

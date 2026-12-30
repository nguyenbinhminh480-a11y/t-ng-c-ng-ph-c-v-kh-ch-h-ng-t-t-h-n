# ADR-005: Hàng rào cơ học AI-Native (10 cổng, Ratchet LOC, Named Exports & Arch Map)

## Bối cảnh

Quy tắc kiến trúc chỉ viết bằng văn bản sẽ bị trôi khi hội thoại dài hoặc khi đổi thế hệ AI Agent. Trước đây nhiều tệp kiểm thử (tệp kiểm thử auth cũ 2.453 dòng), công cụ (`tools/kernel/rust_agent_gate.py` 1.400 dòng) và tệp khai báo kiểu (`types/domain.d.ts` 1.131 dòng) phình to dần, làm tăng bán kính ảnh hưởng và giấu trạng thái dùng chung giữa các bài kiểm thử.

## Quyết định

1. **Ratchet LOC & Named Exports (`tools/arch-guard.mjs` + `tools/arch-baseline.json`):** Khoá trần cứng cho mọi tệp mới (`web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`), cấm tệp cũ tăng dù chỉ 1 dòng (tự siết khi giảm xuống `<= trần`), và cấm `export default` trên `web/js/` và `tools/` để AST/LSP truy vết 100% call-site.
2. **Test Anti-Tampering & Fuzzing lõi:** Cấm tuyệt đối lệnh bỏ qua/cô lập test toàn `tests/` (JS/Python), cấm giảm `assert.*` trên tệp bảo mật/bất biến, và duy trì fuzzing tất định tại `tests/fuzz-core.test.js`.
3. **Bản đồ tự sinh, Blast Radius & `--format=json`:** `tools/arch-map.mjs` (`npm run map`) tính trực tiếp từ mã nguồn toàn bộ exports, phụ thuộc trực tiếp/bắc cầu, thẻ `@scar`, ADR và lệnh test khuyến nghị (`--impact <tệp>`). Các cổng `tools/arch-guard.mjs`, `tools/arch-map.mjs`, `tools/check.mjs`, `tools/tls.mjs` và `tools/kernel/rust_agent_gate.py` đều hỗ trợ `--format=json`.
4. **Cưỡng chế 10 cổng tại mọi điểm chạm:** Bao gồm Cổng 10 (`MINHNO1_SCOPE_FILES` — chặn sửa lan ngoài phạm vi đặc tả khi được kích hoạt), kiểm kiểu `.d.ts` tức thời trong `tools/hooks/file-check.mjs`, Stop hook `tools/hooks/stop-gate.mjs` và `tests/rules.test.js` trên mọi `npm test` / CI.
5. **Không thêm phụ thuộc ngoài:** Toàn bộ hàng rào viết bằng Node.js chuẩn kết hợp TS 7, Oxlint và Ruff sẵn có để tuân thủ Luật 5.

## Hậu quả & điều cấm sửa bậy

- Cấm thêm tệp mới vào `tools/arch-baseline.json`, cấm nới trần `caps.*` và cấm dùng `export default` trong `web/js/` hoặc `tools/`.
- Mọi lỗi phình tệp phải giải quyết bằng cách tách mô-đun theo miền/chủ đề thay vì xin ngoại lệ.

## Bài canh

- `tests/arch-guard.test.js`, `tests/fuzz-core.test.js`, `tests/rules.test.js`, `tests/hooks.test.js`.

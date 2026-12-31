# ADR-005: Hàng rào cơ học AI-Native (12 cổng, Proof-Carrying Escalation & Canaries)

## Bối cảnh

Quy tắc kiến trúc chỉ viết bằng văn bản sẽ bị trôi khi hội thoại dài hoặc khi đổi thế hệ AI Agent. Trước đây nhiều tệp kiểm thử (tệp kiểm thử auth cũ 2.453 dòng), công cụ (`tools/kernel/rust_agent_gate.py` 1.400 dòng) và tệp khai báo kiểu (`types/domain.d.ts` 1.131 dòng) phình to dần; đồng thời cần chống AI "ăn gian" (Reward Hacking: tự nới ngân sách hoặc hạ cấp mật mã/TLS) và tự kiểm chính bộ gác cổng khi AI bảo trì cổng.

## Quyết định

1. **Ratchet LOC & Named Exports (`tools/arch-guard.mjs` + `tools/arch-baseline.json`):** Khoá trần cứng cho mọi tệp mới (`web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`), cấm tệp cũ tăng dù chỉ 1 dòng (tự siết khi giảm xuống `<= trần`), và cấm `export default` trên `web/js/` và `tools/` để AST/LSP truy vết 100% call-site.
2. **Tách đôi Bất biến Vật lý vs. Năng lực & Proof-Carrying Escalation (`tools/capacity.json` + `tools/proof-gate.mjs`):** Khoá cứng `invariants` (`peak_ram_mb <= 100`, `boot_shell_gzip_kb <= 68`, `lazy_chunk_gzip_kb <= 35`, `chunk_stream_mb <= 4`, tham số mật mã/TLS). Chỉ cho phép nâng `capacity.*` khi có `MINHNO1_SCALE_TARGET`, không vượt `max_step_ratio` (Anti-Boiling-Frog) và kèm bằng chứng thực nghiệm trong `escalations[]` + `tests/scale-proof.test.js`.
3. **Cổng 11 & Cổng 12 — Crypto Anti-Downgrade, Khóa Manifest & Bí mật:** Cấm AI tự hạ `AUTH_ITERATIONS < 600_000`, `IV_BYTES < 12`, `MAX_FAILS > 5`, bật `extractable: true`, bỏ `timingSafeEqual`/`passBytes.fill(0)`, hoặc hạ `TLS_MIN_VERSION`/`MIN_RSA_BITS`/`PQC_ONLY_GROUP` (Cổng 11); khóa toàn bộ 8 manifest dependency (`ALLOW_DEPENDENCY_EDIT=1`), chặn đọc `.env`/`printenv` và khóa test bất biến qua `MINHNO1_LOCK_TESTS=1` / `.cache/agent/task-spec.json` (Cổng 7 & Cổng 12).
4. **Bản đồ tự sinh, Blast Radius & `--agent`/`--format=json`:** `tools/arch-map.mjs` (`npm run map`) tính trực tiếp exports, phụ thuộc trực tiếp/bắc cầu, `@scar`, ADR và lệnh test khuyến nghị (`--impact <tệp>`). Toàn bộ cổng hỗ trợ `--format=json` và `--agent`.
5. **Adversarial Canary Meta-Tests (`tests/gate-canaries.test.js`) & Fuzzing (`tests/fuzz-core.test.js`):** Mọi sửa đổi lên hệ 12 cổng chỉ đạt khi 0% báo oan trên kho thật VÀ bắt sống 100% mẫu mã phá hoại đối kháng.

## Hậu quả & điều cấm sửa bậy

- Cấm thêm tệp mới vào `tools/arch-baseline.json`, cấm nới `tests/moc.json` hoặc `tools/capacity.json -> invariants`, cấm tắt/giảm `assert.*` trên tệp kiểm thử bảo mật và chim hoàng yến.
- Toàn bộ hàng rào viết bằng Node.js chuẩn + TS 7/Oxlint/Ruff sẵn có (0 phụ thuộc ngoài theo Luật 5).

## Bài canh

- `tests/gate-canaries.test.js`, `tests/scale-proof.test.js`, `tests/arch-guard.test.js`, `tests/fuzz-core.test.js`, `tests/rules.test.js`, `tests/hooks.test.js`.

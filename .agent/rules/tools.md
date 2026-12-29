---
generated_from: tools/AGENTS.md
trigger: glob
globs:
  - "tools/**/*"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Công cụ xây dựng & kiểm định (`tools/`)

Kịch bản Node.js (`.mjs`), Python (`.py`) và nhân C/WASM (`tools/kernel/scan.c`).

## Kỷ luật bảo mật & công cụ
- Cấm đường tắt né kiểm tra (`@ts-*`, `as any`, `*-disable`, `# noqa`, `NOLINT`, `catch {}`).
- Cấm `exec` / `execSync` trong `tools/**/*.mjs`; chỉ dùng `execFile` / `execFileSync` kèm mảng tham số.
- Cấm dùng `/tmp`; dùng thư mục scratch ngoài repo và dọn sạch sau khi chạy.
- Python kiểm biên bằng ngoại lệ thật (`ValueError`, `RuntimeError`), không dựa vào `assert` dưới `python3 -O`.

## Bất biến bắt buộc
- `build-web.mjs`: xuất tất định, SAST đầu ra, bơm `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX` từ env (kiểm chặt hex), canh 4 trụ cột `tests/moc.json`.
- `sync-agents.mjs`: nguồn duy nhất từ 7 `AGENTS.md`, có `--check`, cấm sinh chú thích HTML.
- `hooks/`: 4 lõi (`gates.mjs`, `image-guard.mjs`, `bash-guard.mjs`, `file-check.mjs`), 8 cổng bất biến + chặn ảnh/MCP, `< 200 ms`.
- `kernel/scan.c`: `-std=gnu17 -Wall -Wextra -Werror`, đạt `node tools/kernel/build.mjs --audit`.
- `kernel/rust/`: Edition 2024 (`0` phụ thuộc ngoài, `0` Relaxed SIMD, tái lập từng byte); chạy cổng v4 qua `just -f tools/kernel/justfile agent-p1|agent-p3|agent-bench|agent-miri|agent-abort` (hỗ trợ Ticket 7 dòng `kind: fix+improve | fix | hygiene | opt | fix+opt`, xem `.claude/skills/bao-tri-rust-2024/SKILL.md`).

## Bẫy hay gặp
- `stamp.mjs` phải loại trừ `AGENTS.md` và `.map` khỏi `FILES`.
- Không ghi nguyên văn chuỗi đường tắt bị cấm trong `tools/hooks/*.mjs`.
- Tra `docs/bai-hoc/ci-toolchain.md`.

## Kiểm định
- `node tools/typecheck.mjs && node tools/sync-agents.mjs --check && node tools/check.mjs oxlint bundle`

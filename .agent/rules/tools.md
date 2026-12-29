---
generated_from: tools/AGENTS.md
trigger: glob
globs:
  - "tools/**/*"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Công cụ xây dựng & kiểm định (`tools/`)

Kịch bản Node.js (`.mjs`), Python (`.py`) và nhân C/Rust WASM (`tools/kernel/`).

## Kỷ luật bảo mật & công cụ
- Cấm đường tắt né kiểm tra (`@ts-*`, `as any`, `*-disable`, `# noqa`, `NOLINT`, `catch {}`).
- Cấm `exec`/`execSync` trong `tools/**/*.mjs`; chỉ dùng `execFile`/`execFileSync` kèm mảng tham số.
- Cấm `/tmp`; dùng thư mục scratch ngoài repo rồi dọn sạch.
- Python kiểm biên bằng `ValueError`/`RuntimeError`, không dựa vào `assert` dưới `python3 -O`.

## Bất biến bắt buộc
- `build-web.mjs`: xuất tất định, SAST đầu ra, bơm `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX` (hex chặt), canh `tests/moc.json`.
- `sync-agents.mjs`: 1 nguồn từ 7 `AGENTS.md`, có `--check`, cấm chú thích HTML.
- `hooks/`: 4 lõi (`gates`, `image-guard`, `bash-guard`, `file-check`), 8 cổng + chặn ảnh/MCP, `< 200 ms`.
- `kernel/scan.c`: `-std=gnu17 -Wall -Wextra -Werror`, đạt `kernel/build.mjs --audit`.
- `kernel/rust/`: Edition 2024, 0 crate/Relaxed SIMD; cổng v4 `rust_agent_gate.py`/`justfile` (Self-Discover 1-Shot, skill `bao-tri-rust-2024`).

## Bẫy hay gặp
- `stamp.mjs` phải loại trừ `AGENTS.md` và `.map` khỏi `FILES`.
- Không ghi nguyên văn chuỗi đường tắt bị cấm trong `tools/hooks/*.mjs`.
- Tra `docs/bai-hoc/ci-toolchain.md`.

## Kiểm định
- `node tools/typecheck.mjs && node tools/sync-agents.mjs --check && node tools/check.mjs oxlint bundle`

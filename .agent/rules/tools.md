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
- `hooks/`: `gates`, `arch-guard`, `proof-gate`, `arch-map`, `image-guard`, `bash-guard`, `file-check` — 11 cổng (`<= 400` dòng, Named Exports, Scope Guard, Crypto Anti-Downgrade), `< 200 ms`.
- `kernel/scan.c`: `-std=gnu17 -Wall -Wextra -Werror`, đạt `tools/kernel/build.mjs --audit`.
- `kernel/rust/`: Edition 2024, 0 crate/Relaxed SIMD; cổng `tools/kernel/rust_agent_gate.py`/`justfile` (skill `bao-tri-rust-2024`).

## Bẫy hay gặp
- `stamp.mjs` phải loại trừ `AGENTS.md` và `.map` khỏi `FILES`.
- Không ghi nguyên văn chuỗi đường tắt bị cấm trong `tools/hooks/`.
- Tra `docs/bai-hoc/ci-toolchain.md` và `docs/adr/ADR-005-ai-native-mechanical-gates.md`.

## Kiểm định
- `npm run fast && node tools/check.mjs bundle`

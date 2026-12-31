# Thiết kế Hoàn thiện Kiến trúc Lean 2026 Stack Chuyên biệt cho `minhno1`

Ngày: 2026-12-30
Cơ sở mã nguồn kiểm chứng: commit `f52476d` (`nguyenbinhminh480-a11y/t-ng-c-ng-ph-c-v-kh-ch-h-ng-t-t-h-n`)
Phương án đã chọn: **Phương án A — Tinh gọn thực chiến cho 1 phiên làm việc tuần tự, xoay vòng tự do cả 4 Harness** (Claude Code, Antigravity, Cursor, Codex CLI)

---

## 1. Mục đích, Hiện trạng thực tế & Lý do hiệu chỉnh

`minhno1` là ứng dụng web **100% tĩnh**, **0 thư viện runtime**, **0 bước dựng khi phát triển**, chạy trên 4 ngôn ngữ (JS ESM + TS `^7.1.2` 6 môi trường, Python 3.13/Ruff `py312`, nhân C `gnu17` WASM SIMD128, nhân Rust Edition 2024 `0 crate ngoài`). Kho mã đã có nền tảng Tầng 1–3 mạnh: 11 cổng cơ học (`tools/hooks/gates.mjs`, `tools/arch-guard.mjs`, `tools/proof-gate.mjs`), 4 lớp chuyển đổi hook đa Harness, `tools/arch-map.mjs` (`< 100 ms`), 13/13 Chim hoàng yến (`tests/gate-canaries.test.js`), 234 bài học tại `docs/bai-hoc/INDEX.md` và 5 ADR.

### Nhịp làm việc mục tiêu
- **1 agent / 1 phiên tại một thời điểm** (không chạy song song nhiều agent trên nhiều worktree cùng lúc).
- **Xoay vòng tự do giữa 4 Harness** (Claude Code, Antigravity, Cursor, Codex CLI) theo từng ngày hoặc ngay giữa một tác vụ.

Hệ quả kiến trúc trực tiếp:
1. **Lõi chung 100% Node ESM (`tools/hooks/`, `tools/*.mjs`, `.githooks/`) + Adapter mỏng:** Mọi nâng cấp bảo mật, tiết kiệm token, ngắt mạch và báo cáo PR phải nằm ở lõi chung, không khóa chết vào tính năng riêng của 1 Harness.
2. **Bàn giao xuyên Harness không tốn token (`.cache/agent/task-spec.json`):** Khi đổi công cụ giữa chừng (ví dụ từ Claude Code sang Antigravity hoặc Codex CLI), Harness kế tiếp tự đọc cùng một tệp đặc tả ngắn (`< 40` dòng, nằm ngoài Git) để kế thừa nguyên vẹn phạm vi sửa, danh sách test được phép chạm, bất biến bảo vệ và lệnh nghiệm thu — không cần giải thích lại và không cần daemon bộ nhớ ngoài.
3. **Cắt bỏ toàn bộ hạ tầng đa-agent & plugin thừa:** Không dựng `locks.json`, GitHub Merge Queue, `janitor-weekly.mjs` (Batch API), 15 ca Agent Canary Eval và loại bỏ các plugin xung đột trong 9 ảnh tham khảo.

### 6 điểm lệch & ràng buộc cứng đã kiểm chứng trực tiếp từ mã nguồn (`f52476d`)

| Điểm kiểm chứng | Thực trạng đo trực tiếp trong kho | Tác động bắt buộc lên thiết kế |
| --- | --- | --- |
| Trần LOC `tools/hooks/gates.mjs` | **378 / 400 dòng** (chỉ còn 22 dòng dư) | Cấm nhồi thêm Cổng 12 + Cổng 7 mở rộng + đọc `task-spec.json` trực tiếp vào `gates.mjs`; bắt buộc tách `tools/hooks/task-spec.mjs` và `tools/hooks/policy-gates.mjs`. |
| Trần LOC `tools/arch-guard.mjs` | **387 / 400 dòng** (chỉ còn 13 dòng dư) | Mọi logic xuất `--agent` JSON gọn đặt vào hàm dùng chung `tools/agent-report.mjs` thay vì phình `arch-guard.mjs`. |
| Trần dung lượng `AGENTS.md` | **5.023 / 5.120 byte** (`tests/rules.test.js` khóa `< 5 KB`, chỉ còn 97 byte dư) | Không phình `AGENTS.md`; cập nhật cực gọn ("11 cổng → 12 cổng", thêm `--agent`) và đặt quy trình chi tiết vào Skill / `docs/FEATURE_BLUEPRINT.md`. |
| Dùng chung `file-check.mjs` với `git-pre-commit.mjs` | `tools/hooks/git-pre-commit.mjs` gọi trực tiếp `checkEditedFile()` | `checkEditedFile()` bắt buộc có tham số `{ autofix?: boolean }` (mặc định `false`): bật `autofix: true` chỉ tại `PostToolUse` / `afterFileEdit`, giữ `autofix: false` tại `git-pre-commit.mjs` để không làm bẩn working tree giữa lúc commit. |
| Nợ bánh cóc `tools/arch-baseline.json` | Chỉ còn **13 tệp / 1.028 dòng dư** (`web/js/core/match.js` đã tách xong ở commit `2a16159`) | Nợ sản xuất/công cụ thực tế chỉ còn **6 tệp**: 4 tệp `web/js` dư 150 dòng (`store.js` 479, `photo.js` 437, `match-screen.js` 422, `editor.js` 412) + 2 tệp `tools` dư 90 dòng (`image-guard.mjs` 453, `serve.mjs` 437). |
| Nguồn số liệu Telemetry | Hook Node cục bộ không tự nhận được `usd` hay `cache_hit_pct` từ cả 4 Harness | Tách rõ **trường đo cơ học tự động 100%** (số lượt chặn cổng `G1..G12`, `retries`, `circuit_breaks`, `affected_ms`, `changed_files`) với **trường tùy chọn điền khi review/ghi tay** (`human_review_min`, `pr`, `merged`). Không bịa số. |

---

## 2. Mục tiêu, Phi mục tiêu & Chống mục tiêu

### Mục tiêu (Đo được)
1. **Đóng kín lỗ hổng bảo mật & chống gian lận test:** Khóa toàn bộ manifest dependency trên cả Edit/Write lẫn Bash (**Cổng 12**), chặn đọc `.env`/`printenv` qua Bash, nâng **Cổng 7** thành Immutable Test Lock khi bật `MINHNO1_LOCK_TESTS=1` hoặc `task-spec.json`, đạt **18/18** Chim hoàng yến (`0%` báo oan), mọi hook `PreToolUse` đồng bộ `< 200 ms`.
2. **Cắt mạnh token thừa mà không phá Prompt Cache:** 5 CLI kiểm định hỗ trợ cờ `--agent` trả JSON 1 dòng khi xanh và tối đa 5 lỗi gốc + `fix_hint` khi đỏ (kèm vá lỗi nuốt log nhánh `catch` ở `tools/affected.mjs`); bật 0-Token Auto-Format có cờ `autofix` ở `PostToolUse`; ép `.claude/skills/bao-tri-rust-2024/SKILL.md` từ **11.121 B → `<= 5.000 B`**.
3. **Chặn vòng lặp sửa mù (Ping-Pong) xuyên cả 4 Harness:** Ngắt mạch cơ học sau 3 lần lỗi lặp hoặc chuỗi A→B→A→B, buộc xuất Human Escalation Card `<= 15` dòng.
4. **Rút ngắn review PR xuống `<= 3` phút & đo lường trung thực:** `tools/pr-proof.mjs` tự xuất PR Proof Pack (phạm vi, `@scar`, ADR, 4 trụ cột `tests/moc.json`, ảnh kho `<= 13`, thống kê cổng chặn) và nối bản ghi đo thật vào `.cache/agent/telemetry.jsonl`.
5. **Khóa chặt miền lỗi dày nhất (`reader.md` 68/234 và `codec-wasm.md` 40/234):** Mở rộng `tools/arch-map.mjs` sang Python/C/Rust + `--shared-utils`, bổ sung 3 Skill miền trọng yếu (`<= 5 KB/Skill`), thêm đối chiếu 4 chiều 0-crate `tests/diff-polyglot.test.js` + bật `rust-build.mjs --check --parity` trên CI khi PR chạm `tools/kernel/rust/**`, và rút gọn 6 tệp sản xuất/công cụ khỏi `tools/arch-baseline.json`.

### Phi mục tiêu (Chủ động không làm trong phạm vi này)
- Không dựng hạ tầng đa-agent song song: không tạo `.cache/agent/locks.json`, không thêm `merge_group:` / GitHub Merge Queue, không dựng `tools/hooks/worktree-init.mjs`. *(Ghi chú: nếu sau này chuyển sang chạy 2+ agent song song và bật `merge_group:`, bắt buộc mở điều kiện job `gate` trong `.github/workflows/check.yml` cho `merge_group` để không treo hàng đợi.)*
- Không dựng vòng tự tiến hóa Batch API (`tools/janitor-weekly.mjs`) hay bộ 15 tác vụ `tests/bench/agent-canaries.json`.
- Không tách 7 tệp test cũ trong `tools/arch-baseline.json` (788 dòng dư) ở đợt này; tập trung ưu tiên 6 tệp sản xuất/công cụ trước.
- Không thêm bất kỳ thư viện runtime hoặc devDependency nào mới (giữ nguyên Luật 5 và 0 crate ngoài trong `Cargo.toml`).

### Chống mục tiêu (Thất bại dù mã chạy được)
- Phá tiền tố Prompt Cache bằng proxy nén/che giấu lịch sử từng lượt.
- Tăng độ trễ `PreToolUse` đồng bộ quá `200 ms`.
- Ghi tệp tạm/log runtime vào thư mục gốc (vi phạm Cổng 2 `ROOT_ALLOWLIST`) hoặc vào `.agent/` đang được Git theo dõi (làm bẩn cây Git và kích hoạt `DIRTY_WORKTREE` ở `rust_agent_gate.py`).
- Làm lệch trạng thái giữa 4 Harness hoặc phá tương thích ngược với `.github/workflows/check.yml`.

---

## 3. Quyết định sàng lọc hệ sinh thái Plugin & Add-on (từ 9 ảnh tham khảo)

| Công cụ / Plugin | Quyết định | Lý do kỹ thuật gắn với `minhno1` |
| --- | --- | --- |
| **Superpowers** | **Giữ / Dùng sẵn** | Chuẩn quy trình brainstorm → spec → plan → TDD → verify, khớp trực tiếp với `docs/FEATURE_BLUEPRINT.md`. |
| **GitHub CLI (`gh`)** | **Giữ / Dùng sẵn** | Tạo PR với PR Proof Pack, xem log CI/Actions, không cần tích hợp thêm. |
| **Playwright (MCP ARIA Snapshot + `tests/e2e.cjs`)** | **Giữ / Dùng sẵn** | Ưu tiên Accessibility Tree / ARIA Snapshot thay vì đẩy ảnh qua vision (tiết kiệm token và không chạm Cổng 8); nghiệm thu cuối bằng `node tests/e2e.cjs` trên cả `web/` và `dist/`. |
| **Codex CLI** | **Giữ / Dùng sẵn** | Đã có `.codex/config.toml` (sandbox `workspace-write`, `network_access = false`, lọc biến nhạy cảm) — vừa là 1 trong 4 Harness vừa làm bộ rà soát thứ hai. |
| **NVIDIA SkillSpector** | **Đã có lõi tương đương — chỉ siết thêm trần** | `tests/rules.test.js:378` (`scanAiTextSafety`) **đã có sẵn** bộ quét 0 phụ thuộc chống đầu độc toàn bộ `.claude/skills/`, `.cursor/`, `.codex/`, `.agent/` (BiDi, zero-width, Unicode Tag, chú thích HTML, `curl\|bash`, URL ngoài danh sách trắng). Không cần cài thêm công cụ ngoài; chỉ siết thêm trần `<= 5.000 byte/SKILL.md` và phủ thêm `.agents/` vào `aiTargets`. |
| **Claude HUD** | **Tùy chọn cá nhân** | Thanh trạng thái cục bộ trên terminal Claude Code (xem % context/cache), không chạm kho mã. |
| **Claude Code Setup** | **Tùy chọn chạy 1 lần** | Plugin chỉ-đọc của Anthropic, có thể chạy tham khảo 1 lần nhưng không tự động sửa tệp kho. |
| **Headroom & Ponytail** | **Loại bỏ** | Viết lại/nén quan sát qua wrapper dễ phá tiền tố Prompt Cache (mô phỏng đội giá tới `2,64x`) và chồng lấn Context Editing phía máy chủ; thay bằng cờ `--agent` gọn từ gốc công cụ. |
| **Claude-Mem** | **Loại bỏ** | Bộ nhớ tự sinh ngoài Git dễ trôi lệch khỏi "Chân lý mã nguồn", mâu thuẫn `AGENTS.md`/`tests/moc.json` và tốn token chạy agent nền; thay bằng `.cache/agent/task-spec.json` + `docs/bai-hoc/` + thẻ `@scar` + `PreCompact`/`SessionStart(compact)`. |
| **FreeLLMAPI** | **Loại bỏ** | Chuyển mã nguồn qua 87 nhà cung cấp miễn phí gây rủi ro rò rỉ mã/chính sách dữ liệu và hạ chất lượng code làm tăng số vòng sửa & thời gian review. |
| **Agent-Reach** | **Loại bỏ** | Cào Twitter/Reddit/YouTube/XiaoHongShu không phục vụ `minhno1` (Luật 1: chỉ `'self'` và Binance API). |
| **Vercel** | **Loại bỏ** | Dự án xuất bản tĩnh 100% lên GitHub Pages qua `.github/workflows/pages.yml` có bơm Secret `AUTH_SALT_HEX`/`AUTH_VERIFIER_HEX`. |
| **graphify** | **Loại bỏ** | Trùng trực tiếp với `tools/arch-map.mjs` (`< 100 ms`, 0 phụ thuộc ngoài, có sẵn `@scar`, ADR, `relatedTests`). |
| **gstack** | **Loại bỏ** | Chồng lấn mạnh với `Superpowers` + `docs/FEATURE_BLUEPRINT.md` + 12 cổng cơ học, gây phình system prompt. |

---

## 4. Kiến trúc giải pháp — 2 Chặng triển khai (Core-First, 4-Harness Portable)

Toàn bộ dữ liệu runtime (đặc tả tác vụ, trạng thái ngắt mạch, telemetry) lưu duy nhất dưới **`.cache/agent/`** (đã nằm trong `.gitignore` qua dòng `.cache/`, không bao giờ chạm `ROOT_ALLOWLIST` hay làm bẩn cây Git).

### Ma trận đồng nhất 4 Harness

| Lớp bảo vệ / Tiện ích | Claude Code | Antigravity | Cursor | Codex CLI | Git (`pre-commit`) |
| --- | --- | --- | --- | --- | --- |
| **12 cổng trước ghi (`PreToolUse`)** | `pre-edit.mjs` | `antigravity-adapter.mjs` | `afterFileEdit` (hậu kiểm) | `workspace-write` sandbox | `git-pre-commit.mjs` |
| **Chặn lệnh Bash + `.env` + manifest** | `pre-bash.mjs` | `antigravity-adapter.mjs` | `cursor-adapter.mjs` | `shell_environment_policy` | `git-pre-commit.mjs` |
| **0-Token Auto-Format (`autofix: true`)** | `post-edit.mjs` | `antigravity-adapter.mjs` | `cursor-adapter.mjs` | CLI / `npm run fast` | `autofix: false` (chỉ kiểm) |
| **Ngắt mạch Ping-Pong (`circuit-breaker.mjs`)** | `pre-edit` + `post-edit` + `stop-gate` | `antigravity-adapter.mjs` (3 pha) | `cursor-adapter.mjs` | CLI `--agent` | — |
| **Bàn giao tác vụ (`.cache/agent/task-spec.json`)** | Tự đọc bởi lõi chung | Tự đọc bởi lõi chung | Tự đọc bởi lõi chung | Tự đọc bởi lõi chung | Tự kiểm phạm vi nếu bật |
| **Tái bơm ngữ cảnh sau nén** | `PreCompact` + `SessionStart(compact)` | `AGENTS.md` + `GEMINI.md` + `task-spec.json` | `.cursor/rules/*.mdc` + `task-spec.json` | `AGENTS.md` phân cấp + `task-spec.json` | — |

---

### Chặng 1: Nâng cấp Lõi An toàn, Token, Ngắt mạch & PR Proof (Ưu tiên làm trước)

#### 1.1. Tách mô-đun cổng + Cổng 12 + Cổng 7 Immutable Test Lock (18/18 Canaries)
- **Tạo mới `tools/hooks/task-spec.mjs` (`<= 140` dòng, Named Exports):**
  - Đọc và kiểm định fail-closed tệp `.cache/agent/task-spec.json` (nếu tồn tại; nếu không tồn tại thì trả `null` để không cản tác vụ nhỏ 1 tệp; nếu tồn tại nhưng JSON hỏng thì trả lỗi rõ ràng).
  - **Ranh giới tin cậy (Chống tự mở khóa — theo ADR-005, quyết định kỹ thuật của thiết kế):**
    - `task-spec.json` **tuyệt đối không được chứa hay kích hoạt bất kỳ cờ nới lỏng/mở khóa bảo mật nào**. Toàn bộ cờ mở khóa đặc quyền (`ALLOW_DEPENDENCY_EDIT=1`, `ALLOW_INVARIANT_COEDIT=1`, `ALLOW_TEST_RELAX=1`, `MINHNO1_SCALE_TARGET=...`) **chỉ nhận từ biến môi trường của phiên người dùng**, không đọc từ `task-spec.json`.
    - `task-spec.json` chỉ mang siêu dữ liệu bàn giao xuyên 4 Harness và chỉ được phép **siết chặt thêm** hàng rào (`scope_files`, `lock_existing_tests: true`, `writable_tests`, `max_edit_retries` trong khoảng `1..3`):
      ```json
      {
        "task_id": "ten-tac-vu-ngan",
        "risk_tier": "low|medium|high",
        "scope_files": ["web/js/service/store.js", "tests/asks.test.js"],
        "writable_tests": ["tests/asks.test.js"],
        "lock_existing_tests": true,
        "invariants": ["ADR-003", "moc.luot_tim<=3453"],
        "accept_cmd": "node tools/affected.mjs --agent",
        "max_edit_retries": 3
      }
      ```
    - **Quyền ghi & chống tự hạ cấp:** `gates.mjs` (`ROOT_ALLOWLIST`) giữ chặt — chỉ cho phép tạo mới `.cache/agent/task-spec.json` khi tệp chưa tồn tại; một khi `task-spec.json` đã tồn tại, **cấm Agent tự nới** (`lock_existing_tests: true -> false`, mở rộng `scope_files`/`writable_tests`, tăng `max_edit_retries`, hoặc xóa tệp qua shell trong `bash-guard.mjs`) nếu thiếu `ALLOW_TASK_SPEC_EDIT=1`.
    - **Vòng đời sạch (tránh tệp cũ chặn tác vụ sau):** Cung cấp lệnh CLI gọn `node tools/hooks/task-spec.mjs --clear` (và tùy chọn `node tools/pr-proof.mjs --record --clear-spec`) để người dùng đóng tác vụ sạch sẽ; `git-pre-commit.mjs` chỉ kiểm phạm vi `scope_files` nếu `task-spec.json` tồn tại và ghi rõ gợi ý `--clear` khi thấy phạm vi lệch.
  - Thứ tự ưu tiên khi biến môi trường đặt tường minh: `MINHNO1_SCOPE_FILES`, `MINHNO1_LOCK_TESTS` (chỉ có thể bật khóa thêm, không dùng JSON để tắt khóa).
- **Tạo mới `tools/hooks/policy-gates.mjs` (`<= 180` dòng, Named Exports):**
  - **Cổng 12 — Khóa Manifest Dependency:** chặn sửa mọi tệp trong `DEPENDENCY_MANIFEST_FILES`:
    - `package.json`, `package-lock.json`, `tools/requirements.txt`, `tools/requirements-fonts.txt`, `tools/kernel/rust/Cargo.toml`, `tools/kernel/rust/Cargo.lock`, `tools/vendor.json`, `tools/assets.json`
    - Chỉ cho phép khi biến môi trường `ALLOW_DEPENDENCY_EDIT=1` được bật tường minh (và vẫn giữ nguyên mọi kiểm tra hiện có cho `package-lock.json` và `auditRustManifest`).
  - **Cổng 7 mở rộng — Immutable Test Lock:** khi `MINHNO1_LOCK_TESTS=1` hoặc `task-spec.json` đặt `"lock_existing_tests": true`, chặn mọi thao tác sửa/xóa trên tệp kiểm thử **đã tồn tại trên đĩa** thuộc `tests/**/*.test.js`, `tests/oracle.js`, `tests/conformance/*.json`, `tests/test_build.py`, `tests/py/*.py`, **ngoại trừ** các đường dẫn khớp chính xác trong `writable_tests`. Riêng `tests/oracle.js` và `tests/conformance/*.json` vẫn luôn khóa nếu thiếu `ALLOW_INVARIANT_COEDIT=1`.
- **Cập nhật `tools/hooks/gates.mjs` (giữ `<= 395` dòng):** Gọi `loadTaskSpec()` và `checkDependencyManifestLock()` / `checkImmutableTestLock()` từ 2 mô-đun mới, giữ độ trễ đồng bộ `< 200 ms`.
- **Cập nhật `tools/hooks/bash-guard.mjs` (`<= 140` dòng):**
  - Bổ sung toàn bộ `DEPENDENCY_MANIFEST_FILES` vào `PROTECTED_TARGETS` (chặn ghi đè bằng shell khi chưa có `ALLOW_DEPENDENCY_EDIT=1`) và bảo vệ `.cache/agent/task-spec.json`, `.cache/agent/circuit-state.json` khỏi lệnh shell xóa/ghi đè lách luật khi chưa có `ALLOW_TASK_SPEC_EDIT=1`.
  - Bổ sung luật chặn đọc tệp bí mật và xuất biến môi trường nhạy cảm: chặn lệnh chứa `printenv`, `env` độc lập/pipe, `set` xuất biến, `export -p`, hoặc đọc `.env` / `.env.*` (nhưng **không** báo oan với `.env.example`, ví dụ `cat .env.example` vẫn hợp lệ).
  - Bổ sung chặn `cargo add` / `cargo update` vào `UNMANAGED_INSTALL_RE`.
- **Đồng bộ chú thích 12 cổng:** Cập nhật thống nhất con số **12 cổng** tại `AGENTS.md`, `ARCHITECTURE.md`, `docs/adr/ADR-005-ai-native-mechanical-gates.md`, `tools/hooks/gates.mjs`, `tools/hooks/pre-edit.mjs`, `tools/hooks/git-pre-commit.mjs` rồi chạy `node tools/sync-agents.mjs`.
- **Nâng `tests/gate-canaries.test.js` từ 13/13 lên 18/18 ca phá hoại** (thêm 5 ca: (14) sửa lén `package.json`, (15) sửa lén `tools/kernel/rust/Cargo.toml`, (16) đọc `cat .env` / `printenv` qua Bash kèm xác nhận `cat .env.example` không báo oan, (17) sửa test hiện có khi bật `MINHNO1_LOCK_TESTS=1` hoặc cố tự nới `task-spec.json`, (18) kích hoạt ngắt mạch 3 lần / Ping-Pong ở `circuit-breaker.mjs` khóa cứng `PreToolUse` và nhường `Stop`).

#### 1.2. Chuẩn hóa cờ `--agent` JSON gọn cho 5 CLI + Vá lỗi nuốt log `affected.mjs`
- **Tạo mới `tools/agent-report.mjs` (`<= 180` dòng, Named Exports):**
  - Một hợp đồng JSON duy nhất cho cả 5 CLI (`check.mjs`, `affected.mjs`, `typecheck.mjs`, `arch-guard.mjs`, `rust_agent_gate.py` tự xuất cùng lược đồ từ Python):
    - Khi đạt (đúng 1 dòng compact, không pretty-print):
      `{"status":"ok","cmd":"<tên>","ms":1240}`
    - Khi hỏng (tối đa **5** lỗi gốc, không xả full stack trace hay dòng log thừa):
      ```json
      {"status":"fail","cmd":"affected","ms":2840,"failed_steps":["tsc"],"total_errors":12,"shown":5,"issues":[{"file":"web/js/core/codec.js","line":142,"rule_id":"TS2322","what_failed":"...","fix_hint":"..."}]}
      ```
  - Bộ chuẩn hóa lỗi nhận diện định dạng lỗi của `tsc`, `oxlint`, `ruff`, `node --test`, `unittest`, `arch-guard` và ánh xạ `fix_hint` ngắn gọn (1 câu tiếng Việt) cho các lỗi phổ biến (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `Ratchet LOC`, `Named Exports`, `sync-agents`).
- **Cập nhật 5 CLI (giữ nguyên 100% tương thích ngược với chế độ mặc định và `--format=json` mà CI `.github/workflows/check.yml` đang gọi):**
  - `tools/affected.mjs`: **vá ngay lỗi nuốt log trong nhánh `catch`** (dòng 128 đang bỏ qua `stdout`/`stderr` khi `asJson` dùng `stdio: 'pipe'`), đồng thời hỗ trợ `--agent`.
  - `tools/check.mjs`: hỗ trợ `--agent` trả compact JSON.
  - `tools/typecheck.mjs`: hỗ trợ `--agent` (và `--json`/`--format=json`).
  - `tools/arch-guard.mjs`: gọi `formatAgentReport()` khi truyền `--agent` (chỉ thêm vài dòng, giữ `< 400` dòng).
  - `tools/kernel/rust_agent_gate.py` + `tools/kernel/gate/common.py`: thêm cờ `--agent` cho các lệnh con `phase1`/`phase3`/`bench`/`miri` để rút gọn đầu ra JSON tối đa 5 lỗi gốc.

#### 1.3. 0-Token Offloading an toàn (`autofix` tách biệt `PostToolUse` vs `git pre-commit`)
- **Cập nhật `tools/hooks/file-check.mjs`:**
  - Thêm tùy chọn `checkEditedFile(filePath, { rootDir, autofix = false })`.
  - Khi `autofix === true` (chỉ bật trong `post-edit.mjs`, `antigravity-adapter.mjs` `PostToolUse`, `cursor-adapter.mjs` `afterFileEdit`):
    - Tệp `.rs`: chạy `rustfmt --edition 2024 <rel>` (tự định dạng tại chỗ) thay vì chỉ `--check`, rồi chạy `auditRustKernelSource()`.
    - Tệp `.py`: chạy `ruff format <rel>` rồi `ruff check --fix <rel>`, sau đó chạy `ruff check <rel>` để chỉ báo lỗi không thể tự sửa.
    - Bất kỳ tệp `AGENTS.md` hoặc `**/AGENTS.md`: tự chạy `node tools/sync-agents.mjs` (đồng bộ ngay `CLAUDE.md`, `GEMINI.md`, `.claude/rules/`, `.cursor/rules/`, `.agent/rules/`).
    - Tệp `.js`/`.mjs`/`.cjs`: giữ nguyên `oxlint` (cấu hình `.oxlintrc.json`) + `tsc` 1 tầng tương ứng (tuyệt đối không cài Biome).
  - Khi `autofix === false` (mặc định, dùng trong `tools/hooks/git-pre-commit.mjs` và unit test kiểm chỉ đọc): giữ nguyên chế độ chỉ kiểm (`rustfmt --check`, `ruff check`, `sync-agents.mjs --check`).

#### 1.4. Ngắt mạch Ping-Pong cơ học (`tools/hooks/circuit-breaker.mjs`)
- **Tạo mới `tools/hooks/circuit-breaker.mjs` (`<= 180` dòng, Named Exports):**
  - Lưu trạng thái phiên gọn trong `.cache/agent/circuit-state.json` (tự tạo thư mục `.cache/agent/` nếu chưa có; tự reset khi kiểm định trên cùng tệp/nhiệm vụ chuyển xanh hoặc khi `task_id` đổi).
  - Theo dõi dấu vân tay lỗi (cặp `rel + mã lỗi chuẩn hóa`) qua mỗi lượt `PostToolUse` / `afterFileEdit`:
    - Kích hoạt `tripped: true` khi **cùng dấu vân tay lỗi lặp lại `>= max_edit_retries` (mặc định 3 lần)** HOẶC phát hiện mẫu **Ping-Pong `A → B → A → B`** trên cùng tệp/vùng lỗi.
  - **Cưỡng chế cứng 3 pha + chống kẹt vòng lặp (quyết định kỹ thuật của thiết kế theo Luật 2 `AGENTS.md`):**
    1. **`PostToolUse` / `afterFileEdit`:** ghi nhận dấu vân tay lỗi; ngay tại lượt kích hoạt `tripped: true`, trả về **Human Escalation Card `<= 15` dòng** (tiếng Việt: tệp đang kẹt, 3 dấu vân tay lỗi gần nhất, nguyên nhân nghi ngờ, lệnh mở khóa sau khi chốt hướng sửa) và ghi sự kiện ngắt mạch vào telemetry.
    2. **`PreToolUse` (`pre-edit.mjs` & `antigravity-adapter.mjs`):** khi `isCircuitTripped()` là `true`, **từ chối cứng mọi thao tác Edit/Write kế tiếp** bằng chính Human Escalation Card (chống Agent lờ cảnh báo để sửa mù tiếp).
    3. **`Stop` (`stop-gate.mjs`, `antigravity-adapter.mjs`, `cursor-adapter.mjs`):** kiểm tra `isCircuitTripped()` ngay đầu hàm — nếu mạch đã ngắt, **chủ động nhường (trả `null` / `{}`)** để Agent dừng sạch và bàn giao Human Escalation Card cho người dùng, tránh kẹt đối kháng giữa `PreToolUse` (cấm sửa) và `Stop` (ép sửa xanh mới cho dừng).
  - **Đường mở khóa cho người dùng:** chạy `node tools/hooks/circuit-breaker.mjs --reset` (hoặc tạo `task_id` mới); tệp `.cache/agent/circuit-state.json` được `bash-guard.mjs` bảo vệ khỏi bị Agent tự xóa lén.

#### 1.5. Tối ưu 2 Skill hiện hữu, nội hóa kiểm bảo mật Skill & cấu hình Harness
- **Ép gọn `.claude/skills/bao-tri-rust-2024/SKILL.md`:** rút từ **11.121 byte** xuống **`<= 5.000 byte`** (giữ đủ bất biến Fail-Closed, form 1-shot, 5 lệnh `just`/`rust_agent_gate.py` và điều kiện dừng; bỏ phần lặp lại giữa mục 2 và mục 3).
- **Sửa lệch tài liệu `.claude/skills/cai-thien-so-do/SKILL.md`:** cập nhật mốc kho nến `21,9 bit` → `16,0 bit mỗi nến` (khớp `tests/moc.json`) và sửa đường dẫn `docs/bai-hoc.md` → `docs/bai-hoc/INDEX.md`.
- **Siết thêm kiểm bảo mật & kích thước Skill trên nền `scanAiTextSafety()` sẵn có (`tests/rules.test.js:364,378`):**
  - Siết trần kích thước mọi `.claude/skills/*/SKILL.md` **`<= 5.000 byte`** (`5 KB`).
  - Bổ sung thư mục `.agents/` vào `aiTargets` của `scanAiTextSafety()` (đã có sẵn kiểm BiDi, zero-width, Unicode Tag, chú thích HTML, `curl|bash`, URL ngoài danh sách trắng).
- **Cập nhật `.claude/settings.json` và `tools/hooks/pre-compact.mjs`:**
  - Thêm `permissions.deny` chặn đọc các khối nhị phân/vendor nặng không cần LLM đọc (`Read(./web/data/**)`, `Read(./web/vendor/**)`, `Read(./tests/bench/anh/**)`, `Read(./tests/bench/khac/**)`, `Read(./tools/kernel/rust/target/**)`).
  - Bổ sung hook `SessionStart` với `matcher: "compact"` gọi `node tools/hooks/pre-compact.mjs --session-start` để tái bơm 6 bất biến + tóm tắt `.cache/agent/task-spec.json` hiện hành sau khi nén ngữ cảnh.

#### 1.6. PR Proof Pack 3 phút & Telemetry trung thực (`tools/pr-proof.mjs`)
- **Tạo mới `tools/pr-proof.mjs` (`<= 280` dòng, Named Exports):**
  - `node tools/pr-proof.mjs [--base main]`: tự tổng hợp Markdown **PR Proof Pack 3 phút** từ hạ tầng sẵn có:
    1. Tóm tắt thay đổi & đối chiếu `scope_files` của `.cache/agent/task-spec.json` (nếu có).
    2. Bán kính ảnh hưởng, thẻ `@scar` và ADR liên quan trích từ `tools/arch-map.mjs --impact`.
    3. Xác nhận `0` dòng phình mới trên `tools/arch-baseline.json` (qua `checkArchGuard`).
    4. Bảng đối chiếu 4 trụ cột Gzip `tests/moc.json` (`68 / 105 / 155 / 35 KB`) + số tệp ảnh kho (`<= 13`).
    5. Dòng kết quả `affected --agent` / `check --agent` và thống kê số lần bị cổng chặn từ `.cache/agent/telemetry.jsonl`.
  - **Ghi telemetry trung thực vào `.cache/agent/telemetry.jsonl`** (ghi nối `< 2 ms`, không tăng độ trễ `PreToolUse`):
    - Các trường **tự động đo 100%**: `ts`, `harness` (`claude|antigravity|cursor|codex|git`), `task`, `changed_files`, `hook_blocks` (`{G1..G12}`), `retries`, `circuit_breaks`, `affected_ms`, `ok`.
    - Các trường **tùy chọn khi chốt PR** (truyền qua cờ `--record --pr <n> --review-min <m> --merged`): `pr`, `merged`, `human_review_min`.
  - `node tools/pr-proof.mjs --metrics`: in bảng xu hướng tỷ lệ chặn theo từng cổng `G1..G12`, trung bình số vòng sửa/tác vụ, số lần ngắt mạch Ping-Pong và trung bình `human_review_min` (chỉ tính trên các bản ghi có dữ liệu thật).
- **Cập nhật `.github/pull_request_template.md`:** Nâng cấp theo cấu trúc PR Proof Pack 3 phút (khớp trực tiếp đầu ra của `tools/pr-proof.mjs`).

---

### Chặng 2: Kiểm chứng Sâu Miền Lỗi Cao & Trả nợ Bánh cóc (Sau khi Chặng 1 xanh và chạy thử 10–20 tác vụ)

#### 2.1. Mở rộng `tools/arch-map.mjs` sang đa ngôn ngữ + `--shared-utils` & Thêm 3 Skill miền trọng yếu
- **Mở rộng `tools/arch-map.mjs` (tách parser phụ nếu vượt 360 dòng để giữ `<= 400` dòng):**
  - Bổ sung bộ trích tĩnh 0 phụ thuộc cho **Python** (`import` / `from ... import`, `def` / `class`, `# @scar`), **C** (`tools/kernel/scan.c` exports `EMSCRIPTEN`/WASM + `#include`), và **Rust** (`tools/kernel/rust/src/*.rs` `mod`/`use crate::`/`pub fn` + `// @scar`).
  - Thêm cờ `--shared-utils`: liệt kê mục lục các tiện ích dùng chung cốt lõi (`web/js/core/scope.js`, `web/js/ui/dom.js`, `web/js/core/format.js`, `tools/hooks/gates.mjs`, `tools/agent-report.mjs`, ...) để agent kiểm tra trước khi viết lại hàm trùng.
  - Giữ thời gian chạy toàn bộ `buildArchMap()` **`< 150 ms`**.
- **Tạo mới 3 Skill miền trọng yếu (mỗi tệp `<= 5.000 byte`, đạt kiểm YAML + bảo mật trong `tests/rules.test.js`):**
  1. `.claude/skills/auth-vault-tls/SKILL.md`: gói bất biến PBKDF2/HKDF/AES-GCM, `SCAR-AUTH-01`, TLS 1.3 PQC `X25519MLKEM768`, Cổng 11 và các bài canh `tests/auth-*.test.js`, `tests/tls.test.js`.
  2. `.claude/skills/conformance-polyglot/SKILL.md`: quy trình giữ đồng nhất 4 chiều JS ↔ Python ↔ C WASM ↔ Rust WASM ↔ Oracle, `tests/conformance/*.json` và 0 Relaxed SIMD.
  3. `.claude/skills/ui-canvas-a11y/SKILL.md`: quy trình sửa UI/Canvas 2D bằng `h()`/`put()`, `Scope`, WCAG/forced-colors, Playwright ARIA Snapshot trước khi chạy lát cắt `tests/e2e.cjs`.

#### 2.2. Đối chiếu 4 chiều 0-crate (giữ job `js` độc lập Python) & CI Rust Parity
- **Tách đối chiếu đa ngôn ngữ theo đúng kiến trúc `conformance` sẵn có (tuân thủ commit `b41bb54` — giữ job `js` thuần Node, 0 bỏ qua test, fail-closed 100%):**
  - **Tạo mới `tests/diff-polyglot.test.js` (`<= 350` dòng, thuần Node, 0 phụ thuộc ngoài):** Dùng PRNG xác định theo seed cố định (Mulberry32) sinh tối thiểu **200 chuỗi nến biên hiểm** (cận tràn số nguyên 32-bit, nến phẳng idle, biên độ 0, mẫu 1–4 nến rơi vào `[first, 14)`, bước nhảy giá đột biến) để đối chiếu từng bit giữa **JS (`codec.js`, `match.js`) ↔ C WASM (`scan.c`) ↔ Oracle vét cạn (`tests/oracle.js`)**; và tự động đối chiếu thêm **Rust WASM (`minhno1-kernel`)** khi chạy dưới `tools/kernel/rust-build.mjs --parity` (được truyền `MINHNO1_RUST_WASM`).
  - **Tạo mới `tests/py/test_diff_polyglot.py` (nối vào bộ `tests/test_build.py` chạy trong bước `py` và `pyopt` vốn đã cài `tools/requirements.txt`):** Dùng **đúng cùng thuật toán PRNG Mulberry32 + cùng seed** (và đối chiếu checksum kết quả mã hóa/giải mã với bản JS) để kiểm chứng `tools/codec.py` trên đủ 200 chuỗi biên hiểm mà không phải cài Python/NumPy vào job `js` trên CI.
- **Bổ sung property test seeded trong `tools/kernel/rust/src/types.rs`:** thêm vòng lặp 1.000 ca ngẫu nhiên xác định theo seed ngay trong `#[cfg(test)]` (0 crate ngoài, giữ sạch `Cargo.toml`).
- **Cập nhật `tools/kernel/rust-build.mjs`, `tools/kernel/rust/rust-toolchain.toml`, `tools/ci-plan.mjs` và `.github/workflows/check.yml` (job `nguon`):**
  - **Vá cờ CLI `tools/kernel/rust-build.mjs`:** sửa nhánh `if (--parity) ... else if (--check)` hiện tại để gọi `node tools/kernel/rust-build.mjs --check --parity` thực thi **cả hai** bước tuần tự (`--check` trước, `--parity` sau), và bổ sung `tests/diff-polyglot.test.js` vào danh sách chạy của `parityCheck()`.
  - **Giữ nguyên bất biến chỉ-`actions/*` ở `tests/rules.test.js:133` (không thêm Action bên thứ ba):** Tạo `tools/kernel/rust/rust-toolchain.toml` ghim cứng phiên bản khớp `rust-version = "1.101"` trong `Cargo.toml` (đã được `tools/kernel/gate/phase1.py` hỗ trợ sẵn).
  - Bổ sung cờ đầu ra `run_rust_parity` trong `tools/ci-plan.mjs` (bật `true` khi PR chạm `tools/kernel/rust/**` hoặc chạy `full`).
  - Trong job `nguon` của `.github/workflows/check.yml`, khi `run_rust_parity == 'true'`: cài toolchain qua `rustup` có sẵn trên `ubuntu-24.04` (`rustup target add wasm32-unknown-unknown`), khôi phục/tải kho nến qua `actions/cache` + `node tools/assets.mjs candles` (phục vụ `tests/kernel.test.js` trong `parityCheck()`), rồi chạy `node tools/kernel/rust-build.mjs --check --parity`. Giữ nguyên `permissions: { contents: read }` và không nới `tests/rules.test.js`.

#### 2.3. Trả nợ Bánh cóc trên 6 tệp sản xuất/công cụ trong `tools/arch-baseline.json`
Rút dần 6 tệp còn lại về ngưỡng vàng **150–400 dòng** (tách theo trách nhiệm rõ ràng, 100% Named Exports, giữ nguyên kiến trúc 4 tầng một chiều, không xé vụn dưới 150 dòng) và xóa từng tệp khỏi `tools/arch-baseline.json` ngay khi đạt `<= 400`:
1. `web/js/service/store.js` (`479 → <= 400`, dư 79 dòng)
2. `tools/hooks/image-guard.mjs` (`453 → <= 400`, dư 53 dòng)
3. `web/js/ui/photo.js` (`437 → <= 400`, dư 37 dòng)
4. `tools/serve.mjs` (`437 → <= 400`, dư 37 dòng)
5. `web/js/ui/match-screen.js` (`422 → <= 400`, dư 22 dòng)
6. `web/js/ui/editor.js` (`412 → <= 400`, dư 12 dòng)

---

## 5. Ràng buộc kỹ thuật & Phần để mở cho người triển khai

### Ràng buộc bất biến
- Mọi tệp mới tuân trần cứng (`web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`), 100% Named Exports ở `web/js/` và `tools/`, 0 đường tắt né kiểm tra (`tests/toolchain.test.js`).
- `tools/*.mjs` chỉ dùng `execFile` / `execFileSync` (cấm `exec` / `execSync`), 0 phụ thuộc npm mới, 0 crate Rust mới.
- Mọi thay đổi lên `AGENTS.md` (giữ `< 5 KB` và `< 100` dòng mục tiêu) phải đi kèm `node tools/sync-agents.mjs`.
- Kiểm định nghiệm thu: Tầng 1 (`npm run fast`, `npm run affected`), Tầng 2 (`npm run build`, `npm test`), Tầng 3 (`npm run check` trước khi gộp nhánh).

### Phần để mở cho bước lập kế hoạch chi tiết & triển khai
- Tên hàm phụ trợ nội bộ trong `tools/agent-report.mjs`, `tools/hooks/policy-gates.mjs` và chiến lược cắt nhỏ cụ thể từng tệp trong 6 tệp nợ bánh cóc (sẽ chốt cụ thể trong kế hoạch triển khai kèm bài kiểm 1-1).
- Danh sách chính xác các regex phân tích lỗi `fix_hint` trong `tools/agent-report.mjs` và các ca mẫu cụ thể của PRNG seeded trong `tests/diff-polyglot.test.js`.
- Quyết định giữ nguyên `tests/rules.test.js` trần `AGENTS.md < 150` dòng hay siết xuống `< 100` dòng sau khi rà số dòng thực tế của `AGENTS.md`.

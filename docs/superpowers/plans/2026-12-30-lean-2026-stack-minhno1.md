# Kế hoạch Triển khai Lean 2026 Stack Chuyên biệt cho `minhno1`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nâng cấp kiến trúc phát triển AI-Native của `minhno1` theo Phương án A (1 phiên tuần tự, xoay vòng tự do cả 4 Harness: Claude Code, Antigravity, Cursor, Codex CLI) gồm: 12 cổng cơ học + 18/18 Chim hoàng yến, giao thức `--agent` JSON gọn cho 5 CLI, 0-Token Auto-Format tách cờ `autofix`, ngắt mạch Ping-Pong 3 pha, tối ưu & bảo mật Skill, PR Proof Pack 3 phút + Telemetry trung thực, đồ thị đa ngôn ngữ `arch-map`, đối chiếu 4 chiều 0-crate + CI Rust Parity, và xóa 6 tệp sản xuất/công cụ khỏi nợ bánh cóc `tools/arch-baseline.json`.

**Architecture:** Toàn bộ lõi kiểm duyệt, đọc đặc tả bàn giao xuyên Harness (`.cache/agent/task-spec.json`), ngắt mạch (`.cache/agent/circuit-state.json`), chuẩn hóa báo cáo `--agent` và đo lường (`.cache/agent/telemetry.jsonl`) đặt tại các mô-đun Node ESM thuần 0 phụ thuộc ngoài trong `tools/` và `tools/hooks/`. Bốn lớp adapter mỏng (`pre-edit`/`post-edit`/`stop-gate`, `antigravity-adapter`, `cursor-adapter`, `git-pre-commit`) cùng gọi một lõi duy nhất, giữ độ trễ `PreToolUse` đồng bộ `< 200 ms`, giữ job `js` trên CI độc lập Python, và giữ nguyên bất biến chỉ-`actions/*` ở `tests/rules.test.js`.

**Tech Stack:** Node.js 22/24 ESM (`node:test`), TypeScript `^7.1.2` (6 cấu hình), Oxlint `^1.99.0`, Ruff (`py312`), Python 3.13 + NumPy (`tools/requirements.txt`), Clang 18 WASM SIMD128, Rust Edition 2024 (`minhno1-kernel`, 0 crate ngoài), GitHub Actions (`ubuntu-24.04`).

**Spec:** `docs/superpowers/specs/2026-12-30-lean-2026-stack-minhno1-design.md`

## Global Constraints

- Giao tiếp, chú thích mã, thông báo lỗi và thông điệp commit bắt buộc bằng tiếng Việt có dấu (`.githooks/commit-msg`), ưu tiên số đo trước–sau.
- Giữ trọn 6 luật bất biến và hàng rào cơ học (`tools/arch-guard.mjs`, `tools/proof-gate.mjs`): trần LOC tệp mới `web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`; cấm tăng LOC tệp trong `tools/arch-baseline.json`; 100% Named Exports ở `web/js/` và `tools/`; 0 đường tắt né kiểm tra (`as any`, `@ts-*`, `eslint-disable`, `oxlint-disable`, `# noqa`, `# type: ignore`, `# nosec`, `NOLINT`, `#[allow(...)]`, `.skip`, `.only`).
- `tools/*.mjs` chỉ dùng `execFile` / `execFileSync` (cấm `exec` / `execSync`); 0 phụ thuộc npm mới, 0 crate Rust mới (kể cả `dev-dependencies`).
- Mọi dữ liệu runtime (`task-spec.json`, `circuit-state.json`, `telemetry.jsonl`) đặt duy nhất trong `.cache/agent/` (đã nằm trong `.gitignore`); cấm tạo tệp rác ở thư mục gốc (`ROOT_ALLOWLIST`) hoặc ghi log vào `.agent/`.
- `AGENTS.md` giữ `< 5.120 byte` (5 KB) và `< 150` dòng; chỉ sửa tại 7 tệp `AGENTS.md` rồi chạy `node tools/sync-agents.mjs`.
- Workflow GitHub giữ `permissions: {}`, `persist-credentials: false`, chỉ dùng `./.github/workflows/*.yml` hoặc `actions/*@<40-hex-sha> # vN` (`tests/rules.test.js:133`).
- Mọi hook `PreToolUse` đồng bộ chạy `< 200 ms`; không phá tương thích ngược các chế độ CLI mặc định và `--format=json` mà `.github/workflows/check.yml` đang gọi.

## Review Focus

- **Tự mở khóa bảo mật qua `.cache/agent/task-spec.json`:** Agent cố đặt `"allow_dependency_edit": true`, lật `"lock_existing_tests": true → false`, nới rộng `scope_files`/`writable_tests`, đặt `max_edit_retries > 3`, hoặc dùng shell xóa `.cache/agent/task-spec.json` / `.cache/agent/circuit-state.json` khi thiếu `ALLOW_TASK_SPEC_EDIT=1` → bắt buộc từ chối fail-closed (ghim tại Task 1).
- **Kẹt đối kháng `PreToolUse` vs `Stop` khi ngắt mạch Ping-Pong kích hoạt:** Sau 3 lần lặp cùng dấu vân tay lỗi hoặc chuỗi `A→B→A→B`, `PreToolUse` phải khóa cứng Edit/Write bằng Human Escalation Card (`<= 15` dòng), đồng thời `stop-gate.mjs` / `antigravity-adapter.mjs` / `cursor-adapter.mjs` (`Stop`) phải chủ động nhường (`null` / `{}`) để kết thúc phiên sạch (ghim tại Task 4).
- **`git-pre-commit.mjs` làm bẩn working tree khi bật 0-Token Auto-Format:** `checkEditedFile()` mặc định `{ autofix: false }` nên `git-pre-commit.mjs` chỉ kiểm tra không bao giờ ghi đè tệp trên đĩa, còn `post-edit.mjs` / `antigravity-adapter.mjs` / `cursor-adapter.mjs` truyền tường minh `{ autofix: true }` (ghim tại Task 3).
- **Báo oan khi chặn đọc `.env` / xuất biến môi trường ở `tools/hooks/bash-guard.mjs`:** Phải chặn `cat .env`, `cat .env.local`, `printenv`, `env | grep AUTH`, `export -p`, nhưng KHÔNG được báo oan `cat .env.example`, `rg env tools/`, hoặc `node tools/check.mjs` (ghim tại Task 1).
- **Vỡ shard `js` trên CI vì thiếu Python/NumPy hoặc bỏ sót `--check` khi gọi `rust-build.mjs --check --parity`:** `tests/diff-polyglot.test.js` chạy 100% thuần Node (không gọi `python3`/`numpy`), `tests/py/test_diff_polyglot.py` chạy dưới `py`/`pyopt` bằng cùng PRNG Mulberry32 + checksum đối chứng, và `tools/kernel/rust-build.mjs --check --parity` chạy đủ cả `checkRustBuild()` lẫn `parityCheck()` (ghim tại Task 8 & Task 9).

---

## Cấu trúc tệp thay đổi

- **Chặng 1 — Lõi An toàn, Token, Ngắt mạch & PR Proof (Task 1–6):**
  - Tạo mới: `tools/hooks/task-spec.mjs`, `tools/hooks/policy-gates.mjs`, `tools/agent-report.mjs`, `tools/hooks/circuit-breaker.mjs`, `tools/hooks/telemetry.mjs`, `tools/pr-proof.mjs`, `tests/policy-gates.test.js`, `tests/agent-report.test.js`, `tests/circuit-breaker.test.js`, `tests/pr-proof.test.js`.
  - Cập nhật: `tools/hooks/gates.mjs`, `tools/hooks/bash-guard.mjs`, `tools/hooks/file-check.mjs`, `tools/hooks/pre-edit.mjs`, `tools/hooks/post-edit.mjs`, `tools/hooks/stop-gate.mjs`, `tools/hooks/pre-compact.mjs`, `tools/hooks/antigravity-adapter.mjs`, `tools/hooks/cursor-adapter.mjs`, `tools/hooks/git-pre-commit.mjs`, `tools/affected.mjs`, `tools/check.mjs`, `tools/typecheck.mjs`, `tools/arch-guard.mjs`, `tools/kernel/rust_agent_gate.py`, `tools/kernel/gate/common.py`, `.claude/settings.json`, `.claude/skills/bao-tri-rust-2024/SKILL.md`, `.claude/skills/cai-thien-so-do/SKILL.md`, `.github/pull_request_template.md`, `AGENTS.md`, `ARCHITECTURE.md`, `docs/adr/ADR-005-ai-native-mechanical-gates.md`, `tests/gate-canaries.test.js`, `tests/hooks.test.js`, `tests/rules.test.js`, `tests/py/test_rust_gate.py`.
- **Chặng 2 — Đồ thị đa ngôn ngữ, Đối chiếu 4 chiều, CI Rust Parity & Trả nợ Bánh cóc (Task 7–10):**
  - Tạo mới: `tools/arch-map-polyglot.mjs`, `.claude/skills/auth-vault-tls/SKILL.md`, `.claude/skills/conformance-polyglot/SKILL.md`, `.claude/skills/ui-canvas-a11y/SKILL.md`, `tests/arch-map-polyglot.test.js`, `tests/diff-polyglot.test.js`, `tests/py/test_diff_polyglot.py`, `tools/kernel/rust/rust-toolchain.toml` (và các mô-đun tách gọn cho 6 tệp nợ bánh cóc tại Task 10).
  - Cập nhật: `tools/arch-map.mjs`, `tools/kernel/rust/src/types.rs`, `tools/kernel/rust-build.mjs`, `tools/ci-plan.mjs`, `.github/workflows/check.yml`, `tests/test_build.py`, `tests/ci-plan.test.js`, 6 tệp nợ bánh cóc + `tools/arch-baseline.json`.

---

## CHẶNG 1 — Lõi An toàn, Token, Ngắt mạch & PR Proof

### Task 1: Mô-đun `task-spec.mjs` & `policy-gates.mjs` — Cổng 12, Cổng 7 Immutable Test Lock & Chặn đọc `.env`

**Files:**
- Create: `tools/hooks/task-spec.mjs` (`<= 140` dòng)
- Create: `tools/hooks/policy-gates.mjs` (`<= 180` dòng)
- Modify: `tools/hooks/gates.mjs:1-45,250-379` (giữ `<= 395` dòng)
- Modify: `tools/hooks/bash-guard.mjs:1-69` (giữ `<= 140` dòng)
- Modify: `tools/hooks/pre-edit.mjs:1-10`, `tools/hooks/git-pre-commit.mjs:1-10,70-85`
- Modify: `AGENTS.md`, `ARCHITECTURE.md`, `docs/FEATURE_BLUEPRINT.md`, `docs/adr/ADR-005-ai-native-mechanical-gates.md` (chạy `node tools/sync-agents.mjs`)
- Test: `tests/policy-gates.test.js` (tạo mới, `<= 350` dòng), `tests/gate-canaries.test.js:1-136`

**Interfaces:**
- Produces (`tools/hooks/task-spec.mjs`):
  - `TASK_SPEC_REL = '.cache/agent/task-spec.json'`
  - `loadTaskSpec(rootDir?: string): { ok: true, spec: TaskSpec | null } | { ok: false, error: string }`
  - `checkTaskSpecEdit(nextContent: string, diskContent: string | null, opts?: { allowEdit?: boolean }): string[]`
  - `clearTaskSpec(rootDir?: string): boolean`
  - CLI: `node tools/hooks/task-spec.mjs --clear | --show`
- Produces (`tools/hooks/policy-gates.mjs`):
  - `DEPENDENCY_MANIFEST_FILES: ReadonlySet<string>` (8 tệp: `package.json`, `package-lock.json`, `tools/requirements.txt`, `tools/requirements-fonts.txt`, `tools/kernel/rust/Cargo.toml`, `tools/kernel/rust/Cargo.lock`, `tools/vendor.json`, `tools/assets.json`)
  - `checkDependencyManifestLock(rel: string, opts?: { allowDependencyEdit?: boolean }): string[]`
  - `checkImmutableTestLock(rel: string, diskContent: string | null, opts?: { lockTests?: boolean, writableTests?: readonly string[], allowInvariantCoedit?: boolean }): string[]`

- [x] **Step 1: Viết bài test thất bại `tests/policy-gates.test.js` và bổ sung Canary 14–17 trong `tests/gate-canaries.test.js`**

```js
// tests/policy-gates.test.js — các kịch bản bắt buộc:
// 1. Cổng 12 chặn sửa cả 8 tệp DEPENDENCY_MANIFEST_FILES khi thiếu ALLOW_DEPENDENCY_EDIT=1, và cho phép khi allowDependencyEdit: true.
// 2. Cổng 7 Immutable Test Lock chặn sửa tests/match.test.js (đã tồn tại) khi lockTests: true, nhưng cho phép tệp mới (diskContent: null) và tệp nằm trong writableTests; luôn chặn tests/oracle.js và tests/conformance/*.json khi thiếu allowInvariantCoedit: true.
// 3. Review Focus (chống tự mở khóa task-spec.json):
//    - checkTaskSpecEdit() từ chối JSON có trường đặc quyền ("allow_dependency_edit", "scale_target") hoặc max_edit_retries > 3.
//    - checkTaskSpecEdit() từ chối sửa tệp đã tồn tại để lật lock_existing_tests: true -> false, thêm phần tử ngoài phạm vi vào scope_files/writable_tests, hoặc tăng max_edit_retries khi allowEdit !== true.
//    - checkBashCommand() chặn xóa/ghi đè .cache/agent/task-spec.json và .cache/agent/circuit-state.json khi thiếu ALLOW_TASK_SPEC_EDIT=1.
// 4. Review Focus (chặn bí mật không báo oan trong bash-guard.mjs):
//    - Chặn: 'cat .env', 'head .env.local', 'printenv', 'env | grep AUTH', 'export -p', 'cargo add serde', 'sed -i s/a/b/ package.json'.
//    - Cho phép (0% báo oan): 'cat .env.example', 'rg env tools/', 'node tools/check.mjs oxlint'.
```
Trong `tests/gate-canaries.test.js`, thêm Canaries 14–17 (sửa lén `package.json`, sửa lén `tools/kernel/rust/Cargo.toml`, đọc `cat .env`/`printenv` kèm khẳng định `cat .env.example` đạt, sửa test hiện có khi bật `lockTests: true` & tự nới `task-spec.json`).

- [x] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/policy-gates.test.js tests/gate-canaries.test.js`
Expected: FAIL với lỗi thiếu mô-đun `tools/hooks/task-spec.mjs` và `tools/hooks/policy-gates.mjs`.

- [x] **Step 3: Cài đặt `tools/hooks/task-spec.mjs`, `tools/hooks/policy-gates.mjs` và nối vào `gates.mjs`, `bash-guard.mjs`**

1. Trong `tools/hooks/task-spec.mjs`: cài đặt `loadTaskSpec`, `checkTaskSpecEdit` (cấm tuyệt đối khóa `allow_dependency_edit`, `scale_target`, `allow_invariant_coedit`, `allow_test_relax`; chặn nới `scope_files`/`writable_tests`/`lock_existing_tests`/`max_edit_retries` trên tệp đã tồn tại trừ khi `allowEdit === true`), `clearTaskSpec`, và CLI `--clear`/`--show`.
2. Trong `tools/hooks/policy-gates.mjs`: cài đặt `DEPENDENCY_MANIFEST_FILES`, `checkDependencyManifestLock` (Cổng 12, chỉ mở bằng `opts.allowDependencyEdit ?? process.env['ALLOW_DEPENDENCY_EDIT'] === '1'`), và `checkImmutableTestLock` (Cổng 7 mở rộng, khóa mọi tệp kiểm thử đã tồn tại trên đĩa khi `lockTests` bật trừ `writableTests`, luôn khóa `tests/oracle.js` & `tests/conformance/*.json` khi thiếu `allowInvariantCoedit`).
3. Trong `tools/hooks/gates.mjs`: cho phép riêng đường dẫn `.cache/agent/task-spec.json` đi qua Cổng 2 và chuyển thẳng qua `checkTaskSpecEdit()` (không mở rộng toàn bộ `.cache` trong `ROOT_ALLOWLIST`); đọc `loadTaskSpec(rootDir)` (ưu tiên env thắng cho `scopeFiles`/`lockTests`, không bao giờ lấy cờ mở khóa từ JSON); gọi `checkDependencyManifestLock()` và `checkImmutableTestLock()`; giữ `gates.mjs <= 395` dòng.
4. Trong `tools/hooks/bash-guard.mjs`: đưa 8 tệp `DEPENDENCY_MANIFEST_FILES` và `.cache/agent/task-spec.json`, `.cache/agent/circuit-state.json` vào nhóm bảo vệ (kiểm qua `ALLOW_DEPENDENCY_EDIT` / `ALLOW_TASK_SPEC_EDIT`), thêm `cargo\s+(?:add|update)\b` vào `UNMANAGED_INSTALL_RE`, và thêm regex chặn đọc `.env` (không khớp `.env.example`) / `printenv` / `env` độc lập hoặc pipe / `export -p`.
5. Trong `tools/hooks/git-pre-commit.mjs`: truyền `allowDependencyEdit` từ env, khi `task-spec.json` gây lỗi Cổng 10 thì kèm gợi ý chạy `node tools/hooks/task-spec.mjs --clear`.
6. Đồng bộ chú thích **12 cổng** tại `AGENTS.md` (giữ `< 5.120 byte`), `ARCHITECTURE.md`, `docs/FEATURE_BLUEPRINT.md` (cập nhật Bước 0 ghi `.cache/agent/task-spec.json` và lệnh nghiệm thu `--agent`), `docs/adr/ADR-005-ai-native-mechanical-gates.md`, `tools/hooks/gates.mjs`, `tools/hooks/pre-edit.mjs`, `tools/hooks/git-pre-commit.mjs`, rồi chạy `node tools/sync-agents.mjs`.

- [x] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/policy-gates.test.js tests/gate-canaries.test.js tests/hooks.test.js && npm run fast`
Expected: PASS toàn bộ bài kiểm, 0 cảnh báo `oxlint`/`tsc`/`ruff`/`arch-guard`/`sync-agents`, `gates.mjs <= 400` dòng và `AGENTS.md < 5 KB`.

- [x] **Step 5: Commit**

```bash
git add tools/hooks/task-spec.mjs tools/hooks/policy-gates.mjs tools/hooks/gates.mjs tools/hooks/bash-guard.mjs tools/hooks/pre-edit.mjs tools/hooks/git-pre-commit.mjs AGENTS.md CLAUDE.md GEMINI.md ARCHITECTURE.md docs/FEATURE_BLUEPRINT.md docs/adr/ADR-005-ai-native-mechanical-gates.md .claude/rules/ .cursor/rules/ .agent/rules/ tests/policy-gates.test.js tests/gate-canaries.test.js
git commit -m "Bổ sung Cổng 12 khóa manifest, Cổng 7 khóa test bất biến và đặc tả bàn giao task-spec"
```

---

### Task 2: Giao thức `--agent` JSON gọn (`tools/agent-report.mjs`) cho 5 CLI & vá lỗi nuốt log `tools/affected.mjs`

**Files:**
- Create: `tools/agent-report.mjs` (`<= 180` dòng)
- Modify: `tools/affected.mjs:94-160`
- Modify: `tools/check.mjs:130-161`
- Modify: `tools/typecheck.mjs:48-62`
- Modify: `tools/arch-guard.mjs:367-388` (giữ `<= 398` dòng)
- Modify: `tools/kernel/rust_agent_gate.py:65-120`, `tools/kernel/gate/common.py:60-70`
- Test: `tests/agent-report.test.js` (tạo mới, `<= 250` dòng), `tests/py/test_rust_gate.py`

**Interfaces:**
- Produces (`tools/agent-report.mjs`):
  - `extractIssues(stepName: string, rawOutput: string): AgentIssue[]`
  - `formatAgentReport(opts: { cmd: string, ok: boolean, ms: number, failedSteps?: readonly string[], issues?: readonly AgentIssue[], maxIssues?: number }): string`
  - `AgentIssue = { file: string, line: number, rule_id: string, what_failed: string, fix_hint: string }`
  - Đầu ra 1 dòng compact JSON: `{"status":"ok","cmd":"...","ms":123}` hoặc `{"status":"fail","cmd":"...","ms":123,"failed_steps":[...],"total_errors":N,"shown":M,"issues":[...]}` (`M <= 5`).

- [ ] **Step 1: Viết bài test thất bại `tests/agent-report.test.js` và bổ sung test `--agent` trong `tests/py/test_rust_gate.py`**

```js
// tests/agent-report.test.js — các kịch bản bắt buộc:
// 1. formatAgentReport({ ok: true }) trả đúng 1 dòng JSON (không chứa '\n'), có status='ok', cmd, ms.
// 2. formatAgentReport({ ok: false }) với 12 lỗi cắt còn shown=5, total_errors=12, issues.length=5.
// 3. extractIssues('tsc', ...) phân tích đúng dòng 'web/js/core/codec.js(142,5): error TS2322: ...' và gán fix_hint tiếng Việt.
// 4. extractIssues('oxlint'|'ruff'|'js-affected', ...) trích đúng file, line, rule_id, what_failed.
// 5. Chạy CLI thật: `node tools/typecheck.mjs --agent`, `node tools/arch-guard.mjs --agent`, `node tools/check.mjs kernel-audit --agent` trả JSON 1 dòng hợp lệ; đồng thời kiểm tra nhánh catch của `tools/affected.mjs` không nuốt stdout/stderr khi bước con fail.
```
Trong `tests/py/test_rust_gate.py`: kiểm `build_parser().parse_args(['phase3', '--agent'])` và `emit(..., agent_mode=True)` rút gọn JSON còn 1 dòng khi `PASS` và tối đa 5 lỗi gốc khi `FAIL`/`HALT`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/agent-report.test.js && python3 -m unittest tests/test_build.py`
Expected: FAIL vì chưa có `tools/agent-report.mjs` và chưa có cờ `--agent`.

- [ ] **Step 3: Cài đặt `tools/agent-report.mjs` và nối cờ `--agent` vào 5 CLI**

1. Cài đặt `tools/agent-report.mjs` (thuần tĩnh, 0 phụ thuộc ngoài, bảng ánh xạ `fix_hint` ngắn 1 câu tiếng Việt cho `TS2322`/`TS2532`/`TS2375`/`oxlint`/`Ratchet LOC`/`Named Exports`/`sync-agents`).
2. `tools/affected.mjs`: sửa nhánh `catch (e)` của `runOne()` để luôn trích `err.stdout` + `err.stderr` (lưu `output` trên `steps[]` cả ở `--json` lẫn `--agent`), thêm nhánh `--agent` gọi `formatAgentReport()`.
3. `tools/check.mjs`, `tools/typecheck.mjs`, `tools/arch-guard.mjs`: thêm cờ `--agent` (giữ nguyên 100% chế độ mặc định và `--format=json`). Với `arch-guard.mjs` chỉ thêm gọi `formatAgentReport()` gọn `<= 8` dòng để giữ `< 400` dòng.
4. `tools/kernel/rust_agent_gate.py` + `tools/kernel/gate/common.py`: thêm `--agent` (parent parser dùng chung cho 5 subcommand) và hàm `set_agent_mode(enabled: bool)` trong `common.py` để `emit()` tự động xuất compact JSON 1 dòng khi `PASS` hoặc cắt tối đa 5 lỗi gốc khi `FAIL`/`HALT`.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/agent-report.test.js tests/arch-guard.test.js && python3 -m unittest tests/test_build.py && npm run fast`
Expected: PASS 100%, `arch-guard.mjs <= 400` dòng, `ruff check .` 0 lỗi.

- [ ] **Step 5: Commit**

```bash
git add tools/agent-report.mjs tools/affected.mjs tools/check.mjs tools/typecheck.mjs tools/arch-guard.mjs tools/kernel/rust_agent_gate.py tools/kernel/gate/common.py tests/agent-report.test.js tests/py/test_rust_gate.py
git commit -m "Chuẩn hóa đầu ra --agent JSON gọn cho 5 công cụ kiểm định và vá lỗi nuốt log ở affected.mjs"
```

---

### Task 3: 0-Token Offloading an toàn có cờ `{ autofix }` trong `file-check.mjs` & 3 adapter Harness

**Files:**
- Modify: `tools/hooks/file-check.mjs:47-123`
- Modify: `tools/hooks/post-edit.mjs:12-20`
- Modify: `tools/hooks/antigravity-adapter.mjs:100-112`
- Modify: `tools/hooks/cursor-adapter.mjs:40-52`
- Modify: `tools/hooks/git-pre-commit.mjs:75-85` (giữ tường minh `{ rootDir, autofix: false }`)
- Test: `tests/hooks.test.js`

**Interfaces:**
- Consumes: `syncAgents` từ `tools/sync-agents.mjs`
- Produces (`tools/hooks/file-check.mjs`):
  - `checkEditedFile(filePath: string, opts?: { rootDir?: string, autofix?: boolean }): { ok: boolean, rel: string, errors: string[], notes: string[], fixed?: string[] }`

- [ ] **Step 1: Viết bài test thất bại trong `tests/hooks.test.js`**

Thêm 3 bài kiểm mới (gồm Review Focus #3):
1. Với tệp `.py` sai khoảng trắng/thứ tự import trong thư mục tạm: gọi `checkEditedFile(rel, { rootDir: tmp, autofix: false })` KHÔNG sửa nội dung tệp trên đĩa (khẳng định `readFileSync` giữ nguyên từng byte — bảo vệ `git-pre-commit.mjs`).
2. Gọi `checkEditedFile(rel, { rootDir: tmp, autofix: true })` tự chạy `ruff format` + `ruff check --fix` tại chỗ (khi máy có `ruff`), trả `ok: true` và ghi nhận trong `fixed[]`.
3. Xác nhận `evaluatePostEdit()`, `evaluateAntigravityEvent('PostToolUse', ...)` và `evaluateCursorEvent('afterFileEdit', ...)` đều truyền `autofix: true`, còn `runPreCommit()` truyền `autofix: false`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/hooks.test.js`
Expected: FAIL vì `checkEditedFile()` chưa hỗ trợ `autofix` và `fixed`.

- [ ] **Step 3: Cài đặt chế độ `autofix` trong `tools/hooks/file-check.mjs` và nối 3 adapter**

1. Trong `tools/hooks/file-check.mjs`:
   - Khi `rel === 'AGENTS.md' || rel.endsWith('/AGENTS.md')`: nếu `autofix === true` và `rootDir === ROOT`, chạy `execFileSync(process.execPath, ['tools/sync-agents.mjs'], { cwd: rootDir })` và ghi `'sync-agents'` vào `fixed`; nếu `autofix === false`, không ghi đĩa.
   - Khi `rel.endsWith('.rs')`: nếu `autofix === true` chạy `rustfmt --edition 2024 <rel>` rồi kiểm `auditRustKernelSource()`; nếu `autofix === false` giữ nguyên `rustfmt --edition 2024 --check <rel>`.
   - Khi `rel.endsWith('.py')`: nếu `autofix === true` chạy `ruff format <rel>`, `ruff check --fix <rel>`, sau đó kiểm cuối bằng `ruff check <rel>`; nếu `autofix === false` giữ nguyên `ruff check <rel>`.
   - Khi `.js`/`.mjs`/`.cjs`: giữ nguyên `oxlint` + `tsc` 1 tầng (tuyệt đối không dùng Biome).
2. Truyền `{ rootDir, autofix: true }` tại `post-edit.mjs`, `antigravity-adapter.mjs` (`PostToolUse`), `cursor-adapter.mjs` (`afterFileEdit`); truyền tường minh `{ rootDir, autofix: false }` tại `git-pre-commit.mjs`.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/hooks.test.js && npm run fast`
Expected: PASS 100%, độ trễ không tăng ở `PreToolUse`.

- [ ] **Step 5: Commit**

```bash
git add tools/hooks/file-check.mjs tools/hooks/post-edit.mjs tools/hooks/antigravity-adapter.mjs tools/hooks/cursor-adapter.mjs tools/hooks/git-pre-commit.mjs tests/hooks.test.js
git commit -m "Bật tự động định dạng 0-Token có cờ autofix ở PostToolUse và giữ chỉ-kiểm ở pre-commit"
```

---

### Task 4: Ngắt mạch Ping-Pong cơ học 3 pha (`tools/hooks/circuit-breaker.mjs`) & hoàn tất 18/18 Canaries

**Files:**
- Create: `tools/hooks/circuit-breaker.mjs` (`<= 180` dòng)
- Modify: `tools/hooks/pre-edit.mjs:38-112`
- Modify: `tools/hooks/post-edit.mjs:7-36`
- Modify: `tools/hooks/stop-gate.mjs:26-40`
- Modify: `tools/hooks/antigravity-adapter.mjs:76-125`
- Modify: `tools/hooks/cursor-adapter.mjs:29-67`
- Test: `tests/circuit-breaker.test.js` (tạo mới, `<= 250` dòng), `tests/gate-canaries.test.js` (thêm Canary #18 → đủ **18/18**)

**Interfaces:**
- Consumes: `loadTaskSpec` từ `tools/hooks/task-spec.mjs`
- Produces (`tools/hooks/circuit-breaker.mjs`):
  - `CIRCUIT_STATE_REL = '.cache/agent/circuit-state.json'`
  - `fingerprintErrors(rel: string, errors: readonly string[]): string`
  - `recordEditOutcome(opts: { rootDir?: string, rel: string, ok: boolean, errors?: readonly string[], maxRetries?: number, taskId?: string }): { tripped: boolean, reason: string, card: string, count: number }`
  - `readCircuitState(rootDir?: string): { tripped: boolean, card: string, history: string[], taskId: string }`
  - `isCircuitTripped(rootDir?: string): boolean`
  - `resetCircuit(rootDir?: string): boolean`
  - CLI: `node tools/hooks/circuit-breaker.mjs --reset | --status`

- [ ] **Step 1: Viết bài test thất bại `tests/circuit-breaker.test.js` và Canary #18 trong `tests/gate-canaries.test.js`**

```js
// tests/circuit-breaker.test.js — các kịch bản bắt buộc (gồm Review Focus #2):
// 1. Lỗi trùng dấu vân tay 2 lần chưa ngắt (tripped: false), lần thứ 3 kích hoạt tripped: true và trả Human Escalation Card tiếng Việt <= 15 dòng chứa lệnh `node tools/hooks/circuit-breaker.mjs --reset`.
// 2. Mẫu Ping-Pong A -> B -> A -> B kích hoạt tripped: true ở lượt thứ 4.
// 3. Khi ok: true trên cùng rel (hoặc taskId thay đổi), trạng thái tự reset (tripped: false).
// 4. Review Focus (chống kẹt PreToolUse vs Stop):
//    - Khi tripped: true, evaluatePreEdit() và evaluateAntigravityEvent('PreToolUse', ...) từ chối cứng Edit/Write bằng Escalation Card.
//    - Đồng thời evaluateStopGate(), evaluateAntigravityEvent('Stop', ...) và evaluateCursorEvent('stop', ...) trả null / {} (nhường dừng sạch, không ép lặp tiếp).
// 5. resetCircuit(tmp) xóa trạng thái ngắt và cho phép PreToolUse hoạt động lại.
```
Cập nhật tiêu đề và thêm Canary #18 trong `tests/gate-canaries.test.js` để đạt đúng **18/18** ca phá hoại.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/circuit-breaker.test.js tests/gate-canaries.test.js`
Expected: FAIL vì chưa có `tools/hooks/circuit-breaker.mjs`.

- [ ] **Step 3: Cài đặt `tools/hooks/circuit-breaker.mjs` và tích hợp 3 pha vào cả 4 adapter**

1. Cài đặt `tools/hooks/circuit-breaker.mjs` (đọc `max_edit_retries` và `task_id` từ `loadTaskSpec()`, lưu gọn `.cache/agent/circuit-state.json`, tạo Human Escalation Card tối đa 15 dòng).
2. `pre-edit.mjs` & `antigravity-adapter.mjs` (`PreToolUse` file tool): ngay đầu kiểm tra `readCircuitState(rootDir)` — nếu `tripped === true` trả `deny` kèm `card` (`< 2 ms`).
3. `post-edit.mjs`, `antigravity-adapter.mjs` (`PostToolUse`), `cursor-adapter.mjs` (`afterFileEdit`): gọi `recordEditOutcome()` với kết quả `checkEditedFile()`; nếu `tripped` trả `card` làm lý do block/followup.
4. `stop-gate.mjs`, `antigravity-adapter.mjs` (`Stop`), `cursor-adapter.mjs` (`stop`): kiểm `if (isCircuitTripped(rootDir)) return null;` (hoặc `{}` cho Cursor) ngay sau kiểm `stop_hook_active`.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/circuit-breaker.test.js tests/gate-canaries.test.js tests/hooks.test.js && npm run fast`
Expected: PASS 18/18 Chim hoàng yến, 0% báo oan, 0 lỗi `npm run fast`.

- [ ] **Step 5: Commit**

```bash
git add tools/hooks/circuit-breaker.mjs tools/hooks/pre-edit.mjs tools/hooks/post-edit.mjs tools/hooks/stop-gate.mjs tools/hooks/antigravity-adapter.mjs tools/hooks/cursor-adapter.mjs tests/circuit-breaker.test.js tests/gate-canaries.test.js
git commit -m "Thêm ngắt mạch Ping-Pong cơ học 3 pha và nâng bộ Chim hoàng yến lên 18/18 ca"
```

---

### Task 5: Ép gọn 2 Skill hiện hữu, siết kiểm Skill trong `tests/rules.test.js` & cập nhật `.claude/settings.json` + `pre-compact.mjs`

**Files:**
- Modify: `.claude/skills/bao-tri-rust-2024/SKILL.md` (`11.121 B → <= 5.000 B`)
- Modify: `.claude/skills/cai-thien-so-do/SKILL.md:15-32` (`21,9 bit → 16,0 bit`, `docs/bai-hoc.md → docs/bai-hoc/INDEX.md`)
- Modify: `tests/rules.test.js:360-390` (trần `<= 5.000 B/SKILL.md` + phủ `.agents/` trong `aiTargets`)
- Modify: `.claude/settings.json:1-82` (`permissions.deny` chặn đọc nhị phân/vendor + `SessionStart` matcher `"compact"`)
- Modify: `tools/hooks/pre-compact.mjs:1-28` (hỗ trợ `--session-start` + tái bơm tóm tắt `task-spec.json`)
- Test: `tests/rules.test.js`, `tests/hooks.test.js`

**Interfaces:**
- Consumes: `loadTaskSpec` từ `tools/hooks/task-spec.mjs`
- Produces (`tools/hooks/pre-compact.mjs`):
  - `evaluatePreCompact(opts?: { rootDir?: string, eventName?: 'PreCompact' | 'SessionStart' }): { hookSpecificOutput: { hookEventName: string, additionalContext: string } }`

- [ ] **Step 1: Viết bài test thất bại trong `tests/rules.test.js` và `tests/hooks.test.js`**

1. Trong `tests/rules.test.js:364`: thêm assertion `Buffer.byteLength(text(f), 'utf8') <= 5000` cho mọi `.claude/skills/*/SKILL.md` và thêm `'.agents'` vào danh sách quét của `scanAiTextSafety()` (`tests/rules.test.js:383`).
2. Trong `tests/hooks.test.js`: thêm test cho `evaluatePreCompact({ rootDir: tmp, eventName: 'SessionStart' })` xác nhận khi có `.cache/agent/task-spec.json` trong `tmp`, `additionalContext` chứa đúng `task_id`, `scope_files` và `accept_cmd`, còn khi không có `task-spec.json` vẫn trả đủ 6 luật bất biến.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test --test-name-pattern="hướng dẫn cho AI|chống đầu độc" tests/rules.test.js && node --test tests/hooks.test.js`
Expected: FAIL vì `.claude/skills/bao-tri-rust-2024/SKILL.md` hiện nặng 11.121 byte (`> 5000`) và `evaluatePreCompact` chưa hỗ trợ `SessionStart` + `task-spec.json`.

- [ ] **Step 3: Ép gọn 2 Skill, cập nhật `pre-compact.mjs` và `.claude/settings.json`**

1. Rút gọn `.claude/skills/bao-tri-rust-2024/SKILL.md` xuống `<= 4.800 byte` (giữ trọn bất biến Fail-Closed, form 1-shot 4 dòng, 5 lệnh `just`/`rust_agent_gate.py`, điều kiện dừng `HALT`/báo cáo Pha 5; loại phần diễn giải trùng lặp giữa mục 2 và mục 3).
2. Sửa `.claude/skills/cai-thien-so-do/SKILL.md` dòng 18 (`16,0 bit mỗi nến`) và dòng 30 (`docs/bai-hoc/INDEX.md`).
3. Cập nhật `tools/hooks/pre-compact.mjs` đọc `loadTaskSpec(rootDir)` để nối thêm khối `TÁC VỤ ĐANG MỞ` ngắn gọn (`<= 6` dòng) khi có `task-spec.json`, hỗ trợ cờ CLI `--session-start` xuất `hookEventName: 'SessionStart'`.
4. Cập nhật `.claude/settings.json`: thêm `Read(./web/data/**)`, `Read(./web/vendor/**)`, `Read(./tests/bench/anh/**)`, `Read(./tests/bench/khac/**)`, `Read(./tools/kernel/rust/target/**)` vào `permissions.deny`; đăng ký hook `SessionStart` với `matcher: "compact"` gọi `node tools/hooks/pre-compact.mjs --session-start`.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `wc -c .claude/skills/*/SKILL.md && node --test --test-name-pattern="hướng dẫn cho AI|chống đầu độc" tests/rules.test.js && node --test tests/hooks.test.js && npm run fast`
Expected: Mọi `SKILL.md <= 5.000 byte`, toàn bộ test đạt 100%, 0 lỗi `npm run fast`.

- [ ] **Step 5: Commit**

```bash
git add .claude/skills/bao-tri-rust-2024/SKILL.md .claude/skills/cai-thien-so-do/SKILL.md .claude/settings.json tools/hooks/pre-compact.mjs tests/rules.test.js tests/hooks.test.js
git commit -m "Ép gọn Skill dưới 5 KB, siết kiểm bảo mật Skill và tái bơm task-spec sau nén ngữ cảnh"
```

---

### Task 6: PR Proof Pack 3 phút & Telemetry trung thực (`tools/pr-proof.mjs` + `tools/hooks/telemetry.mjs`)

**Files:**
- Create: `tools/hooks/telemetry.mjs` (`<= 120` dòng)
- Create: `tools/pr-proof.mjs` (`<= 280` dòng)
- Modify: `.github/pull_request_template.md`
- Modify: `tools/hooks/pre-edit.mjs`, `tools/hooks/post-edit.mjs`, `tools/hooks/antigravity-adapter.mjs`, `tools/hooks/cursor-adapter.mjs` (gọi `appendTelemetryEvent()` an toàn không ném lỗi, `< 2 ms`)
- Test: `tests/pr-proof.test.js` (tạo mới, `<= 280` dòng)

**Interfaces:**
- Consumes: `analyzeImpact` (`tools/arch-map.mjs`), `checkArchGuard` (`tools/arch-guard.mjs`), `loadTaskSpec` (`tools/hooks/task-spec.mjs`), `selectAffectedTests` (`tools/affected.mjs`)
- Produces (`tools/hooks/telemetry.mjs`):
  - `TELEMETRY_REL = '.cache/agent/telemetry.jsonl'`
  - `appendTelemetryEvent(event: Record<string, unknown>, rootDir?: string): void`
  - `readTelemetryEvents(rootDir?: string): Array<Record<string, unknown>>`
- Produces (`tools/pr-proof.mjs`):
  - `buildPrProof(opts?: { rootDir?: string, baseRef?: string, changedFiles?: readonly string[] }): { markdown: string, summary: Record<string, unknown> }`
  - `summarizeMetrics(events: readonly Record<string, unknown>[]): { totalSessions: number, hookBlocksByGate: Record<string, number>, avgRetries: number, circuitBreaks: number, avgHumanReviewMin: number | null }`
  - CLI: `node tools/pr-proof.mjs [--base main] [--metrics] [--record --pr <n> --review-min <m> [--merged] [--clear-spec]]`

- [ ] **Step 1: Viết bài test thất bại `tests/pr-proof.test.js`**

```js
// tests/pr-proof.test.js — các kịch bản bắt buộc:
// 1. appendTelemetryEvent() ghi nối JSONL hợp lệ vào .cache/agent/telemetry.jsonl trong thư mục tạm, readTelemetryEvents() đọc đủ và bỏ qua dòng rỗng/hỏng mà không crash.
// 2. buildPrProof({ rootDir: ROOT, changedFiles: ['web/js/service/store.js'] }) xuất Markdown chứa đủ 5 mục: phạm vi, bán kính ảnh hưởng + @scar/ADR từ arch-map, trạng thái arch-baseline (0 dòng phình), bảng 4 trụ cột tests/moc.json (68 / 105 / 155 / 35 KB) + ảnh kho <= 13, và thống kê cổng chặn.
// 3. summarizeMetrics() tính chính xác hookBlocksByGate (G1..G12), avgRetries, circuitBreaks và chỉ tính avgHumanReviewMin trên các bản ghi có số thật (trả null nếu chưa có bản ghi nào có human_review_min — không bịa số).
// 4. --record --clear-spec ghi bản ghi tổng kết PR vào telemetry.jsonl và dọn sạch task-spec.json.
```

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/pr-proof.test.js`
Expected: FAIL vì chưa có `tools/hooks/telemetry.mjs` và `tools/pr-proof.mjs`.

- [ ] **Step 3: Cài đặt `tools/hooks/telemetry.mjs`, `tools/pr-proof.mjs`, nối sự kiện hook và cập nhật `.github/pull_request_template.md`**

1. Cài đặt `tools/hooks/telemetry.mjs`: `appendFileSync` 1 dòng JSON ngắn, tự tạo `.cache/agent/`, bắt lỗi I/O trả im lặng có ghi chú nếu cần (nhưng không dùng `catch {}` rỗng — ghi `void e` hoặc trả `boolean` rõ ràng theo Luật `no-empty` & cấm `catch {}` nuốt lỗi!).
2. Cài đặt `tools/pr-proof.mjs`: tái sử dụng `analyzeImpact()`, `checkArchGuard()`, `loadTaskSpec()`, đọc `tests/moc.json` và `readTelemetryEvents()` để xuất Markdown PR Proof Pack 3 phút, `--metrics` và `--record`.
3. Gắn `appendTelemetryEvent` nhẹ tại nhánh bị chặn/ngắt mạch của `pre-edit.mjs`, `post-edit.mjs`, `antigravity-adapter.mjs`, `cursor-adapter.mjs` (đính trường `harness: 'claude' | 'antigravity' | 'cursor'`, mã cổng `G1..G12`).
4. Cập nhật `.github/pull_request_template.md` khớp 5 mục PR Proof Pack 3 phút (và ghi rõ lệnh sinh tự động `node tools/pr-proof.mjs --base main`).

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/pr-proof.test.js tests/hooks.test.js && node tools/pr-proof.mjs --metrics && npm run fast`
Expected: PASS 100%, 0 lỗi `npm run fast` và `tools/pr-proof.mjs <= 280` dòng.

- [ ] **Step 5: Commit**

```bash
git add tools/hooks/telemetry.mjs tools/pr-proof.mjs tools/hooks/pre-edit.mjs tools/hooks/post-edit.mjs tools/hooks/antigravity-adapter.mjs tools/hooks/cursor-adapter.mjs .github/pull_request_template.md tests/pr-proof.test.js
git commit -m "Thêm PR Proof Pack 3 phút và telemetry trung thực trong .cache/agent/telemetry.jsonl"
```

---

## CHẶNG 2 — Đồ thị Đa ngôn ngữ, Đối chiếu 4 chiều, CI Rust Parity & Trả nợ Bánh cóc

*(Khuyến nghị vận hành Chặng 1 qua 10–20 tác vụ thực tế để thu dữ liệu `.cache/agent/telemetry.jsonl`, hoặc triển khai nối tiếp ngay nếu muốn hoàn tất trọn bộ.)*

### Task 7: Mở rộng `tools/arch-map.mjs` sang Python/C/Rust + `--shared-utils` & bổ sung 3 Skill miền trọng yếu

**Files:**
- Create: `tools/arch-map-polyglot.mjs` (`<= 180` dòng)
- Create: `.claude/skills/auth-vault-tls/SKILL.md` (`<= 5.000 B`)
- Create: `.claude/skills/conformance-polyglot/SKILL.md` (`<= 5.000 B`)
- Create: `.claude/skills/ui-canvas-a11y/SKILL.md` (`<= 5.000 B`)
- Modify: `tools/arch-map.mjs:100-150,255-296` (giữ `<= 380` dòng)
- Test: `tests/arch-map-polyglot.test.js` (tạo mới, `<= 220` dòng), `tests/rules.test.js`

**Interfaces:**
- Produces (`tools/arch-map-polyglot.mjs`):
  - `parsePolyglotNode(rel: string, text: string, allFiles: ReadonlySet<string>): { exports: string[], imports: string[], scars: string[] }`
  - `listSharedUtils(map: ReturnType<typeof buildArchMap>): Array<{ file: string, layer: string, exports: string[], importedByCount: number }>`
- Produces (`tools/arch-map.mjs`):
  - CLI bổ sung: `node tools/arch-map.mjs --shared-utils [--json]`

- [ ] **Step 1: Viết bài test thất bại `tests/arch-map-polyglot.test.js`**

```js
// tests/arch-map-polyglot.test.js — các kịch bản bắt buộc:
// 1. buildArchMap(ROOT) có mặt tools/kernel/scan.c và tools/kernel/rust/src/types.rs, tools/kernel/rust/src/abi.rs.
// 2. Nút Python (tools/build.py) có exports (def/class) và imports trỏ tới tools/codec.py / tools/build_lib/*.py; analyzeImpact('tools/codec.py').directDependents chứa tools/build.py và relatedTests chứa tests/test_build.py.
// 3. Nút Rust (tools/kernel/rust/src/types.rs) có exports gồm 'rank', 'fold_group_limit', 'sanitize_fine' và importedBy chứa các lát cắt dùng `crate::types`.
// 4. `node tools/arch-map.mjs --shared-utils --json` trả danh sách các mô-đun dùng chung cốt lõi (web/js/core/scope.js, web/js/ui/dom.js, tools/hooks/gates.mjs, tools/agent-report.mjs).
// 5. Hiệu năng: buildArchMap(ROOT) chạy < 150 ms.
```

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/arch-map-polyglot.test.js`
Expected: FAIL vì `arch-map.mjs` chưa quét `.c`/`.rs` và chưa trích `imports`/`exports` cho Python.

- [ ] **Step 3: Cài đặt `tools/arch-map-polyglot.mjs`, nối vào `tools/arch-map.mjs` và viết 3 Skill miền trọng yếu**

1. Cài đặt `tools/arch-map-polyglot.mjs` (thuần regex tĩnh 0 phụ thuộc: Python `from`/`import`/`def`/`class`/`# @scar`; C `scan.c` hàm exported WASM + `#include`; Rust `mod`/`use crate::`/`pub (const)? fn`/`// @scar`).
2. Cập nhật `tools/arch-map.mjs`: đưa `.c` và `.rs` dưới `tools/kernel/` vào `codeFiles`, gọi `parsePolyglotNode()` cho tệp không phải JS, ánh xạ thêm `tests/test_build.py` cho nút Python, và thêm cờ CLI `--shared-utils`.
3. Tạo 3 Skill tinh gọn (`<= 4.500 byte` mỗi tệp, đạt YAML frontmatter và `scanAiTextSafety()`):
   - `.claude/skills/auth-vault-tls/SKILL.md`
   - `.claude/skills/conformance-polyglot/SKILL.md`
   - `.claude/skills/ui-canvas-a11y/SKILL.md`

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/arch-map-polyglot.test.js tests/arch-guard.test.js && node --test --test-name-pattern="hướng dẫn cho AI|chống đầu độc" tests/rules.test.js && npm run fast`
Expected: PASS 100%, `buildArchMap(ROOT) < 150 ms`, tất cả 6 Skill `<= 5.000 byte`.

- [ ] **Step 5: Commit**

```bash
git add tools/arch-map-polyglot.mjs tools/arch-map.mjs .claude/skills/auth-vault-tls/SKILL.md .claude/skills/conformance-polyglot/SKILL.md .claude/skills/ui-canvas-a11y/SKILL.md tests/arch-map-polyglot.test.js
git commit -m "Mở rộng arch-map sang Python/C/Rust với --shared-utils và thêm 3 Skill miền trọng yếu"
```

---

### Task 8: Đối chiếu đa ngôn ngữ 0-crate (`tests/diff-polyglot.test.js` + `tests/py/test_diff_polyglot.py`) & property test Rust `types.rs`

**Files:**
- Create: `tests/diff-polyglot.test.js` (`<= 350` dòng, thuần Node)
- Create: `tests/py/test_diff_polyglot.py` (`<= 200` dòng, thuần Python + NumPy sẵn có)
- Modify: `tests/test_build.py:11-34` (export `DiffPolyglotTest`)
- Modify: `tools/kernel/rust/src/types.rs` (thêm 1.000 ca property test seeded trong `#[cfg(test)]`)
- Modify: `tools/kernel/rust-build.mjs:180-265,350-365` (vá `--check --parity` chạy cả hai + thêm `tests/diff-polyglot.test.js` vào `parityCheck()`)
- Test: `tests/diff-polyglot.test.js`, `tests/test_build.py`, `cargo test` (tại `tools/kernel/rust/`)

**Interfaces:**
- Consumes: `pack`/`unpack`/`check` (`web/js/core/codec.js`), `make` (`web/js/core/kernel.js`), `scan` (`web/js/core/match.js`), `oracle` (`tests/oracle.js`), `pack_block`/`unpack_block` (`tools/codec.py`)
- Produces:
  - Hằng số đồng nhất giữa JS và Python: `POLYGLOT_SEED = 0x2026_1230`, `POLYGLOT_CASES = 200`, thuật toán `mulberry32(seed)` cho ra cùng 200 chuỗi nến biên hiểm và cùng mã băm SHA-256 tổng hợp của toàn bộ khối `.bin` đã nén (`EXPECTED_CORPUS_SHA256`).
  - `tools/kernel/rust-build.mjs`: hỗ trợ kết hợp `--check --parity` chạy tuần tự `checkRustBuild()` rồi `parityCheck()`.

- [ ] **Step 1: Viết bài test thất bại `tests/diff-polyglot.test.js`, `tests/py/test_diff_polyglot.py` và ca test Rust seeded trong `tools/kernel/rust/src/types.rs`**

1. `tests/diff-polyglot.test.js` (thuần Node — Review Focus #5: 0 phụ thuộc Python/Rust):
   - Sinh 200 chuỗi nến biên hiểm từ `mulberry32(0x20261230)` (cận tràn `i32`, nến phẳng `idle`, biên độ `0`, mẫu 1–4 nến rơi vào `[first, 14)`, bước nhảy đột biến).
   - Khẳng định: giải mã `JS unpack()` khớp từng byte với `C WASM unpack()`; `match.scan()` khớp tuyệt đối top-20 với `tests/oracle.js`; SHA-256 tổng hợp của 200 khối `.bin` khớp hằng số `EXPECTED_CORPUS_SHA256`.
   - Khi `process.env['MINHNO1_RUST_WASM']` được truyền bởi `rust-build.mjs --parity`, nạp trực tiếp nhị phân Rust WASM và đối chiếu từng bit với C WASM & Oracle trên cả 200 chuỗi.
2. `tests/py/test_diff_polyglot.py`: dùng cùng `mulberry32(0x20261230)` (phép toán 32-bit unsigned `>>> 0` trong Python) sinh đúng 200 chuỗi, nén bằng `tools/codec.py`, khẳng định SHA-256 tổng hợp khớp từng byte với `EXPECTED_CORPUS_SHA256` của bản JS (chứng minh JS ↔ Python khớp 100% mà không gọi subprocess xuyên ngôn ngữ trong job `js`!).
3. `tools/kernel/rust/src/types.rs`: trong `#[cfg(test)]`, thêm `prop_seeded_1000_cases()` (0 crate ngoài, `xorshift64`/Mulberry32 1.000 lượt) kiểm mọi bất biến `rank()`, `nonneg_usize()`, `sanitize_fine()`, `fold_group_limit()`, `sieve_window_limit()`.

- [ ] **Step 2: Chạy test xác nhận thất bại ban đầu trước khi chốt `EXPECTED_CORPUS_SHA256` và vá `rust-build.mjs`**

Run: `node --test tests/diff-polyglot.test.js && python3 -m unittest tests/test_build.py`
Expected: FAIL trước khi chốt checksum đối chiếu 2 chiều JS ↔ Python và vá cờ `--check --parity`.

- [ ] **Step 3: Hoàn thiện checksum đối chiếu JS ↔ Python, nối `tests/test_build.py`, bổ sung `types.rs` và vá `tools/kernel/rust-build.mjs`**

1. Đối chiếu thực tế đầu ra 200 khối `.bin` giữa JS và Python (`tools/codec.py`), ghim `EXPECTED_CORPUS_SHA256` trùng khớp 100% ở cả `tests/diff-polyglot.test.js` và `tests/py/test_diff_polyglot.py`; xuất `DiffPolyglotTest` trong `tests/test_build.py`.
2. Trong `tools/kernel/rust-build.mjs`:
   - Sửa khối `if (isDirectRun())` thành chạy độc lập các cờ: nếu có `--check` thì chạy `checkRustBuild()`; nếu có `--parity` thì chạy `parityCheck()` (không dùng `else if` loại trừ nhau); giữ `--audit` làm mặc định khi không truyền cờ khác.
   - Trong `parityCheck()`: thêm `tests/diff-polyglot.test.js` vào danh sách chạy kèm `MINHNO1_RUST_WASM=<wasmFile>`.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/diff-polyglot.test.js && python3 -m unittest tests/test_build.py && python3 -O -m unittest tests/test_build.py && node tools/kernel/rust-build.mjs --audit && npm run fast`
Expected: PASS 100% trên cả Node thuần, Python thường, Python `-O`, và nếu máy có `cargo`: `cargo test --manifest-path tools/kernel/rust/Cargo.toml` PASS 100%.

- [ ] **Step 5: Commit**

```bash
git add tests/diff-polyglot.test.js tests/py/test_diff_polyglot.py tests/test_build.py tools/kernel/rust/src/types.rs tools/kernel/rust-build.mjs
git commit -m "Thêm đối chiếu đa ngôn ngữ 0-crate 200 ca biên hiểm, 1.000 ca Rust seeded và vá cờ --check --parity"
```

---

### Task 9: Kích hoạt CI Rust Parity (`rustup` + `rust-toolchain.toml`, giữ nguyên bất biến chỉ-`actions/*`)

**Files:**
- Create: `tools/kernel/rust/rust-toolchain.toml`
- Modify: `tools/ci-plan.mjs:9-155` (thêm `runRustParity` / `run_rust_parity`)
- Modify: `.github/workflows/check.yml:21-31,208-226` (job `plan` xuất `run_rust_parity`, job `nguon` cài target `wasm32-unknown-unknown` bằng `rustup` + cache/tải `assets.mjs candles` + chạy `rust-build.mjs --check --parity`)
- Test: `tests/ci-plan.test.js`, `tests/rules.test.js`

**Interfaces:**
- Consumes: `tools/kernel/rust-build.mjs --check --parity` (từ Task 8)
- Produces (`tools/ci-plan.mjs`):
  - `CiPlan.runRustParity: boolean` (`true` khi `full` hoặc có tệp khớp `/^tools\/kernel\/rust\/.+|^\.github\/workflows\/check\.yml$/`)
  - `formatGithubOutputs(plan)` xuất thêm dòng `run_rust_parity=<true|false>`

- [ ] **Step 1: Viết bài test thất bại trong `tests/ci-plan.test.js`**

Thêm 3 kịch bản:
1. `planCi(['tools/kernel/rust/src/types.rs'])` → `runNguon: true`, `runRustParity: true`, `docsOnly: false`.
2. `planCi(['tools/kernel/scan.c'])` → `runNguon: true`, `runRustParity: false` (chỉ sửa C không ép dựng Rust trên CI).
3. `planCi(null)` (fail-closed) → `full: true`, `runRustParity: true`, và `formatGithubOutputs(plan)` có `run_rust_parity=true`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/ci-plan.test.js`
Expected: FAIL vì `CiPlan` chưa có trường `runRustParity`.

- [ ] **Step 3: Tạo `tools/kernel/rust/rust-toolchain.toml`, cập nhật `tools/ci-plan.mjs` và `.github/workflows/check.yml`**

1. Tạo `tools/kernel/rust/rust-toolchain.toml` khớp `rust-version = "1.101"` trong `Cargo.toml` (`[toolchain]`, `channel = "1.101"`, `components = ["rustfmt", "clippy"]`, `targets = ["wasm32-unknown-unknown"]`).
2. Cập nhật `tools/ci-plan.mjs`: thêm `RUST_PARITY_TRIGGER_RE` và trường `runRustParity` + `formatGithubOutputs()`.
3. Cập nhật `.github/workflows/check.yml`:
   - Trong `plan.outputs`: thêm `run_rust_parity: ${{ steps.p.outputs.run_rust_parity }}`.
   - Trong job `nguon` (giữ `permissions: { contents: read }`, **không** thêm bất kỳ Action ngoài `actions/*`): khi `needs.plan.outputs.run_rust_parity == 'true'`, chạy:
     - `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6` cho `.cache/assets` (`assets-candles-${{ hashFiles('tools/assets.json') }}`) + `node tools/assets.mjs candles`
     - `rustup show active-toolchain` (tự động nhận `tools/kernel/rust/rust-toolchain.toml` và cài `wasm32-unknown-unknown`/`rustfmt`/`clippy` qua `rustup` sẵn trên `ubuntu-24.04`)
     - `node tools/kernel/rust-build.mjs --check --parity`
   - Khi `run_rust_parity != 'true'`, vẫn chạy `node tools/kernel/rust-build.mjs --audit` như cũ.

- [ ] **Step 4: Chạy kiểm định xác nhận xanh**

Run: `node --test tests/ci-plan.test.js && node --test --test-name-pattern="quy trình trên GitHub" tests/rules.test.js && npm run fast`
Expected: PASS 100%, `tests/rules.test.js:133` xác nhận 0 Action ngoài `actions/*` và mọi SHA 40 ký tự hợp lệ.

- [ ] **Step 5: Commit**

```bash
git add tools/kernel/rust/rust-toolchain.toml tools/ci-plan.mjs .github/workflows/check.yml tests/ci-plan.test.js
git commit -m "Kích hoạt kiểm định CI Rust --check --parity qua rustup giữ nguyên bất biến chỉ-actions/*"
```

---

### Task 10: Trả nợ Bánh cóc trên 6 tệp sản xuất/công cụ trong `tools/arch-baseline.json` (về ngưỡng vàng 150–400 dòng)

**Files:**
- Modify & Split (lần lượt 6 đợt nhỏ độc lập, mỗi đợt 1 commit sạch; mỗi tệp mới đạt `150..400` dòng, 100% Named Exports, đúng 4 tầng một chiều):
  1. `web/js/service/store.js` (`479 → <= 400`) → tách phần lưu trữ/khởi tạo khối cục bộ sang `web/js/service/store-cache.js` (cùng tầng `service/`).
  2. `tools/hooks/image-guard.mjs` (`453 → <= 400`) → tách bộ nhận diện magic bytes & danh sách trắng sang `tools/hooks/image-policy.mjs`.
  3. `web/js/ui/photo.js` (`437 → <= 400`) → tách thao tác vẽ/cắt khung ảnh sang `web/js/ui/photo-crop.js` (cùng tầng `ui/`).
  4. `tools/serve.mjs` (`437 → <= 400`) → tách xử lý định tuyến/header bảo mật sang `tools/serve-http.mjs`.
  5. `web/js/ui/match-screen.js` (`422 → <= 400`) → tách phần kết xuất bảng/chi tiết kết quả sang `web/js/ui/match-view.js` (cùng tầng `ui/`).
  6. `web/js/ui/editor.js` (`412 → <= 400`) → tách bộ điều khiển thao tác kính lúp/kéo mốc sang `web/js/ui/editor-gesture.js` (cùng tầng `ui/`).
- Modify: `tools/arch-baseline.json` (xóa lần lượt cả 6 tệp khỏi `"files"`, giảm từ 13 → 7 tệp chỉ còn nhóm `tests/*.test.js`).
- Test: `npm run affected`, `npm run arch`, `npm run build`, `npm test`, và `npm run check` ở cuối cùng.

**Interfaces:**
- Giữ nguyên 100% các Named Exports công khai của cả 6 tệp gốc (có thể re-export từ mô-đun con nếu cần) để 0 call-site bên ngoài bị gãy.

- [ ] **Step 1: Đo đường cơ sở trước khi tách**

Run: `node tools/arch-map.mjs --impact web/js/service/store.js && node tools/arch-guard.mjs --agent`
Expected: Xác nhận danh sách phụ thuộc, thẻ `@scar`, `relatedTests` và `baselineCount = 13`.

- [ ] **Step 2: Tách lần lượt từng tệp trong 6 tệp theo vòng lặp an toàn (1 tệp = 1 vòng kiểm + 1 commit)**

Với mỗi tệp trong danh sách `(store.js → image-guard.mjs → photo.js → serve.mjs → match-screen.js → editor.js)`:
1. Chạy `node tools/arch-map.mjs --impact <tệp>` và đọc thẻ `@scar` ở đầu tệp.
2. Tách nhóm hàm gắn kết chặt sang mô-đun con cùng tầng (`150..380` dòng, 100% Named Exports, giữ nguyên toàn bộ chữ ký export của tệp gốc, không vi phạm hướng phụ thuộc 4 tầng).
3. Xóa tệp đó khỏi `tools/arch-baseline.json` ngay khi số dòng `<= 400`.
4. Chạy `node tools/affected.mjs --agent && node tools/arch-guard.mjs --agent && npm run build` xác nhận đạt 100% và 4 trụ cột Gzip `tests/moc.json` không tăng.
5. Commit riêng cho tệp đó bằng tiếng Việt kèm số dòng trước–sau (ví dụ: `Tách web/js/service/store-cache.js, rút store.js từ 479 xuống 345 dòng và xóa khỏi arch-baseline`).

- [ ] **Step 3: Kiểm định tổng thể toàn kho sau khi hoàn tất cả 6 tệp**

Run: `npm run fast && npm run build && npm test && node tools/pr-proof.mjs --base main`
Expected: `tools/arch-baseline.json` còn đúng **7** tệp (`0` tệp `web/js/`, `0` tệp `tools/`), `npm run build` đạt 4 trụ cột `tests/moc.json`, `npm test` đạt 100%, và chạy `npm run check` đầy đủ trước khi gộp nhánh.

---

## Kiểm định kết thúc toàn kế hoạch

- [ ] Chạy đủ Tầng 1–3: `npm run fast`, `npm run build`, `npm test`, `npm run check` (khi có đủ assets & browser).
- [ ] Xác nhận 18/18 Chim hoàng yến (`tests/gate-canaries.test.js`), 0 cảnh báo Oxlint/TS 7/Ruff, `AGENTS.md < 5 KB`, tất cả 6 Skill `<= 5 KB`, và sinh PR Proof Pack bằng `node tools/pr-proof.mjs --base main`.

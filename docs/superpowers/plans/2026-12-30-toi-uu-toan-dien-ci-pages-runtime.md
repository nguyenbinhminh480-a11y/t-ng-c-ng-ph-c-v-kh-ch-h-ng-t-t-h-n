# Kế hoạch Triển khai Tối ưu Toàn diện (CI/Pages, Pipeline Nến, Kiểm thử & Ứng dụng Web)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rút ngắn thời gian xác nhận GitHub Actions & đăng GitHub Pages từ ~5m05s xuống ≤ 1m45s (push sửa `web/`) và ~25–55s (push sửa `docs/`/`tests/`/`tools/`), đồng thời tối ưu pipeline nối nến Python, tốc độ kiểm thử cục bộ và kéo `mainThreadJsParse` từ 154,9 KB xuống ≤ 135 KB.

**Architecture:** Tách 6 khối độc lập liên kết qua giao diện tường minh: (1) bộ lập kế hoạch CI fail-closed thuần Node `tools/ci-plan.mjs` dùng chung cho CI và `tools/affected.mjs`, (2) bộ cài Playwright thông minh `tools/install-browser.mjs` bỏ `apt-get` thừa khi cache/lib đã đủ, (3) tối ưu `tools/build.py` gộp 12 khung dẫn xuất từ 3 khung nền & `tools/verify.py --since`, (4) sharding song song cho `tests/e2e.cjs`, `tests/bench/run.mjs`, `tools/check.mjs` + tối ưu test JS chậm + khóa mốc `tests/moc.json`, (5) tách mã luồng chính `web/js/core/match-hits.js` khỏi nhân quét worker để hạ ngân sách parse JS, và (6) hợp nhất vào `.github/workflows/{check,pages,safari,speed}.yml` với cache nến ngày và kiểm chứng hợp đồng workflow.

**Tech Stack:** Node.js 22/24 ESM (`node:test`), TypeScript 7 (`tsc`), Oxlint, esbuild, Python 3.12/3.13 + NumPy + Ruff, Playwright Chromium, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-30-toi-uu-toan-dien-ci-pages-runtime-design.md`

## Global Constraints

- Mọi giao tiếp, chú thích mã và thông điệp kiểm thử bằng tiếng Việt; ưu tiên số đo trước–sau.
- Giữ trọn 6 luật bất biến và 11 cổng cơ học (`tools/arch-guard.mjs`, `tools/proof-gate.mjs`): tệp mới `web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`; cấm tăng LOC tệp trong `tools/arch-baseline.json`; 100% Named Exports ở `web/js/` và `tools/`; 0 đường tắt né kiểm tra (`as any`, `@ts-*`, `eslint-disable`, `# noqa`, `.skip`, `.only`).
- Kiến trúc 4 tầng một chiều `ui → service → io → core`; `web/js/core/` thuần hàm xác định (0 DOM/mạng/lưu trữ/timer/`console`/`node:*`).
- Mọi workflow GitHub phải giữ `permissions: {}`, `persist-credentials: false`, chỉ dùng `./.github/workflows/*.yml` hoặc `actions/*@<40-hex-sha> # vN`, không nội suy trực tiếp `${{ inputs|vars|github.event }}` trong `run:`, job có `: write` chỉ được chạy `actions/deploy-pages`.
- Không nới trần trong `tests/moc.json`, `tools/arch-baseline.json`, `tools/capacity.json`; chỉ được siết chặt khi số đo tốt hơn.
- Cấm ghi rác vào `/tmp` hoặc thêm ảnh ngoài danh sách trắng 13 ảnh; mọi tệp tạm dùng `$HOME/.cache/minhno1-scratch/` rồi xoá.

## Review Focus

- **Diff rỗng / thiếu base SHA / `workflow_dispatch` trong `tools/ci-plan.mjs`:** nếu không lấy được danh sách tệp thay đổi hợp lệ (force-push, shallow clone, `00000000...`, hoặc tệp lạ ngoài bảng phân loại), bắt buộc fail-closed bật đủ 100% (`run_static`, `run_js`, `run_py`, `run_web`, `run_anh`, `run_nguon`, `run_deploy`).
- **Máy sạch thiếu thư viện `.so` cho Chromium trong `tools/install-browser.mjs`:** khi `ldd` báo thiếu bất kỳ thư viện chia sẻ nào hoặc không chạy được `ldd`, phải tự động rơi về `playwright install-deps chromium` thay vì âm thầm bỏ qua.
- **Lệch biên `seam` hoặc `idle` khi gộp 12 khung dẫn xuất trong `tools/build.py update`:** nối nến nền `1m`/`5m`/`1h` rồi gộp sang `3m`, `15m`, `30m`, `2h`…`1M` phải khớp tuyệt đối với `tests/data.test.js` và bảo toàn nến `seam` Bitstamp/Binance khi có.
- **Lệch tổng kết quả khi chia lát `tests/bench/run.mjs` (`--shard=k/N` + `--merge`):** tổng số ảnh và từng chỉ số `moc.json` (gồm `khoanh sát vài nến` và `vùng không có nến`) sau khi gom 2 lát phải khớp tuyệt đối 100% với chạy 1 lát, và nếu thiếu/trùng lát thì báo lỗi fail-closed.
- **Dọn `clearScratchCaches()` trên luồng chính khi trình duyệt không có Worker:** tách `web/js/core/match-hits.js` không được làm rò rỉ bộ đệm nháp FFT nếu trình duyệt rơi vào nhánh fallback `web/js/service/jobs.js` rồi người dùng khoá phiên (`MatchScreen.pause()`).

---

## Cấu trúc tệp thay đổi

- **Mới:**
  - `tools/ci-plan.mjs` — phân loại tệp thay đổi fail-closed thành kế hoạch chạy CI/Pages (dùng chung cho CI và `tools/affected.mjs`).
  - `tests/ci-plan.test.js` — kiểm thử đơn vị + mọi ca biên fail-closed cho `tools/ci-plan.mjs`.
  - `tools/install-browser.mjs` — cài Playwright/Chromium thông minh theo kiểm tra phiên bản + binary + `ldd`.
  - `tests/install-browser.test.js` — kiểm thử đơn vị 3 nhánh (đủ sẵn / thiếu binary / thiếu `.so` theo `ldd`).
  - `web/js/core/match-hits.js` — tách phần luồng chính nhẹ (`LEFT`, `RIGHT`, `merge`, `Best`, `outcome`, hook dọn scratch) khỏi nhân quét nặng `web/js/core/match.js`.
- **Sửa:**
  - `web/js/core/match.js`, `web/js/service/search.js`, `web/js/service/store.js`, `web/js/ui/match-screen.js`, `tools/arch-baseline.json`, `ARCHITECTURE.md`, `docs/kien-truc.md`
  - `package.json`, `tools/affected.mjs`, `tools/check.mjs`
  - `tools/build.py`, `tools/build_lib/storage.py`, `tools/verify.py`, `tests/py/test_assets_update.py`, `tests/py/test_archive_verify.py`
  - `tests/e2e.cjs`, `tests/bench/run.mjs`, `tests/moc.json`, `README.md` (cùng tối ưu các tệp `tests/*.test.js` chậm nhất sau khi đo)
  - `.github/workflows/check.yml`, `.github/workflows/pages.yml`, `.github/workflows/safari.yml`, `.github/workflows/speed.yml`, `tests/publish.test.js`, `tests/rules.test.js`, `docs/bai-hoc/ci-toolchain.md`

---

### Task 1: Bộ lập kế hoạch CI Fail-Closed (`tools/ci-plan.mjs`) và tích hợp `tools/affected.mjs`

**Files:**
- Create: `tools/ci-plan.mjs`
- Modify: `tools/affected.mjs`
- Test: `tests/ci-plan.test.js`

**Interfaces:**
- Produces (`tools/ci-plan.mjs`):
  - `planCi(changedFiles: readonly string[] | null, opts?: { eventName?: string }): CiPlan`
  - `CiPlan = { full: boolean, runStatic: boolean, runJs: boolean, runPy: boolean, runWeb: boolean, runAnh: boolean, runNguon: boolean, runDeploy: boolean, docsOnly: boolean, reason: string, changedCount: number }`
  - CLI: `node tools/ci-plan.mjs [--base <sha>] [--head <sha>] [--event <name>] [--files <a,b>] [--github-output <path>] [--format=json]`

- [ ] **Step 1: Viết bài test thất bại `tests/ci-plan.test.js`**

Kiểm tra đủ 7 kịch bản (gồm ca Review Focus):
1. `changedFiles = null` hoặc `eventName = 'workflow_dispatch'` → `full: true` và mọi cờ `run*` đều `true`.
2. Chỉ sửa `docs/kien-truc.md`, `README.md`, `AGENTS.md` → `docsOnly: true`, `runStatic: true`, `runJs: true` (hoặc `rules`), `runDeploy: false`, `runWeb: false`, `runAnh: false`, `runNguon: false`.
3. Chỉ sửa `tests/arch-guard.test.js` hoặc `tools/check.mjs` → `runStatic: true`, `runJs: true`, `runDeploy: false`, `runWeb: false`, `runAnh: false`.
4. Sửa `web/style.css` hoặc `web/js/ui/auth-gate.js` → `runStatic: true`, `runJs: true`, `runWeb: true`, `runDeploy: true`, `runAnh: false`, `runNguon: false`.
5. Sửa `web/js/core/reader/paint.js` hoặc `tests/moc.json` → bật thêm `runAnh: true`.
6. Sửa `tools/kernel/scan.c` hoặc `web/vendor/fonts/inter-400.woff2` → bật thêm `runNguon: true`.
7. Sửa tệp lạ ở gốc (vd `unknown-root.cfg`) → fail-closed `full: true`, tất cả cờ `true`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/ci-plan.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` cho `tools/ci-plan.mjs`).

- [ ] **Step 3: Cài đặt `tools/ci-plan.mjs` (≤ 200 dòng, Named Exports, chuẩn TS 7 JSDoc)**

Xây dựng bảng quy tắc khớp đường dẫn tường minh (fail-closed với mọi đường dẫn lạ hoặc thiếu base/head/empty-on-error), hỗ trợ đọc danh sách tệp từ `--files`, stdin hoặc `git diff --name-only <base>...<head>`, xuất JSON chuẩn và ghi định dạng `key=value` vào `$GITHUB_OUTPUT` khi truyền `--github-output`.

- [ ] **Step 4: Đồng bộ `tools/affected.mjs` dùng chung `planCi()`**

Cập nhật `tools/affected.mjs` nhập `planCi` từ `./ci-plan.mjs` để nhận biết chính xác `runPython`, `runWeb`, `runAnh`, `runDeploy` trong chế độ `--dry-run` / `--format=json`, giữ nguyên toàn bộ tương thích hiện có.

- [ ] **Step 5: Chạy kiểm thử + kiểm tĩnh**

Run: `node --test tests/ci-plan.test.js tests/arch-guard.test.js && node tools/arch-guard.mjs`
Expected: PASS 100%, 0 lỗi `arch-guard`.

- [ ] **Step 6: Commit**

```bash
git add tools/ci-plan.mjs tools/affected.mjs tests/ci-plan.test.js
git commit -m "Thêm bộ lập kế hoạch CI fail-closed tools/ci-plan.mjs và nối với affected.mjs"
```

---

### Task 2: Cài đặt Playwright/Chromium không chạy `apt-get` thừa (`tools/install-browser.mjs`)

**Files:**
- Create: `tools/install-browser.mjs`
- Modify: `package.json:18`
- Test: `tests/install-browser.test.js`

**Interfaces:**
- Produces (`tools/install-browser.mjs`):
  - `PLAYWRIGHT_VERSION = '1.63.0'`
  - `hasMissingSharedLibs(executablePath: string, runLdd?: (exe: string) => { ok: boolean, stdout: string }): boolean`
  - `ensureBrowser(deps?: BrowserInstallDeps): { installedPackage: boolean, installedBinary: boolean, installedDeps: boolean, executablePath: string }`

- [ ] **Step 1: Viết bài test thất bại `tests/install-browser.test.js`**

Kiểm tra 4 ca (gồm Review Focus):
1. Đã có `playwright@1.63.0` + binary tồn tại + `ldd` không có dòng `not found` → 0 lệnh cài chạy (`installedPackage: false`, `installedBinary: false`, `installedDeps: false`).
2. Thiếu `playwright` hoặc sai phiên bản → gọi `npm i --no-save --ignore-scripts playwright@1.63.0`.
3. Có gói `playwright` nhưng thiếu binary Chromium → gọi `playwright install chromium` (không `--with-deps` nếu `ldd` sau đó đủ).
4. Binary có nhưng `ldd` báo `libgbm.so.1 => not found` hoặc `ldd` lỗi trên Linux → bắt buộc gọi `playwright install-deps chromium`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `node --test tests/install-browser.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Cài đặt `tools/install-browser.mjs` và cập nhật `package.json`**

- Viết `tools/install-browser.mjs` thuần Node (`execFileSync`, tuyệt đối không dùng `exec`/`execSync` shell injection theo `.oxlintrc.json`), ghim cứng `PLAYWRIGHT_VERSION = '1.63.0'`, không gọi `npx`.
- Đổi `"browser"` trong `package.json` thành `"node tools/install-browser.mjs"`.

- [ ] **Step 4: Chạy kiểm thử và xác minh `npm run browser` thực tế**

Run: `node --test tests/install-browser.test.js && npm ci --ignore-scripts && npm run browser`
Expected: Test PASS, cài Playwright và Chromium thành công; chạy lại `npm run browser` lần 2 hoàn tất trong **≤ 2 giây**.

- [ ] **Step 5: Commit**

```bash
git add tools/install-browser.mjs tests/install-browser.test.js package.json
git commit -m "Tối ưu npm run browser qua tools/install-browser.mjs, bỏ apt-get thừa khi cache đã đủ"
```

---

### Task 3: Tối ưu Pipeline Dữ liệu Nến (`tools/build.py`, `tools/build_lib/storage.py`, `tools/verify.py`)

**Files:**
- Modify: `tools/build_lib/storage.py:118-193`
- Modify: `tools/build.py:171-239`
- Modify: `tools/verify.py:213-381`
- Test: `tests/py/test_assets_update.py`, `tests/py/test_archive_verify.py`

**Interfaces:**
- Produces (`tools/build_lib/storage.py`):
  - `update_derived_from_base(asset: str, tf: str, meta: dict[str, Any], base_meta: dict[str, Any], base_ohlc: NDArray[np.int64], base_idle: NDArray[np.bool_], *, derived_from_map: Mapping[str, str], switch_ms: int) -> tuple[str, str, dict[str, Any], str]`
- Produces (`tools/verify.py`):
  - Hỗ trợ CLI `--no-bitstamp` (hoặc tự động bỏ Bitstamp khi có `--since <ms>`, giữ nguyên mặc định đầy đủ khi không truyền cờ) và `python3 tools/verify.py --since <ms>` chỉ đối chiếu từ mốc `ms` trở đi (đã có sẵn ở `pick_starts`, bổ sung in rõ số lượng lời gọi & kiểm định chặt khi `since_ms` vượt quá kho).

- [ ] **Step 1: Viết test Python thất bại cho gộp 12 khung dẫn xuất từ 3 khung nền & kiểm `seam` (Review Focus)**

Trong `tests/py/test_assets_update.py`: thêm bài test xác minh:
- Khi gọi `build.main()` ở chế độ `update` trên 1 đồng có đủ 3 khung nền (`1m`, `5m`, `1h`) + các khung dẫn xuất (`3m`, `15m`, `4h`, `1d`, `1w`, `1M`, gồm cả ca có `seam` của BTC):
  - `api_klines` CHỈ được gọi cho 3 khung nền (`1m`, `5m`, `1h`), **0 lần gọi** cho các khung dẫn xuất.
  - Metadata `count`, `end`, `close`, `idle`, `seam` của mọi khung dẫn xuất khớp 100% với `build.write()` dựng từ đầu trên dãy đầy đủ.

- [ ] **Step 2: Chạy test Python xác nhận thất bại**

Run: `python3 -m unittest tests.py.test_assets_update`
Expected: FAIL (hiện tại `build.main()` gọi `api_klines` cho cả khung dẫn xuất).

- [ ] **Step 3: Cài đặt `update_derived_from_base` trong `tools/build_lib/storage.py` và điều phối 2 pha trong `tools/build.py`**

- Trong `tools/build.py`: khi `updating=True`, tách pha 1 cập nhật các khung lưu vật lý (`STORED_TFS` có trong `tfs`) bằng `ThreadPoolExecutor(min(15, len(base_jobs)))` cho I/O mạng (hoặc `ProcessPoolExecutor` cho phần nén) và giữ lại cặp `(ohlc_tail, idle_tail)` / khung nền vừa cập nhật; pha 2 tính metadata các khung `derivedFrom` trực tiếp từ khung nền đã cập nhật trong bộ nhớ bằng `resample`/`densify` (nếu người dùng chỉ gọi `build.py update 4h` mà không gọi khung nền `1h`, rơi về gọi `update()` như cũ).
- Trong `tools/verify.py`: đảm bảo chế độ `--since <ms>` chỉ kiểm phần nến mới từ mốc `ms` (không tải Bitstamp cũ), đồng thời luôn chạy toàn bộ kiểm định nội tại (`load()` checksum/overlap/seam/OHLC/idle).

- [ ] **Step 4: Chạy kiểm thử Python (`py`, `pyopt`, `ruff`)**

Run: `node tools/check.mjs ruff py pyopt`
Expected: ĐẠT cả 3 bước, 0 cảnh báo Ruff.

- [ ] **Step 5: Commit**

```bash
git add tools/build.py tools/build_lib/storage.py tools/verify.py tests/py/test_assets_update.py tests/py/test_archive_verify.py
git commit -m "Tối ưu build.py update gộp 12 khung dẫn xuất từ 3 khung nền, bỏ 60 lời gọi Binance thừa"
```

---

### Task 4: Tối ưu Ngân sách Luồng Chính `web/js/` (`mainThreadJsParse` 154,9 KB → ≤ 135 KB)

**Files:**
- Create: `web/js/core/match-hits.js`
- Modify: `web/js/core/match.js`
- Modify: `web/js/service/search.js`
- Modify: `web/js/service/store.js`
- Modify: `web/js/ui/match-screen.js`
- Modify: `tools/arch-baseline.json`
- Modify: `ARCHITECTURE.md`, `docs/kien-truc.md`
- Test: `tests/match.test.js`, `tests/phase3.test.js`, `tests/toolchain.test.js`, `tests/rules.test.js`

**Interfaces:**
- Produces (`web/js/core/match-hits.js`):
  - `LEFT = 1`, `RIGHT = 2`
  - `merge<T extends MergeableHit>(hits: readonly T[], n: number, keep?: number): T[]`
  - `class Best<T extends MergeableHit = SearchHit>`
  - `outcome(close: number, after: PriceSeries | null | undefined): OutcomeSummary | null`
  - `registerScratchCleaner(fn: () => void): void` và `clearRegisteredScratchCaches(): void` (thuần hàm quản lý tập callback trong bộ nhớ, để `web/js/core/match.js` tự đăng ký khi thực sự được nạp, giúp `MatchScreen.pause()` dọn sạch bộ đệm nháp ở cả chế độ fallback luồng chính mà không kéo `core/match.js`/`core/fft.js` vào gói luồng chính).

- [ ] **Step 1: Đo số đo cơ sở `dist/` và ghi nhận bài test Review Focus**

Run: `node tools/build-web.mjs`
Ghi lại chính xác 5 chỉ số trước khi sửa (`mở cổng`, `màn chính`, `parse JS`, `gói lười`, `tổng`).
Thêm bài test trong `tests/phase3.test.js` xác nhận: `clearRegisteredScratchCaches()` gọi từ `web/js/core/match-hits.js` dọn sạch `scratchCacheBytes() === 0` sau khi `core/match.js` đã cấp phát `roomOf()`.

- [ ] **Step 2: Chạy test mới xác nhận thất bại**

Run: `node --test tests/phase3.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` cho `match-hits.js`).

- [ ] **Step 3: Tách `web/js/core/match-hits.js`, tái xuất từ `web/js/core/match.js`, cập nhật 3 nơi gọi trên luồng chính**

- Di chuyển `LEFT`, `RIGHT`, `merge`, `Best`, `outcome` sang `web/js/core/match-hits.js` (≤ 120 dòng, thuần `core/`, chỉ import `OHLC` từ `./candles.js` và `SpacingFilter` từ `./ds.js`).
- Trong `web/js/core/match.js`: nhập và `export { Best, LEFT, RIGHT, merge, outcome }` từ `./match-hits.js` + gọi `registerScratchCleaner(clearScratchCaches)`.
- Trong `web/js/service/search.js`, `web/js/service/store.js`, `web/js/ui/match-screen.js`: chuyển sang nhập từ `../core/match-hits.js` (dùng `clearRegisteredScratchCaches()` trong `MatchScreen.pause()`).
- Rút `web/js/core/match.js` khỏi `tools/arch-baseline.json` (vì đã xuống ≤ 400 dòng!).
- Cập nhật số tệp tầng `core/` từ `(27 tệp)` → `(28 tệp)` trong `ARCHITECTURE.md` và `docs/kien-truc.md`.

- [ ] **Step 4: Đo lại `dist/` và chạy kiểm định đầy đủ tầng lõi + toolchain + rules**

Run: `node tools/check.mjs oxlint tsc bundle && node --test tests/match.test.js tests/phase3.test.js tests/toolchain.test.js tests/rules.test.js && node tools/arch-guard.mjs`
Expected: ĐẠT 100%; `mainThreadJsParse` giảm rõ rệt (mục tiêu ≤ 135 KB) và `postUnlock` giảm rõ rệt (mục tiêu ≤ 95 KB). Nếu cần giảm thêm (vd kiểm tra metafile còn chunk nặng nào trên luồng chính), đo `esbuild` metafile và tinh gọn tiếp trong cùng tác vụ.

- [ ] **Step 5: Commit**

```bash
git add web/js/core/match-hits.js web/js/core/match.js web/js/service/search.js web/js/service/store.js web/js/ui/match-screen.js tools/arch-baseline.json ARCHITECTURE.md docs/kien-truc.md tests/phase3.test.js
git commit -m "Tách match-hits.js khỏi nhân quét worker để giảm mạnh JS parse luồng chính"
```

---

### Task 5: Sharding Song Song & Tối ưu Kiểm thử Cục bộ (`tests/e2e.cjs`, `tests/bench/run.mjs`, `tools/check.mjs`, `tests/*.test.js`, `tests/moc.json`)

**Files:**
- Modify: `tests/e2e.cjs`
- Modify: `tests/bench/run.mjs`
- Modify: `tools/check.mjs`
- Modify: `tests/moc.json`, `README.md` (chốt mốc mới tốt hơn `vùng không có nến, đạt`)
- Modify: Các tệp `tests/*.test.js` chậm nhất (chỉ tối ưu chi phí khởi tạo thừa sau khi đo thực tế, giữ 100% assertion)
- Test: `tests/toolchain.test.js`, `tests/rules.test.js`

**Interfaces:**
- `node tests/e2e.cjs [outDir] [only] [engine] [--shard=k/N]` — chia đều 59 kịch bản theo chỉ số `idx % N === k - 1` (1-indexed), báo lỗi fail-closed nếu `k`/`N` sai.
- `node tests/bench/run.mjs moc [--shard=k/N] [--out-json=<path>]` và `node tests/bench/run.mjs merge <file1> <file2> ...` — mỗi lát xuất JSON kết quả chi tiết kèm `shard: "k/N"`; lệnh `merge` kiểm tra đủ đúng `1/N..N/N` không thiếu không trùng (Review Focus) rồi chấm 100% đối chiếu `tests/moc.json`.
- `node tools/check.mjs [steps...] [--shard=k/N] [--out-json=<path>]` — truyền `--shard` xuống `js` (chia tệp `tests/*.test.js` cân bằng theo kích thước/trọng số), `web`, `anh`; tối ưu lập lịch chạy cục bộ (`tsc` và `bundle` chạy song song khi có ≥ 4 nhân CPU thay vì ép nối tiếp cứng).

- [ ] **Step 1: Đo hồ sơ thời gian thực tế toàn bộ 61 tệp `tests/*.test.js` trên máy**

Run: `node tools/assets.mjs && node -e "..."` (đo thời gian từng tệp song song với concurrency chuẩn để xác định chính xác top 5 tệp chậm nhất chiếm phần lớn 88 giây của `check / js`).

- [ ] **Step 2: Viết bài kiểm chứng sharding cho `run.mjs merge` và `check.mjs --shard`**

Kiểm tra:
- `run.mjs merge` từ 2 tệp lát giả lập gom đúng số lượng và bắt lỗi nếu thiếu 1 lát hoặc trùng lát.
- `check.mjs --shard=1/2` và `--shard=2/2` chia trọn vẹn tập `tests/*.test.js` không bỏ sót, không trùng tệp nào.

- [ ] **Step 3: Cài đặt `--shard=k/N` trong `tests/e2e.cjs`, `tests/bench/run.mjs` (`merge`), và `tools/check.mjs`**

- `tests/e2e.cjs`: parse `--shard=k/N`, lọc `queue` tất định.
- `tests/bench/run.mjs`: parse `--shard=k/N`, `--out-json=<file>`, và chế độ `merge <files...>`; tăng số tab worker từ `[1,2,3,4]` lên `Math.max(4, availableParallelism())` (tối đa 6 để không ngốn RAM).
- `tools/check.mjs`: hỗ trợ `--shard=k/N` cho `js`/`web`/`anh`, tối ưu lập lịch chạy cục bộ cho `tsc`/`bundle`.
- Tối ưu top tệp `tests/*.test.js` chậm nhất tìm thấy ở Bước 1 (nếu có chi phí thừa không giảm độ phủ test, vd tránh dựng lại `buildWeb` dư thừa nếu cùng nội dung).

- [ ] **Step 4: Chạy thực tế `anh` để lấy con số chính xác mới của `vùng không có nến, đạt` và chốt `tests/moc.json` + `README.md`**

Run: `node tests/bench/run.mjs moc` (hoặc chạy 2 lát + `merge`) → ghi nhận số đo chính xác (Luật 6), cập nhật `tests/moc.json` và bảng trong `README.md`, xác minh `node --test tests/rules.test.js` PASS.

- [ ] **Step 5: Chạy kiểm thử xác minh**

Run: `npm run fast && node --test tests/rules.test.js tests/toolchain.test.js`
Expected: ĐẠT 100%, 0 cảnh báo.

- [ ] **Step 6: Commit**

```bash
git add tests/e2e.cjs tests/bench/run.mjs tools/check.mjs tests/moc.json README.md
git commit -m "Hỗ trợ sharding song song cho js/web/anh, tối ưu check.mjs và chốt mốc moc.json"
```

---

### Task 6: Nâng cấp Workflow GitHub Actions & GitHub Pages (`.github/workflows/*`, `tests/publish.test.js`, `tests/rules.test.js`, `docs/bai-hoc/ci-toolchain.md`)

**Files:**
- Modify: `.github/workflows/check.yml`
- Modify: `.github/workflows/pages.yml`
- Modify: `.github/workflows/safari.yml`
- Modify: `.github/workflows/speed.yml`
- Modify: `tests/publish.test.js`
- Modify: `tests/rules.test.js:332-337`
- Modify: `docs/bai-hoc/ci-toolchain.md`

**Interfaces:**
- Consumes: `tools/ci-plan.mjs`, `tools/install-browser.mjs`, `tools/check.mjs --shard=k/N`, `tests/bench/run.mjs --shard=k/N --out-json` + `merge`, `tools/build.py update`, `tools/verify.py --since`.
- Pinned official actions only (tuân thủ `tests/rules.test.js:133`):
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7`
  - `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7`
  - `actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7`
  - `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6`
  - `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7`
  - `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8`
  - `actions/upload-pages-artifact@184611a949513b20f61dfa428290541c8711cfdf # v5`
  - `actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346 # v5`

- [ ] **Step 1: Cập nhật hợp đồng kiểm workflow trong `tests/publish.test.js` và `tests/rules.test.js`**

- Trong `tests/publish.test.js`: giữ 100% các kịch bản cũ (đẩy sửa mã `web/` → kiểm + đăng; mã hỏng → không đăng; chưa bật Pages → chỉ kiểm; `schedule` → làm mới nến trên bản đang đăng và fail-red khi lỗi nối nến) + bổ sung kịch bản mới:
  - Đẩy chỉ sửa `docs/` hoặc `tests/` (`deploy: ''`) → `check` chạy, `build`/`deploy`/`after` được bỏ qua có chủ đích.
  - Bước nối nến vẫn có `continue-on-error: ${{ github.event_name != 'schedule' }}`.
- Trong `tests/rules.test.js:332-337`: kiểm tra mọi bước khai báo trong `tools/check.mjs` đều có mặt trong `.github/workflows/check.yml` (hỗ trợ cấu trúc job tách lát mới thay vì regex 1 dòng cũ).

- [ ] **Step 2: Viết lại `.github/workflows/check.yml` (Path-aware + Sharding song song)**

- Job `plan`: chạy `tools/ci-plan.mjs` (qua `git diff` với `fetch-depth: 0` nhẹ hoặc `gh api` compare) xuất các cờ `run_static`, `run_js`, `run_py`, `run_web`, `run_anh`, `run_nguon`, `run_deploy` (nhận tùy chọn `inputs.force_full` từ `workflow_call` nếu cần).
- Job `static`: chạy `ruff oxlint tsc bundle kernel-audit rust-audit py pyopt` (chỉ cài Python khi `run_py == 'true'`, luôn chạy `oxlint tsc bundle kernel-audit rust-audit` + `arch-guard` + `sync-agents --check`).
- Job `js`: matrix `shard: [1/2, 2/2]` khi `run_js == 'true'` (nếu `docs_only == 'true'` chỉ chạy `node --test tests/rules.test.js` trên 1 máy trong ~3s!).
- Job `web`: matrix `shard: [1/3, 2/3, 3/3]` khi `run_web == 'true'`, cache `candles` + Playwright + `npm run browser`.
- Job `anh`: matrix `shard: [1/2, 2/2]` khi `run_anh == 'true'`, xuất artifact JSON nhỏ (~5 KB), job `anh-moc` tải 2 artifact và chạy `node tests/bench/run.mjs merge ...` xác minh 100% `tests/moc.json`.
- Job `nguon`: chạy khi `run_nguon == 'true'`.

- [ ] **Step 3: Nâng cấp `.github/workflows/pages.yml` (Cache nến ngày + `verify.py --since` + bỏ chờ thừa)**

- Job `live`: kiểm bật Pages + tìm `ref` (khi `schedule`) + tính cờ `deploy` qua `gh api compare` + `node tools/ci-plan.mjs` (hoặc truyền vào `check`) — chỉ ~3s!
- Job `check`: gọi `./.github/workflows/check.yml` (song song hoặc sau `live` cực gọn).
- Job `build`:
  - Chỉ chạy khi `needs.live.outputs.yes` VÀ (`needs.live.outputs.deploy == '1'` HOẶC `github.event_name == 'schedule'` HOẶC `github.event_name == 'workflow_dispatch'`).
  - Dùng cache nến ngày `candles-daily-<UTC_DATE>-<hash(tools/assets.json)>` cho `web/data`:
    - Nếu `github.event_name == 'schedule'` HOẶC cache nến ngày trượt: cài Python (trúng pip cache) → ghi nhận `prev_end` nhỏ nhất trong `web/data/manifest.json` → chạy `python3 tools/build.py update && node --test tests/data.test.js && python3 tools/verify.py --since "$PREV_END"` (`continue-on-error: ${{ github.event_name != 'schedule' }}`).
    - Nếu `push` và cache nến ngày đã trúng: bỏ qua hoàn toàn 97s nối nến + so sàn!
  - Chạy `node tools/build-web.mjs --stamp` (~0,5s) và `actions/upload-pages-artifact`.
- Kiểm tra `.github/workflows/safari.yml` và `.github/workflows/speed.yml` dùng `npm run browser` mới và trigger sạch.

- [ ] **Step 4: Ghi sổ bài học `docs/bai-hoc/ci-toolchain.md` và chạy kiểm định toàn bộ cục bộ**

Run: `npm run fast && npm test && node --test tests/publish.test.js tests/rules.test.js tests/toolchain.test.js tests/ci-plan.test.js tests/install-browser.test.js`
Expected: ĐẠT 100%, 0 lỗi, 0 cảnh báo.

- [ ] **Step 5: Kiểm thử E2E & Bench cục bộ (Verification Before Completion)**

Run: `node tools/check.mjs web anh` (hoặc kiểm chứng đầy đủ cả sharded và unsharded)
Expected: ĐẠT 100% 59 kịch bản E2E + 536 ảnh khớp `tests/moc.json`.

- [ ] **Step 6: Commit & xác nhận thực tế trên GitHub Actions sau khi push (nếu người dùng đồng ý đẩy)**

```bash
git add .github/workflows/ tests/publish.test.js tests/rules.test.js docs/bai-hoc/ci-toolchain.md
git commit -m "Nâng cấp CI/Pages: lọc phạm vi fail-closed, chia lát song song và cache nến ngày"
```

---

## Tự rà soát kế hoạch (Self-Review)

1. **Độ phủ Spec:** Đủ cả 5 mũi nâng cấp trong spec (`ci-plan.mjs` + workflows, `install-browser.mjs`, `build.py`/`verify.py`, sharding + tối ưu test + `moc.json`, tách `match-hits.js` giảm `mainThreadJsParse`).
2. **Nhất quán giao diện:** Tên hàm & chữ ký (`planCi`, `ensureBrowser`, `update_derived_from_base`, `clearRegisteredScratchCaches`, `--shard=k/N`, `merge`) khớp đồng bộ giữa các Task 1–6.
3. **Review Focus:** Cả 5 ca biên rủi ro cao (diff fail-closed, `ldd` thiếu lib, `seam` khi gộp khung dẫn xuất, thiếu/trùng lát `anh merge`, dọn scratch fallback luồng chính) đều đã có bài test ghim ở Task sở hữu tương ứng.

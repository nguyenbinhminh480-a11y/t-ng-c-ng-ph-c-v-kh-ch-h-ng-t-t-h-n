# Thiết kế Nâng cấp Tối ưu Toàn diện (CI/Pages, Pipeline Nến, Kiểm thử Cục bộ & Hiệu năng Ứng dụng)

Ngày: 2026-12-30
Phương án đã chọn: **Phương án 1 — Toàn diện + Path-aware fail-closed**

## 1. Mục tiêu & Số đo hiện trạng

Hiện trạng lượt chạy GitHub Pages chuẩn (`#52858696736`, commit chỉ sửa 1 tệp test): **5 phút 05 giây (305 giây)**.

| Thành phần | Hiện trạng đo được | Mục tiêu sau nâng cấp |
| --- | --- | --- |
| **Push sửa `web/` → deploy GitHub Pages** | **5m05s (305s)** | **≤ 1m45s (105s)** (-65%+) |
| **Push chỉ sửa `docs/`** | **5m05s** (chạy đủ + deploy lại Pages) | **≤ 30s** (không deploy thừa) |
| **Push chỉ sửa `tools/` hoặc `tests/`** | **5m05s** (chạy đủ + deploy lại Pages) | **≤ 55s** (không deploy thừa) |
| **Job `build` trong `pages.yml` (push mã)** | **120s** (97s nối nến + so sàn, 0,5s esbuild) | **≤ 15s** (dùng cache nến ngày) |
| **`npm run browser` (khi trúng cache)** | **23–36s / job** (`apt-get` thừa) | **≤ 3s / job** |
| **`check / web` (59 E2E)** | **88s** (1 runner) | **≤ 35s** (3 lát song song + tối ưu) |
| **`check / anh` (536 ảnh mốc)** | **78s** (1 runner) | **≤ 42s** (2 lát song song + chốt mốc) |
| **`check / js` (564 unit test)** | **88s** (1 runner) | **≤ 35s** (tối ưu bài chậm + 2 lát) |
| **`build.py update` + `verify.py` (lịch ngày)** | **97s** (75 nhóm API + 579k nến + Bitstamp 2011) | **≤ 30s** (chỉ kéo 3 khung nền, gộp 12 khung, kiểm phần mới nối) |
| **Ngân sách `dist/` — `mainThreadJsParse`** | **154,9 / 155 KB** (còn dư 0,1 KB!) | **≤ 135 KB** (tăng mạnh dư địa, parse nhanh hơn) |
| **Ngân sách `dist/` — `postUnlock` gzip** | **103,8 / 105 KB** (còn dư 1,2 KB!) | **≤ 95 KB** |

## 2. Nguyên tắc bất biến & Ràng buộc cứng

1. **Giữ trọn 6 luật bất biến và 11 cổng cơ học (`AGENTS.md`, `tools/arch-guard.mjs`, `tools/proof-gate.mjs`):**
   - Không nới bất kỳ trần nào trong `tests/moc.json`, `tools/arch-baseline.json`, `tools/capacity.json`.
   - Mọi tệp mới tuân trần cứng (`web/js <= 400`, `tools <= 400`, `tests <= 500`, `types <= 300`), 100% Named Exports, 0 đường tắt né kiểm tra (`as any`, `@ts-*`, `eslint-disable`, `# noqa`, `.skip`, `.only`).
   - Toàn bộ thay đổi runtime phải khớp tuyệt đối 20 đoạn giống nhất với `tests/oracle.js` và giữ 100% kiến trúc 4 tầng một chiều (`ui → service → io → core`).
2. **Bảo mật workflow GitHub (`tests/rules.test.js`):**
   - Giữ `permissions: {}`, `persist-credentials: false`, không thêm action bên thứ ba ngoài `actions/*` đã ghim SHA 40 ký tự hex; mọi tính toán lọc phạm vi chạy bằng script Node thuần nội bộ (`tools/ci-plan.mjs`).
   - Job `deploy` chỉ dùng `actions/deploy-pages`, không chạy `run:`.
   - Lịch cập nhật nến hằng ngày (`schedule`) vẫn chạy trên đúng bản đang đăng (`ref`), và hỏng là phải đỏ (`continue-on-error: false`).
3. **Fail-closed khi lọc phạm vi (Path-aware):**
   - Bất kỳ trường hợp không xác định được diff (`workflow_dispatch`, shallow clone thiếu base, tệp cấu hình gốc lạ) → tự động bật chạy **100% toàn bộ kiểm định và deploy**.

## 3. Các phương án đã cân nhắc

1. **Phương án 1 (Đã chọn — Toàn diện + Path-aware fail-closed):** Tối ưu lõi toàn bộ 4 tầng (CI/Pages, pipeline nến, kiểm thử cục bộ, runtime `web/js/` & `dist/`) kết hợp phân loại phạm vi fail-closed bằng `tools/ci-plan.mjs`.
2. **Phương án 2 (Toàn diện nhưng chạy 100% mọi job trên mọi push `main`):** Giảm push `web/` xuống ~1m30s nhưng commit sửa doc/test vẫn tốn ~1m30s và deploy lại Pages y hệt bản cũ.
3. **Phương án 3 (Chỉ tối ưu CI/Pages & pipeline nến):** Không giải quyết nút cổ chai `parse JS` 154,9/155 KB sát trần và bài test JS chậm cục bộ.

## 4. Kiến trúc 5 mũi nâng cấp

### Mũi 1 — Bộ lập kế hoạch CI Fail-Closed & Workflow tốc độ cao (`tools/ci-plan.mjs`, `.github/workflows/`)
- Tạo `tools/ci-plan.mjs` (thuần Node, 0 phụ thuộc ngoài, dùng chung cho cả CI lẫn `tools/affected.mjs`):
  - Nhận danh sách tệp thay đổi (`git diff` hoặc stdin/CLI) + `event_name`, xuất JSON kế hoạch gồm các cờ boolean: `run_static`, `run_js`, `run_py`, `run_web`, `run_anh`, `run_nguon`, `run_deploy`, `reason`.
  - Quy tắc phân loại chặt (fail-closed):
    - `web_deploy_triggers`: `web/**`, `tools/build-web*`, `tools/stamp.mjs`, `tools/assets.json`, `tools/kernel/**`, `package.json`, `package-lock.json`, `.github/workflows/pages.yml` → bật `run_deploy` + `run_web` + `run_js` + `run_static`.
    - `anh_triggers`: `web/js/core/reader*`, `web/js/core/match*`, `web/js/core/score*`, `web/js/core/kernel*`, `web/js/core/fft*`, `web/js/core/codec*`, `web/js/core/frame*`, `web/js/core/candles*`, `web/js/core/context*`, `tests/bench/**`, `tests/moc.json`, `tools/assets.json`, `package*.json`, `.github/workflows/check.yml` → bật `run_anh`.
    - `nguon_triggers`: `tools/kernel/**`, `tools/vendor*`, `tools/requirements-fonts.txt`, `web/vendor/**`, `tests/bench/vendor/**`, `.github/workflows/check.yml` → bật `run_nguon`.
    - `py_triggers`: `**/*.py`, `ruff.toml`, `tools/requirements*.txt`, `tests/conformance/**`, `.github/workflows/check.yml` → bật `run_py`.
    - `e2e_triggers`: `tests/e2e*`, `tests/site.cjs`, `tests/fake-binance.js`, `tests/fixtures/**` → bật `run_web`.
    - `docs_only`: chỉ `*.md`, `docs/**`, `.claude/**`, `.cursor/**`, `.codex/**`, `.agent/**` → chỉ chạy `static` + `tests/rules.test.js` (`run_deploy = false`).
    - Mọi tệp không thuộc danh sách đã biết (ví dụ cấu hình gốc mới) → fail-closed bật toàn bộ.
- Cập nhật `.github/workflows/check.yml`:
  - Thêm job `plan` (~4 giây) tính ma trận cần chạy.
  - Chia song song các job nặng theo lát: `js` (2 lát), `web` (3 lát), `anh` (2 lát + gom kiểm đối chiếu `tests/moc.json`).
  - Mỗi job chỉ cài đúng thứ nó cần (không cài Python nếu không chạy `py`, không tải gói `bench` 568 ảnh nếu chỉ chạy `web`, không chạy `apt-get` nếu Chromium đã đủ thư viện).
- Cập nhật `.github/workflows/pages.yml`:
  - Tách cache nến ngày `candles-daily-<UTC_DATE>-<hash(assets.json)>`:
    - Khi `schedule` (03:23 UTC): chạy `build.py update` (đã tối ưu) + `tests/data.test.js` + `verify.py --since <prev_end>` với `continue-on-error: false`, lưu cache nến ngày, đóng gói `dist/`, deploy và kiểm sau đăng.
    - Khi `push` lên `main`: chỉ kích hoạt `build → deploy → after` khi `plan.run_deploy == true`. Trong `build`, nạp thẳng cache nến ngày (nếu đã có trong ngày → bỏ qua 97s nối nến + so sàn; nếu chưa có mới chạy nối nến tăng dần với `continue-on-error: true` và lưu cache cho các lần push sau trong ngày).
  - Không để `live` chặn `check` trên sự kiện `push` (chạy song song với `check` để cắt thêm ~5–8s).

### Mũi 2 — Cài Playwright thông minh 0 lãng phí (`tools/install-browser.mjs`, `package.json`)
- Giữ đúng điểm vào duy nhất `npm run browser` (không dùng `npx`, giữ nguyên bài học `ci-toolchain.md`), trỏ sang `node tools/install-browser.mjs`:
  1. Kiểm tra `node_modules/playwright/package.json` đã đúng bản `1.63.0` chưa; chỉ chạy `npm i --no-save --ignore-scripts playwright@1.63.0` khi thiếu/lệch bản.
  2. Kiểm tra tệp thực thi Chromium đã có sẵn từ cache chưa (`chromium.executablePath()`).
  3. Trên Linux, chạy `ldd <chromium-bin>` kiểm tra có dòng `not found` nào không; chỉ chạy `playwright install-deps chromium` khi thực sự thiếu thư viện `.so` hệ thống (máy sạch). Khi cache + hệ thống đã đủ → hoàn tất trong **~1–2 giây** thay vì **23–36 giây**.

### Mũi 3 — Tối ưu Pipeline Dữ liệu Nến (`tools/build.py`, `tools/build_lib/storage.py`, `tools/verify.py`)
- **`tools/build_lib/storage.py` & `tools/build.py` (`update`):**
  - Cập nhật **3 khung nền lưu vật lý** (`1m`, `5m`, `1h`) song song trước (dùng pool I/O rộng hơn cho lời gọi HTTP Binance thay vì nghẽn 4 tiến trình).
  - **12 khung dẫn xuất** (`3m`, `15m`, `30m`, `2h`, `4h`, `6h`, `8h`, `12h`, `1d`, `3d`, `1w`, `1M`) tính metadata (`count`, `end`, `close`, `idle`) bằng cách gộp trực tiếp từ phần nến nền vừa cập nhật (dùng `resample`/`densify` nội bộ) thay vì gọi 60 yêu cầu HTTP Binance thừa. Giữ nguyên tương thích 100% API `update()` cho các bài unit test gọi đơn lẻ từng khung.
- **`tools/verify.py`:**
  - Khi kiểm sau `build.py update` trong CI: dùng `--since <mốc_end_cũ>` (chỉ đối chiếu 100% nến vừa mới nối từ sàn + toàn bộ kiểm định nội tại checksum/seam/OHLC/idle của kho) thay vì gọi lại 76.310 nến lịch sử Bitstamp 2011–2017 và 579k nến cũ mỗi lần push. Giữ nguyên chế độ mặc định và `all` khi chạy kiểm tổng.

### Mũi 4 — Tăng tốc Kiểm thử Cục bộ & Sharding (`tests/e2e.cjs`, `tests/bench/run.mjs`, `tools/check.mjs`, `tests/moc.json`)
- **`tests/e2e.cjs`:** thêm cờ `--shard=k/N` chia đều 59 kịch bản theo trọng số (giữ nguyên mặc định chạy đủ 59 kịch bản khi không truyền `--shard`); rà và rút gọn các `waitForTimeout` cứng thừa nếu có sự kiện thay thế an toàn.
- **`tests/bench/run.mjs`:** thêm cờ `--shard=k/N` và chế độ `--out-json <file>` / `--merge <files...>` để CI chạy song song 2 máy rồi gom chấm chốt 100% đúng từng con số với `tests/moc.json`; tối ưu số tab song song theo `availableParallelism()`.
- **`tests/*.test.js`:** đo thời gian từng tệp trong 61 tệp test JS, tối ưu đích danh các tệp chậm bất thường (không cắt bớt bất kỳ assertion nào), và thêm hỗ trợ `--shard=k/N` trong `tools/check.mjs` cho bước `js`.
- **`tools/check.mjs`:** tối ưu bộ lập lịch cục bộ (chạy song song nhóm nhẹ + `tsc` + `bundle` hợp lý hơn, không chặn cứng vô ích) và đồng bộ `tools/affected.mjs` dùng chung đồ thị phân loại của `tools/ci-plan.mjs`.
- **Chốt mốc tốt hơn:** cập nhật `vùng không có nến, đạt` trong `tests/moc.json` và `README.md` theo đúng số đo thực tế mới nhất (Luật 6).

### Mũi 5 — Tối ưu Hiệu năng Ứng dụng Web (`web/js/`, `dist/`)
- Đo chi tiết `esbuild` metafile của `dist/js/chunks/match-screen-*.js` và `dist/js/main.js` để xác định chính xác từng KB đóng góp vào `mainThreadJsParse` (**154,9 / 155 KB**) và `postUnlock` (**103,8 / 105 KB**).
- Tách phần dùng trên luồng chính (`LEFT`, `RIGHT`, `Best`, `outcome`...) khỏi mã quét nặng chỉ chạy trong Web Worker (`scan`, `rises`, `fft`, `kernel`, bộ đệm scratch) trong `web/js/core/` (ví dụ tách gọn vào tệp thuần `web/js/core/` dưới trần 400 dòng và dọn `clearScratchCaches` trên luồng chính chỉ gọi khi fallback `jobs.js` từng được nạp).
- Kiểm chứng số đo trước–sau cho đủ 5 trụ cột ngân sách `dist/` và chạy đủ bộ test + `oracle.js` + `rules.test.js` + `e2e.cjs` (kể cả `dist/`).

## 5. Rủi ro & Kiểm soát
- **Rủi ro lệch đường dẫn trong `tests/rules.test.js` và `tests/publish.test.js`:** Cập nhật đồng bộ các bài test hợp đồng workflow (kiểm chứng `ci-plan.mjs` fail-closed, mọi bước `tools/check.mjs` đều có mặt trong `check.yml`, kịch bản `schedule`/`push` của `pages.yml` đầy đủ) và cập nhật số tệp tầng `core/` trong `ARCHITECTURE.md` + `docs/kien-truc.md` nếu thêm tệp lõi mới.
- **Rủi ro cài đặt trên máy trống với `tools/install-browser.mjs`:** Viết unit test kiểm đủ 3 nhánh (đủ hết / thiếu binary / thiếu `.so` qua `ldd`) và kiểm chứng thực tế trên GitHub Actions sau khi đẩy.
- **Rủi ro sai lệch nến dẫn xuất khi gộp trong `build.py update`:** Kiểm định chặt qua `tests/test_build.py` (cả `py` và `pyopt`) và `tests/data.test.js` (`cả kho: khung lớn gộp từ nến 1 phút y hệt tệp của chính khung đó, từng khối, từng nến`).

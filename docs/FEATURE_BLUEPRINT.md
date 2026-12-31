# Khuôn mẫu mở rộng tính năng — minhno1 (Feature Blueprint)

Mọi tính năng mới hoặc đợt tái cấu trúc lớn đều đi qua Hợp đồng Phạm vi ngắn gọn rồi tuân thủ 5 bước bắt buộc dưới đây để không phá vỡ kiến trúc 4 tầng và không làm phình tệp cũ.

## Bước 0 — Chốt Hợp đồng Phạm vi (Spec Contract) & đo Blast Radius

Trước khi chạm mã nguồn nhạy cảm, chốt gọn 5 dòng (hoặc lưu `.cache/agent/task-spec.json` để bàn giao xuyên 4 Harness, dọn sạch sau khi xong bằng `node tools/hooks/task-spec.mjs --clear`) và chạy `node tools/arch-map.mjs --impact <tệp>`:
- **Mục tiêu & số đo:** lỗi cần sửa hoặc chỉ số trước–sau.
- **Phạm vi tệp được sửa:** danh sách tệp cụ thể (khóa cứng bằng `MINHNO1_SCOPE_FILES` hoặc `scope_files` trong `.cache/agent/task-spec.json` qua Cổng 10).
- **Bất biến bảo vệ:** ADR tương ứng trong `docs/adr/README.md` và thẻ `@scar` mà `arch-map.mjs` trả về.
- **Ca biên & lệnh nghiệm thu:** lệnh `node --test ...` theo ánh xạ 1-1 + `node tools/affected.mjs --agent` / `npm run fast`.

## Bước 1 — Khai báo kiểu dữ liệu & hợp đồng trước khi viết mã

1. Tạo hoặc mở rộng đúng tệp khai báo miền trong `types/domains/` (`<= 300` dòng mỗi tệp):
   - Miền mới: tạo `types/domains/<domain>.d.ts` và thêm một dòng `/// <reference path="./domains/<domain>.d.ts" />` vào `types/domain.d.ts`.
   - API ngoại vi mới (trình duyệt/lưu trữ): bổ sung vào `types/io/web-core.d.ts` hoặc `types/io/storage-platform.d.ts`.
2. Nếu tính năng có dữ liệu đi qua biên giới JS / Python / Rust / C (ví dụ định dạng khối `.bin`, mã lỗi, cấu hình kho):
   - Ghi nhận hợp đồng chung trong `tests/contracts.test.js` (và `tests/py/test_codec.py` nếu chạm Python).
3. Chạy ngay `npm run typecheck` xác nhận 6/6 cấu hình TS 7 xanh.

## Bước 2 — Đặt mã đúng tầng 4 lớp một chiều & điểm mở rộng

1. Chọn đúng tầng theo luồng `ui` → `service` → `io` → `core`:
   - Thuật toán / quy tắc thuần hàm, xác định → `web/js/core/`.
   - Bọc đúng 1 API trình duyệt hoặc mạng → `web/js/io/`.
   - Điều phối trạng thái, hàng đợi, worker, xác thực → `web/js/service/`.
   - DOM thuần qua `h()`/`put()` (`web/js/ui/dom.js`) và Canvas 2D → `web/js/ui/`.
2. Ưu tiên nguyên lý Open-Closed — gắn vào điểm đăng ký sẵn thay vì chèn nhánh dài vào lõi:
   - Động cơ tìm kiếm / phân tích mới: đăng ký qua sổ đăng ký động cơ tại `web/js/core/engine.js`.
   - Tín hiệu bối cảnh mới: khai báo theo bảng chuẩn tại `web/js/core/context.js` và cập nhật bảng đối chiếu ở `README.md`.
   - Luật SAST / cổng kiểm duyệt mới: thêm mô-đun con độc lập vào `tools/sast/`, `tools/tls/`, `tools/build-web/`, `tools/build_lib/` hoặc `tools/kernel/gate/`.
3. Giữ mỗi tệp mới trong trần cứng: `web/js/` `<= 400` dòng, `tools/` `<= 400` dòng, `types/` `<= 300` dòng.

## Bước 3 — Bảo toàn bất biến bảo mật, vòng đời và thẻ sẹo

1. Đọc ADR tương ứng trong `docs/adr/README.md` trước khi chạm `auth`, `vault`, `prefs`, `tls`, `sast`, `codec`, `kernel` hoặc `sw.js`.
2. Mọi thành phần giữ listener/observer/timer/channel đều dùng `Scope` (`web/js/core/scope.js`) và dọn sạch trong `destroy()`.
3. Nếu tính năng có bẫy tinh vi hoặc bất biến quan trọng, gắn cặp thẻ `// @scar` và `// @reflex ... | Canh: <tệp test>` ngay đầu tệp.

## Bước 4 — Viết bộ kiểm thử ánh xạ 1-1 & cô lập trạng thái

1. Tạo tệp kiểm thử riêng theo chủ đề trong `tests/` (`<= 500` dòng mỗi tệp).
2. Tách fixture / mock dùng chung vào `tests/helpers/` để mỗi tệp chạy độc lập song song không rò rỉ biến toàn cục, `localStorage`, `BroadcastChannel` hay timer.
3. Không bao giờ dùng lệnh bỏ qua/cô lập test hay xoá `assert.*` (bị chặn bởi Cổng 7 trong `tools/arch-guard.mjs` và `tools/hooks/gates.mjs`).

## Bước 5 — Kiểm định theo 3 tầng tốc độ

1. **Tầng 1 (vài giây, sau mỗi lần sửa):** `npm run fast` (`oxlint`, `tsc 6/6`, `ruff`, `arch-guard`, `sync-agents --check`) + chạy riêng tệp test của miền vừa sửa (`node --test tests/<domain>-*.test.js`).
2. **Tầng 2 (chục giây, trước khi xong việc):** `npm run build` và `npm test`.
3. **Tầng 3 (toàn phần, trước khi gộp nhánh):** `npm run check` và kiểm toán nhân C/Rust nếu có thay đổi trong `tools/kernel/`.

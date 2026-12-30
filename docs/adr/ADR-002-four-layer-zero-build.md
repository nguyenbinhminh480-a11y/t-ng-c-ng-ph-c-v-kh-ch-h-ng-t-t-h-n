# ADR-002: Kiến trúc 4 tầng một chiều, 0 thư viện runtime & 0 bước dựng khi phát triển

## Bối cảnh

Dự án cần chạy tức thì như một trang web tĩnh bảo mật cao (ảnh biểu đồ không bao giờ rời trình duyệt), tải nhanh trên di động và cho phép cả con người lẫn AI định vị lỗi trong bán kính hẹp mà không phải giải mã một khung làm việc phức tạp.

## Quyết định

1. **Luồng phụ thuộc 4 tầng một chiều tuyệt đối:** `web/js/ui/` → `web/js/service/` → `web/js/io/` → `web/js/core/`. Cấm phụ thuộc ngược, cấm nạp vòng tròn, chỉ 4 điểm vào (`web/js/main.js`, `web/js/worker.js`, `web/js/guard.js`, `web/sw.js`) được ghép nhiều tầng.
2. **Phát triển không bước dựng, sản xuất đóng gói tất định:** `npm run dev` phục vụ trực tiếp ES Modules nguyên bản từ `web/`; `npm run build` (`tools/build-web.mjs`) mới đóng gói tối ưu bằng `esbuild` sang `dist/`.
3. **Không thêm thư viện runtime:** Giao diện dựng DOM thuần qua `h()`/`put()` trong `web/js/ui/dom.js` và vẽ trực tiếp bằng Canvas 2D; toàn bộ XSS sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`) bị cấm tuyệt đối.
4. **Cưỡng chế đa lớp:** Kết hợp `.oxlintrc.json` (cô lập `env.browser: false` cho `core/` và `service/`), 6 cấu hình TS 7 (`tsconfig.{core,io,service,worker,tools}.json`, `tsconfig.json`) và `tests/rules.test.js`.

## Hậu quả & điều cấm sửa bậy

- Không kéo thêm framework hay thư viện runtime vào `web/` khi chưa có số đo chứng minh vượt trội (Luật 5).
- Không chuyển mã nghiệp vụ ra khỏi `web/js/{core,io,service,ui}` hoặc thêm thư mục rác ngoài danh sách trắng ở gốc kho.
- Mọi tính năng mới về đọc ảnh/biên tập chỉ được nạp lười (lazy import), tuyệt đối không kéo vào gói tải lần mở đầu để giữ ngân sách 4 trụ cột trong `tests/moc.json`.

## Bài canh

- `tests/rules.test.js`, `tests/toolchain.test.js`, `tools/typecheck.mjs`, `tools/build-web/budget.mjs`.

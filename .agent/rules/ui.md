---
generated_from: web/js/ui/AGENTS.md
trigger: glob
globs:
  - "web/js/ui/**/*.js"
  - "web/js/main.js"
  - "web/index.html"
  - "web/style.css"
---

> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.

# Tầng ui (`web/js/ui/`)

Hiển thị giao diện, điều khiển tương tác và vẽ biểu đồ Canvas 2D.

## Luật phụ thuộc
- Được nhập từ `core/`, `io/`, `service/`, `ui/`.
- Cấm: XSS sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`), `fetch`, `localStorage`, `indexedDB`, `caches`, `node:*`.
- Dựng DOM thuần qua `h()`, `put()`, `chips()`, `track()` trong `web/js/ui/dom.js`.

## Bất biến bắt buộc
- WCAG 2.1/2.2 AA: cấm khóa phóng to toàn cục (`lockMobileZoom`, `user-scalable=no`); đích chạm di động `>= 44px`; hỗ trợ `forced-colors: active`; bẫy `Tab` trong popover.
- Quản lý vòng đời qua `Scope` (`web/js/core/scope.js`) và `AbortSignal`: giải phóng sạch listener, observer, timer khi khóa/huỷ.
- `results.js`: không gọi `getBoundingClientRect()` trong `paint()`; `View` riêng cho mỗi thẻ; theo dõi kích thước + `devicePixelRatio`.
- `photo.js` / `editor.js`: đặt `width = height = 0` khi thay canvas; kiểm `k > 0` ở `#lens()`.
- `notice.js`: dùng `UserError` / `userFacing: true`, không regex tiếng Việt.

## Bẫy hay gặp
- Giữ `allowEmpty = true` khi kéo thả ảnh (`intake.js`); lớp phủ trên canvas iOS Safari cần `position` và `z-index`.
- Kiểm UI bằng ARIA Snapshot & Canvas trong RAM; cấm lưu ảnh vào kho. Tra `docs/bai-hoc/ui-a11y.md`.

## Kiểm định
- `node tools/typecheck.mjs`
- `node --test tests/ui.test.js tests/view.test.js tests/popover.test.js tests/style.test.js tests/scope.test.js`

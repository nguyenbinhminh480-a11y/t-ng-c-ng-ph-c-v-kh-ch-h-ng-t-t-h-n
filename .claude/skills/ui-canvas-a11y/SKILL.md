---
name: ui-canvas-a11y
description: Dùng khi sửa giao diện web/js/ui/, Canvas 2D, web/style.css, tiếp cận WCAG/bàn phím hoặc chạy kiểm chứng trình duyệt trong minhno1.
---

# Quy trình Giao diện, Canvas 2D & Tiếp cận WCAG (`minhno1`)

Áp dụng cho `web/js/ui/`, `web/style.css`, `web/index.html` và các kịch bản `tests/e2e.cjs`.

1. **Đọc trước khi sửa:** `docs/bai-hoc/ui-a11y.md` và `web/js/ui/AGENTS.md`; tra tiện ích sẵn có bằng `node tools/arch-map.mjs --shared-utils`.
2. **Bất biến tầng `ui/`:**
   - Dựng DOM chỉ qua `h()`/`put()` (`web/js/ui/dom.js`); cấm tuyệt đối `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval` và cấm gọi trực tiếp `fetch`/Storage.
   - Mọi listener, observer, timer, `BroadcastChannel` phải đăng ký qua `Scope` (`web/js/core/scope.js`) và dọn sạch trong `destroy()`.
   - Giữ thuộc tính `unicode-range` trong `@font-face` của `web/style.css` và giữ 4 trụ cột Gzip `tests/moc.json` (`68 / 105 / 155 / 35 KB`).
3. **Kiểm chứng trình duyệt tiết kiệm token & không xả ảnh (Cổng 8):**
   - Ưu tiên Playwright Accessibility Tree / ARIA Snapshot thay vì đẩy ảnh chụp màn hình; cấm lưu ảnh vào kho (chỉ giữ 13 ảnh danh sách trắng).
   - Nghiệm thu lát cắt E2E thật (kèm kiểm CSP & `axe-core`): `node tests/e2e.cjs` và `npm run build`.

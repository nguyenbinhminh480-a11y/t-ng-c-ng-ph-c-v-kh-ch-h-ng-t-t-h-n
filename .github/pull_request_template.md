<!-- Chạy `node tools/pr-proof.mjs --base main` để tự điền nhanh toàn bộ 5 mục dưới đây -->

## 1. Phạm vi & Hành vi

- Vì sao cần thay đổi và hành vi trước–sau:
- Đối chiếu `scope_files` (`.cache/agent/task-spec.json` nếu có):

## 2. Bán kính ảnh hưởng, Thẻ `@scar` & ADR

- Phụ thuộc trực tiếp (`node tools/arch-map.mjs --impact <tệp>`):
- Thẻ `@scar` & ADR liên quan:

## 3. Bánh cóc LOC (`tools/arch-baseline.json`)

- Xác nhận 0 dòng phình mới (`node tools/arch-guard.mjs --agent`):

## 4. Bảng 4 trụ cột `tests/moc.json` & Ảnh kho

- Pha mở cổng `<= 68 KB` | Pha vào màn chính `<= 105 KB` | JS luồng chính `<= 155 KB` | Gói tải lười `<= 35 KB` | Ảnh kho `<= 13` tệp.

## 5. Kiểm định & Người xem cần để ý

- Kết quả `node tools/affected.mjs --agent` / `npm run fast` / `npm run check`:
- Điểm rủi ro cần người duyệt chú ý:

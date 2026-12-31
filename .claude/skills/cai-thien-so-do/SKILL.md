---
name: cai-thien-so-do
description: Dùng khi muốn bộ đọc ảnh đọc đúng hơn, tìm nhanh hơn, trang nhẹ hơn, hay bất kỳ việc nào mà thành công là một con số tốt lên; và khi đã sửa vài lần mà con số không nhúc nhích.
---

# Cải thiện một con số

Con số không nhúc nhích thì thay đổi đó vô ích, dù nghe hợp lý tới đâu. Con số chỉ tốt lên trên những ca đã xem thì cũng vậy.

| Con số | Lệnh đo | Mốc hiện tại | Tự dao động |
|---|---|---|---|
| Ảnh đọc đúng, ảnh tìm lại đúng đoạn, vùng khoanh đọc đúng, vùng và ảnh không có nến thì báo lỗi | `node tests/bench/run.mjs moc` (1 phút) | `tests/moc.json` | Không, máy nào cũng ra cùng số: 536 ảnh đã cất sẵn: 240 ảnh thường gặp, 96 ảnh kiểu lạ (tên bắt đầu bằng `la`), 96 ảnh chỉ 5 đến 15 nến (`it`), 104 ảnh có hình kẻ đè lên (`ve`), và 31 ảnh không phải chart nến trong `tests/bench/khac`. Ảnh vẽ mới thì khác: riêng việc đổi bản trình duyệt đã làm lệch tới 9 ảnh |
| Thời gian một lượt tìm cả kho | `node tests/bench/speed.cjs` (nửa phút) | `README.md` | Khoảng 20%: đo bản cũ và bản mới sát nhau |
| Tín hiệu bối cảnh khớp với mẫu, và hình phải nhường bao nhiêu | `node tests/bench/context.mjs` (20 giây) | `README.md` | Không: lần nào cũng đúng những mẫu đó |
| Khả năng báo trước giá | `node tests/bench/forecast.mjs 6000` (5 phút) | 51% | Khoảng 1,5 điểm |
| Số lời gọi sàn trong một ngày, một lượt tìm mỗi nến 5 phút | `node --test --test-name-pattern="hỏi sàn không quá mốc" tests/asks.test.js` (6 giây) | 3.453, trần trong `tests/moc.json` | Không: sàn giả, giờ giả |
| Dung lượng trang | `npm test` | Trần trong `tests/moc.json` | Không |
| Dung lượng kho nến | `npm test` | 16,0 bit mỗi nến, trần trong `tests/moc.json` | Không: cùng nến thì cùng số byte |

1. **Đo trước khi sửa.** Commit hoặc cất mọi việc khác, để bản đã commit là bản gốc đem so.
2. **Xem tận mắt ba ca hỏng.** Với ảnh: `node tests/bench/run.mjs moc` in tên những ảnh chưa đúng, `node tests/bench/run.mjs moc 2-56` in chi tiết một ảnh, còn chính ảnh đó nằm ở `tests/bench/anh/2-56.webp`.
3. **Viết một câu:** "Hỏng vì A. Sửa B thì số tăng từ X lên khoảng Y." Không viết được thì chưa hiểu nguyên nhân, quay lại bước 2.
4. **Sửa đúng một thứ, đo lại** bằng lệnh trong bảng.
5. **Xác nhận trên những ca chưa ai xem, so thẳng với bản gốc.** Ca quen tốt lên mà ca mới đứng yên là học tủ, coi như không ăn thua. Có ca đang đúng thành sai thì phải hiểu vì sao trước khi giữ.
   - Ảnh: `SO=HEAD SEED=59,60 node tests/bench/run.mjs 80` (1 phút) vẽ ảnh mới rồi cho cả hai bản mã đọc cùng những ảnh đó. Bộ 1 đến 58 đã xem rồi; dùng thêm bộ nào thì sửa số ở dòng này.
   - Ảnh kiểu lạ: `LA=1 SO=HEAD SEED=34,35 node tests/bench/run.mjs 96`, bộ 1 đến 33 đã xem rồi. Ảnh ít nến: `IT=1 SO=HEAD SEED=26,27 node tests/bench/run.mjs 96`, bộ 1 đến 25 đã xem rồi. Ảnh có hình kẻ: `VE=1 SO=HEAD SEED=11,12 node tests/bench/run.mjs 104`, bộ 1 đến 10 đã xem rồi.
   - Tốc độ: `git worktree add --detach ../minhno1-goc HEAD && WEB=../minhno1-goc/web node tests/bench/speed.cjs; git worktree remove ../minhno1-goc`
6. **Bỏ thử từng phần của thay đổi.** Bỏ phần nào mà số không đổi thì xoá hẳn phần đó.
7. **Tốt lên:** ghi mốc mới vào `tests/moc.json` và `README.md`, chạy `npm run check`, commit kèm số trước và sau.
   **Không tốt lên:** bỏ thay đổi, thêm một dòng kèm số đo vào mục "Đã thử, không ăn thua" của chuyên đề tương ứng trong `docs/bai-hoc/INDEX.md`.
8. **Hai lần liền không tốt lên:** giả thuyết sai ở tầng khác. Quay lại bước 2 với những ca khác. Lần thứ ba vẫn vậy thì dừng, báo người dùng con số đang có và điều đã học được.

---
name: cap-nhat-trang
description: Dùng khi người dùng nói nến trên trang bị cũ hay dừng ở một ngày nào đó, muốn cập nhật dữ liệu nến, hoặc muốn đăng, đăng lại trang soi nến, nhất là trang riêng của họ trên claude.ai.
---

# Cập nhật nến và đăng lại trang

Trang có thể nằm ở hai nơi:

| | GitHub Pages | Trang riêng trên claude.ai |
|---|---|---|
| Gọi được Binance | Có, mở lên là tự nối nến mới | Không, nến dừng ở lần đăng gần nhất |
| Cập nhật | Tự động khi nhánh `main` đổi và mỗi thứ Hai (`.github/workflows/pages.yml`). Người dùng phải bật Pages trước | Đăng lại bằng tay, theo các bước dưới |

Người dùng phàn nàn nến cũ trên trang claude.ai: đó là giới hạn của nơi đó, không phải lỗi. Đăng lại thì hết cũ, còn muốn nến luôn mới thì cần GitHub Pages.

## 1. Nối nến mới vào repo

```sh
python3 tools/build.py update     # khoảng 20 giây
python3 tools/verify.py           # khoảng 40 giây, dòng cuối phải là "lệch 0"
npm test                          # bài về README mà đỏ thì nó in sẵn các dòng đúng: chép vào README.md rồi chạy lại
npm run check
```

Có nến lệch thì không đăng. `git checkout -- web/data` rồi tìm nguyên nhân: ngày nào lệch, tệp hay API đúng (xem `BAD_DAYS` trong `tools/build.py`).

## 2. Đăng lên trang claude.ai của người dùng

1. Tìm trang sẵn có bằng công cụ liệt kê trang (`list_artifacts`). Có rồi thì đăng đè, đừng tạo trang thứ hai. Tên trang có thể do người dùng đặt, khác tên repo: không chắc thì hỏi.
2. Người dùng chưa bảo đăng thì hỏi trước. Ai đang mở trang sẽ bị tải lại.
3. Liệt kê tệp đang có (`list_files`), rồi đăng những tệp đã đổi trong `web/` (`publish_files` với `slug` và `base_version`; bỏ trống `title` và `icon` để giữ tên người dùng đặt). Một lần nối nến đổi khoảng 75 tệp, 12 MB, vừa một lần gọi. Đổi cách nén thì phải gửi lại cả kho, hơn 220 tệp, 116 MB: chia nhiều lần gọi. Tệp nào không còn trong `web/` thì xoá luôn trong lần gọi đó.
4. Phải chia nhiều lần gọi thì gửi `web/data/manifest.json` ở lần cuối: trong lúc danh mục và tệp lệch nhau, trang báo "đang được cập nhật".
5. Không chạy `tools/stamp.mjs` cho bản này: claude.ai chèn mã của nó vào trang và sẽ bị chặn. Cũng không cần gửi `web/sw.js`, `web/manifest.webmanifest` và `web/icons`: chỗ đó không cài ra màn hình chính được.

Xong thì nói với người dùng nến mới nhất là ngày giờ nào.

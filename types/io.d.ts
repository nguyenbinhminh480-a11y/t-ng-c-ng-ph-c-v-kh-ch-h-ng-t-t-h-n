// Khai báo chuẩn Web tối thiểu cho tsconfig.io.json — dẫn chiếu 2 tệp con trong types/io/.
// Chỉ mở đúng các API trình duyệt/mạng mà tầng web/js/io/ bọc; CẤM thao tác cây DOM (querySelector, createElement, innerHTML, window).
/// <reference path="./io/web-core.d.ts" />
/// <reference path="./io/storage-platform.d.ts" />

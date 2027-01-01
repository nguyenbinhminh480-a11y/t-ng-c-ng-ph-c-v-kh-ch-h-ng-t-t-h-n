"""Dựng lại mọi tệp lấy từ ngoài (phông của trang, thư viện vẽ chart của bài đo) từ gói đã đăng trên npm, rồi so từng byte với tệp trong repo.

    pip install fonttools==4.60.2 brotli==1.2.1      chỉ cần cho việc này
    python3 tools/vendor.py                          kiểm. Lệch thì báo hỏng
    python3 tools/vendor.py ghi                      ghi đè tệp trong repo và mã băm trong tools/vendor.json

Đổi phiên bản: sửa "gói", "mã npm" trong tools/vendor.json (npm view <gói> dist.integrity) rồi chạy với "ghi".
Phông được rút gọn: Inter chỉ giữ độ đậm 400 đến 700, những tính năng trang dùng, và những ký tự ở "chỉ giữ" (ASCII, đủ chữ Việt, vài dấu câu):
25 KB thay vì 59 KB. Inter Tight chỉ để viết giá và điểm giống nên chỉ giữ chữ số: 2 KB thay vì 23 KB. Trang viết ra ký tự nào ngoài đó thì
tests/rules.test.js báo; thêm nó vào "chỉ giữ" rồi chạy với "ghi".
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import pathlib
import sys
import tarfile
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
BOOK = ROOT / "tools" / "vendor.json"
KEEP: list[str] = ["kern", "mark", "mkmk", "ccmp", "locl", "tnum", "calt"]


def _require_npm_registry_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    if (
        parsed.scheme != "https"
        or parsed.netloc != "registry.npmjs.org"
        or parsed.query
        or parsed.fragment
        or "%" in parsed.path or "\\" in parsed.path or any(seg in ("..", ".") for seg in parsed.path.split("/"))
    ):
        raise ValueError(f"URL gói npm không hợp lệ: {url!r}")
    return url


def package(name: str, integrity: str) -> tarfile.TarFile:
    pkg, version = name.rsplit("@", 1)
    if not pkg or not version or "\\" in pkg or "\\" in version or "?" in name or "#" in name:
        raise ValueError(f"Tên gói npm không hợp lệ: {name!r}")
    url = _require_npm_registry_url(f"https://registry.npmjs.org/{pkg}/-/{pkg.split('/')[-1]}-{version}.tgz")
    class _NpmRedirectHandler(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req: urllib.request.Request, fp: object, code: int, msg: str, headers: object, newurl: str) -> urllib.request.Request | None:
            return super().redirect_request(req, fp, code, msg, headers, _require_npm_registry_url(newurl))
    with urllib.request.build_opener(_NpmRedirectHandler).open(url, timeout=60) as resp:
        if len(data := bytes(resp.read(64 * 1024 * 1024 + 1))) > 64 * 1024 * 1024:
            raise ValueError(f"{name}: gói tải về vượt giới hạn 64 MiB")
    got = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
    if got != integrity:
        raise ValueError(f"{name}: gói tải về có mã {got}, khác với mã đã ghi")
    return tarfile.open(fileobj=io.BytesIO(data))


def shrink(data: bytes, only: str | None = None) -> bytes:
    from fontTools import subset
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer

    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    if "fvar" in font:
        font = instancer.instantiateVariableFont(font, {"wght": (400, 700)})
    whole = io.BytesIO()
    font.flavor = None
    font.save(whole)
    font = TTFont(io.BytesIO(whole.getvalue()), recalcTimestamp=False)
    options = subset.Options(layout_features=KEEP, name_IDs=["*"], notdef_outline=True)
    tool = subset.Subsetter(options)
    tool.populate(unicodes=[ord(c) for c in only] if only else list(font.getBestCmap()))
    tool.subset(font)
    out = io.BytesIO()
    font.flavor = "woff2"
    font.save(out)
    return out.getvalue()


def main() -> None:
    write, book, wrong = sys.argv[1:] == ["ghi"], json.loads(BOOK.read_text()), []
    for item in book:
        member_path = f"package/{item['đường dẫn trong gói']}"
        with package(item["gói"], item["mã npm"]) as tar:
            member = tar.extractfile(member_path)
            if member is None:
                raise FileNotFoundError(f"{item['gói']}: không thấy {member_path} trong gói")
            data = member.read()
        data = shrink(data, item.get("chỉ giữ")) if item.get("rút gọn") else data
        path = ROOT / item["tệp"]
        if write:
            path.write_bytes(data)
            item["sha256"] = hashlib.sha256(data).hexdigest()
        same = path.read_bytes() == data
        print("khớp" if same else "LỆCH", item["tệp"], f"{len(data):,} byte, từ {item['gói']}")
        wrong += [] if same else [item["tệp"]]
    if write:
        BOOK.write_text(json.dumps(book, ensure_ascii=False, indent=2) + "\n")
    sys.exit(f"{len(wrong)} tệp không khớp gói gốc" if wrong else 0)


if __name__ == "__main__":
    main()
